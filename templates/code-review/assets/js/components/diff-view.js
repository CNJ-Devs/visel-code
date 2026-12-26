// One changed file: sticky header + unified/split diff with line-range annotations,
// inline findings, lazy patch loading (visel-git) and context expansion (visel-git / visel-fs).

import { annotationCard, composer } from '../annotations.js'
import { gaps, insertContext, parsePatch, splitRows, toLines } from '../diff.js'
import { createScope, h, icon, replace } from '../dom.js'
import { highlight, languageOf } from '../highlight.js'
import { findingCard } from './findings.js'

const STATUS_MARK = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C' }
const TIER_LABEL = { 'must-read': 'Must-read', redline: 'Redline', skip: 'Skip' }
const EXPAND_STEP = 20

/**
 * @typedef {import('../diff.js').DiffLine} DiffLine
 * @typedef {{ side: 'old' | 'new', start: number, end: number, anchor: number }} Selection
 */

/** Key used to anchor inline rows: side + line number. @param {DiffLine} line */
export function lineKey(line) {
  return line.type === 'del' ? { side: /** @type {'old'} */ ('old'), no: /** @type {number} */ (line.oldNo) } : { side: /** @type {'new'} */ ('new'), no: /** @type {number} */ (line.newNo) }
}

/** Common prefix/suffix intraline range for a replaced pair. @returns {[number, number] | null} */
export function changedRange(a, b) {
  if (a === b) return null
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  return [p, a.length - s]
}

/**
 * Render syntax tokens with an optional emphasized [from, to) character range.
 * @param {[string, string][]} tokens @param {[number, number] | null} range
 */
function renderTokens(tokens, range) {
  const out = []
  let pos = 0
  for (const [cls, text] of tokens) {
    const end = pos + text.length
    const cuts = [pos, end]
    if (range) for (const c of range) if (c > pos && c < end) cuts.push(c)
    cuts.sort((x, y) => x - y)
    for (let i = 0; i < cuts.length - 1; i++) {
      const piece = text.slice(cuts[i] - pos, cuts[i + 1] - pos)
      if (!piece) continue
      const emphasized = range && cuts[i] >= range[0] && cuts[i + 1] <= range[1] && range[1] > range[0]
      const node = cls ? h('span', { class: cls }, piece) : piece
      out.push(emphasized ? h('mark', { class: 'word' }, node) : node)
    }
    pos = end
  }
  return out
}

/** @param {string} path */
function splitPath(path) {
  const i = path.lastIndexOf('/')
  return i < 0 ? ['', path] : [path.slice(0, i + 1), path.slice(i + 1)]
}

/**
 * @param {import('../data.js').FileModel} file
 * @param {{
 *   pr: any, store: import('../annotations.js').ReviewStore, bridge: import('../bridge.js').Bridge,
 *   scope: { add: (fn: () => void) => void }, mode: () => 'unified' | 'split', findings: import('../data.js').Finding[],
 *   showTier: boolean, onFocus?: (path: string) => void,
 * }} ctx
 */
