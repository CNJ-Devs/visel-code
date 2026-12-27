// Batch hub: shown only when templateData carries more than one pull request.

import { gateIcon, receiptSummary } from '../components/drawer.js'
import { prLabel, refRange } from '../data.js'
import { h, plural, replace } from '../dom.js'

const GATE_LABEL = { pass: 'Passed', fail: 'Failed', warn: 'Warning' }
const VERDICT_LABEL = { approve: 'Approved', request_changes: 'Changes requested', comment: 'Commented' }

/**
 * @param {HTMLElement} root
 * @param {{ model: any, stores: Map<string, import('../annotations.js').ReviewStore>, router: any, scope: { add: (fn: () => void) => void } }} ctx
 */
export function renderHub(root, { model, stores, router }) {
  const prs = model.prs
  const totals = prs.reduce((t, p) => ({ files: t.files + p.totals.files, additions: t.additions + p.totals.additions, deletions: t.deletions + p.totals.deletions }), { files: 0, additions: 0, deletions: 0 })
  const maxChurn = Math.max(1, ...prs.map(p => p.totals.additions + p.totals.deletions))
  const failing = prs.filter(p => p.gate === 'fail').length
  const repos = new Set(prs.map(p => p.repo).filter(Boolean))
  const showRepo = repos.size > 1

  const row = pr => {
    const store = stores.get(pr.id)
    const draft = store?.draft
    const viewed = draft ? pr.files.filter(f => draft.viewed.includes(f.path)).length : 0
    const counts = { blocker: 0, high: 0, medium: 0, nit: 0 }
    for (const f of pr.findings) counts[f.severity]++
    const churn = pr.totals.additions + pr.totals.deletions
    const width = Math.max(4, Math.round((churn / maxChurn) * 100))
    const addShare = churn ? (pr.totals.additions / churn) * 100 : 0
    const s = receiptSummary(pr.receipts)
    const range = refRange(pr)
    return h('a', {
      class: 'hub-row', role: 'row', href: router.href({ view: 'pr', id: pr.id }), dataset: { pr: pr.id },
      onclick: (/** @type {MouseEvent} */ e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); router.go({ view: 'pr', id: pr.id }) },
    },
    h('div', { class: 'hub-cell hub-pr', role: 'cell' },
      h('div', { class: 'hub-title' }, h('span', { class: 'hub-num' }, prLabel(pr)), h('span', { class: 'hub-name' }, pr.title)),
      h('div', { class: 'hub-sub' },
        showRepo && pr.repo ? h('span', null, pr.repo) : null,
        range ? h('code', null, range) : null,
        pr.author ? h('span', null, pr.author) : null)),
    h('div', { class: 'hub-cell hub-changes', role: 'cell' },
      h('div', { class: 'blast', title: `${churn} changed lines` },
        h('span', { class: 'blast-bar', style: { width: `${width}%` } },
          h('span', { class: 'blast-add', style: { width: `${addShare}%` } }), h('span', { class: 'blast-del' }))),
      h('div', { class: 'hub-sub' }, h('span', { class: 'stat' }, h('span', { class: 'add' }, `+${pr.totals.additions}`), h('span', { class: 'del' }, `−${pr.totals.deletions}`)), h('span', null, plural(pr.totals.files, 'file')))),
    h('div', { class: 'hub-cell', role: 'cell' },
      pr.gate ? h('span', { class: 'gate-badge', dataset: { gate: pr.gate } }, h('span', { class: 'gate-dot', dataset: { gate: pr.gate } }, gateIcon(pr.gate)),
        pr.gate === 'fail' && s.failed ? `${s.failed} of ${s.total} failed` : `${GATE_LABEL[pr.gate]}${s.total ? ` · ${s.total}` : ''}`) : h('span', { class: 'muted' }, 'No checks')),
    h('div', { class: 'hub-cell hub-findings', role: 'cell' },
      pr.findings.length
        ? Object.entries(counts).filter(([, n]) => n).map(([sev, n]) => h('span', { class: 'sev-count', title: `${n} ${sev}` }, h('span', { class: 'sev-dot', dataset: { severity: sev } }), String(n)))
        : h('span', { class: 'muted' }, 'None')),
    h('div', { class: 'hub-cell hub-progress', role: 'cell' },
      draft?.submitted
        ? h('span', { class: 'verdict', dataset: { verdict: draft.submitted.verdict } }, VERDICT_LABEL[draft.submitted.verdict] ?? draft.submitted.verdict)
        : h('div', { class: 'hub-progress-inner' },
          h('div', { class: 'progress' }, h('span', { style: { width: `${pr.files.length ? (viewed / pr.files.length) * 100 : 0}%` } })),
          h('span', { class: 'hub-sub' }, `${viewed}/${pr.files.length} viewed`))))
  }

  replace(root, h('div', { class: 'app app-hub' }, h('main', { class: 'main' }, h('div', { class: 'main-scroll', 'data-visel-scroll-root': '' }, h('div', { class: 'hub' },
    h('header', { class: 'hub-head' },
      model.repo ? h('div', { class: 'crumbs' }, h('span', { class: 'crumb' }, model.repo)) : null,
      h('h1', { class: 'hub-h1' }, model.title ?? `${prs.length} pull requests`),
      h('div', { class: 'pr-meta' },
        h('span', { class: 'stat stat-lg' }, h('span', { class: 'add' }, `+${totals.additions}`), h('span', { class: 'del' }, `−${totals.deletions}`)),
        h('span', null, plural(totals.files, 'file')),
        model.title ? h('span', null, plural(prs.length, 'pull request')) : null,
        failing ? h('span', { class: 'meta-sev' }, h('span', { class: 'gate-dot', dataset: { gate: 'fail' } }, gateIcon('fail')), `${failing} failing`) : null)),
    h('div', { class: 'hub-table', role: 'table', 'aria-label': 'Pull requests' },
      h('div', { class: 'hub-row hub-row-head', role: 'row' },
        ['Pull request', 'Changes', 'Checks', 'Findings', 'Review'].map(label => h('div', { class: 'hub-cell', role: 'columnheader' }, label))),
      h('div', { class: 'hub-body', role: 'rowgroup' }, prs.map(row))))))))
}
