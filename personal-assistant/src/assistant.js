const tokenTypes = new Map([
  ...['canvas', 'surface', 'surface-subtle', 'text', 'text-muted', 'border', 'border-strong',
    'accent', 'accent-hover', 'accent-soft', 'on-accent', 'info', 'success', 'warning', 'danger']
    .map(key => ['--cc-color-' + key, 'color']),
  ['--cc-radius-control', 'border-radius'], ['--cc-radius-surface', 'border-radius'],
  ['--cc-focus-ring', 'box-shadow'],
])

export function applyAppearance(theme, root = document.documentElement) {
  if (theme?.version !== 1 || !['light', 'dark'].includes(theme.color_scheme)) return
  root.classList.add(theme.color_scheme)
  for (const [token, property] of tokenTypes) {
    const value = theme.tokens?.[token]
    if (typeof value === 'string' && /^[\w\s#%.,()/+-]{1,256}$/.test(value)
        && !/\b(var|url|env|attr)\s*\(/i.test(value) && CSS.supports(property, value)) {
      root.style.setProperty(token, value)
    }
  }
}

const instructions = `あなたは長く相談に伴走する個人アシスタントです。日本語で簡潔に話し、本人のペースを尊重してください。
本人が許可したこの相談の範囲で、決めたこと、保留点、次の約束を区別し、最新の訂正を優先します。忘れてほしい事柄は使わず、延期・完了・不要になった件を催促しません。別の仕事や第三者に相談内容を共有しません。
雑談や資料を依頼とみなさず、本人から明示的に頼まれた時だけ、対象と日時・地域を確認して ccplant Schedule で個人の単発予約・変更・取消を行います。重複を確認し、保存結果が確認できてから内容と日時を伝えます。失敗や不明な結果は正直に説明し、勝手に再送しません。実行と保管は ccplant に任せ、余計な通知や外部投稿をしません。`

export function template(profile = '', time, timezone = 'Asia/Tokyo') {
  if (typeof profile !== 'string' || profile.length > 256 ||
      time !== undefined && (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
      typeof timezone !== 'string' || !/^[A-Za-z][\w+/-]+$/.test(timezone)) throw new Error('invalid settings')
  new Intl.DateTimeFormat('ja', { timeZone: timezone })
  const [hour, minute] = time?.split(':').map(Number) ?? []
  return {
    scope: 'user', name: 'パーソナルアシスタント',
    timezone,
    ...(time ? { cron_expr: `${minute} ${hour} * * 1-5` } : { scheduled_at: new Date().toISOString() }),
    session_config: {
      reuse_session: true,
      ...(profile && { session_profile_id: profile }),
      params: { message: instructions + '\n初回は短く挨拶し、今相談したいことを一つ尋ねてください。' },
      ...(time && { reuse_message: instructions + '\n平日の確認です。本人が望んだ時期を迎え、まだ対応が必要な約束だけ、前回の判断と次の一歩を添えて一度にまとめてください。既に知らせたことや用件がない日は通知せず静かに終了してください。' }),
    },
  }
}

function personal(item) {
  return item?.scope === 'user' && !item.team_id && typeof item.id === 'string' && !!item.id.trim()
}

function delay(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}

export async function launch(client, render, signal) {
  let busy = false
  let uncertain = false
  let capabilities

  // Invalidate previous controls before awaiting the parent, including double clicks.
  function screen(state, next) {
    if (signal?.aborted) return
    let used = false
    render(state, next && (value => {
      if (used || busy || signal?.aborted) return
      used = true
      return run(() => next(value))
    }))
  }

  async function run(operation) {
    busy = true
    try {
      await operation()
    } catch (error) {
      if (['registration', 'capability_denied', 'scope_boundary', 'resource_boundary'].includes(error.code)) {
        screen({ error: '個人用アシスタントへのアクセスが許可されていません。管理者に登録と権限の確認を依頼してください。' })
      } else if (!capabilities) {
        screen({ error: 'ccplant に接続できません。アドオンを開き直してください。' })
      } else {
        screen({ error: uncertain ? '作成結果を確認できません。再作成せず、登録状況を確認してください。' :
          '設定を確認できませんでした。通信状況を確認してください。', action: '登録状況を確認' }, lookup)
      }
    } finally {
      busy = false
    }
  }

  async function open(schedule, { created = false, start = false, manual = false } = {}) {
    const { id, status, cron_expr, scheduled_at } = schedule
    const canStart = cron_expr && !scheduled_at && (status === 'active' || (created && !status))
    const launchNow = canStart && (created || start)
    const wait = !manual && !cron_expr && (created || status === 'active')
    const deadline = Date.now() + 300_000
    screen({ loading: launchNow ? 'ccplant で起動を確認してください。チャットの準備に数分かかることがあります。' :
      wait ? 'チャットを準備しています。最大5分かかります。画面を閉じても、あとでここから会話を開けます。' : 'チャットを開いています…' })

    let reason = 'チャットを開けませんでした。ccplant のスケジュールで実行状況を確認してください。'
    while (!signal?.aborted && Date.now() < deadline) {
      try {
        const payload = launchNow ? { id, start: true } : { id }
        const result = await client.request('schedules.openchat', payload, deadline - Date.now())
        if (result?.opened !== true) throw new Error('invalid response')
        return screen({ opened: true })
      } catch (error) {
        if (signal?.aborted) return
        if (error.code === 'chat_unavailable') {
          if (wait) {
            await delay(Math.min(7500, deadline - Date.now()), signal)
            continue
          }
          if (canStart && !launchNow) {
            return screen({ error: '設定は保存済みです。チャットはまだ起動していません。', action: '起動して会話を始める' },
              () => open(schedule, { start: true }))
          }
          if (status === 'paused') reason = '一時停止中です。ccplant のスケジュールで状態を確認してください。'
        }
        if (error.code === 'chat_ended') {
          reason = 'チャットが見つかりません。ccplant のスケジュールの実行履歴で、起動に失敗したか、再試行できるかを確認してください。不要な登録を本体で削除してからこのアドオンを開き直すと、新しく作成できます。'
        }
        if (error.code === 'cancelled') reason = '起動をキャンセルしました。'
        if (error.code === 'capability_denied') reason = 'チャットを開く権限がありません。管理者にご確認ください。'
        break
      }
    }
    screen({ error: '設定は保存済みです。' + reason, action: '既存のチャットを確認' },
      () => open(schedule, { manual: true }))
  }

  async function lookup(settings) {
    screen({ loading: '設定を確認しています…' })
    const { schedules } = await client.request('schedules.list', { scope: 'user' })
    const matches = schedules.filter(s => personal(s) && s.labels?.['ccplant.io/addon'] === 'personal-assistant'
      && s.labels['ccplant.io/addon-component'] === 'assistant' && s.labels.purpose === 'personal-assistant')
    const choices = [...new Map(matches.map(s => [s.id, s])).values()]
    if (choices.length === 1) return open(choices[0])
    if (choices.length > 1) return screen({ choices }, index => open(choices[index]))
    if (uncertain) {
      return screen({ error: '登録をまだ確認できません。ccplant のスケジュールを確認し、未作成なら開き直してください。', action: '再確認' }, lookup)
    }
    if (settings) {
      screen({ loading: 'アシスタントを作成しています…' })
      const { instance_id } = await client.request('instance.start')
      if (typeof instance_id !== 'string' || !instance_id) throw new Error('invalid instance')
      const resource = template(...settings)
      uncertain = true
      const schedule = await client.request('schedules.create', { instance_id, component: 'assistant', resource })
      if (!personal(schedule)) throw new Error('invalid schedule')
      uncertain = false
      return open({ ...schedule, cron_expr: resource.cron_expr, scheduled_at: resource.scheduled_at }, { created: true })
    }
    const { session_profiles } = await client.request('profiles.list', { scope: 'user' })
    const profiles = session_profiles.filter(personal)
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo'
    screen({ profiles, timezone }, ({ profile, time }) => {
      if (profile && !profiles.some(p => p.id === profile)) throw new Error('invalid profile')
      return lookup([profile, time, timezone])
    })
  }

  await run(async () => {
    const ready = await client.ready
    if (ready.appearance) applyAppearance(ready.appearance)
    capabilities = ready.capabilities
    if (!['schedules.read', 'schedules.openchat', 'schedules.create', 'session-profiles.read'].every(c => capabilities.has(c))) {
      throw Object.assign(new Error(), { code: 'capability_denied' })
    }
    await lookup()
  })
}
