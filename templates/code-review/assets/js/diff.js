// Unified-diff parsing and split pairing. Pure functions, no DOM.

/**
 * @typedef {{ type: 'add' | 'del' | 'ctx', oldNo: number | null, newNo: number | null, text: string, noNewline?: boolean }} DiffLine
 * @typedef {{ header: string, section: string, oldStart: number, oldLines: number, newStart: number, newLines: number, lines: DiffLine[] }} Hunk
 * @typedef {{ left: DiffLine | null, right: DiffLine | null }} SplitRow
 */

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

/**
 * Parse a unified patch (with or without `diff --git` / `---` / `+++` preamble) into hunks.
 * @param {string | undefined | null} patch
 * @returns {Hunk[]}
 */
export function parsePatch(patch) {
  if (!patch) return []
  /** @type {Hunk[]} */
  const hunks = []
  /** @type {Hunk | null} */
  let hunk = null
  let oldNo = 0
  let newNo = 0
  for (const raw of patch.replace(/\r\n/g, '\n').split('\n')) {
    const match = HUNK.exec(raw)
    if (match) {
      hunk = {
        header: raw,
        section: match[5] ?? '',
        oldStart: Number(match[1]),
        oldLines: match[2] === undefined ? 1 : Number(match[2]),
        newStart: Number(match[3]),
        newLines: match[4] === undefined ? 1 : Number(match[4]),
        lines: [],
      }
      oldNo = hunk.oldStart
      newNo = hunk.newStart
      hunks.push(hunk)
      continue
    }
    if (!hunk) continue
    const mark = raw[0]
    const text = raw.slice(1)
    if (mark === '+') hunk.lines.push({ type: 'add', oldNo: null, newNo: newNo++, text })
    else if (mark === '-') hunk.lines.push({ type: 'del', oldNo: oldNo++, newNo: null, text })
    else if (mark === ' ') hunk.lines.push({ type: 'ctx', oldNo: oldNo++, newNo: newNo++, text })
    else if (mark === '\\') {
      const last = hunk.lines[hunk.lines.length - 1]
      if (last) last.noNewline = true
    } else if (raw === '' && oldNo < hunk.oldStart + hunk.oldLines && newNo < hunk.newStart + hunk.newLines) {
      // Some tools strip the leading space from empty context lines.
      hunk.lines.push({ type: 'ctx', oldNo: oldNo++, newNo: newNo++, text: '' })
    }
  }
  return hunks
}

/** @param {string | undefined | null} patch */
export function countPatch(patch) {
  let additions = 0
  let deletions = 0
  for (const hunk of parsePatch(patch)) {
    for (const line of hunk.lines) {
      if (line.type === 'add') additions++
      else if (line.type === 'del') deletions++
    }
  }
  return { additions, deletions }
}

/**
 * Pair deletions with following additions so split view lines up replaced blocks.
 * @param {DiffLine[]} lines
 * @returns {SplitRow[]}
 */
export function splitRows(lines) {
  /** @type {SplitRow[]} */
  const rows = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.type === 'ctx') {
      rows.push({ left: line, right: line })
      i++
      continue
    }
    const dels = []
    const adds = []
    while (i < lines.length && lines[i].type === 'del') dels.push(lines[i++])
    while (i < lines.length && lines[i].type === 'add') adds.push(lines[i++])
    const n = Math.max(dels.length, adds.length)
    for (let k = 0; k < n; k++) rows.push({ left: dels[k] ?? null, right: adds[k] ?? null })
  }
  return rows
}

/**
 * Old-minus-new line offset that holds in the unchanged region after `hunk` (or before the first hunk when null).
 * @param {Hunk | null} hunk
 * @param {Hunk | undefined} first
 */
export function offsetAfter(hunk, first) {
  if (!hunk) return first ? first.oldStart - first.newStart : 0
  return (hunk.oldStart + hunk.oldLines) - (hunk.newStart + hunk.newLines)
}

/**
 * Unchanged gaps (new-side line ranges) between hunks, used for context expansion.
 * `end: null` means "to end of file" (unknown length).
 * @param {Hunk[]} hunks
 * @returns {{ index: number, start: number, end: number | null }[]}
 */
export function gaps(hunks) {
  const result = []
  let next = 1
  hunks.forEach((hunk, index) => {
    if (hunk.newStart > next) result.push({ index, start: next, end: hunk.newStart - 1 })
    next = hunk.newStart + hunk.newLines
  })
  if (hunks.length) result.push({ index: hunks.length, start: next, end: null })
  return result
}

/**
 * Build context lines for new-side range [start, end] from file content lines.
 * @param {string[]} content lines of the head file starting at `start`
 * @param {number} start
 * @param {number} offset old-minus-new offset in this region
 * @returns {DiffLine[]}
 */
export function contextLines(content, start, offset) {
  return content.map((text, i) => ({ type: 'ctx', oldNo: start + i + offset, newNo: start + i, text }))
}

/**
 * Insert loaded context for a gap and merge hunks that now touch.
 * @param {Hunk[]} hunks mutated in place
 * @param {{ index: number, start: number }} gap
 * @param {string[]} content lines for new-side [start, start + content.length - 1]
 */
export function insertContext(hunks, gap, content, start = gap.start) {
  if (!content.length || !hunks.length) return hunks
  if (gap.index < hunks.length) {
    const next = hunks[gap.index]
    const offset = next.oldStart - next.newStart
    const lines = contextLines(content, start, offset)
    next.lines.unshift(...lines)
    next.newStart -= lines.length
    next.oldStart -= lines.length
    next.newLines += lines.length
    next.oldLines += lines.length
  } else {
    const last = hunks[hunks.length - 1]
    const lines = contextLines(content, start, offsetAfter(last, hunks[0]))
    last.lines.push(...lines)
    last.newLines += lines.length
    last.oldLines += lines.length
  }
  for (let i = hunks.length - 1; i > 0; i--) {
    const prev = hunks[i - 1]
    const cur = hunks[i]
    if (prev.newStart + prev.newLines >= cur.newStart) {
      prev.lines.push(...cur.lines)
      prev.newLines = cur.newStart + cur.newLines - prev.newStart
      prev.oldLines = cur.oldStart + cur.oldLines - prev.oldStart
      hunks.splice(i, 1)
    }
  }
  return hunks
}

/** Split fetched file content into lines, dropping the empty tail after a final newline. @param {string} content */
export function toLines(content) {
  const lines = String(content ?? '').replace(/\r\n/g, '\n').split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Locate the hunk + line index for a new-side (or old-side) line number. */
export function findLine(hunks, line, side = 'new') {
  for (let h = 0; h < hunks.length; h++) {
    const lines = hunks[h].lines
    for (let i = 0; i < lines.length; i++) {
      const no = side === 'old' ? lines[i].oldNo : lines[i].newNo
      if (no === line) return { hunk: h, index: i }
    }
  }
  return null
}
