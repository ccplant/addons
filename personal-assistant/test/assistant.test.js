import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { launch, template, applyAppearance } from '../src/assistant.js'
import { AddonClient, BrokerError } from '../src/protocol.js'

const manifest = JSON.parse(readFileSync('src/.well-known/ccplant-addon.json'))
const { capabilities, tag_policy } = manifest.permissions
const addon = 'personal-assistant'
const main = { id: 'a', scope: 'user', labels: {
  'ccplant.io/addon': addon, 'ccplant.io/addon-component': 'assistant', purpose: addon,
} }
const profile = { id: 'p', scope: 'user', environment: 'private' }

function app(schedules = [], overrides = {}) {
  const calls = []
  const handlers = {
    'schedules.list': () => ({ schedules }),
    'profiles.list': () => ({ session_profiles: [profile, { ...profile, team_id: 'team' }] }),
    'instance.start': () => ({ instance_id: 'instance' }),
    'schedules.create': () => ({ ...main, status: 'active' }),
    'schedules.openchat': () => ({ opened: true }),
    ...overrides,
  }
  const client = {
    ready: { capabilities: new Set(capabilities) },
    request(action, payload) {
      calls.push([action, payload])
      return handlers[action]()
    },
  }
  const ui = { calls, client, start: signal => launch(client, (state, next) => Object.assign(ui, { state, next }), signal) }
  return ui
}

test('least privilege and normalized catalog digest', () => {
  assert.deepEqual(capabilities, ['schedules.create', 'schedules.openchat', 'schedules.read', 'session-profiles.read'])
  assert.deepEqual(tag_policy, { required: { purpose: addon }, visible_keys: ['purpose'] })
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
  assert.ok(readFileSync('catalog.example.yaml', 'utf8').includes('manifest_digest: ' + digest))
})

test('setup rechecks before creating once and starts native chat', async () => {
  const ui = app()
  await ui.start()
  assert.deepEqual(ui.state.profiles, [profile])
  const { timezone } = ui.state
  const click = ui.next
  await Promise.all([click({ profile: 'p', time: '08:05' }), click({})])
  const resource = template('p', '08:05', timezone)
  assert.equal(resource.cron_expr, '5 8 * * 1-5')
  assert.equal(resource.session_config.reuse_session, true)
  assert.equal(resource.session_config.session_profile_id, 'p')
  assert.deepEqual(ui.calls, [
    ['schedules.list', { scope: 'user' }], ['profiles.list', { scope: 'user' }],
    ['schedules.list', { scope: 'user' }], ['instance.start', undefined],
    ['schedules.create', { instance_id: 'instance', component: 'assistant', resource }],
    ['schedules.openchat', { id: 'a', start: true }],
  ])
  assert.doesNotMatch(JSON.stringify(ui.calls), /environment|github_token|docker|secret|private/)
  assert.deepEqual(ui.state, { opened: true })
})

test('default omits profile and rejects invalid settings', () => {
  assert.ok(!('session_profile_id' in template().session_config))
  assert.throws(() => template({ secret: true }))
  assert.throws(() => template('', '24:00'))
  assert.throws(() => template('', '10:00', 'Not/Real'))
})

test('revisit skips setup, ignores unrelated schedules and repeated IDs', async () => {
  const ui = app([main, main, { ...main, scope: 'team', id: 'b' },
    { ...main, id: 'c', labels: { ...main.labels, 'ccplant.io/addon-component': 'followup' } }])
  await ui.start()
  assert.deepEqual(ui.calls, [['schedules.list', { scope: 'user' }], ['schedules.openchat', { id: 'a' }]])
})

test('concurrent setup resolves multiple assistants by explicit choice', async () => {
  const schedules = []
  const ui = app(schedules)
  await ui.start()
  schedules.push(main, { ...main, id: 'b' })
  await ui.next({ profile: '', time: '09:00' })
  assert.equal(ui.state.choices.length, 2)
  await ui.next(1)
  assert.deepEqual(ui.calls.slice(3), [['schedules.openchat', { id: 'b' }]])
})

