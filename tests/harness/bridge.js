// Emulates the standard Visel applet bridge (`window.visel`) for CI-portable browser tests.
// Installed with page.addInitScript before any pack script runs. Self-contained by design:
// Playwright serializes this function into the page.

/**
 * @param {{ data: any, theme?: string, locale?: string, kv?: Record<string, any>, grants?: Record<string, string[]>,
 *   files?: Record<string, string>, patches?: Record<string, string>, key?: string, failSubmit?: boolean }} config
 */
export function installHarnessBridge(config) {
  const store = window.sessionStorage
  const kvKey = 'harness:kv'
  const subKey = 'harness:submissions'
  const read = (k, fallback) => { try { return JSON.parse(store.getItem(k) ?? '') } catch { return fallback } }
  const write = (k, v) => store.setItem(k, JSON.stringify(v))
  if (config.kv && store.getItem(kvKey) === null) write(kvKey, config.kv)
  const calls = []
  const logs = []
  const freeze = value => {
    const stack = [value]
    while (stack.length) {
      const item = stack.pop()
      if (item === null || typeof item !== 'object') continue
      Object.freeze(item)
      for (const child of Object.values(item)) stack.push(child)
    }
    return value
  }
  const templateData = config.data === undefined ? undefined : freeze(JSON.parse(JSON.stringify(config.data)))
  const grants = config.grants ?? {}
  const files = config.files ?? {}
  const patches = config.patches ?? {}
  const key = config.key ?? 'review'

  const slice = (content, startLine, endLine) => {
    const lines = content.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    const start = Math.max(1, startLine ?? 1)
    const end = Math.min(lines.length, endLine ?? lines.length)
    return { content: lines.slice(start - 1, end).join('\n') + (end >= start ? '\n' : ''), startLine: start, endLine: end, totalLines: lines.length }
  }

  const providers = {
    'visel-git': {
      'git.diff': params => {
        const paths = params?.path ? [params.path] : Object.keys(patches)
        const list = paths.map(path => ({ path, status: 'modified', additions: 0, deletions: 0, binary: false, patch: patches[path] ?? '' }))
        return { base: params?.base ?? 'HEAD~1', head: params?.head ?? 'HEAD', files: list, totals: { files: list.length, additions: 0, deletions: 0 }, truncated: false }
      },
      'git.show': params => {
        const content = files[params.path]
        if (content === undefined) throw { code: -32004, message: 'Path not found at ref' }
        const s = slice(content, params.startLine, params.endLine)
        return { ref: params.ref, path: params.path, content: s.content, truncated: false }
      },
      'git.log': () => ({ commits: [] }),
    },
    'visel-fs': {
      'fs.read': params => {
        const content = files[params.path]
        if (content === undefined) throw { code: -32004, message: 'File not found' }
        const s = slice(content, params.startLine, params.endLine)
        return { path: params.path, ...s, truncated: false, byteLength: s.content.length }
      },
    },
  }

  const ambient = { mode: 'solo', locale: config.locale ?? 'en', theme: config.theme ?? 'light' }
  const applyContext = context => {
    const root = document.documentElement
    if (!root) { document.addEventListener('readystatechange', () => applyContext(context), { once: true }); return }
    root.lang = context.locale
    root.dataset.theme = context.theme
    root.dataset.mode = context.mode
    root.style.colorScheme = context.theme
  }

  const request = async (method, params = {}) => {
    calls.push({ method, params })
    switch (method) {
      case 'handshake':
      case 'state':
        return { key, title: 'Review', languages: [], submissions: read(subKey, []) }
      case 'kv.get': return read(kvKey, {})[params.name] ?? null
      case 'kv.set': { const kv = read(kvKey, {}); kv[params.name] = JSON.parse(JSON.stringify(params.value)); write(kvKey, kv); return null }
      case 'kv.delete': { const kv = read(kvKey, {}); delete kv[params.name]; write(kvKey, kv); return null }
      case 'submit': {
        if (config.failSubmit) throw { code: -32603, message: 'Internal error' }
        const entry = { key, intent: params.intent ?? 'main', data: JSON.parse(JSON.stringify(params.data)) }
        write(subKey, [...read(subKey, []), entry])
        return entry
      }
      case 'applet.log': logs.push(params); return null
      case 'capability.list':
        return { providers: Object.entries(grants).map(([id, methods]) => ({ v: 1, id, description: id, methods: Object.fromEntries(methods.map(m => [m, {}])) })) }
      case 'capability.call': {
        if (!grants[params.provider]?.includes(params.method)) throw { code: -32001, message: 'Unauthorized' }
        return providers[params.provider][params.method](params.params)
      }
      default: throw { code: -32601, message: 'Method not found' }
    }
  }

  const ready = request('handshake')
  ready.then(() => {
    applyContext(ambient)
    window.dispatchEvent(new CustomEvent('visel:context', { detail: ambient }))
  })
  applyContext(ambient)
  const capability = Object.freeze({
    list: () => request('capability.list', {}),
    call: (provider, method, params) => request('capability.call', params === undefined ? { provider, method } : { provider, method, params }),
  })
  const visel = { key, request, ready, log: (type, data) => request('applet.log', { type, data }), capability }
  if (templateData !== undefined) visel.templateData = templateData
  Object.defineProperty(window, 'visel', { value: Object.freeze(visel) })
  Object.defineProperty(window, '__harness', {
    value: {
      calls, logs,
      submissions: () => read(subKey, []),
      kv: () => read(kvKey, {}),
      setTheme(theme) {
        ambient.theme = theme
        applyContext(ambient)
        window.dispatchEvent(new CustomEvent('visel:context', { detail: ambient }))
      },
    },
  })
}
