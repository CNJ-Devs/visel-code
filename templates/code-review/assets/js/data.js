// Normalize templateData into a review model and choose the layout from data shape.

import { countPatch } from './diff.js'
import { slug } from './router.js'

export const SEVERITIES = /** @type {const} */ (['blocker', 'high', 'medium', 'nit'])
export const TIERS = /** @type {const} */ (['must-read', 'redline', 'skip'])
export const TAGS = /** @type {const} */ ([
  ['must-fix', 'Must fix'], ['question', 'Question'], ['suggestion', 'Suggestion'], ['nit', 'Nit'],
])
const STATUSES = new Set(['added', 'modified', 'deleted', 'renamed', 'copied'])

/**
 * @typedef {{ path: string, oldPath?: string, status: string, additions: number, deletions: number,
 *   patch?: string, binary: boolean, tier: string, tierSource: 'explicit' | 'auto', moved: boolean, language?: string }} FileModel
 * @typedef {{ id: string, severity: string, title: string, body?: string, file?: string, line?: number, endLine?: number, side: 'old' | 'new' }} Finding
 * @typedef {{ id: string, title: string, summary?: string, files: string[] }} Chapter
 * @typedef {{ hash: string, shortHash: string, subject: string, body?: string, author?: string, authoredAt?: string, files: string[] }} Commit
 * @typedef {{ id: string, name: string, command?: string, status: string, durationMs?: number, output?: string }} Receipt
 * @typedef {{ id: string, title: string, level: number, body: string }} Section
 * @typedef {{ title?: string, markdown?: string, sections?: Section[] }} SpecVariant
 * @typedef {{ id: string, title: string, lang?: string, variants: Record<string, SpecVariant>, languages: string[] }} SpecModel
 */

