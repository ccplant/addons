const identity = 'personal-assistant'
const grants = new Map([
  ['instance.start', null],
  ['profiles.list', 'session-profiles.read'],
  ['schedules.list', 'schedules.read'],
  ['schedules.openchat', 'schedules.openchat'],
  ['schedules.create', 'schedules.create'],
])

export class BrokerError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export class AddonClient {
  constructor(parentOrigin, { source = window, target = window.parent, signal, timeout = 15_000 } = {}) {
    if (!parentOrigin.startsWith('https://') || new URL(parentOrigin).origin !== parentOrigin) {
      throw new Error('An exact HTTPS origin is required')
    }
    this.signal = signal
    this.pending = new Map()
    signal?.addEventListener('abort', () => {
      for (const settle of this.pending.values()) settle({ error: { code: 'aborted' } })
    }, { once: true })
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new BrokerError('unavailable')), timeout)
      signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new BrokerError('aborted'))
      }, { once: true })
      source.addEventListener('message', event => {
        if (event.origin !== parentOrigin || event.source !== target) return
        const data = event.data
        if (data?.version !== 1 || data.addon !== identity) return
        if (data.type === 'ccplant.addon.ready') {
          clearTimeout(timer)
          if (data.scope !== 'operator' || data.team_id || data.tag_policy?.required?.purpose !== identity) {
            reject(new BrokerError('registration'))
            return
          }
          resolve({
            capabilities: new Set(Array.isArray(data.capabilities) ? data.capabilities : []),
            appearance: data.appearance,
          })
          return
        }
        const settle = this.pending.get(data.request_id)
        if (settle && typeof data.ok === 'boolean') settle(data)
      }, { signal })
    })
    this.send = message => target.postMessage(message, parentOrigin)
    this.timeout = timeout
  }

  async request(action, payload = {}, chatTimeout = 300_000) {
    const { capabilities } = await this.ready
    if (this.signal?.aborted) throw new BrokerError('aborted')
    const required = grants.get(action)
    if (!grants.has(action) || required !== null && !capabilities.has(required)) throw new BrokerError('capability_denied')
    const id = crypto.randomUUID()
    const message = { version: 1, addon: identity, action, payload, request_id: id }
    const chat = action === 'schedules.openchat'
    const timeout = chat ? chatTimeout : this.timeout * 2
    return new Promise((resolve, reject) => {
      const retry = chat ? undefined : setTimeout(() => this.send(message), this.timeout)
      const expiry = setTimeout(() => {
        this.pending.delete(id)
        reject(new BrokerError('timeout'))
      }, timeout)
      this.pending.set(id, data => {
        clearTimeout(retry)
        clearTimeout(expiry)
        this.pending.delete(id)
        if (data.ok) resolve(data.result)
        else reject(new BrokerError(data.error?.code || 'request_failed'))
      })
      this.send(message)
    })
  }
}
