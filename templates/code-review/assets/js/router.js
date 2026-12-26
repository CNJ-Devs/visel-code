// History API routing relative to the pack's mount point.
// Routes: ''        -> batch hub (or the single review)
//         'pr/<id>' -> one pull request
//
// Inside Visel the applet runs in an opaque-origin sandbox: the bridge forwards pushState URLs to the
// outer history but cannot change the iframe's own location. The current route therefore lives in
// history state, and location.pathname is only trusted for the entry the document was loaded at.

/** @typedef {{ view: 'root' } | { view: 'pr', id: string }} Route */

/**
 * @param {string} baseHref absolute URL of the pack root (directory containing index.html)
 * @param {any} [win]
 */
export function createRouter(baseHref, win = globalThis) {
  const base = new URL(baseHref)
  /** @type {Set<(route: Route) => void>} */
  const listeners = new Set()

  /** @param {string} pathname @returns {Route} */
  function parse(pathname) {
    let rest = pathname.startsWith(base.pathname)
      ? pathname.slice(base.pathname.length)
      : pathname.replace(/^\/__visel__\/[^/]+\//, '').replace(/^\//, '')
    rest = rest.replace(/^index\.html$/, '')
    const m = /^pr\/([A-Za-z0-9._-]+)\/?$/.exec(rest)
    if (m) return { view: 'pr', id: m[1] }
    return { view: 'root' }
  }

  /** @param {any} state @returns {Route | null} */
  function fromState(state) {
    const route = state && typeof state === 'object' ? state.route : null
    if (route?.view === 'root') return { view: 'root' }
    if (route?.view === 'pr' && typeof route.id === 'string') return { view: 'pr', id: route.id }
    return null
  }

  /** @type {Route} */
  let route = fromState(win.history?.state) ?? parse(win.location.pathname)
  try { win.history?.replaceState?.({ ...(win.history.state ?? {}), route }, '') } catch { /* state is optional */ }

  /** @param {Route} target */
  function href(target) {
    return target.view === 'pr' ? new URL('pr/' + slug(target.id), base).href : base.href
  }

  /** @param {Route} target */
  function go(target) {
    if (JSON.stringify(target) === JSON.stringify(route)) return
    route = target
    win.history.pushState({ route: target }, '', href(target))
    emit()
  }

  function emit() {
    for (const fn of listeners) fn(route)
  }

  win.addEventListener('popstate', (/** @type {PopStateEvent} */ event) => {
    route = fromState(event.state) ?? parse(win.location.pathname)
    emit()
  })

  return {
    current: () => route, parse, href, go,
    /** @param {(route: Route) => void} fn */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
}

/** URL-safe route segment. Visel rejects percent-encoded paths, so ids are reduced to [A-Za-z0-9._-]. */
export function slug(id) {
  const value = String(id).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '')
  // Visel rejects `__proto__` path segments.
  return value && value !== '__proto__' ? value : 'pr'
}

/** Resolve the pack root from a module URL inside `js/`. */
export function packRoot(moduleUrl) {
  return new URL('../', moduleUrl).href
}
