import test from 'node:test'
import assert from 'node:assert/strict'
import { AddonClient, BrokerError } from '../src/protocol.js'

class FakeSource {
  addEventListener(_name, listener) { this.listener = listener }
  removeEventListener() { this.listener = null }
  emit(event) { this.listener?.(event) }
}

function setup(capabilities = ['webhooks.create', 'webhooks.read', 'session-profiles.read']) {
  const source = new FakeSource()
  const messages = []
  const target = { postMessage: (message, origin) => messages.push({ message, origin }) }
  const client = new AddonClient({ parentOrigin: 'https://ccplant.example.com', source, target, timeoutMs: 50 })
  source.emit({ source: target, origin: 'https://ccplant.example.com', data: { version: 1, type: 'ccplant.addon.ready', addon: 'code-review', capabilities } })
  return { client, source, target, messages }
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve))

test('ignores wrong origins and resolves only an expected response', async () => {
  const { client, source, target, messages } = setup()
  const pending = client.request('profiles.list', {}, 'request-1')
  await nextTurn()
  source.emit({ source: target, origin: 'https://evil.example.com', data: { version: 1, addon: 'code-review', request_id: 'request-1', ok: true, result: { session_profiles: ['stolen'] } } })
  source.emit({ source: target, origin: 'https://ccplant.example.com', data: { version: 1, addon: 'code-review', request_id: 'unknown', ok: true, result: {} } })
  source.emit({ source: target, origin: 'https://ccplant.example.com', data: { version: 1, addon: 'code-review', request_id: 'request-1', ok: true, result: { session_profiles: [] } } })
  assert.deepEqual(await pending, { session_profiles: [] })
  assert.equal(messages[0].origin, 'https://ccplant.example.com')
  client.destroy()
})

test('suppresses duplicate responses and duplicate request IDs', async () => {
  const { client, source, target } = setup()
  const pending = client.request('instance.start', {}, 'stable-id')
  await nextTurn()
  const response = { source: target, origin: 'https://ccplant.example.com', data: { version: 1, addon: 'code-review', request_id: 'stable-id', ok: true, result: { instance_id: 'one' } } }
  source.emit(response)
  source.emit({ ...response, data: { ...response.data, result: { instance_id: 'two' } } })
  assert.deepEqual(await pending, { instance_id: 'one' })
  await assert.rejects(client.request('instance.start', {}, 'stable-id'), (error) => error instanceof BrokerError && error.code === 'duplicate_request')
  client.destroy()
})

test('denies actions whose capability was not announced', async () => {
  const { client } = setup([])
  await assert.rejects(client.request('webhooks.create', {}), (error) => error instanceof BrokerError && error.code === 'capability_denied')
  await assert.rejects(client.request('webhooks.list', {}), (error) => error instanceof BrokerError && error.code === 'capability_denied')
  client.destroy()
})

test('requests only addon-owned webhooks through the broker list action', async () => {
  const { client, source, target, messages } = setup()
  const pending = client.request('webhooks.list', {}, 'list-webhooks')
  await nextTurn()
  assert.equal(messages[0].message.action, 'webhooks.list')
  assert.deepEqual(messages[0].message.payload, {})
  source.emit({ source: target, origin: 'https://ccplant.example.com', data: {
    version: 1, addon: 'code-review', request_id: 'list-webhooks', ok: true,
    result: { webhooks: [{ id: 'review-1', name: 'acme/service code review' }] },
  } })
  assert.deepEqual(await pending, { webhooks: [{ id: 'review-1', name: 'acme/service code review' }] })
  client.destroy()
})

test('retries a timed-out request with the same ID for broker deduplication', async () => {
  const { client, source, target, messages } = setup()
  client.timeoutMs = 10
  const pending = client.request('instance.start', {}, 'retry-id')
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(messages.length, 2)
  assert.equal(messages[0].message.request_id, 'retry-id')
  assert.equal(messages[1].message.request_id, 'retry-id')
  source.emit({ source: target, origin: 'https://ccplant.example.com', data: { version: 1, addon: 'code-review', request_id: 'retry-id', ok: true, result: { instance_id: 'deduplicated' } } })
  assert.deepEqual(await pending, { instance_id: 'deduplicated' })
  client.destroy()
})