test('partial creation never repeats start until unavailable and explicitly requested', async () => {
  const errors = ['timeout', 'chat_unavailable']
  const ui = app([], { 'schedules.openchat': () => {
    if (errors.length) throw new BrokerError(errors.shift())
    return { opened: true }
  } })
  await ui.start()
  await ui.next({ time: "09:00" })
  assert.match(ui.state.error, /保存済み/)
  await ui.next()
  assert.match(ui.state.action, /起動/)
  await ui.next()
  assert.deepEqual(ui.calls.slice(5).map(c => c[1]), [{ id: 'a', start: true }, { id: 'a' }, { id: 'a', start: true }])
})

test('ambiguous creation only reconciles, even when list initially empty', async () => {
  const schedules = []
  const ui = app(schedules, { 'schedules.create': () => { throw new BrokerError('timeout') } })
  await ui.start()
  await ui.next({})
  await ui.next()
  assert.match(ui.state.error, /未作成/)
  schedules.push(main)
  await ui.next()
  assert.equal(ui.calls.filter(c => c[0] === 'schedules.create').length, 1)
  assert.deepEqual(ui.calls.at(-1)[1], { id: 'a' })
})

test('missing grant stops before creation', async () => {
  const ui = app()
  ui.client.ready.capabilities.delete('schedules.openchat')
  await ui.start()
  assert.match(ui.state.error, /権限/)
  assert.equal(ui.calls.length, 0)
})

test('exact origin, source, identity, registration and stable request retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const origin = 'https://ccplant.example.com'
  const sent = []
  const target = { postMessage: (...args) => sent.push(args) }
  let receive
  const source = { addEventListener: (_, fn) => { receive = fn } }
  const client = new AddonClient(origin, { source, target, timeout: 30 })
  const send = (data, fields) => receive({ origin, source: target, data: { version: 1, addon, ...data }, ...fields })
  const ready = { type: 'ccplant.addon.ready', scope: 'operator', capabilities, tag_policy }
  send(ready)
  await assert.rejects(client.request('schedules.delete'), /capability_denied/)
  const result = client.request('schedules.list')
  await Promise.resolve()
  t.mock.timers.tick(30)
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], sent[1])
  assert.equal(sent[0][1], origin)
  const response = { request_id: sent[0][0].request_id, ok: true, result: 0 }
  send(response, { origin: origin + '.invalid' })
  send(response, { source: {} })
  send({ ...response, addon: 'other' })
  send({ ...response, version: 2 })
  send({ ...response, request_id: 'unknown' })
  send({ ...response, result: 1 })
  send(response)
  assert.equal(await result, 1)
  const team = new AddonClient(origin, { source, target })
  send({ ...ready, scope: 'team' })
  await assert.rejects(team.ready, /registration/)
})

test('appearance only applies validated v1 tokens', () => {
  const applied = []
  const root = { classList: { add: c => applied.push(c) }, style: { setProperty: k => applied.push(k) } }
  globalThis.CSS = { supports: () => true }
  const tokens = { '--cc-color-text': '#123', '--cc-other': 'red', '--cc-color-border': 'url(x)' }
  for (const color_scheme of ['light', 'dark']) {
    for (const version of [2, 1]) applyAppearance({ version, color_scheme, tokens }, root)
  }
  delete globalThis.CSS
  assert.deepEqual(applied, ['light', '--cc-color-text', 'dark', '--cc-color-text'])
})

test('chat waits five minutes without retransmitting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const origin = 'https://ccplant.example.com'
  let count = 0
  const target = { postMessage() { count++ } }
  const source = { addEventListener(_, receive) {
    receive({ source: target, origin, data: {
      version: 1, addon, type: 'ccplant.addon.ready', scope: 'operator', capabilities, tag_policy,
    } })
  } }
  const client = new AddonClient(origin, { source, target })
  const pending = client.request('schedules.openchat', { id: 'a', start: true })
  await Promise.resolve()
  t.mock.timers.tick(299_999)
  assert.equal(client.pending.size, 1)
  t.mock.timers.tick(1)
  await assert.rejects(pending, /timeout/)
  assert.equal(count, 1)
})

