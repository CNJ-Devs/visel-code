// Thin adapter over the standard Visel bridge (`window.visel`). Every call degrades gracefully
// when the page runs outside Visel or a capability is not granted.

/**
 * @typedef {{
 *   available: boolean,
 *   templateData: any,
 *   ready: () => Promise<any>,
 *   load: (name: string) => Promise<any>,
 *   save: (name: string, value: any) => Promise<void>,
 *   submit: (data: any) => Promise<any>,
 *   capabilities: () => Promise<Map<string, Set<string>>>,
 *   can: (provider: string, method: string) => boolean,
 *   call: (provider: string, method: string, params?: any) => Promise<any>,
 *   log: (type: string, data: any) => void,
 *   setChrome: (chrome: any) => void,
 * }} Bridge
 */

/** @param {any} [win] @returns {Bridge} */
export function createBridge(win = globalThis) {
  const visel = win.visel
  const memory = new Map()
  /** @type {Map<string, Set<string>>} */
  let granted = new Map()
  let listed = false

  return {
    available: Boolean(visel),
    templateData: visel?.templateData ?? win.__CODE_REVIEW_DATA__ ?? null,
    async ready() {
      if (!visel) return { submissions: [] }
      try { return await visel.ready } catch { return { submissions: [] } }
    },
    async load(name) {
      if (!visel) return memory.get(name) ?? null
      try { return await visel.request('kv.get', { name }) } catch { return memory.get(name) ?? null }
    },
    async save(name, value) {
      memory.set(name, value)
      if (!visel) return
      try { await visel.request('kv.set', { name, value }) } catch { /* draft stays in memory */ }
    },
    async submit(data) {
      if (!visel) return { data }
      return visel.request('submit', { data, intent: 'main' })
    },
    async capabilities() {
      if (listed) return granted
      listed = true
      if (!visel?.capability) return granted
      try {
        const { providers } = await visel.capability.list()
        granted = new Map((providers ?? []).map(p => [p.id, new Set(Object.keys(p.methods ?? {}))]))
      } catch { /* no grants */ }
      return granted
    },
    can(provider, method) { return granted.get(provider)?.has(method) ?? false },
    call(provider, method, params) {
      if (!visel?.capability) return Promise.reject(new Error('Capability unavailable'))
      return visel.capability.call(provider, method, params)
    },
    log(type, data) {
      try { visel?.log(type, data)?.catch?.(() => {}) } catch { /* logging is best effort */ }
    },
    setChrome(chrome) {
      try { visel?.request?.('chrome.set', { chrome })?.catch?.(() => {}) } catch { /* best effort on older runtimes */ }
    },
  }
}
