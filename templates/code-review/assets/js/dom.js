// Minimal DOM builder. Every string becomes a text node; no innerHTML anywhere.

/**
 * @typedef {Node | string | number | null | undefined | false | any[]} Child
 * @typedef {Record<string, any>} Props
 */

/**
 * @param {string} tag
 * @param {Props | null} [props]
 * @param {...Child} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue
      if (key === 'class') el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value)
      else if (key === 'dataset') Object.assign(el.dataset, value)
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value)
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value)
      else if (key in el && typeof value !== 'string' && key !== 'role') /** @type {any} */ (el)[key] = value
      else el.setAttribute(key, value === true ? '' : String(value))
    }
  }
  append(el, children)
  return el
}

/** @param {Node} el @param {Child[]} children */
export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue
    el.appendChild(typeof child === 'object' ? /** @type {Node} */ (child) : document.createTextNode(String(child)))
  }
  return el
}

/** @param {Element} el @param {...Child} children */
export function replace(el, ...children) {
  el.replaceChildren()
  return append(el, children)
}

/** @typedef {{ add: (fn: () => void) => void, dispose: () => void }} Scope */

/** Collects teardown callbacks (subscriptions, listeners) for one render. @returns {Scope} */
export function createScope() {
  /** @type {(() => void)[]} */
  const fns = []
  return {
    add(fn) { fns.push(fn) },
    dispose() { for (const fn of fns.splice(0)) { try { fn() } catch { /* keep disposing */ } } },
  }
}

const SVG = 'http://www.w3.org/2000/svg'
const paths = {
  check: 'M3.5 8.5l3 3 6-7',
  x: 'M4 4l8 8M12 4l-8 8',
  warn: 'M8 3v6M8 11.5v.5',
  chevronLeft: 'M10 3L5 8l5 5',
  chevronRight: 'M6 3l5 5-5 5',
  chevronDown: 'M3 6l5 5 5-5',
  search: 'M7 12A5 5 0 107 2a5 5 0 000 10zM11 11l3 3',
  expand: 'M5 6l3-3 3 3M5 10l3 3 3-3',
  comment: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z',
  moved: 'M2 8h10M9 5l3 3-3 3',
}

/** @param {keyof typeof paths} name @param {number} [size] */
export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'icon')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', paths[name])
  svg.appendChild(path)
  return svg
}

/** @param {number} n */
export function plural(n, one, many = one + 's') { return `${n} ${n === 1 ? one : many}` }

/** @param {number} ms */
export function duration(ms) {
  if (!Number.isFinite(ms)) return ''
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

/** @param {string | undefined} iso */
export function relativeTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
