// Review draft store: annotations, finding decisions, viewed files, summary.
// Persisted through Visel kv so a reload never loses a draft.

import { h, icon } from './dom.js'
import { TAGS } from './data.js'

/**
 * @typedef {{ id: string, file: string, startLine: number, endLine: number, side: 'old' | 'new', tag: string, body: string }} Annotation
 * @typedef {{ id: string, section: string, block: number, quote: string, tag: string, body: string }} SpecAnnotation
 * @typedef {{ status: 'accepted' | 'dismissed' | 'open', note?: string }} Decision
 * @typedef {{ annotations: Annotation[], specAnnotations: SpecAnnotation[], findingDecisions: Record<string, Decision>,
 *   viewed: string[], summary: string, submitted: null | { verdict: string, at: string, count: number } }} Draft
 * @typedef {{ kind: string, file?: string, findingId?: string, section?: string }} Change
 */

const SAVE_DELAY = 250
const DECISIONS = new Set(['accepted', 'dismissed', 'open'])

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v)

/** @returns {Draft} */
export function emptyDraft() {
  return { annotations: [], specAnnotations: [], findingDecisions: Object.create(null), viewed: [], summary: '', submitted: null }
}

/** @param {any} value @returns {Draft} */
function restore(value) {
  const draft = emptyDraft()
  if (!value || typeof value !== 'object') return draft
  const isAnnotation = a => isRecord(a) && typeof a.id === 'string' && typeof a.file === 'string' && Number.isInteger(a.startLine) &&
    Number.isInteger(a.endLine) && (a.side === 'old' || a.side === 'new') && typeof a.tag === 'string' && typeof a.body === 'string'
  const isSpecAnnotation = a => isRecord(a) && typeof a.id === 'string' && typeof a.section === 'string' && Number.isInteger(a.block) &&
    typeof a.tag === 'string' && typeof a.body === 'string'
  if (Array.isArray(value.annotations)) draft.annotations = value.annotations.filter(isAnnotation)
  if (Array.isArray(value.specAnnotations)) draft.specAnnotations = value.specAnnotations.filter(isSpecAnnotation).map(a => ({ quote: '', ...a }))
  if (isRecord(value.findingDecisions)) {
    for (const [id, d] of Object.entries(value.findingDecisions)) {
      if (!isRecord(d) || !DECISIONS.has(d.status)) continue
      draft.findingDecisions[id] = typeof d.note === 'string' && d.note ? { status: d.status, note: d.note } : { status: d.status }
    }
  }
  if (Array.isArray(value.viewed)) draft.viewed = value.viewed.filter(v => typeof v === 'string')
  if (typeof value.summary === 'string') draft.summary = value.summary
  if (isRecord(value.submitted) && typeof value.submitted.verdict === 'string') {
    draft.submitted = { verdict: value.submitted.verdict, at: String(value.submitted.at ?? ''), count: Number.isInteger(value.submitted.count) ? value.submitted.count : 0 }
  }
  return draft
}