const unavailable = () => { throw new BrokerError('chat_unavailable') }
const active = { ...main, status: 'active', scheduled_at: '2026-12-01T00:00:00Z' }
const flush = () => new Promise(resolve => setImmediate(resolve))

test('default creates one immediate run, then polls without starting', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  let ready = false
  const ui = app([], { 'schedules.openchat': () => ready ? { opened: true } : unavailable() })
  await ui.start()
  t.mock.timers.tick(60_000)
  const done = ui.next({ profile: 'p' })
  await flush()
  const { resource } = ui.calls[4][1]
  assert.equal(resource.scheduled_at, new Date().toISOString())
  assert.equal(resource.session_config.reuse_session, true)
  assert.equal(resource.session_config.session_profile_id, 'p')
  assert.ok(!('cron_expr' in resource))
  assert.ok(!('reuse_message' in resource.session_config))
  t.mock.timers.tick(7499)
  assert.equal(ui.calls.length, 6)
  ready = true
  t.mock.timers.tick(1)
  await done
  assert.deepEqual(ui.calls.slice(5), Array(2).fill(['schedules.openchat', { id: 'a' }]))
  assert.deepEqual(ui.state, { opened: true })
})

test('active one-shot revisit stops after five minutes and allows a single read', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const ui = app([active], { 'schedules.openchat': unavailable })
  const done = ui.start()
  for (let n = 0; n < 40; n++) {
    await flush()
    t.mock.timers.tick(7500)
  }
  await done
  assert.match(ui.state.action, /既存/)
  await ui.next()
  assert.deepEqual(ui.calls.slice(1), Array(41).fill(['schedules.openchat', { id: 'a' }]))
})

test('completed one-shot and paused cron never offer start or re-create', async () => {
  for (const item of [{ ...active, status: 'completed' }, { ...main, cron_expr: '0 9 * * 1-5', status: 'paused' }]) {
    const ui = app([item], { 'schedules.openchat': unavailable })
    await ui.start()
    assert.match(ui.state.error, /スケジュール/)
    assert.match(ui.state.action, /既存/)
    await ui.next()
    assert.deepEqual(ui.calls.slice(1), Array(2).fill(['schedules.openchat', { id: 'a' }]))
  }
})

test('leaving stops polling and unrelated errors do not poll', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const controller = new AbortController()
  const ui = app([active], { 'schedules.openchat': unavailable })
  const done = ui.start(controller.signal)
  await flush()
  controller.abort()
  await done
  t.mock.timers.tick(300_000)
  assert.equal(ui.calls.length, 2)
  const denied = app([active], { 'schedules.openchat': () => { throw new BrokerError('capability_denied') } })
  await denied.start()
  assert.match(denied.state.error, /権限/)
  assert.equal(denied.calls.length, 2)
})

test('chat_ended stops polling a newly created active one-shot and keeps manual lookup', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const replies = ['chat_unavailable', 'chat_ended']
  const ui = app([], { 'schedules.openchat': () => {
    if (replies.length) throw new BrokerError(replies.shift())
    return { opened: true }
  } })
  await ui.start()
  const done = ui.next({})
  await flush()
  t.mock.timers.tick(7500)
  await done
  assert.match(ui.state.error, /実行履歴.*失敗.*再試行.*削除.*開き直す.*作成/)
  assert.match(ui.state.action, /既存/)
  t.mock.timers.tick(300_000)
  const lookup = ['schedules.openchat', { id: 'a' }]
  assert.deepEqual(ui.calls.slice(5), [lookup, lookup])
  await ui.next()
  assert.deepEqual(ui.calls.slice(5), [lookup, lookup, lookup])
  assert.deepEqual(ui.state, { opened: true })
})

test('completed one-shot with chat_ended only offers manual lookup', async () => {
  const ui = app([{ ...active, status: 'completed' }], {
    'schedules.openchat': () => { throw new BrokerError('chat_ended') },
  })
  await ui.start()
  assert.match(ui.state.error, /実行履歴/)
  await ui.next()
  assert.match(ui.state.action, /既存/)
  assert.deepEqual(ui.calls.slice(1), Array(2).fill(['schedules.openchat', { id: 'a' }]))
})
