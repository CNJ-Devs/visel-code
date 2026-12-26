// Bootstrap: read templateData, pick the layout, route between hub and single review.

import { createReviewStore } from './annotations.js'
import { createBridge } from './bridge.js'
import { normalize, prLabel } from './data.js'
import { h, replace } from './dom.js'
import { createRouter, packRoot } from './router.js'
import { renderHub } from './views/hub.js'
import { renderReview } from './views/review.js'
import { renderSpecReview } from './views/spec-review.js'

function createScope() {
  /** @type {(() => void)[]} */
  const fns = []
  return {
    /** @param {() => void} fn */
    add(fn) { fns.push(fn) },
    dispose() { for (const fn of fns.splice(0)) { try { fn() } catch { /* ignore */ } } },
  }
}

/**
 * @param {{ root?: HTMLElement | null, win?: any, base?: string }} [options]
 */
export async function start({ root = document.getElementById('app'), win = window, base = packRoot(import.meta.url) } = {}) {
  if (!root) throw new Error('Missing #app root')
  const bridge = createBridge(win)
  await bridge.ready()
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

  function render(route) {
    scope.dispose()
    scope = createScope()
    current = null
    root.dataset.view = ''
    if (model.mode === 'spec') {
      root.dataset.view = 'spec'
      document.title = model.spec?.title ?? 'Spec review'
      renderSpecReview(root, { model, store: /** @type {any} */ (stores.get('spec')), bridge, scope })
      return
    }
    if (!model.prs.length) {
      replace(root, h('div', { class: 'app app-compact' }, h('main', { class: 'main' }, h('div', { class: 'main-scroll' },
        h('div', { class: 'column' }, h('p', { class: 'empty-state' }, 'No pull request data.'))))))
      return
    }
    const pr = route.view === 'pr' ? model.prs.find(p => p.id === route.id) : model.mode === 'review' ? model.prs[0] : null
    if (!pr) {
      root.dataset.view = 'hub'
      document.title = model.title ?? `${model.prs.length} pull requests`
      renderHub(root, { model, stores, router, scope })
      return
    }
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
