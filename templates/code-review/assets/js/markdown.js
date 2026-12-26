// Small Markdown subset renderer producing DOM nodes (no innerHTML).
// Blocks: headings, paragraphs, lists (with task items), fenced code, quotes, rules, pipe tables.

import { h } from './dom.js'
import { highlight, languageOf } from './highlight.js'

/**
 * @typedef {{ type: 'p', text: string } | { type: 'h', level: number, text: string } | { type: 'list', ordered: boolean, items: string[] }
 *   | { type: 'code', lang: string, text: string } | { type: 'quote', text: string } | { type: 'hr' }
 *   | { type: 'table', head: string[], rows: string[][] }} Block
 */

/** @param {string} markdown @returns {Block[]} */
export function parseBlocks(markdown) {
  const lines = (markdown ?? '').replace(/\r\n/g, '\n').split('\n')
  /** @type {Block[]} */
  const blocks = []
  let i = 0
  const isList = l => /^\s*([-*+]|\d+[.)])\s+/.test(l)
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const fence = /^```\s*([\w+-]*)/.exec(line)
    if (fence) {
      const body = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++])
      i++
      blocks.push({ type: 'code', lang: fence[1] || 'plain', text: body.join('\n') })
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    if (heading) { blocks.push({ type: 'h', level: heading[1].length, text: heading[2] }); i++; continue }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue }
    if (/^\s*>/.test(line)) {
      const body = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push({ type: 'quote', text: body.join(' ') })
      continue
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
      const head = cells(line)
      i += 2
      const rows = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]))
      blocks.push({ type: 'table', head, rows })
      continue
    }
    if (isList(line)) {
      const ordered = /^\s*\d/.test(line)
      const items = []
      while (i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (isList(lines[i])) items.push(lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, ''))
        else items[items.length - 1] += ' ' + lines[i].trim()
        i++
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }
    // Paragraph: always consume the current line so unmatched block syntax (a lone `|`, an empty `## `) cannot stall the loop.
    const body = []
    do body.push(lines[i++].trim())
    while (i < lines.length && lines[i].trim() && !/^(```|#{1,6}\s+\S|\s*>|\s*\|)/.test(lines[i]) && !isList(lines[i]))
    blocks.push({ type: 'p', text: body.join(' ') })
  }
  return blocks
}

/** @param {string} text @returns {(Node | string)[]} */
export function inline(text) {
  /** @type {(Node | string)[]} */
  const out = []
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|(?<![\p{L}\p{N}_])_[^_\s][^_]*_(?![\p{L}\p{N}_]))|(\[[^\]]+\]\([^)\s]+\))|(~~[^~]+~~)/gu
  let last = 0
  for (let m; (m = re.exec(text));) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    if (m[1]) out.push(h('code', null, t.slice(1, -1)))
    else if (m[2]) out.push(h('strong', null, ...inline(t.slice(2, -2))))
    else if (m[3]) out.push(h('em', null, ...inline(t.slice(1, -1))))
    else if (m[4]) {
      const [, label, url] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t) ?? []
      // Links are shown, not followed: the review surface is sandboxed.
      out.push(h('span', { class: 'md-link', title: url }, ...inline(label)))
    } else out.push(h('s', null, t.slice(2, -2)))
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** @param {Block} block @returns {HTMLElement} */
export function renderBlock(block) {
  switch (block.type) {
    case 'h': return h(`h${Math.min(6, block.level + 1)}`, { class: 'md-h' }, ...inline(block.text))
    case 'p': return h('p', null, ...inline(block.text))
    case 'quote': return h('blockquote', null, ...inline(block.text))
    case 'hr': return h('hr')
    case 'code': {
      const lang = languageOf('', block.lang)
      return h('pre', { class: 'md-code' }, h('code', null,
        block.text.split('\n').flatMap((line, n) => [
          ...(n ? ['\n'] : []),
          ...highlight(line, lang).map(([cls, t]) => (cls ? h('span', { class: cls }, t) : t)),
        ])))
    }
    case 'table': return h('div', { class: 'md-table-wrap' }, h('table', { class: 'md-table' },
      h('thead', null, h('tr', null, block.head.map(c => h('th', null, ...inline(c))))),
      h('tbody', null, block.rows.map(r => h('tr', null, r.map(c => h('td', null, ...inline(c))))))))
    case 'list': return h(block.ordered ? 'ol' : 'ul', null, block.items.map(item => {
      const task = /^\[([ xX])\]\s+/.exec(item)
      if (!task) return h('li', null, ...inline(item))
      return h('li', { class: 'task' }, h('span', { class: ['task-box', task[1] !== ' ' && 'done'] }), ...inline(item.slice(task[0].length)))
    }))
  }
  return h('div')
}

/** Plain-text excerpt of a block (for annotation quotes). @param {Block} block */
export function blockText(block) {
  switch (block.type) {
    case 'list': return block.items.join(' · ')
    case 'table': return block.head.join(' | ')
    case 'hr': return '—'
    default: return block.text
  }
}
