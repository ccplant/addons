const VERSION = 1
const TIMEOUT_MS = 15_000

export class BrokerError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'BrokerError'
    this.code = code
  }
}

export class AddonClient {
  constructor({ parentOrigin, target = window.parent, source = window, timeoutMs = TIMEOUT_MS }) {
    if (!parentOrigin || new URL(parentOrigin).origin !== parentOrigin) throw new Error('parentOrigin must be an exact origin')
    this.parentOrigin = parentOrigin
    this.target = target
    this.source = source
    this.timeoutMs = timeoutMs
    this.addon = null
    this.capabilities = new Set()
    this.pending = new Map()
    this.seenResponses = new Set()
    this.readyPromise = new Promise((resolve) => { this.resolveReady = resolve })
    this.listener = (event) => this.receive(event)
    this.source.addEventListener('message', this.listener)
  }

  receive(event) {
    if (event.source !== this.target || event.origin !== this.parentOrigin) return
    const message = event.data
    if (!message || message.version !== VERSION || typeof message.addon !== 'string') return

    if (message.type === 'ccplant.addon.ready') {
      if (this.addon && this.addon !== message.addon) return
      this.addon = message.addon
      this.capabilities = new Set(Array.isArray(message.capabilities) ? message.capabilities : [])
      this.resolveReady({ addon: this.addon, capabilities: this.capabilities })
      return
    }

    if (!this.addon || message.addon !== this.addon || typeof message.request_id !== 'string') return
    if (this.seenResponses.has(message.request_id)) return
    const pending = this.pending.get(message.request_id)
    if (!pending) return
    this.seenResponses.add(message.request_id)
    this.pending.delete(message.request_id)
    clearTimeout(pending.timer)
    if (message.ok === true) pending.resolve(message.result)
    else pending.reject(new BrokerError(message.error?.code || 'request_failed', message.error?.message || 'Request failed'))
  }

  async ready() {
    return this.readyPromise
  }

  async request(action, payload = {}, requestId = crypto.randomUUID()) {
    await this.ready()
    const capability = action === 'instance.start' ? null : {
      'webhooks.create': 'webhooks.create',
      'webhooks.list': 'webhooks.read',
      'profiles.list': 'session-profiles.read',
    }[action]
    if (capability && !this.capabilities.has(capability)) throw new BrokerError('capability_denied', `${capability} is not granted`)
    if (this.pending.has(requestId) || this.seenResponses.has(requestId)) throw new BrokerError('duplicate_request', 'request ID has already been used')

    return new Promise((resolve, reject) => {
      const message = { version: VERSION, addon: this.addon, request_id: requestId, action, payload }
      const pending = { resolve, reject, timer: null, attempts: 0 }
      const send = () => {
        pending.attempts += 1
        this.target.postMessage(message, this.parentOrigin)
        pending.timer = setTimeout(() => {
          if (pending.attempts < 2) {
            send()
            return
          }
          this.pending.delete(requestId)
          reject(new BrokerError('timeout', 'ccplant did not respond in time'))
        }, this.timeoutMs)
      }
      this.pending.set(requestId, pending)
      send()
    })
  }

  destroy() {
    this.source.removeEventListener('message', this.listener)
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new BrokerError('closed', 'addon client was closed'))
    }
    this.pending.clear()
  }
}
