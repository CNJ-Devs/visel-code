// Finding card shared by the Overview list, the compact strip, and inline diff rows.

import { h, icon, replace } from '../dom.js'
import { decisionOf } from '../annotations.js'
import { inline } from '../markdown.js'

export const SEVERITY_LABEL = { blocker: 'Blocker', high: 'High', medium: 'Medium', nit: 'Nit' }

/**
 * @param {import('../data.js').Finding} finding
 * @param {{ store: import('../annotations.js').ReviewStore, onJump?: (f: any) => void, inline?: boolean, scope?: { add: (fn: () => void) => void } }} ctx
 */
export function findingCard(finding, ctx) {
  const location = finding.file ? `${finding.file}${finding.line ? `:${finding.line}${finding.endLine && finding.endLine !== finding.line ? `–${finding.endLine}` : ''}` : ''}` : ''
  let noteOpen = false
  const root = h('article', { class: 'finding', dataset: { finding: finding.id, severity: finding.severity } })

  function render() {
    const d = decisionOf(ctx.store.draft, finding.id)
    const st = d?.status ?? 'open'
    root.className = ['finding', ctx.inline && 'finding-inline', st !== 'open' && `is-${st}`].filter(Boolean).join(' ')
    const decide = (/** @type {'accepted' | 'dismissed'} */ next) => () => ctx.store.decide(finding.id, st === next ? 'open' : next)
    const saveNote = () => {
      if (!noteOpen) return
      noteOpen = false
      const text = noteInput.value.trim()
      if (text === (d?.note ?? '')) render()
      else ctx.store.decide(finding.id, st, text)
    }
    const noteInput = /** @type {HTMLInputElement} */ (h('input', {
      class: 'finding-note-input', type: 'text', placeholder: 'Note for the author', value: d?.note ?? '', 'aria-label': 'Finding note',
      onkeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === 'Enter') { e.preventDefault(); saveNote() }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); noteOpen = false; render() }
      },
      onblur: saveNote,
    }))
    replace(root,
      h('div', { class: 'finding-head' },
        h('span', { class: 'sev', dataset: { severity: finding.severity } }, SEVERITY_LABEL[finding.severity]),
        h('h4', { class: 'finding-title' }, ...inline(finding.title)),
        st !== 'open' ? h('span', { class: 'finding-state' }, st === 'accepted' ? 'Accepted' : 'Dismissed') : null),
      finding.body ? h('p', { class: 'finding-body' }, ...inline(finding.body)) : null,
      d?.note && !noteOpen ? h('p', { class: 'finding-note' }, h('span', { class: 'finding-note-label' }, 'Note'), d.note) : null,
      noteOpen ? h('div', { class: 'finding-note-edit' }, noteInput,
        h('button', { class: 'btn btn-primary btn-xs', type: 'button', onmousedown: (/** @type {Event} */ e) => e.preventDefault(), onclick: saveNote }, 'Save')) : null,
      h('div', { class: 'finding-foot' },
        location && !ctx.inline && ctx.onJump
          ? h('button', { class: 'loc', type: 'button', onclick: () => ctx.onJump?.(finding), title: 'Show in diff' }, location)
          : location && !ctx.inline ? h('span', { class: 'loc' }, location) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: ['btn btn-xs', st === 'accepted' ? 'btn-on' : 'btn-ghost'], type: 'button', 'aria-pressed': String(st === 'accepted'), onclick: decide('accepted') }, icon('check', 12), 'Accept'),
        h('button', { class: ['btn btn-xs', st === 'dismissed' ? 'btn-on' : 'btn-ghost'], type: 'button', 'aria-pressed': String(st === 'dismissed'), onclick: decide('dismissed') }, 'Dismiss'),
        h('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: () => { noteOpen = true; render() } }, d?.note ? 'Edit note' : 'Note')))
    if (noteOpen) noteInput.focus()
  }
  render()
  const off = ctx.store.subscribe(change => { if (change.kind === 'finding' && change.findingId === finding.id) render() })
  ctx.scope?.add(off)
  return root
}

/**
 * Severity filter chips.
 * @param {import('../data.js').Finding[]} findings
 * @param {string} active 'all' | severity
 * @param {(value: string) => void} onChange
 */
export function severityFilter(findings, active, onChange) {
  const counts = Object.fromEntries(Object.keys(SEVERITY_LABEL).map(s => [s, findings.filter(f => f.severity === s).length]))
  const options = [['all', 'All', findings.length], ...Object.entries(SEVERITY_LABEL).filter(([s]) => counts[s]).map(([s, label]) => [s, label, counts[s]])]
  return h('div', { class: 'chips', role: 'tablist', 'aria-label': 'Severity' },
    options.map(([value, label, count]) => h('button', {
      type: 'button', role: 'tab', class: 'chip', 'aria-selected': String(active === value), dataset: { severity: String(value) },
      onclick: () => onChange(String(value)),
    }, value !== 'all' ? h('span', { class: 'sev-dot', dataset: { severity: String(value) } }) : null, label, h('span', { class: 'chip-count' }, String(count)))))
}
