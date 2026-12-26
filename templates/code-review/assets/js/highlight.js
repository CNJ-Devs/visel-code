// Lightweight line tokenizer for diff highlighting. Not a parser: good enough to separate
// keywords, strings, comments, numbers and punctuation for common review languages.

/** @typedef {[string, string]} Token  [className, text] */

const KEYWORDS = Object.assign(Object.create(null), {
  js: 'as async await break case catch class const continue debugger default delete do else enum export extends false finally for from function get if implements import in instanceof interface let new null of private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield',
  py: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield',
  go: 'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var',
  rs: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  sh: 'case do done elif else esac export fi for function if in local return set then until while',
  css: 'important inherit initial unset none auto',
  json: 'true false null',
  yaml: 'true false null yes no on off',
})

/** @type {Record<string, string>} */
const EXT = Object.assign(Object.create(null), {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  py: 'py', go: 'go', rs: 'rs', sh: 'sh', bash: 'sh', zsh: 'sh', css: 'css', scss: 'css', less: 'css',
  json: 'json', jsonc: 'json', yml: 'yaml', yaml: 'yaml', md: 'md', markdown: 'md', html: 'html', htm: 'html', svg: 'html', xml: 'html',
  java: 'js', kt: 'js', swift: 'js', c: 'js', h: 'js', cc: 'js', cpp: 'js', hpp: 'js', cs: 'js', rb: 'py', toml: 'yaml',
})

const sets = new Map(Object.entries(KEYWORDS).map(([k, v]) => [k, new Set(v.split(' '))]))

/** @param {string} path @param {string} [explicit] */
export function languageOf(path, explicit) {
  if (explicit) return EXT[explicit] ?? (sets.has(explicit) || explicit === 'md' || explicit === 'html' ? explicit : 'plain')
  const name = path.split('/').pop() ?? ''
  if (name === 'Dockerfile' || name === 'Makefile') return 'sh'
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() ?? '' : ''
  return EXT[ext] ?? 'plain'
}

const LINE_COMMENT = new Map([['js', '//'], ['go', '//'], ['rs', '//'], ['py', '#'], ['sh', '#'], ['yaml', '#']])

/**
 * @param {string} text
 * @param {string} lang
 * @returns {Token[]}
 */
export function highlight(text, lang) {
  if (lang === 'html') return highlightMarkup(text)
  if (!sets.has(lang) || !text) return [['', text]]
  const keywords = sets.get(lang) ?? new Set()
  const comment = LINE_COMMENT.get(lang) ?? null
  /** @type {Token[]} */
  const out = []
  let i = 0
  let plain = ''
  const flush = () => { if (plain) { out.push(['', plain]); plain = '' } }
  while (i < text.length) {
    const ch = text[i]
    const rest = text.slice(i)
    if (comment && rest.startsWith(comment)) { flush(); out.push(['tok-comment', rest]); return out }
    if ((lang === 'js' || lang === 'css' || lang === 'go' || lang === 'rs') && rest.startsWith('/*')) {
      flush()
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      out.push(['tok-comment', text.slice(i, stop)])
      i = stop
      continue
    }
    // Continuation line of a block comment (` * text`).
    if (i === 0 && (lang === 'js' || lang === 'css') && /^\s*\*(\s|\/|$)/.test(text)) {
      out.push(['tok-comment', text]); return out
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      flush()
      let j = i + 1
      while (j < text.length && text[j] !== ch) j += text[j] === '\\' ? 2 : 1
      const value = text.slice(i, Math.min(j + 1, text.length))
      const isKey = lang === 'json' && /^\s*:/.test(text.slice(j + 1))
      out.push([isKey ? 'tok-prop' : 'tok-string', value])
      i = j + 1
      continue
    }
    if (/[0-9]/.test(ch) && !/[\w$]/.test(text[i - 1] ?? '')) {
      flush()
      const m = /^(0x[\da-f]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)[a-z]*/i.exec(rest)
      const value = m ? m[0] : ch
      out.push(['tok-number', value])
      i += value.length
      continue
    }
    if (/[A-Za-z_$@]/.test(ch) && !/[\w$]/.test(text[i - 1] ?? '')) {
      const m = /^[@A-Za-z_$][\w$-]*/.exec(rest)
      let word = m ? m[0] : ch
      if (lang !== 'css' && lang !== 'yaml') word = word.replace(/-.*$/, '')
      flush()
      if (keywords.has(word)) out.push(['tok-keyword', word])
      else if (lang === 'yaml' && /^\s*:/.test(text.slice(i + word.length))) out.push(['tok-prop', word])
      else if (lang === 'css' && /^\s*:/.test(text.slice(i + word.length)) && !/[{]/.test(text.slice(i))) out.push(['tok-prop', word])
      else if (text[i + word.length] === '(') out.push(['tok-fn', word])
      else if (/^[A-Z][a-z0-9]/.test(word) && lang !== 'yaml') out.push(['tok-type', word])
      else out.push(['', word])
      i += word.length
      continue
    }
    plain += ch
    i++
  }
  flush()
  return out
}

/** @param {string} text @returns {Token[]} */
function highlightMarkup(text) {
  /** @type {Token[]} */
  const out = []
  const re = /(<!--.*?-->)|(<\/?)([\w-]+)|([\w-:]+)(=)("[^"]*"|'[^']*')|(\/?>)/g
  let last = 0
  for (let m; (m = re.exec(text));) {
    if (m.index > last) out.push(['', text.slice(last, m.index)])
    if (m[1]) out.push(['tok-comment', m[1]])
    else if (m[3]) { out.push(['tok-punct', m[2]]); out.push(['tok-keyword', m[3]]) }
    else if (m[4]) { out.push(['tok-prop', m[4]]); out.push(['', m[5]]); out.push(['tok-string', m[6]]) }
    else out.push(['tok-punct', m[7]])
    last = re.lastIndex
  }
  if (last < text.length) out.push(['', text.slice(last)])
  return out
}