/** @param {unknown} v */ const str = v => (typeof v === 'string' ? v : v === undefined || v === null ? undefined : String(v))
/** @param {unknown} v */ const arr = v => (Array.isArray(v) ? v : [])
/** @param {unknown} v */ const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const SKIP = [/(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock)$/, /\.snap$/, /(^|\/)(dist|build|vendor|__generated__)\//, /\.min\.(js|css)$/, /\.generated\./]
const REDLINE = [/^\.github\//, /(^|\/)migrations?\//, /(^|\/)\.(?:trust-gates|ofidd)\//, /(^|\/)trust-gates\.json$/, /(^|\/)scripts\/(run-gates|gate-check)\./, /(^|\/)(Dockerfile|docker-compose\.ya?ml)$/, /(^|\/)\.env/, /(^|\/)(auth|security|permissions?|secrets?)[/.]/i, /(^|\/)package\.json$/]

/** Fallback tier when the agent did not supply one. */
export function autoTier(file) {
  if (SKIP.some(re => re.test(file.path))) return 'skip'
  if (file.moved || (file.status === 'renamed' && file.additions + file.deletions === 0)) return 'skip'
  if (REDLINE.some(re => re.test(file.path))) return 'redline'
  return 'must-read'
}

/** @returns {FileModel} */
export function normalizeFile(raw) {
  const path = str(raw?.path) ?? 'unknown'
  const patch = str(raw?.patch)
  const counted = patch ? countPatch(patch) : null
  const status = STATUSES.has(raw?.status) ? raw.status : raw?.oldPath && raw.oldPath !== path ? 'renamed' : 'modified'
  const file = {
    path,
    oldPath: str(raw?.oldPath),
    status,
    additions: num(raw?.additions) ?? counted?.additions ?? 0,
    deletions: num(raw?.deletions) ?? counted?.deletions ?? 0,
    patch,
    binary: raw?.binary === true,
    moved: raw?.moved === true,
    language: str(raw?.language),
    tier: 'must-read',
    tierSource: /** @type {'explicit' | 'auto'} */ ('auto'),
  }
  if (TIERS.includes(raw?.tier)) {
    file.tier = raw.tier
    file.tierSource = 'explicit'
  } else file.tier = autoTier(file)
  return file
}

/** @returns {Receipt[]} */
function normalizeReceipts(list) {
  return arr(list).map((r, i) => ({
    id: str(r?.id) ?? `receipt-${i + 1}`,
    name: str(r?.name) ?? str(r?.id) ?? `Check ${i + 1}`,
    command: str(r?.command),
    status: ['pass', 'fail', 'warn', 'skip'].includes(r?.status) ? r.status : 'warn',
    durationMs: num(r?.durationMs),
    output: str(r?.output),
  }))
}

/** @param {Receipt[]} receipts */
export function gateOf(receipts, explicit) {
  if (['pass', 'fail', 'warn'].includes(explicit)) return explicit
  if (!receipts.length) return null
  if (receipts.some(r => r.status === 'fail')) return 'fail'
  if (receipts.some(r => r.status === 'warn') || !receipts.some(r => r.status === 'pass')) return 'warn'
  return 'pass'
}

/** Split markdown into heading-delimited sections. */
export function sectionsFromMarkdown(markdown) {
  /** @type {Section[]} */
  const sections = []
  /** @type {Section | null} */
  let current = null
  let fenced = false
  const used = new Map()
  const slug = title => {
    const base = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section'
    const n = used.get(base) ?? 0
    used.set(base, n + 1)
    return n ? `${base}-${n + 1}` : base
  }
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    if (/^```/.test(line)) fenced = !fenced
    const m = !fenced && /^(#{1,3})\s+(.+?)\s*#*$/.exec(line)
    if (m) {
      current = { id: slug(m[2]), title: m[2], level: m[1].length, body: '' }
      sections.push(current)
      continue
    }
    if (!current) {
      if (!line.trim()) continue
      current = { id: 'preamble', title: '', level: 0, body: '' }
      sections.push(current)
    }
    current.body += line + '\n'
  }
  for (const s of sections) s.body = s.body.replace(/\n+$/, '')
  return sections
}

/** @returns {SpecVariant} */
function variant(raw) {
  const sections = arr(raw?.sections).map((s, i) => ({
    id: str(s?.id) ?? `section-${i + 1}`, title: str(s?.title) ?? '', level: Math.min(6, Math.max(1, Math.trunc(num(s?.level) ?? 2))), body: str(s?.body) ?? str(s?.markdown) ?? '',
  }))
  const markdown = str(raw?.markdown)
  return { title: str(raw?.title), markdown, sections: sections.length ? sections : markdown ? sectionsFromMarkdown(markdown) : [] }
}

/** @returns {SpecModel | null} */
export function normalizeSpec(raw, fallbackTitle) {
  if (raw === undefined || raw === null) return null
  const base = typeof raw === 'string' ? { markdown: raw } : raw
  const lang = str(base.lang)?.trim() || 'default'
  /** @type {Record<string, SpecVariant>} */
  const variants = Object.create(null)
  variants[lang] = variant(base)
  if (base.translations && typeof base.translations === 'object') {
    for (const [code, value] of Object.entries(base.translations)) {
      if (!code.trim() || Object.hasOwn(variants, code)) continue
      variants[code] = variant(typeof value === 'string' ? { markdown: value } : value)
    }
  }
  const primary = variants[lang]
  if (!primary.sections?.length && Object.keys(variants).length === 1) return null
  return { id: str(base.id) ?? 'spec', title: primary.title ?? fallbackTitle ?? 'Spec', lang, variants, languages: Object.keys(variants) }
}

/** @param {any} raw @param {number} index @param {any} root */
export function normalizePr(raw, index = 0, root = {}) {
  const files = arr(raw?.files).map(normalizeFile)
  const findings = arr(raw?.findings).map((f, i) => ({
    id: str(f?.id) ?? `finding-${i + 1}`,
    severity: SEVERITIES.includes(f?.severity) ? f.severity : 'medium',
    title: str(f?.title) ?? str(f?.body) ?? 'Finding',
    body: str(f?.title) ? str(f?.body) : undefined,
    file: str(f?.file),
    line: num(f?.line),
    endLine: num(f?.endLine),
    side: f?.side === 'old' ? 'old' : 'new',
  })).sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
  const chapters = arr(raw?.chapters).map((c, i) => ({
    id: str(c?.id) ?? `chapter-${i + 1}`, title: str(c?.title) ?? `Chapter ${i + 1}`, summary: str(c?.summary), files: arr(c?.files).map(String),
  }))
  const commits = arr(raw?.commits).map(c => {
    const hash = str(c?.hash) ?? str(c?.shortHash) ?? ''
    return {
      hash, shortHash: str(c?.shortHash) ?? hash.slice(0, 7), subject: str(c?.subject) ?? '', body: str(c?.body),
      author: str(c?.author) ?? str(c?.authorName), authoredAt: str(c?.authoredAt), files: arr(c?.files).map(String),
    }
  })
  const receipts = normalizeReceipts(raw?.receipts ?? (index === 0 && !Array.isArray(root?.prs) ? root?.receipts : undefined))
  const title = str(raw?.title) ?? 'Untitled change'
  const spec = normalizeSpec(raw?.spec, title)
  const description = str(raw?.description)?.trim() || undefined
  const totals = files.reduce((t, f) => ({ files: t.files + 1, additions: t.additions + f.additions, deletions: t.deletions + f.deletions }), { files: 0, additions: 0, deletions: 0 })
  const sourceId = str(raw?.id) ?? (raw?.number !== undefined ? String(raw.number) : String(index + 1))
  const id = slug(sourceId)
  const explicitLayout = ['compact', 'full'].includes(raw?.layout) ? raw.layout : ['compact', 'full'].includes(root?.layout) ? root.layout : null
  const layout = explicitLayout ?? (files.length <= 3 && !chapters.length && !commits.length && !spec ? 'compact' : 'full')
  const explicitTiers = files.some(f => f.tierSource === 'explicit')
  const showTiers = explicitTiers || files.length > 3
  const pr = {
    id,
    sourceId,
    number: num(raw?.number),
    title,
    repo: str(raw?.repo) ?? str(root?.repo),
    author: str(raw?.author),
    url: str(raw?.url),
    base: str(raw?.base),
    head: str(raw?.head),
    baseRef: str(raw?.baseRef),
    headRef: str(raw?.headRef),
    summary: str(raw?.summary),
    description,
    files, findings, chapters, commits, receipts, spec,
    gate: gateOf(receipts, raw?.gate),
    totals,
    layout,
    showTiers,
    diffMode: ['unified', 'split'].includes(raw?.diffMode) ? raw.diffMode : ['unified', 'split'].includes(root?.diffMode) ? root.diffMode : 'unified',
    tabs: /** @type {string[]} */ ([]),
  }
  if (layout === 'full') {
    if (chapters.length || findings.length || showTiers || pr.summary) pr.tabs.push('overview')
    if (commits.length) pr.tabs.push('commits')
    if (spec || description) pr.tabs.push('spec')
    pr.tabs.push('files')
  }
  return pr
}

/**
 * @param {any} data templateData
 */
export function normalize(data) {
  const root = data && typeof data === 'object' ? data : {}
  const rawPrs = Array.isArray(root.prs) ? root.prs : root.pr ? [root.pr] : Array.isArray(root.files) ? [root] : []
  const specOnly = root.mode === 'spec' || (!rawPrs.length && root.spec)
  if (specOnly) {
    const spec = normalizeSpec(root.spec ?? { markdown: root.markdown, title: root.title }, str(root.title))
    return { mode: 'spec', repo: str(root.repo), prs: [], spec, receipts: normalizeReceipts(root.receipts) }
  }
  const prs = rawPrs.map((p, i) => normalizePr(p, i, root))
  const seen = new Set()
  for (const pr of prs) {
    while (seen.has(pr.id)) pr.id += '-dup'
    seen.add(pr.id)
  }
  const repos = [...new Set(prs.map(p => p.repo).filter(Boolean))]
  return {
    mode: prs.length > 1 ? 'hub' : 'review',
    repo: str(root.repo) ?? (repos.length === 1 ? repos[0] : undefined),
    title: str(root.title),
    prs,
    spec: null,
    receipts: normalizeReceipts(root.receipts),
  }
}

/** Short label for a PR: `#72` or its id. */
export function prLabel(pr) { return pr.number !== undefined ? `#${pr.number}` : pr.id }

/** `3700dbe..603d3b2` or `feature → main`. */
export function refRange(pr) {
  if (pr.base && pr.head) return `${pr.base.slice(0, 7)}..${pr.head.slice(0, 7)}`
  if (pr.baseRef && pr.headRef) return `${pr.headRef} → ${pr.baseRef}`
  return ''
}
