// Single pull request review: compact column for small changes, full rail workbench otherwise.

import { decisionOf, reviewPayload } from '../annotations.js'
import { decisionBar } from '../components/decision.js'
import { createFileView } from '../components/diff-view.js'
import { receiptsButton, receiptsDrawer } from '../components/drawer.js'
import { findingCard, severityFilter } from '../components/findings.js'
import { createSpecDoc } from '../components/spec-doc.js'
import { normalizeSpec, prLabel, refRange, TIERS } from '../data.js'
import { createScope, h, icon, plural, relativeTime, replace } from '../dom.js'
import { inline } from '../markdown.js'

const TAB_LABEL = { overview: 'Overview', commits: 'Commits', spec: 'Spec', files: 'Files' }
const TIER_LABEL = { 'must-read': 'Must-read', redline: 'Redline', skip: 'Skip' }
const STATUS_LABEL = { added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed', copied: 'Copied' }

/**
 * @param {HTMLElement} root
 * @param {{ model: any, pr: any, store: import('../annotations.js').ReviewStore, bridge: import('../bridge.js').Bridge,
 *   router: any, scope: { add: (fn: () => void) => void }, initialMode?: 'unified' | 'split' }} ctx
 */
export function renderReview(root, ctx) {
  const { pr, store, bridge, model } = ctx
  const multi = model.prs.length > 1
  const full = pr.layout === 'full'
  const state = {
    tab: full ? pr.tabs[0] : 'files',
    mode: /** @type {'unified' | 'split'} */ (ctx.initialMode ?? 'unified'),
    query: '',
    tier: 'all',
    status: 'all',
    /** @type {string | null} */ commit: null,
    /** @type {string | null} */ chapter: null,
    severity: 'all',
    current: pr.files[0]?.path ?? null,
    findingIndex: -1,
    drawer: false,
  }

  /** @type {Map<string, ReturnType<typeof createFileView>>} */
  const views = new Map()
  const fileList = h('div', { class: 'files' })
  for (const file of pr.files) {
    const view = createFileView(file, {
      pr, store, bridge, scope: ctx.scope, mode: () => state.mode,
      findings: pr.findings.filter(f => f.file === file.path && f.line !== undefined),
      showTier: full && pr.showTiers,
      onFocus: path => { state.current = path; renderInventory() },
    })
    views.set(file.path, view)
    fileList.appendChild(view.el)
  }

  // ---------- header ----------
  const modeSwitch = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Diff layout' })
  function renderModeSwitch() {
    replace(modeSwitch, [['unified', 'Unified'], ['split', 'Split']].map(([value, label]) => h('button', {
      type: 'button', role: 'radio', class: 'seg', 'aria-checked': String(state.mode === value), title: `${label} (${value[0]})`,
      onclick: () => setMode(/** @type {'unified' | 'split'} */ (value)),
    }, label)))
  }
  renderModeSwitch()

  function header() {
    const range = refRange(pr)
    const blockers = pr.findings.filter(f => f.severity === 'blocker').length
    return h('header', { class: 'pr-head' },
      h('div', { class: 'pr-head-main' },
        h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' },
          multi ? h('a', {
            href: ctx.router.href({ view: 'root' }), class: 'crumb-link',
            onclick: (/** @type {MouseEvent} */ e) => { e.preventDefault(); ctx.router.go({ view: 'root' }) },
          }, icon('chevronLeft', 12), `${model.prs.length} pull requests`) : null,
          multi ? h('span', { class: 'crumb-sep' }, '/') : null,
          pr.repo ? h('span', { class: 'crumb' }, pr.repo) : null,
          h('span', { class: 'crumb crumb-strong' }, prLabel(pr))),
        h('h1', { class: 'pr-title' }, pr.title),
        h('div', { class: 'pr-meta' },
          range ? h('code', { class: 'ref' }, range) : null,
          pr.author ? h('span', null, pr.author) : null,
          h('span', { class: 'stat stat-lg' }, h('span', { class: 'add' }, `+${pr.totals.additions}`), h('span', { class: 'del' }, `−${pr.totals.deletions}`)),
          h('span', null, plural(pr.totals.files, 'file')),
          blockers ? h('span', { class: 'meta-sev' }, h('span', { class: 'sev-dot', dataset: { severity: 'blocker' } }), plural(blockers, 'blocker')) : null)),
      h('div', { class: 'pr-head-actions' },
        pr.receipts.length ? receiptsButton(pr.receipts, pr.gate, () => openDrawer()) : null,
        modeSwitch))
  }

  // ---------- compact-only summary strip ----------
  function compactIntro() {
    const parts = []
    if (pr.summary || pr.description) parts.push(h('p', { class: 'intro-summary' }, ...inline(pr.summary ?? firstParagraph(pr.description))))
    if (pr.findings.length) {
      parts.push(h('div', { class: 'strip' }, h('h2', { class: 'section-label' }, 'Findings', h('span', { class: 'count' }, String(pr.findings.length))),
        h('div', { class: 'strip-list' }, pr.findings.map(f => findingCard(f, { store, scope: ctx.scope, onJump: jumpToFinding })))))
    }
    return parts.length ? h('div', { class: 'intro' }, parts) : null
  }

  // ---------- rail (full) ----------
  const tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': 'Review sections' })
  // The search field is mounted once; re-renders only touch pills, list and footer so focus and caret survive typing.
  const pillsWrap = h('div', { class: 'inv-pills' })
  const listWrap = h('div', { class: 'inv-list' })
  const footWrap = h('div', { class: 'inv-foot' })
  const inventory = h('div', { class: 'inventory' })
  function renderTabs() {
    replace(tabsEl, pr.tabs.map(tab => h('button', {
      type: 'button', role: 'tab', class: 'tab', id: `tab-${tab}`, 'aria-selected': String(state.tab === tab), 'aria-controls': `panel-${tab}`,
      onclick: () => setTab(tab),
    }, h('span', null, tab === 'spec' && !pr.spec ? 'Description' : TAB_LABEL[tab]), h('span', { class: 'tab-count' }, tabCount(tab)))))
  }
  function tabCount(tab) {
    if (tab === 'files') return String(pr.files.length)
    if (tab === 'commits') return String(pr.commits.length)
    if (tab === 'spec') return store.draft.specAnnotations.length ? String(store.draft.specAnnotations.length) : ''
    return ''
  }

  const search = /** @type {HTMLInputElement} */ (h('input', {
    class: 'search-input', type: 'search', placeholder: 'Filter files', 'aria-label': 'Filter files',
    oninput: () => { state.query = search.value.trim().toLowerCase(); applyFilters() },
  }))

  function visibleFiles() {
    const commitFiles = state.commit ? new Set(pr.commits.find(c => c.hash === state.commit)?.files ?? []) : null
    const chapterFiles = state.chapter ? new Set(pr.chapters.find(c => c.id === state.chapter)?.files ?? []) : null
    return pr.files.filter(f =>
      (!state.query || f.path.toLowerCase().includes(state.query)) &&
      (state.tier === 'all' || f.tier === state.tier) &&
      (state.status === 'all' || f.status === state.status) &&
      (!commitFiles || commitFiles.has(f.path)) &&
      (!chapterFiles || chapterFiles.has(f.path)))
  }

  function renderInventory() {
    if (!full) return
    const visible = new Set(visibleFiles().map(f => f.path))
    const viewedCount = pr.files.filter(f => store.isViewed(f.path)).length
    const tiersPresent = TIERS.filter(t => pr.files.some(f => f.tier === t))
    const statuses = [...new Set(pr.files.map(f => f.status))]
    const pill = (group, value, label, count) => h('button', {
      type: 'button', class: 'pill', 'aria-pressed': String(state[group] === value),
      onclick: () => { state[group] = state[group] === value && value !== 'all' ? 'all' : value; applyFilters() },
    }, label, count !== undefined ? h('span', { class: 'pill-count' }, String(count)) : null)
    const item = file => {
      const [dir, name] = splitPath(file.path)
      const notes = store.draft.annotations.filter(a => a.file === file.path).length
      return h('li', null, h('button', {
        type: 'button', class: ['inv-item', state.current === file.path && 'is-current', store.isViewed(file.path) && 'is-viewed'],
        title: file.path, dataset: { path: file.path },
        onclick: () => focusFile(file.path),
      },
      h('span', { class: 'status-mark', dataset: { status: file.status } }, file.status[0].toUpperCase()),
      h('span', { class: 'inv-name' }, h('span', { class: 'inv-file' }, name), dir ? h('span', { class: 'inv-dir' }, dir.replace(/\/$/, '').split('/').slice(-2).join('/')) : null),
      notes ? h('span', { class: 'inv-notes' }, icon('comment', 12), String(notes)) : null,
      store.isViewed(file.path) ? h('span', { class: 'inv-check', 'aria-label': 'Viewed' }, icon('check', 12)) : h('span', { class: 'inv-stat' }, h('span', { class: 'add' }, `+${file.additions}`), ' ', h('span', { class: 'del' }, `−${file.deletions}`))))
    }
    const shown = pr.files.filter(f => visible.has(f.path))
    const groups = pr.showTiers
      ? tiersPresent.map(t => [t, shown.filter(f => f.tier === t)]).filter(([, list]) => list.length)
      : [[null, shown]]
    replace(pillsWrap,
      pr.showTiers && tiersPresent.length > 1 ? h('div', { class: 'pills' }, pill('tier', 'all', 'All'), tiersPresent.map(t => pill('tier', t, TIER_LABEL[t], pr.files.filter(f => f.tier === t).length))) : null,
      statuses.length > 1 ? h('div', { class: 'pills' }, statuses.map(s => pill('status', s, STATUS_LABEL[s] ?? s, pr.files.filter(f => f.status === s).length))) : null)
    replace(listWrap,
      groups.map(([tier, list]) => h('div', { class: 'inv-group' },
        tier ? h('div', { class: 'inv-group-label', dataset: { tier } }, TIER_LABEL[tier], h('span', null, String(list.length))) : null,
        h('ul', null, list.map(item)))),
      shown.length ? null : h('p', { class: 'inv-empty' }, 'No files match.'))
    replace(footWrap,
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(pr.files.length), 'aria-valuenow': String(viewedCount), 'aria-label': 'Files viewed' },
        h('span', { style: { width: `${pr.files.length ? (viewedCount / pr.files.length) * 100 : 0}%` } })),
      h('span', null, `${viewedCount} of ${pr.files.length} viewed`))
  }
  if (full) replace(inventory, h('div', { class: 'inv-tools' }, h('div', { class: 'search' }, icon('search', 14), search), pillsWrap), listWrap, footWrap)

  // ---------- files panel ----------
  const filesToolbar = h('div', { class: 'files-toolbar' })
  function renderFilesToolbar() {
    const chips = []
    if (state.chapter) {
      const i = pr.chapters.findIndex(c => c.id === state.chapter)
      const chapter = pr.chapters[i]
      chips.push(h('div', { class: 'tour' },
        h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Previous chapter', disabled: i <= 0, onclick: () => setChapter(pr.chapters[i - 1]?.id) }, icon('chevronLeft', 14)),
        h('span', { class: 'tour-step' }, `Chapter ${i + 1} of ${pr.chapters.length}`),
        h('span', { class: 'tour-title' }, chapter.title),
        h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Next chapter', disabled: i >= pr.chapters.length - 1, onclick: () => setChapter(pr.chapters[i + 1]?.id) }, icon('chevronRight', 14)),
        h('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: () => setChapter(null) }, 'Exit tour')))
    }
    if (state.commit) {
      const c = pr.commits.find(x => x.hash === state.commit)
      chips.push(h('div', { class: 'filter-chip' }, h('code', null, c?.shortHash ?? ''), h('span', null, c?.subject ?? ''),
        h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Clear commit filter', onclick: () => { state.commit = null; applyFilters() } }, icon('x', 12))))
    }
    replace(filesToolbar, chips)
    filesToolbar.hidden = !chips.length
  }

  function applyFilters() {
    const visible = new Set(visibleFiles().map(f => f.path))
    for (const [path, view] of views) view.el.hidden = !visible.has(path)
    renderInventory()
    renderFilesToolbar()
  }

  // ---------- overview panel ----------
  function overviewPanel() {
    const findingsList = h('div', { class: 'findings-list' })
    const findingsHead = h('div', { class: 'card-head' })
    let listScope = createScope()
    ctx.scope.add(() => listScope.dispose())
    const renderFindings = () => {
      listScope.dispose()
      listScope = createScope()
      replace(findingsHead, h('h2', { class: 'card-title' }, 'Findings'), severityFilter(pr.findings, state.severity, value => { state.severity = value; renderFindings() }))
      replace(findingsList, pr.findings.filter(f => state.severity === 'all' || f.severity === state.severity)
        .map(f => findingCard(f, { store, scope: listScope, onJump: jumpToFinding })))
    }
    if (pr.findings.length) renderFindings()
    const tiles = pr.showTiers ? h('div', { class: 'tiles' }, TIERS.map(t => {
      const list = pr.files.filter(f => f.tier === t)
      if (!list.length) return null
      const moved = list.filter(f => f.moved).length
      const add = list.reduce((n, f) => n + f.additions, 0)
      const del = list.reduce((n, f) => n + f.deletions, 0)
      return h('button', { class: 'tile', type: 'button', dataset: { tier: t }, onclick: () => { state.tier = t; applyFilters(); setTab('files') } },
        h('span', { class: 'tile-label' }, TIER_LABEL[t]),
        h('span', { class: 'tile-value' }, plural(list.length, 'file')),
        h('span', { class: 'tile-meta' }, h('span', { class: 'stat' }, h('span', { class: 'add' }, `+${add}`), h('span', { class: 'del' }, `−${del}`)), moved ? ` · ${moved} moved` : ''))
    })) : null
    const chapters = pr.chapters.length ? h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, 'Walkthrough'),
        h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => setChapter(pr.chapters[0].id) }, 'Start', icon('chevronRight', 12))),
      h('ol', { class: 'chapters' }, pr.chapters.map((c, i) => h('li', { class: 'chapter' },
        h('button', { class: 'chapter-btn', type: 'button', onclick: () => setChapter(c.id) },
          h('span', { class: 'chapter-n' }, String(i + 1)),
          h('span', { class: 'chapter-body' },
            h('span', { class: 'chapter-title' }, c.title),
            c.summary ? h('span', { class: 'chapter-summary' }, ...inline(c.summary)) : null,
            c.files.length ? h('span', { class: 'chapter-files' }, c.files.slice(0, 4).map(p => h('code', null, p.split('/').pop())), c.files.length > 4 ? h('span', null, `+${c.files.length - 4}`) : null) : null)))))) : null
    const findings = pr.findings.length ? h('section', { class: 'card' }, findingsHead, findingsList) : null
    return h('div', { class: 'overview' },
      pr.summary ? h('p', { class: 'overview-summary' }, ...inline(pr.summary)) : null,
      tiles,
      h('div', { class: ['ov-grid', chapters && findings && 'two'] }, chapters, findings))
  }

  function commitsPanel() {
    return h('div', { class: 'commits-wrap' }, h('ol', { class: 'commits' }, pr.commits.map(c => h('li', { class: 'commit' },
      h('span', { class: 'commit-dot', 'aria-hidden': 'true' }),
      h('div', { class: 'commit-main' },
        h('div', { class: 'commit-subject' }, ...inline(c.subject)),
        h('div', { class: 'commit-meta' }, h('code', null, c.shortHash), c.author ? h('span', null, c.author) : null, c.authoredAt ? h('time', { datetime: c.authoredAt }, relativeTime(c.authoredAt)) : null)),
      c.files.length ? h('button', {
        class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => { state.commit = c.hash; state.chapter = null; applyFilters(); setTab('files') },
      }, plural(c.files.length, 'file')) : null))))
  }

  function specPanel() {
    const spec = pr.spec ?? normalizeSpec({ markdown: pr.description, id: 'description' }, pr.title)
    if (!spec) return h('div')
    return h('div', { class: 'doc-wrap' }, createSpecDoc({ spec, store, scope: ctx.scope, showTitle: true }))
  }

  // ---------- assembly ----------
  /** @type {Record<string, HTMLElement>} */
  const panels = {}
  const mainScroll = h('div', { class: 'main-scroll', 'data-visel-scroll-root': '' })
  const layer = h('div', { class: 'layer' })
  const bar = decisionBar({
    store, scope: ctx.scope,
    counts: () => {
      const notes = store.draft.annotations.length + store.draft.specAnnotations.length
      const triaged = pr.findings.filter(f => { const d = decisionOf(store.draft, f.id); return d && d.status !== 'open' }).length
      const viewed = pr.files.filter(f => store.isViewed(f.path)).length
      return [plural(notes, 'comment'), ...(pr.findings.length ? [`${triaged}/${pr.findings.length} findings triaged`] : []), `${viewed}/${pr.files.length} viewed`]
    },
    onSubmit: async verdict => {
      const payload = reviewPayload({ pr, draft: store.draft, verdict })
      await bridge.submit(payload)
      store.markSubmitted({ verdict, at: new Date().toISOString(), count: payload.annotations.length + (payload.specAnnotations?.length ?? 0) })
      await store.flush()
    },
  })

  if (full) {
    for (const tab of pr.tabs) {
      const content = tab === 'overview' ? overviewPanel() : tab === 'commits' ? commitsPanel() : tab === 'spec' ? specPanel() : h('div', { class: 'files-panel' }, filesToolbar, fileList)
      panels[tab] = h('section', { class: 'panel', id: `panel-${tab}`, role: 'tabpanel', 'aria-labelledby': `tab-${tab}`, hidden: tab !== state.tab, dataset: { tab } }, content)
      mainScroll.appendChild(panels[tab])
    }
    renderTabs()
    replace(root, h('div', { class: 'app app-full' },
      header(),
      h('div', { class: 'frame' },
        h('nav', { class: 'rail', 'aria-label': 'Review navigation' }, tabsEl, inventory),
        h('main', { class: 'main' }, mainScroll, bar))),
    layer)
  } else {
    mainScroll.classList.add('compact-scroll')
    mainScroll.appendChild(h('div', { class: 'column' }, header(), compactIntro(), h('div', { class: 'files-panel' }, filesToolbar, fileList)))
    replace(root, h('div', { class: 'app app-compact' }, h('main', { class: 'main' }, mainScroll, bar)), layer)
  }
  applyFilters()

  // ---------- actions ----------
  function setTab(tab) {
    if (!full || !panels[tab]) return
    state.tab = tab
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== tab
    renderTabs()
    mainScroll.scrollTop = 0
  }

  function setMode(mode) {
    if (state.mode === mode) return
    state.mode = mode
    renderModeSwitch()
    for (const view of views.values()) view.render()
  }

  function setChapter(id) {
    state.chapter = id ?? null
    state.commit = null
    applyFilters()
    if (id) setTab('files')
    mainScroll.scrollTop = 0
  }

  function focusFile(path) {
    const view = views.get(path)
    if (!view) return
    if (view.el.hidden) { state.query = ''; search.value = ''; state.tier = 'all'; state.status = 'all'; state.commit = null; state.chapter = null; applyFilters() }
    setTab('files')
    state.current = path
    renderInventory()
    view.el.scrollIntoView({ block: 'start' })
    view.el.focus({ preventScroll: true })
  }

  function jumpToFinding(finding) {
    if (!finding.file) return
    const view = views.get(finding.file)
    if (!view) return
    focusFile(finding.file)
    if (finding.line !== undefined) view.revealLine(finding.endLine ?? finding.line, finding.side)
    state.findingIndex = pr.findings.indexOf(finding)
  }

  function openDrawer() {
    if (state.drawer) return
    state.drawer = true
    const close = () => { state.drawer = false; replace(layer) }
    replace(layer, receiptsDrawer({ receipts: pr.receipts, title: `${pr.repo ? pr.repo + ' ' : ''}${prLabel(pr)}`, onClose: close }))
  }

  function visibleViews() { return [...views.values()].filter(v => !v.el.hidden) }

  function currentIndex(list) {
    const top = mainScroll.getBoundingClientRect().top + 8
    const byScroll = list.findIndex(v => v.el.getBoundingClientRect().bottom > top + 48)
    const byState = list.findIndex(v => v.path === state.current)
    return byState >= 0 ? byState : Math.max(0, byScroll)
  }

  function stepFile(delta) {
    const list = visibleViews()
    if (!list.length) return
    if (full && state.tab !== 'files') { setTab('files'); focusFile(list[0].path); return }
    const i = currentIndex(list)
    const next = list[Math.min(list.length - 1, Math.max(0, i + delta))]
    focusFile(next.path)
  }

  function stepFinding(delta) {
    const located = pr.findings.filter(f => f.file && views.has(f.file))
    if (located.length) {
      const i = located.indexOf(pr.findings[state.findingIndex])
      const next = located[(i + delta + located.length) % located.length] ?? located[0]
      if (i < 0 && delta < 0) jumpToFinding(located[located.length - 1])
      else jumpToFinding(next)
      return
    }
    // No findings: step through hunks.
    if (full && state.tab !== 'files') setTab('files')
    const rows = visibleViews().flatMap(v => v.hunkRows())
    const top = mainScroll.getBoundingClientRect().top + 60
    const target = delta > 0
      ? rows.find(r => r.getBoundingClientRect().top > top + 4)
      : [...rows].reverse().find(r => r.getBoundingClientRect().top < top - 4)
    target?.scrollIntoView({ block: 'start' })
  }

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    const t = /** @type {HTMLElement} */ (e.target)
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
    if (e.key === 'Escape') {
      if (state.drawer) { e.preventDefault(); state.drawer = false; replace(layer); return }
      if (typing) t.blur()
      return
    }
    // The Checks drawer is modal: review shortcuts wait until it closes.
    if (typing || state.drawer) return
    switch (e.key) {
      case 'j': stepFile(1); break
      case 'k': stepFile(-1); break
      case 'n': stepFinding(1); break
      case 'p': stepFinding(-1); break
      case 'v': {
        if (full && state.tab !== 'files') return
        const list = visibleViews()
        const view = list[currentIndex(list)]
        if (view) store.toggleViewed(view.path)
        break
      }
      case 'u': setMode('unified'); break
      case 's': setMode('split'); break
      default: return
    }
    e.preventDefault()
  }
  document.addEventListener('keydown', onKey)
  ctx.scope.add(() => document.removeEventListener('keydown', onKey))
  ctx.scope.add(store.subscribe(change => {
    if (change.kind === 'viewed' || change.kind === 'annotation') renderInventory()
    if (change.kind === 'spec' && full) renderTabs()
  }))

  return { setTab, setMode, openDrawer, jumpToFinding, state }
}

/** @param {string} path */
function splitPath(path) {
  const i = path.lastIndexOf('/')
  return i < 0 ? ['', path] : [path.slice(0, i + 1), path.slice(i + 1)]
}

/** @param {string | undefined} markdown */
function firstParagraph(markdown) {
  return (markdown ?? '').split(/\n\s*\n/).map(p => p.trim()).find(p => p && !p.startsWith('#')) ?? ''
}

