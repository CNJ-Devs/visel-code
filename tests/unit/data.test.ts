import { describe, expect, it } from 'vitest'
import { autoTier, normalize, normalizeFile, prLabel, refRange, sectionsFromMarkdown } from '../../templates/code-review/assets/js/data.js'
import { batch, compact, large, lazy, spec } from '../fixtures/data.mjs'

describe('layout selection', () => {
  it('renders a small PR without chapters, commits, or spec as compact with no tabs', () => {
    const model = normalize(compact)
    expect(model.mode).toBe('review')
    expect(model.prs[0].layout).toBe('compact')
    expect(model.prs[0].tabs).toEqual([])
  })

  it('renders a large PR as the full workbench with only tabs that have data', () => {
    const pr = normalize(large).prs[0]
    expect(pr.layout).toBe('full')
    expect(pr.tabs).toEqual(['overview', 'commits', 'spec', 'files'])
    const bare = normalize({ pr: { title: 't', files: Array.from({ length: 5 }, (_, i) => ({ path: `src/f${i}.ts` })) } }).prs[0]
    expect(bare.layout).toBe('full')
    expect(bare.tabs).toEqual(['overview', 'files'])
  })

  it('switches from compact to full above three files', () => {
    const files = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `src/f${i}.ts` }))
    expect(normalize({ pr: { title: 't', files: files(3) } }).prs[0].layout).toBe('compact')
    expect(normalize({ pr: { title: 't', files: files(4) } }).prs[0].layout).toBe('full')
    expect(normalize({ pr: { title: 't', files: files(1), commits: [{ hash: 'a', subject: 's' }] } }).prs[0].layout).toBe('full')
  })

  it('honors explicit layout overrides', () => {
    expect(normalize({ pr: { ...large.pr, layout: 'compact' } }).prs[0].layout).toBe('compact')
    expect(normalize({ layout: 'full', pr: compact.pr }).prs[0].layout).toBe('full')
  })

  it('opens the batch hub only for more than one PR', () => {
    expect(normalize(batch).mode).toBe('hub')
    expect(normalize({ mode: 'multi-pr', prs: [compact.pr] }).mode).toBe('review')
  })

  it('selects spec mode for mode "spec" and keeps receipts', () => {
    const model = normalize(spec)
    expect(model.mode).toBe('spec')
    expect(model.spec?.variants.en.sections?.map(s => s.title)).toEqual(['', 'Rules', 'Open questions', 'Rollout'])
    expect(model.receipts).toHaveLength(1)
  })
})

describe('mechanical inventory', () => {
  it('computes blast radius from every file, including files without patches', () => {
    const pr = normalize(large).prs[0]
    expect(pr.totals.files).toBe(large.pr.files.length)
    const expected = pr.files.reduce((n, f) => n + f.additions, 0)
    expect(pr.totals.additions).toBe(expected)
    expect(pr.files.find(f => f.path === 'pnpm-lock.yaml')).toMatchObject({ additions: 212, deletions: 40, patch: undefined })
    expect(normalize(lazy).prs[0].totals).toEqual(pr.totals)
  })

  it('derives gate status from receipts', () => {
    expect(normalize(large).prs[0].gate).toBe('fail')
    expect(normalize(compact).prs[0].gate).toBe('pass')
    expect(normalize({ pr: { title: 't', files: [] } }).prs[0].gate).toBeNull()
  })

  it('falls back to automatic tiers when none are supplied', () => {
    expect(autoTier(normalizeFile({ path: 'pnpm-lock.yaml' }))).toBe('skip')
    expect(autoTier(normalizeFile({ path: '.github/workflows/ci.yml' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: '.trust-gates/config.json' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: '.trust-gates/rules.md' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: 'packages/sub/.trust-gates/config.json' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: '.ofidd/config.json' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: '.ofidd/scripts/rollback-check.mjs' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: 'trust-gates.json' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: 'scripts/run-gates.mjs' }))).toBe('redline')
    expect(autoTier(normalizeFile({ path: 'src/trust-gates.ts' }))).toBe('must-read')
    expect(autoTier(normalizeFile({ path: 'docs/ofidd.md' }))).toBe('must-read')
    expect(autoTier(normalizeFile({ path: 'src/a.ts', moved: true }))).toBe('skip')
    expect(autoTier(normalizeFile({ path: 'src/a.ts' }))).toBe('must-read')
    expect(normalizeFile({ path: 'src/a.ts', tier: 'redline' })).toMatchObject({ tier: 'redline', tierSource: 'explicit' })
  })

  it('sorts findings by severity and reduces ids to URL-safe slugs', () => {
    const pr = normalize(large).prs[0]
    expect(pr.findings.map(f => f.severity)).toEqual(['blocker', 'high', 'medium', 'medium', 'nit'])
    const odd = normalize({ prs: [{ id: 'a/b c', title: 'x', files: [] }, { id: 'a/b c', title: 'y', files: [] }] })
    expect(odd.prs.map(p => p.id)).toEqual(['a-b-c', 'a-b-c-dup'])
    expect(odd.prs[0].sourceId).toBe('a/b c')
  })

  it('formats labels and ref ranges', () => {
    const pr = normalize(large).prs[0]
    expect(prLabel(pr)).toBe('#72')
    expect(refRange(pr)).toBe('3700dbe..603d3b2')
    expect(refRange({ baseRef: 'main', headRef: 'feat/x' })).toBe('feat/x → main')
  })
})

describe('sectionsFromMarkdown', () => {
  it('splits on headings, ignores headings inside code fences, and dedupes ids', () => {
    const sections = sectionsFromMarkdown('intro\n\n## A\nx\n```\n## not a heading\n```\n## A\ny')
    expect(sections.map(s => [s.id, s.title])).toEqual([['preamble', ''], ['a', 'A'], ['a-2', 'A']])
    expect(sections[1].body).toContain('## not a heading')
  })
})
