// Slide-over drawer listing verification receipts with raw command output.

import { duration, h, icon } from '../dom.js'

const STATUS_LABEL = { pass: 'Passed', fail: 'Failed', warn: 'Warning', skip: 'Skipped' }

/** @param {import('../data.js').Receipt[]} receipts */
export function receiptSummary(receipts) {
  const failed = receipts.filter(r => r.status === 'fail').length
  const warned = receipts.filter(r => r.status === 'warn').length
  const passed = receipts.filter(r => r.status === 'pass').length
  return { failed, warned, passed, total: receipts.length }
}

/** @param {string | null} gate */
export function gateIcon(gate) {
  if (gate === 'pass') return icon('check', 12)
  if (gate === 'fail') return icon('x', 12)
  return icon('warn', 12)
}

/** Header button that opens the drawer. */
export function receiptsButton(receipts, gate, onOpen) {
  const s = receiptSummary(receipts)
  const label = s.failed ? `${s.failed} of ${s.total} checks failed` : s.passed < s.total ? `${s.passed}/${s.total} checks passed` : `${s.total} ${s.total === 1 ? 'check' : 'checks'} passed`
  return h('button', { class: 'btn btn-quiet checks-btn', type: 'button', dataset: { gate: gate ?? 'none' }, onclick: onOpen, 'aria-haspopup': 'dialog' },
    h('span', { class: 'gate-dot', dataset: { gate: gate ?? 'none' } }, gateIcon(gate)), label)
}

/**
 * @param {{ receipts: import('../data.js').Receipt[], title: string, onClose: () => void }} options
 */
export function receiptsDrawer({ receipts, title, onClose }) {
  const s = receiptSummary(receipts)
  const close = h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Close checks', onclick: onClose }, icon('x', 14))
  const panel = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Checks', tabindex: '-1' },
    h('header', { class: 'drawer-head' },
      h('div', null,
        h('h2', { class: 'drawer-title' }, 'Checks'),
        h('p', { class: 'drawer-sub' }, title, ' · ', `${s.passed} passed`, s.failed ? ` · ${s.failed} failed` : '', s.warned ? ` · ${s.warned} warning${s.warned === 1 ? '' : 's'}` : '')),
      close),
    h('ol', { class: 'receipts' }, receipts.map(r => {
      const open = r.status === 'fail' || r.status === 'warn'
      return h('li', { class: 'receipt', dataset: { status: r.status } },
        h('details', { open },
          h('summary', null,
            h('span', { class: 'gate-dot', dataset: { gate: r.status } }, gateIcon(r.status === 'skip' ? 'warn' : r.status)),
            h('span', { class: 'receipt-name' }, r.name),
            h('span', { class: 'receipt-status' }, STATUS_LABEL[r.status]),
            r.durationMs !== undefined ? h('span', { class: 'receipt-time' }, duration(r.durationMs)) : null),
          r.command ? h('code', { class: 'receipt-cmd' }, '$ ', r.command) : null,
          r.output ? h('pre', { class: 'receipt-out' }, r.output) : h('p', { class: 'receipt-empty' }, 'No output recorded.')))
    })))
  const scrim = h('div', { class: 'scrim', onclick: onClose })
  const root = h('div', { class: 'drawer-layer' }, scrim, panel)
  queueMicrotask(() => { root.classList.add('is-open'); panel.focus() })
  return root
}
