// Standalone plan / spec review (`mode: "spec"`).

import { specPayload } from '../annotations.js'
import { decisionBar } from '../components/decision.js'
import { receiptsButton, receiptsDrawer } from '../components/drawer.js'
import { createSpecDoc } from '../components/spec-doc.js'
import { gateOf } from '../data.js'
import { h, plural, replace } from '../dom.js'

/**
 * @param {HTMLElement} root
 * @param {{ model: any, store: import('../annotations.js').ReviewStore, bridge: import('../bridge.js').Bridge, scope: { add: (fn: () => void) => void } }} ctx
 */
export function renderSpecReview(root, { model, store, bridge, scope }) {
  const spec = model.spec
  const layer = h('div', { class: 'layer' })
  if (!spec) {
    replace(root, h('div', { class: 'app app-compact' }, h('main', { class: 'main' }, h('div', { class: 'main-scroll', 'data-visel-scroll-root': '' },
      h('div', { class: 'column' }, h('p', { class: 'empty-state' }, 'No spec content in review data.'))))))
    return
  }
  const sectionCount = Object.values(spec.variants)[0]?.sections?.length ?? 0
  const gate = gateOf(model.receipts)
  let drawerOpen = false
  const closeDrawer = () => { drawerOpen = false; replace(layer) }
  const title = h('h1', { class: 'pr-title' }, spec.title)
  const head = h('header', { class: 'pr-head' },
    h('div', { class: 'pr-head-main' },
      h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, model.repo ? h('span', { class: 'crumb' }, model.repo) : null, h('span', { class: 'crumb crumb-strong' }, 'Spec')),
      title,
      h('div', { class: 'pr-meta' }, h('span', null, plural(sectionCount, 'section')))),
    model.receipts.length ? h('div', { class: 'pr-head-actions' }, receiptsButton(model.receipts, gate, () => {
      if (drawerOpen) return
      drawerOpen = true
      replace(layer, receiptsDrawer({ receipts: model.receipts, title: spec.title, onClose: closeDrawer }))
    })) : null)
  const bar = decisionBar({
    store, scope,
    counts: () => [plural(store.draft.specAnnotations.length, 'comment')],
    onSubmit: async verdict => {
      const payload = specPayload({ spec, draft: store.draft, verdict })
      await bridge.submit(payload)
      store.markSubmitted({ verdict, at: new Date().toISOString(), count: payload.annotations.length })
      await store.flush()
    },
  })
  replace(root, h('div', { class: 'app app-compact app-spec' }, h('main', { class: 'main' },
    h('div', { class: 'main-scroll compact-scroll', 'data-visel-scroll-root': '' }, h('div', { class: 'column column-doc' }, head, h('div', { class: 'doc-wrap' }, createSpecDoc({ spec, store, scope, onVariant: variant => { title.textContent = variant.title ?? spec.title } })))),
    bar)), layer)
  /** @param {KeyboardEvent} e */
  const onKey = e => { if (e.key === 'Escape' && drawerOpen) { e.preventDefault(); closeDrawer() } }
  document.addEventListener('keydown', onKey)
  scope.add(() => document.removeEventListener('keydown', onKey))
}
