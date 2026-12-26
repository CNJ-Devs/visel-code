// Sticky decision bar: summary + verdict buttons -> window.visel submit.

import { h, plural, replace } from '../dom.js'

const VERDICT_LABEL = { approve: 'Approved', request_changes: 'Changes requested', comment: 'Commented' }

/**
 * @param {{ store: import('../annotations.js').ReviewStore, scope: { add: (fn: () => void) => void },
 *   counts: () => string[], onSubmit: (verdict: string) => Promise<void>, placeholder?: string }} ctx
 */
export function decisionBar(ctx) {
  const { store } = ctx
  const summary = /** @type {HTMLTextAreaElement} */ (h('textarea', {
    class: 'decision-summary', rows: 1, placeholder: ctx.placeholder ?? 'Review summary (optional)', 'aria-label': 'Review summary',
  }))
  summary.value = store.draft.summary
  const grow = () => { summary.style.height = 'auto'; summary.style.height = Math.min(summary.scrollHeight, 160) + 'px' }
  summary.addEventListener('input', () => { store.setSummary(summary.value); grow() })
  const meta = h('div', { class: 'decision-meta', 'aria-live': 'polite' })
  /** @type {HTMLButtonElement[]} */
  const buttons = []
  const button = (verdict, label, cls) => {
    const b = /** @type {HTMLButtonElement} */ (h('button', { class: ['btn', cls], type: 'button', dataset: { verdict }, onclick: () => submit(verdict) }, label))
    buttons.push(b)
    return b
  }
  let error = ''
  let busy = false

  async function submit(verdict) {
    if (busy) return
    busy = true
    error = ''
    for (const b of buttons) b.disabled = true
    renderMeta('Submitting…')
    try {
      await ctx.onSubmit(verdict)
    } catch (e) {
      error = e && typeof e === 'object' && 'message' in e ? String(e.message) : 'Submit failed'
    } finally {
      busy = false
      for (const b of buttons) b.disabled = false
      renderMeta()
    }
  }

  function renderMeta(status = '') {
    const parts = ctx.counts()
    const submitted = store.draft.submitted
    replace(meta,
      submitted && !status ? h('span', { class: 'decision-done', dataset: { verdict: submitted.verdict } },
        `${VERDICT_LABEL[submitted.verdict] ?? submitted.verdict} · ${plural(submitted.count, 'comment')} sent`) : null,
      status ? h('span', { class: 'decision-status' }, status) : null,
      error ? h('span', { class: 'decision-error', role: 'alert' }, error) : null,
      h('span', { class: 'decision-counts' }, parts.join(' · ')))
  }

  const el = h('div', { class: 'decision' },
    h('div', { class: 'decision-inner' },
      summary,
      h('div', { class: 'decision-row' },
        meta,
        h('div', { class: 'decision-actions' },
          button('comment', 'Comment', 'btn-quiet'),
          button('request_changes', 'Request changes', 'btn-danger'),
          button('approve', 'Approve', 'btn-primary')))))
  renderMeta()
  ctx.scope.add(store.subscribe(() => renderMeta()))
  queueMicrotask(grow)
  return el
}