let counter = 0
const newId = prefix => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`

/**
 * @param {{ bridge: import('./bridge.js').Bridge, scope: string }} options
 */
export async function createReviewStore({ bridge, scope }) {
  const name = `code-review:${scope}`
  const draft = restore(await bridge.load(name))
  /** @type {Set<(change: Change) => void>} */
  const listeners = new Set()
  /** @type {any} */
  let timer = null

  function persist() {
    clearTimeout(timer)
    timer = setTimeout(() => bridge.save(name, JSON.parse(JSON.stringify(draft))), SAVE_DELAY)
  }

  /** @param {Change} change */
  function emit(change) {
    persist()
    for (const fn of listeners) fn(change)
  }

  return {
    draft,
    name,
    /** @param {(change: Change) => void} fn */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    flush() {
      clearTimeout(timer)
      return bridge.save(name, JSON.parse(JSON.stringify(draft)))
    },
    /** @param {Omit<Annotation, 'id'>} input */
    addAnnotation(input) {
      const annotation = { id: newId('a'), ...input }
      draft.annotations.push(annotation)
      emit({ kind: 'annotation', file: input.file })
      return annotation
    },
    /** @param {string} id @param {Partial<Annotation>} patch */
    updateAnnotation(id, patch) {
      const a = draft.annotations.find(x => x.id === id)
      if (!a) return
      Object.assign(a, patch)
      emit({ kind: 'annotation', file: a.file })
    },
    /** @param {string} id */
    removeAnnotation(id) {
      const i = draft.annotations.findIndex(x => x.id === id)
      if (i < 0) return
      const [a] = draft.annotations.splice(i, 1)
      emit({ kind: 'annotation', file: a.file })
    },
    /** @param {Omit<SpecAnnotation, 'id'>} input */
    addSpecAnnotation(input) {
      const annotation = { id: newId('s'), ...input }
      draft.specAnnotations.push(annotation)
      emit({ kind: 'spec', section: input.section })
      return annotation
    },
    /** @param {string} id */
    removeSpecAnnotation(id) {
      const i = draft.specAnnotations.findIndex(x => x.id === id)
      if (i < 0) return
      const [a] = draft.specAnnotations.splice(i, 1)
      emit({ kind: 'spec', section: a.section })
    },
    /** @param {string} id @param {Decision['status']} status @param {string} [note] */
    decide(id, status, note) {
      const prev = decisionOf(draft, id)
      const kept = note !== undefined ? note : prev?.note
      const next = kept ? { status, note: kept } : { status }
      if (status === 'open' && !next.note) delete draft.findingDecisions[id]
      else draft.findingDecisions[id] = next
      emit({ kind: 'finding', findingId: id })
    },
    /** @param {string} path */
    isViewed(path) { return draft.viewed.includes(path) },
    /** @param {string} path @param {boolean} [force] */
    toggleViewed(path, force) {
      const has = draft.viewed.includes(path)
      const want = force ?? !has
      if (want === has) return
      draft.viewed = want ? [...draft.viewed, path] : draft.viewed.filter(p => p !== path)
      emit({ kind: 'viewed', file: path })
    },
    /** @param {string} text */
    setSummary(text) { draft.summary = text; persist() },
    /** @param {Draft['submitted']} value */
    markSubmitted(value) { draft.submitted = value; emit({ kind: 'submitted' }) },
  }
}

/** @typedef {Awaited<ReturnType<typeof createReviewStore>>} ReviewStore */

/** Own decision for a finding id (ids are data, so never read through the prototype chain). @param {Draft} draft @param {string} id */
export function decisionOf(draft, id) {
  return Object.hasOwn(draft.findingDecisions, id) ? draft.findingDecisions[id] : undefined
}

/**
 * Build the structured submission payload for a pull request review.
 * @param {{ pr: any, draft: Draft, verdict: string }} input
 */
export function reviewPayload({ pr, draft, verdict }) {
  const known = new Set(pr.files.map(f => f.path))
  return {
    type: 'code_review.submitted',
    v: 1,
    prId: pr.sourceId,
    verdict,
    summary: draft.summary.trim(),
    annotations: draft.annotations.map(({ id, file, startLine, endLine, side, tag, body }) => ({ id, file, startLine, endLine, side, tag, body })),
    ...(draft.specAnnotations.length ? { specAnnotations: draft.specAnnotations.map(specShape) } : {}),
    findingDecisions: Object.fromEntries(Object.entries(draft.findingDecisions).filter(([, d]) => d.status !== 'open' || d.note)),
    reviewedFiles: draft.viewed.filter(p => known.has(p)),
  }
}

/** @param {{ spec: any, draft: Draft, verdict: string }} input */
export function specPayload({ spec, draft, verdict }) {
  return {
    type: 'spec_review.submitted',
    v: 1,
    specId: spec?.id ?? 'spec',
    verdict,
    summary: draft.summary.trim(),
    annotations: draft.specAnnotations.map(specShape),
  }
}

/** @param {SpecAnnotation} a */
function specShape({ id, section, block, quote, tag, body }) { return { id, section, block, quote, tag, body } }

/** @param {string} tag */
export function tagLabel(tag) { return TAGS.find(([value]) => value === tag)?.[1] ?? tag }

/**
 * Inline composer. Calls onSave({ tag, body }) or onCancel().
 * @param {{ label: string, initial?: { tag: string, body: string }, onSave: (v: { tag: string, body: string }) => void, onCancel: () => void }} options
 */
export function composer({ label, initial, onSave, onCancel }) {
  let tag = initial?.tag ?? 'suggestion'
  const textarea = /** @type {HTMLTextAreaElement} */ (h('textarea', {
    class: 'composer-input', rows: 3, placeholder: 'Leave a comment', 'aria-label': 'Comment',
  }))
  textarea.value = initial?.body ?? ''
  const save = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary btn-sm', type: 'submit', disabled: !textarea.value.trim() }, initial ? 'Update' : 'Comment'))
  const tags = h('div', { class: 'segmented segmented-sm', role: 'radiogroup', 'aria-label': 'Comment type' },
    TAGS.map(([value, text]) => h('button', {
      type: 'button', role: 'radio', class: 'seg', dataset: { tag: value }, 'aria-checked': String(value === tag),
      onclick: (/** @type {Event} */ e) => {
        tag = value
        for (const b of tags.querySelectorAll('button')) b.setAttribute('aria-checked', String(b === e.currentTarget))
        textarea.focus()
      },
    }, text)))
  const form = /** @type {HTMLFormElement} */ (h('form', {
    class: 'composer',
    onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); const body = textarea.value.trim(); if (body) onSave({ tag, body }) },
    onkeydown: (/** @type {KeyboardEvent} */ e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit() }
    },
  },
  h('div', { class: 'composer-head' }, h('span', { class: 'composer-target' }, label), tags),
  textarea,
  h('div', { class: 'composer-actions' },
    h('span', { class: 'hint' }, '⌘↵ to save · Esc to cancel'),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: onCancel }, 'Cancel'),
    save)))
  textarea.addEventListener('input', () => { save.disabled = !textarea.value.trim() })
  queueMicrotask(() => textarea.focus())
  return form
}

/**
 * Rendered annotation card.
 * @param {{ tag: string, body: string, meta?: string, onEdit?: () => void, onDelete?: () => void }} a
 */
export function annotationCard(a) {
  return h('div', { class: 'note', dataset: { tag: a.tag } },
    h('div', { class: 'note-head' },
      h('span', { class: 'note-tag' }, tagLabel(a.tag)),
      a.meta ? h('span', { class: 'note-meta' }, a.meta) : null,
      h('span', { class: 'spacer' }),
      a.onEdit ? h('button', { class: 'btn btn-ghost btn-xs', type: 'button', onclick: a.onEdit }, 'Edit') : null,
      a.onDelete ? h('button', { class: 'btn btn-ghost btn-xs', type: 'button', 'aria-label': 'Delete comment', onclick: a.onDelete }, icon('x', 12)) : null),
    h('p', { class: 'note-body' }, a.body))
}
