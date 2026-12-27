// Bootstrap: read templateData, pick the layout, route between hub and single review.

import { createReviewStore } from './annotations.js'
import { createBridge } from './bridge.js'
import { normalize, prLabel } from './data.js'
import { createScope, h, replace } from './dom.js'
import { createRouter, packRoot } from './router.js'
import { renderHub } from './views/hub.js'
import { renderReview } from './views/review.js'
import { renderSpecReview } from './views/spec-review.js'

const DEFAULT_CHROME = {
  border: 'none',
  light: {
    surface: '#f4f5f7',
    sidebar: '#ffffff',
    ink: '#161a21',
    accent: '#2d6ae8',
    onScroll: {
      threshold: 8,
      surface: 'rgba(244, 245, 247, 0.88)',
      backdropBlur: 12,
      border: 'hairline',
      borderColor: 'rgba(17, 24, 39, 0.07)',
    },
  },
  dark: {
    surface: '#0d0f12',
    sidebar: '#15181e',
    ink: '#e6e8ec',
    accent: '#6e9dff',
    onScroll: {
      threshold: 8,
      surface: 'rgba(13, 15, 18, 0.88)',
      backdropBlur: 12,
      border: 'hairline',
      borderColor: 'rgba(255, 255, 255, 0.06)',
    },
  },
  solo: { height: 42 },
  dock: { height: 56 },
}

const FULL_CHROME = {
  border: 'none',
  light: {
    surface: '#ffffff',
    sidebar: '#ffffff',
    ink: '#161a21',
    accent: '#2d6ae8',
    onScroll: {
      threshold: 8,
      surface: 'rgba(255, 255, 255, 0.88)',
      backdropBlur: 12,
      border: 'hairline',
      borderColor: 'rgba(17, 24, 39, 0.07)',
    },
  },
  dark: {
    surface: '#15181e',
    sidebar: '#15181e',
    ink: '#e6e8ec',
    accent: '#6e9dff',
    onScroll: {
      threshold: 8,
      surface: 'rgba(21, 24, 30, 0.88)',
      backdropBlur: 12,
      border: 'hairline',
      borderColor: 'rgba(255, 255, 255, 0.06)',
    },
  },
  solo: { height: 42 },
  dock: { height: 56 },
}

/** @param {any} a @param {any} b @returns {boolean} */
function deepEqual(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(k => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
}

/**
 * @param {{ root?: HTMLElement | null, win?: any, base?: string }} [options]
 */
export async function start({ root = document.getElementById('app'), win = window, base = packRoot(import.meta.url) } = {}) {
  if (!root) throw new Error('Missing #app root')
  const bridge = createBridge(win)
  const readyState = await bridge.ready()
  const ownsDefaultChrome = readyState?.chrome !== undefined && deepEqual(readyState.chrome, DEFAULT_CHROME)
  const model = normalize(bridge.templateData)
  await bridge.capabilities()
  const router = createRouter(base, win)
  /** @type {Map<string, import('./annotations.js').ReviewStore>} */
  const stores = new Map()
  if (model.mode === 'spec') stores.set('spec', await createReviewStore({ bridge, scope: 'spec:' + (model.spec?.id ?? 'spec') }))
  else await Promise.all(model.prs.map(async pr => stores.set(pr.id, await createReviewStore({ bridge, scope: 'pr:' + pr.id }))))

  let scope = createScope()
  /** @type {any} */
  let current = null
  /** @type {'default' | 'full'} */
  let activeChrome = 'default'
  /** @param {'default' | 'full'} next */
  function syncChrome(next) {
    if (!ownsDefaultChrome || next === activeChrome) return
    activeChrome = next
    bridge.setChrome(next === 'full' ? FULL_CHROME : null)
  }

  function render(route) {
    scope.dispose()
    scope = createScope()
    current = null
    root.dataset.view = ''
    if (model.mode === 'spec') {
      syncChrome('default')
      root.dataset.view = 'spec'
      document.title = model.spec?.title ?? 'Spec review'
      renderSpecReview(root, { model, store: /** @type {any} */ (stores.get('spec')), bridge, scope })
      return
    }
    if (!model.prs.length) {
      syncChrome('default')
      replace(root, h('div', { class: 'app app-compact' }, h('main', { class: 'main' }, h('div', { class: 'main-scroll', 'data-visel-scroll-root': '' },
        h('div', { class: 'column' }, h('p', { class: 'empty-state' }, 'No pull request data.'))))))
      return
    }
    // A single PR never shows the hub, whatever the route says.
    const pr = model.mode === 'review' ? model.prs[0] : route.view === 'pr' ? model.prs.find(p => p.id === route.id) : null
    if (!pr) {
      syncChrome('default')
      root.dataset.view = 'hub'
      document.title = model.title ?? `${model.prs.length} pull requests`
      renderHub(root, { model, stores, router, scope })
      return
    }
    syncChrome(pr.layout === 'full' ? 'full' : 'default')
    root.dataset.view = pr.layout
    document.title = `${prLabel(pr)} ${pr.title}`
    current = renderReview(root, {
      model, pr, store: /** @type {any} */ (stores.get(pr.id)), bridge, router, scope, initialMode: pr.diffMode,
    })
    root.querySelector('.main-scroll')?.scrollTo?.(0, 0)
  }

  router.onChange(render)
  render(router.current())
  root.dataset.ready = 'true'
  bridge.log('code_review.opened', { mode: model.mode, prs: model.prs.length })
  return { model, router, bridge, stores, get review() { return current } }
}