export function createFileView(file, ctx) {
  const lang = languageOf(file.path, file.language)
  let hunks = parsePatch(file.patch)
  /** @type {'idle' | 'loading' | 'error' | 'ready'} */
  let patchState = file.patch ? 'ready' : 'idle'
  let patchError = ''
  /** @type {Selection | null} */
  let selection = null
  /** @type {{ side: 'old' | 'new', start: number, end: number, editId?: string } | null} */
  let composing = null
  let eof = false
  /** @type {boolean | null} */
  let userCollapsed = null
  /** Gaps are keyed by the hunk they precede (`null` = after the last hunk); hunk objects survive merges. */
  /** @type {Set<import('../diff.js').Hunk | null>} */
  const loadingGaps = new Set()
  /** @type {Set<import('../diff.js').Hunk | null>} */
  const unavailableGaps = new Set()
  /** Expansions run one at a time so a merge never invalidates an in-flight gap. */
  let expansions = Promise.resolve()
  /** Teardown for subscriptions created by the current body render (inline finding cards). */
  let renderScope = createScope()
  ctx.scope.add(() => renderScope.dispose())
  const headRef = ctx.pr.head || ctx.pr.headRef || ''
  const baseRef = ctx.pr.base || ctx.pr.baseRef || ''

  const canLazy = () => !file.binary && ctx.bridge.can('visel-git', 'git.diff')
  // Added files show every line already; deleted files have no new side to read.
  const canExpand = () => file.status !== 'deleted' && file.status !== 'added' && !file.binary &&
    ((ctx.bridge.can('visel-git', 'git.show') && Boolean(headRef)) || ctx.bridge.can('visel-fs', 'fs.read'))
  const collapsed = () => userCollapsed ?? (ctx.store.isViewed(file.path) || file.tier === 'skip')

  const body = h('div', { class: 'file-body' })
  const head = h('header', { class: 'file-head' })
  const el = h('section', { class: 'file', id: fileAnchor(file.path), dataset: { path: file.path, status: file.status, tier: file.tier }, tabindex: '-1' }, head, body)
  el.addEventListener('focusin', () => ctx.onFocus?.(file.path))
  el.addEventListener('pointerdown', () => ctx.onFocus?.(file.path))

  function renderHead() {
    const [dir, name] = splitPath(file.path)
    const notes = ctx.store.draft.annotations.filter(a => a.file === file.path).length
    const viewed = ctx.store.isViewed(file.path)
    const isCollapsed = collapsed()
    replace(head,
      h('button', {
        class: 'file-toggle', type: 'button', 'aria-expanded': String(!isCollapsed), 'aria-label': isCollapsed ? 'Expand file' : 'Collapse file',
        onclick: () => { userCollapsed = !isCollapsed; render() },
      }, icon(isCollapsed ? 'chevronRight' : 'chevronDown', 14)),
      h('span', { class: 'status-mark', dataset: { status: file.status }, title: file.status }, STATUS_MARK[file.status] ?? 'M'),
      h('span', { class: 'file-path', title: file.path },
        file.oldPath && file.oldPath !== file.path ? h('span', { class: 'old-path' }, file.oldPath, ' → ') : null,
        h('span', { class: 'dir' }, dir), h('span', { class: 'name' }, name)),
      file.moved ? h('span', { class: 'badge', title: 'Moved without content changes' }, icon('moved', 12), 'Moved') : null,
      ctx.showTier ? h('span', { class: 'tier', dataset: { tier: file.tier } }, TIER_LABEL[file.tier]) : null,
      h('span', { class: 'spacer' }),
      notes ? h('span', { class: 'file-notes', title: `${notes} comment${notes === 1 ? '' : 's'}` }, icon('comment', 13), String(notes)) : null,
      h('span', { class: 'stat' }, h('span', { class: 'add' }, `+${file.additions}`), h('span', { class: 'del' }, `−${file.deletions}`)),
      h('label', { class: ['viewed', viewed && 'is-on'] },
        h('input', {
          type: 'checkbox', checked: viewed, 'aria-label': `Mark ${file.path} as viewed`,
          onchange: () => ctx.store.toggleViewed(file.path),
        }), 'Viewed'))
  }

  /** Inline rows anchored to the end of a line. @param {'old' | 'new'} side @param {number} no @param {number} cols */
  function inlineRows(side, no, cols) {
    const rows = []
    for (const finding of ctx.findings) {
      if (finding.side === side && (finding.endLine ?? finding.line) === no) {
        rows.push(inlineRow(cols, findingCard(finding, { store: ctx.store, inline: true, scope: renderScope })))
      }
    }
    for (const a of ctx.store.draft.annotations) {
      if (a.file !== file.path || a.side !== side || a.endLine !== no) continue
      if (composing?.editId === a.id) continue
      rows.push(inlineRow(cols, annotationCard({
        tag: a.tag, body: a.body, meta: rangeLabel(a.side, a.startLine, a.endLine),
        onEdit: () => { composing = { side: a.side, start: a.startLine, end: a.endLine, editId: a.id }; selection = { side: a.side, start: a.startLine, end: a.endLine, anchor: a.startLine }; renderBody() },
        onDelete: () => ctx.store.removeAnnotation(a.id),
      })))
    }
    if (composing && composing.side === side && composing.end === no) {
      const current = composing
      const editing = current.editId ? ctx.store.draft.annotations.find(a => a.id === current.editId) : undefined
      rows.push(inlineRow(cols, composer({
        label: rangeLabel(current.side, current.start, current.end),
        initial: editing ? { tag: editing.tag, body: editing.body } : undefined,
        onCancel: () => { composing = null; selection = null; renderBody() },
        onSave: ({ tag, body: text }) => {
          composing = null
          selection = null
          if (editing) ctx.store.updateAnnotation(editing.id, { tag, body: text })
          else ctx.store.addAnnotation({ file: file.path, side: current.side, startLine: current.start, endLine: current.end, tag, body: text })
        },
      })))
    }
    return rows
  }

  /** @param {number} cols @param {HTMLElement} content */
  function inlineRow(cols, content) {
    return h('tr', { class: 'inline-row' }, h('td', { colspan: cols }, h('div', { class: 'inline-wrap' }, content)))
  }

  /** @param {'old' | 'new'} side @param {number} no @param {MouseEvent} event */
  function pick(side, no, event) {
    if (event.shiftKey && selection && selection.side === side) {
      const start = Math.min(selection.anchor, no)
      const end = Math.max(selection.anchor, no)
      selection = { side, start, end, anchor: selection.anchor }
    } else {
      selection = { side, start: no, end: no, anchor: no }
    }
    composing = { side, start: selection.start, end: selection.end }
    renderBody()
  }

  /** @param {DiffLine | null} line */
  function isSelected(line) {
    if (!line || !selection) return false
    const key = lineKey(line)
    if (line.type === 'ctx' && selection.side === 'old') return false
    return key.side === selection.side && key.no >= selection.start && key.no <= selection.end
  }

  /** @param {DiffLine} line @param {'old' | 'new'} column */
  function numCell(line, column) {
    const no = column === 'old' ? line.oldNo : line.newNo
    if (no === null) return h('td', { class: ['num', `num-${column}`, 'empty'] })
    const key = lineKey(line)
    const side = line.type === 'ctx' ? 'new' : key.side
    const target = line.type === 'ctx' ? /** @type {number} */ (line.newNo) : key.no
    return h('td', { class: ['num', `num-${column}`, line.type] },
      h('button', {
        type: 'button', class: 'ln', tabindex: '-1', dataset: { side, line: String(target) },
        'aria-label': `Comment on ${side === 'old' ? 'old ' : ''}line ${target}`,
        onclick: (/** @type {MouseEvent} */ e) => pick(side, target, e),
      }, String(no)))
  }

  /** @param {DiffLine | null} line @param {[number, number] | null} range */
  function codeCell(line, range, extra = '') {
    if (!line) return h('td', { class: ['code', 'empty', extra] })
    return h('td', { class: ['code', extra] },
      h('span', { class: 'sign', 'aria-hidden': 'true' }, line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '),
      h('span', { class: 'text' }, renderTokens(highlight(line.text, lang), range)))
  }

  /** @param {{ index: number, start: number, end: number | null } | undefined} gap gap preceding hunk `index` (or trailing) */
  function expandButton(gap) {
    if (!gap || !canExpand()) return null
    const key = gap.index < hunks.length ? hunks[gap.index] : null
    if (unavailableGaps.has(key)) return null
    const size = gap.end === null ? null : gap.end - gap.start + 1
    const label = size === null ? 'Show more lines' : size <= EXPAND_STEP ? `Show ${size} hidden line${size === 1 ? '' : 's'}` : `Show ${EXPAND_STEP} more lines`
    return h('button', { class: 'expand', type: 'button', disabled: loadingGaps.has(key), title: label, 'aria-label': label, onclick: () => expand(key) }, icon('expand', 14))
  }

  /** @param {import('../diff.js').Hunk | null} key hunk the gap precedes, or null for the trailing gap */
  function expand(key) {
    if (loadingGaps.has(key)) return expansions
    loadingGaps.add(key)
    renderBody()
    expansions = expansions.then(() => expandGap(key)).catch(() => {}).finally(() => { loadingGaps.delete(key); renderBody() })
    return expansions
  }

  /** @param {import('../diff.js').Hunk | null} key */
  async function expandGap(key) {
    // Re-resolve against the current hunks: an earlier expansion may have merged or moved this gap.
    const index = key ? hunks.indexOf(key) : hunks.length
    const gap = index < 0 ? undefined : gaps(hunks).find(g => g.index === index)
    if (!gap) return
    const trailing = gap.end === null
    const end = trailing ? gap.start + EXPAND_STEP - 1 : /** @type {number} */ (gap.end)
    const start = trailing ? gap.start : Math.max(gap.start, end - EXPAND_STEP + 1)
    let content
    try {
      content = await fetchLines(start, end)
    } catch {
      if (trailing) eof = true
      else unavailableGaps.add(key)
      return
    }
    if (trailing && content.length < end - start + 1) eof = true
    if (!insertContext(hunks, gap, content, start) && !trailing) unavailableGaps.add(key)
  }

  /** @param {number} start @param {number} end */
  async function fetchLines(start, end) {
    if (headRef && ctx.bridge.can('visel-git', 'git.show')) {
      const r = await ctx.bridge.call('visel-git', 'git.show', { ref: headRef, path: file.path, startLine: start, endLine: end })
      return toLines(r?.content).slice(0, end - start + 1)
    }
    const r = await ctx.bridge.call('visel-fs', 'fs.read', { path: file.path, startLine: start, endLine: end })
    return toLines(r?.content).slice(0, end - start + 1)
  }

  async function loadPatch() {
    if (patchState !== 'idle' || !canLazy()) return
    patchState = 'loading'
    renderBody()
    try {
      const r = await ctx.bridge.call('visel-git', 'git.diff', {
        ...(baseRef ? { base: baseRef } : {}),
        ...(headRef ? { head: headRef } : {}),
        path: file.path, contextLines: 3, detectRenames: true,
      })
      const match = (r?.files ?? []).find(f => f.path === file.path) ?? r?.files?.[0]
      if (match?.binary) { file.binary = true; patchState = 'ready' }
      else {
        file.patch = match?.patch ?? ''
        hunks = parsePatch(file.patch)
        patchState = 'ready'
      }
    } catch (error) {
      patchState = 'error'
      patchError = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Request failed'
    }
    renderBody()
    renderHead()
  }

  function renderBody() {
    renderScope.dispose()
    renderScope = createScope()
    if (collapsed()) { body.hidden = true; body.replaceChildren(); return }
    body.hidden = false
    if (file.binary) return replace(body, h('p', { class: 'file-msg' }, 'Binary file not shown.'))
    if (patchState === 'idle') {
      if (canLazy()) { observeForLoad(); return replace(body, h('p', { class: 'file-msg' }, 'Loading diff…')) }
      return replace(body, h('p', { class: 'file-msg' }, 'Diff not included in review data.'))
    }
    if (patchState === 'loading') return replace(body, h('p', { class: 'file-msg' }, 'Loading diff…'))
    if (patchState === 'error') {
      return replace(body, h('p', { class: 'file-msg' }, `Diff could not be loaded: ${patchError}`,
        h('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: () => { patchState = 'idle'; loadPatch() } }, 'Retry')))
    }
    if (!hunks.length) return replace(body, h('p', { class: 'file-msg' }, file.moved || file.status === 'renamed' ? 'File moved without content changes.' : 'No textual changes.'))
    const split = ctx.mode() === 'split'
    const cols = split ? 4 : 3
    const gapList = gaps(hunks)
    const gapBefore = new Map(gapList.map(g => [g.index, g]))
    const tbody = h('tbody')
    hunks.forEach((hunk, hi) => {
      const gap = gapBefore.get(hi)
      tbody.appendChild(h('tr', { class: 'hunk-row', dataset: { hunk: String(hi) } },
        h('td', { class: 'num hunk-num', colspan: split ? 1 : 2 }, expandButton(gap)),
        h('td', { class: 'code hunk-text', colspan: split ? 3 : 1 }, `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`, hunk.section ? h('span', { class: 'hunk-section' }, ' ' + hunk.section) : null)))
      const rows = splitRows(hunk.lines)
      /** @type {Map<DiffLine, [number, number] | null>} */
      const ranges = new Map()
      for (const r of rows) {
        if (r.left && r.right && r.left !== r.right) {
          const range = changedRange(r.left.text, r.right.text)
          const wide = range && (range[1] - range[0]) > Math.max(r.left.text.length, 1) * 0.7
          ranges.set(r.left, wide ? null : range)
          const rr = changedRange(r.right.text, r.left.text)
          ranges.set(r.right, wide ? null : rr)
        }
      }
      if (split) {
        for (const r of rows) {
          tbody.appendChild(h('tr', {
            class: ['line', r.left === r.right ? 'ctx' : 'chg', isSelected(r.left) && 'sel-l', isSelected(r.right) && 'sel-r'],
            dataset: { old: r.left?.oldNo ?? '', new: r.right?.newNo ?? '' },
          },
          r.left ? numCell(r.left, 'old') : h('td', { class: 'num num-old empty' }),
          codeCell(r.left, ranges.get(/** @type {DiffLine} */ (r.left)) ?? null, r.left ? (r.left.type === 'del' ? 'del' : '') : ''),
          r.right ? numCell(r.right, 'new') : h('td', { class: 'num num-new empty' }),
          codeCell(r.right, ranges.get(/** @type {DiffLine} */ (r.right)) ?? null, r.right ? (r.right.type === 'add' ? 'add' : '') : '')))
          const keys = []
          if (r.left && r.left.type === 'del') keys.push(lineKey(r.left))
          if (r.right) keys.push(lineKey(r.right))
          for (const k of keys) for (const row of inlineRows(k.side, k.no, cols)) tbody.appendChild(row)
        }
      } else {
        for (const line of hunk.lines) {
          tbody.appendChild(h('tr', {
            class: ['line', line.type, isSelected(line) && 'sel'],
            dataset: { old: line.oldNo ?? '', new: line.newNo ?? '' },
          }, numCell(line, 'old'), numCell(line, 'new'), codeCell(line, ranges.get(line) ?? null, line.type === 'ctx' ? '' : line.type)))
          const k = lineKey(line)
          for (const row of inlineRows(k.side, k.no, cols)) tbody.appendChild(row)
        }
      }
    })
    const trailing = gapList.find(g => g.end === null)
    if (trailing && !eof && !unavailableGaps.has(null) && canExpand()) {
      tbody.appendChild(h('tr', { class: 'hunk-row hunk-tail' },
        h('td', { class: 'num hunk-num', colspan: split ? 1 : 2 }, expandButton(trailing)),
        h('td', { class: 'code hunk-text', colspan: split ? 3 : 1 })))
    }
    replace(body, h('div', { class: 'diff-scroll' }, h('table', { class: ['diff', split ? 'diff-split' : 'diff-unified'], dataset: { lang } },
      split
        ? h('colgroup', null, h('col', { class: 'c-num' }), h('col', { class: 'c-code' }), h('col', { class: 'c-num' }), h('col', { class: 'c-code' }))
        : h('colgroup', null, h('col', { class: 'c-num' }), h('col', { class: 'c-num' }), h('col', { class: 'c-code' })),
      tbody)))
  }

  /** @type {IntersectionObserver | null} */
  let observer = null
  function observeForLoad() {
    if (observer) return
    if (typeof IntersectionObserver === 'undefined') { queueMicrotask(loadPatch); return }
    observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { observer?.disconnect(); observer = null; loadPatch() }
    }, { rootMargin: '800px 0px' })
    observer.observe(el)
    ctx.scope.add(() => observer?.disconnect())
  }

  function render() { renderHead(); renderBody() }

  const off = ctx.store.subscribe(change => {
    if (change.file !== file.path) return
    // Marking viewed (checkbox or `v`) hands collapse state back to the viewed flag.
    if (change.kind === 'viewed') { userCollapsed = null; render() }
    else if (change.kind === 'annotation') render()
  })
  ctx.scope.add(off)
  render()

  return {
    el,
    path: file.path,
    render,
    /** @param {boolean} value */
    setCollapsed(value) { userCollapsed = value; render() },
    isCollapsed: collapsed,
    /** @param {number} line @param {'old' | 'new'} side */
    revealLine(line, side = 'new') {
      if (collapsed()) { userCollapsed = false; render() }
      const attr = side === 'old' ? 'data-old' : 'data-new'
      const row = body.querySelector(`tr.line[${attr}="${line}"]`)
      const target = /** @type {HTMLElement | null} */ (row ?? el)
      target.scrollIntoView({ block: row ? 'center' : 'start' })
      if (row) {
        row.classList.remove('flash')
        void (/** @type {HTMLElement} */ (row)).offsetWidth
        row.classList.add('flash')
      }
      return Boolean(row)
    },
    hunkRows: () => [...body.querySelectorAll('tr.hunk-row:not(.hunk-tail)')],
  }
}

/** @param {'old' | 'new'} side @param {number} start @param {number} end */
export function rangeLabel(side, start, end) {
  const prefix = side === 'old' ? 'Old line' : 'Line'
  return start === end ? `${prefix} ${start}` : `${prefix}s ${start}–${end}`
}

/** Stable DOM id for a file section. @param {string} path */
export function fileAnchor(path) {
  return 'file-' + path.replace(/[^A-Za-z0-9_-]+/g, '-')
}

