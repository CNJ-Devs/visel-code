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
    insertContext(hunks, { index: 1, start: 15 }, lines)
    expect(hunks).toHaveLength(1)
    const inserted = hunks[0].lines.find(l => l.newNo === 15)
    expect(inserted).toMatchObject({ type: 'ctx', oldNo: 14, text: 'line 15' })
    expect(hunks[0]).toMatchObject({ newStart: 10, newLines: 33, oldStart: 10, oldLines: 32 })
    expect(gaps(hunks)).toEqual([{ index: 0, start: 1, end: 9 }, { index: 1, start: 43, end: null }])
  })

  it('appends trailing context after the last hunk', () => {
    const hunks = parsePatch(patch)
    insertContext(hunks, { index: 2, start: 43 }, ['x', 'y'])
    expect(hunks[1].lines.slice(-2)).toEqual([
      { type: 'ctx', oldNo: 42, newNo: 43, text: 'x' }, { type: 'ctx', oldNo: 43, newNo: 44, text: 'y' },
    ])
  })

  it('splits fetched content into lines without a phantom final line', () => {
    expect(toLines('a\nb\n')).toEqual(['a', 'b'])
    expect(toLines('a\r\nb')).toEqual(['a', 'b'])
  })
})
