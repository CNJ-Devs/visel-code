import { describe, expect, it } from 'vitest'
import { countPatch, gaps, insertContext, parsePatch, splitRows, toLines } from '../../templates/code-review/assets/js/diff.js'

const patch = [
  'diff --git a/x.ts b/x.ts',
  '--- a/x.ts',
  '+++ b/x.ts',
  '@@ -10,4 +10,5 @@ function main() {',
  ' keep',
  '-old one',
  '-old two',
  '+new one',
  '+new two',
  '+new three',
  ' tail',
  '\\ No newline at end of file',
  '@@ -40,2 +41,2 @@',
  '-a',
  '+b',
  ' c',
].join('\n')

describe('parsePatch', () => {
  it('parses hunks with line numbers on both sides', () => {
    const hunks = parsePatch(patch)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toMatchObject({ oldStart: 10, oldLines: 4, newStart: 10, newLines: 5, section: 'function main() {' })
    expect(hunks[0].lines.map(l => [l.type, l.oldNo, l.newNo])).toEqual([
      ['ctx', 10, 10], ['del', 11, null], ['del', 12, null], ['add', null, 11], ['add', null, 12], ['add', null, 13], ['ctx', 13, 14],
    ])
    expect(hunks[0].lines.at(-1)?.noNewline).toBe(true)
  })

  it('treats single-line hunk headers as length 1 and empty input as no hunks', () => {
    expect(parsePatch('@@ -1 +1 @@\n-a\n+b')[0]).toMatchObject({ oldLines: 1, newLines: 1 })
    expect(parsePatch('')).toEqual([])
    expect(parsePatch(undefined)).toEqual([])
  })

  it('counts additions and deletions mechanically', () => {
    expect(countPatch(patch)).toEqual({ additions: 4, deletions: 3 })
  })
})

describe('splitRows', () => {
  it('pairs replaced blocks and pads the shorter side', () => {
    const rows = splitRows(parsePatch(patch)[0].lines)
    expect(rows.map(r => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      ['keep', 'keep'], ['old one', 'new one'], ['old two', 'new two'], [null, 'new three'], ['tail', 'tail'],
    ])
  })
})

describe('context expansion', () => {
  it('lists gaps between hunks and a trailing open gap', () => {
    expect(gaps(parsePatch(patch))).toEqual([
      { index: 0, start: 1, end: 9 }, { index: 1, start: 15, end: 40 }, { index: 2, start: 43, end: null },
    ])
  })

  it('inserts context with correct old numbers and merges touching hunks', () => {
    const hunks = parsePatch(patch)
    const lines = Array.from({ length: 26 }, (_, i) => `line ${15 + i}`)
    expect(insertContext(hunks, { index: 1 }, lines, 15)).toBe(true)
    expect(hunks).toHaveLength(1)
    const inserted = hunks[0].lines.find(l => l.newNo === 15)
    expect(inserted).toMatchObject({ type: 'ctx', oldNo: 14, text: 'line 15' })
    expect(hunks[0]).toMatchObject({ newStart: 10, newLines: 33, oldStart: 10, oldLines: 32 })
    expect(gaps(hunks)).toEqual([{ index: 0, start: 1, end: 9 }, { index: 1, start: 43, end: null }])
  })

  it('prepends a partial gap so it ends where the next hunk starts', () => {
    const hunks = parsePatch(patch)
    expect(insertContext(hunks, { index: 1 }, ['a', 'b'], 39)).toBe(true)
    expect(hunks[1]).toMatchObject({ newStart: 39, oldStart: 38, newLines: 4, oldLines: 4 })
    expect(hunks[1].lines[0]).toEqual({ type: 'ctx', oldNo: 38, newNo: 39, text: 'a' })
  })

  it('rejects short reads that would not end at the next hunk', () => {
    const hunks = parsePatch(patch)
    const before = JSON.stringify(hunks)
    expect(insertContext(hunks, { index: 1 }, ['only one'], 39)).toBe(false)
    expect(insertContext(hunks, { index: 0 }, ['x'], 0)).toBe(false)
    expect(JSON.stringify(hunks)).toBe(before)
  })

  it('appends trailing context after the last hunk', () => {
    const hunks = parsePatch(patch)
    expect(insertContext(hunks, { index: 2 }, ['x', 'y'], 43)).toBe(true)
    expect(hunks[1].lines.slice(-2)).toEqual([
      { type: 'ctx', oldNo: 42, newNo: 43, text: 'x' }, { type: 'ctx', oldNo: 43, newNo: 44, text: 'y' },
    ])
    expect(insertContext(hunks, { index: 2 }, ['z'], 50)).toBe(false)
  })

  it('offers no gaps for a whole-file deletion and clamps starts to line 1', () => {
    expect(gaps(parsePatch('@@ -1,3 +0,0 @@\n-a\n-b\n-c'))).toEqual([])
    expect(gaps(parsePatch('@@ -1,2 +1,1 @@\n-a\n b'))).toEqual([{ index: 1, start: 2, end: null }])
  })

  it('treats zero-length new ranges as starting after the reported line', () => {
    const hunks = parsePatch('@@ -10,2 +9,0 @@\n-x\n-y')
    expect(gaps(hunks)).toEqual([{ index: 0, start: 1, end: 9 }, { index: 1, start: 10, end: null }])
    expect(insertContext(hunks, { index: 0 }, ['l8', 'l9'], 8)).toBe(true)
    expect(hunks[0]).toMatchObject({ newStart: 8, oldStart: 8, newLines: 2, oldLines: 4 })
  })

  it('splits fetched content into lines without a phantom final line', () => {
    expect(toLines('a\nb\n')).toEqual(['a', 'b'])
    expect(toLines('a\r\nb')).toEqual(['a', 'b'])
  })
})
