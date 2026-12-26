// Rendered Markdown document with block-level annotations and an optional language switcher.
// Used by the PR "Spec" tab and the standalone spec review mode.

import { annotationCard, composer } from '../annotations.js'
import { h, icon, replace } from '../dom.js'
import { blockText, parseBlocks, renderBlock } from '../markdown.js'

/** @param {string} code */
export function languageName(code) {
  if (code === 'default') return 'Original'
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code)
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code
  } catch { return code }
}

/** Pick the variant matching the ambient locale, else the primary. @param {import('../data.js').SpecModel} spec */
export function preferredLanguage(spec, locale = document.documentElement.lang || navigator.language || '') {
  const lower = locale.toLowerCase()
  const primary = lower.split('-')[0]
  if (!primary) return spec.lang
  return spec.languages.find(l => l.toLowerCase() === lower) ??
    spec.languages.find(l => l !== 'default' && l.toLowerCase().split('-')[0] === primary) ?? spec.lang
}

/**
 * @param {{ spec: import('../data.js').SpecModel, store: import('../annotations.js').ReviewStore,
 *   scope: { add: (fn: () => void) => void }, showTitle?: boolean, onVariant?: (variant: import('../data.js').SpecVariant) => void }} ctx
 */
export function createSpecDoc(ctx) {
  const { spec, store } = ctx
  let lang = preferredLanguage(spec)
  let chosen = false
  /** @type {{ section: string, block: number, quote: string } | null} */
  let composing = null
  const root = h('div', { class: 'doc' })

  function render() {
    const variant = spec.variants[lang] ?? spec.variants[spec.lang]
    const switcher = spec.languages.length > 1
      ? h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Language' }, spec.languages.map(code => h('button', {
        type: 'button', role: 'radio', class: 'seg', 'aria-checked': String(code === lang), lang: code === 'default' ? undefined : code,
        onclick: () => { lang = code; chosen = true; composing = null; render() },
      }, languageName(code))))
      : null
    const sections = (variant.sections ?? []).map(section => {
      const blocks = parseBlocks(section.body)
      const notes = store.draft.specAnnotations.filter(a => a.section === section.id)
      return h('section', { class: 'doc-section', id: 'sec-' + section.id, dataset: { section: section.id } },
        section.title ? h(`h${Math.min(4, Math.max(2, section.level + 1))}`, { class: 'doc-h' },
          section.title,
          notes.length ? h('span', { class: 'doc-count' }, icon('comment', 12), String(notes.length)) : null) : null,
        blocks.map((block, index) => {
          const blockNotes = notes.filter(a => a.block === index)
          const active = composing && composing.section === section.id && composing.block === index
          return h('div', { class: ['doc-block', active && 'is-active'], dataset: { block: String(index) } },
            h('button', {
              class: 'doc-add', type: 'button', 'aria-label': 'Comment on this block', title: 'Comment',
              onclick: () => { composing = { section: section.id, block: index, quote: blockText(block).slice(0, 160) }; render() },
            }, '+'),
            renderBlock(block),
            blockNotes.map(a => annotationCard({ tag: a.tag, body: a.body, onDelete: () => store.removeSpecAnnotation(a.id) })),
            active && composing ? composer({
              label: section.title || 'Comment',
              onCancel: () => { composing = null; render() },
              onSave: ({ tag, body }) => {
                const target = /** @type {NonNullable<typeof composing>} */ (composing)
                composing = null
                store.addSpecAnnotation({ section: target.section, block: target.block, quote: target.quote, tag, body })
              },
            }) : null)
        }))
    })
    replace(root,
      ctx.showTitle || switcher ? h('div', { class: ['doc-top', !ctx.showTitle && 'doc-top-end'] },
        ctx.showTitle ? h('h2', { class: 'doc-title' }, variant.title ?? spec.title) : null,
        switcher) : null,
      sections)
    ctx.onVariant?.(variant)
  }

  const off = store.subscribe(change => { if (change.kind === 'spec') render() })
  ctx.scope.add(off)
  // Follow host locale changes until the reviewer picks a language.
  const onContext = () => {
    const next = preferredLanguage(spec)
    if (!chosen && next !== lang) { lang = next; composing = null; render() }
  }
  window.addEventListener('visel:context', onContext)
  ctx.scope.add(() => window.removeEventListener('visel:context', onContext))
  render()
  return root
}
