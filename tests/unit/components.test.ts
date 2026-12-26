// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createReviewStore } from '../../templates/code-review/assets/js/annotations.js'
import { createBridge } from '../../templates/code-review/assets/js/bridge.js'
import { changedRange, createFileView } from '../../templates/code-review/assets/js/components/diff-view.js'
import { findingCard } from '../../templates/code-review/assets/js/components/findings.js'
import { normalize } from '../../templates/code-review/assets/js/data.js'
import { highlight, languageOf } from '../../templates/code-review/assets/js/highlight.js'
import { inline, parseBlocks, renderBlock } from '../../templates/code-review/assets/js/markdown.js'
import { createRouter, slug } from '../../templates/code-review/assets/js/router.js'
import { compact, large } from '../fixtures/data.mjs'

const scope = () => {
  const fns: (() => void)[] = []
  return { add: (fn: () => void) => fns.push(fn), dispose: () => fns.forEach(fn => fn()) }
}

async function fileView(mode: 'unified' | 'split' = 'unified', data: any = compact, index = 0) {
  const pr = normalize(data).prs[0]
  const bridge = createBridge({})
  const store = await createReviewStore({ bridge, scope: 'test' })
  let current = mode
  const view = createFileView(pr.files[index], {
    pr, store, bridge, scope: scope(), mode: () => current, showTier: true,
    findings: pr.findings.filter(f => f.file === pr.files[index].path),
  })
  document.body.replaceChildren(view.el)
  return { pr, store, view, setMode: (m: 'unified' | 'split') => { current = m; view.render() } }
}

beforeEach(() => { document.body.replaceChildren() })

describe('diff view', () => {
  it('renders unified rows with gutters, signs, and syntax tokens', async () => {
    const { view } = await fileView()
    const rows = view.el.querySelectorAll('tr.line')
    expect(rows.length).toBe(18)
    expect(view.el.querySelectorAll('tr.line.add').length).toBe(7)
    expect(view.el.querySelectorAll('tr.line.del').length).toBe(3)
    expect(view.el.querySelector('.tok-keyword')?.textContent).toBe('const')
    expect(view.el.querySelector('.file-path')?.textContent).toBe('packages/core/src/urls.ts')
  })

  it('switches to split rows with paired replacements and intraline marks', async () => {
    const { view, setMode } = await fileView()
    setMode('split')
    expect(view.el.querySelector('table.diff-split')).not.toBeNull()
    const paired = [...view.el.querySelectorAll('tr.line.chg')].find(r => r.querySelector('td.code.del') && r.querySelector('td.code.add'))
    expect(paired?.querySelectorAll('mark.word').length).toBeGreaterThan(0)
  })

  it('opens a composer on line click, extends with shift-click, and saves an annotation', async () => {
    const { view, store } = await fileView()
    const button = (line: number) => view.el.querySelector<HTMLButtonElement>(`.ln[data-side="new"][data-line="${line}"]`)!
    button(9).click()
    expect(view.el.querySelector('.composer-target')?.textContent).toBe('Line 9')
    button(12).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(view.el.querySelector('.composer-target')?.textContent).toBe('Lines 9–12')
    expect(view.el.querySelectorAll('tr.line.sel').length).toBe(4)
    view.el.querySelector<HTMLButtonElement>('[data-tag="must-fix"]')!.click()
    const textarea = view.el.querySelector<HTMLTextAreaElement>('textarea')!
    textarea.value = 'Validate before decoding'
    textarea.dispatchEvent(new Event('input'))
    view.el.querySelector<HTMLFormElement>('form.composer')!.requestSubmit()
    expect(store.draft.annotations).toEqual([expect.objectContaining({ file: 'packages/core/src/urls.ts', side: 'new', startLine: 9, endLine: 12, tag: 'must-fix', body: 'Validate before decoding' })])
    expect(view.el.querySelector('.note-body')?.textContent).toBe('Validate before decoding')
    expect(view.el.querySelector('.composer')).toBeNull()
  })

  it('anchors deletions to the old side', async () => {
    const { view } = await fileView()
    view.el.querySelector<HTMLButtonElement>('.ln[data-side="old"][data-line="13"]')!.click()
    expect(view.el.querySelector('.composer-target')?.textContent).toBe('Old line 13')
  })

  it('collapses when marked viewed and shows inline findings at their line', async () => {
    const { view, store } = await fileView('unified', compact, 1)
    expect(view.el.querySelector('.finding-inline .finding-title')?.textContent).toContain('Uppercase escapes')
    store.toggleViewed('tests/urls.test.ts')
    expect(view.el.querySelector<HTMLElement>('.file-body')!.hidden).toBe(true)
    expect(view.isCollapsed()).toBe(true)
  })

  it('shows an offline message when a patch is omitted and no grant exists', async () => {
    const { view } = await fileView('unified', large, 10)
    expect(view.el.querySelector<HTMLElement>('.file-body')!.hidden).toBe(true)
    view.setCollapsed(false)
    expect(view.el.querySelector('.file-msg')?.textContent).toBe('Diff not included in review data.')
  })

  it('computes intraline ranges from common prefix and suffix', () => {
    expect(changedRange('foo(a, b)', 'foo(a, c)')).toEqual([7, 8])
    expect(changedRange('x = 1', 'x = 1 + y')).toEqual([5, 5])
    expect(changedRange('a', 'a')).toBeNull()
  })
})

describe('finding card', () => {
  it('records accept, dismiss toggles, and notes', async () => {
    const pr = normalize(large).prs[0]
    const store = await createReviewStore({ bridge: createBridge({}), scope: 'f' })
    const card = findingCard(pr.findings[0], { store, onJump: () => {} })
    document.body.append(card)
    const btn = (name: string) => [...card.querySelectorAll('button')].find(b => b.textContent?.includes(name))!
    btn('Accept').click()
    expect(store.draft.findingDecisions[pr.findings[0].id]).toEqual({ status: 'accepted' })
    expect(card.classList.contains('is-accepted')).toBe(true)
    btn('Accept').click()
    expect(store.draft.findingDecisions[pr.findings[0].id]).toBeUndefined()
    btn('Dismiss').click()
    btn('Note').click()
    const input = card.querySelector<HTMLInputElement>('input')!
    input.value = 'Tracked in #80'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(store.draft.findingDecisions[pr.findings[0].id]).toEqual({ status: 'dismissed', note: 'Tracked in #80' })
  })
})

describe('markdown and highlighting', () => {
  it('never interprets HTML from data', () => {
    const el = renderBlock(parseBlocks('<img src=x onerror=alert(1)> **bold** `code`')[0])
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toBe('<img src=x onerror=alert(1)> bold code')
    expect(el.querySelector('strong')?.textContent).toBe('bold')
  })

  it('parses lists, tasks, tables, and fences', () => {
    const blocks = parseBlocks('- [x] done\n- [ ] todo\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst a = 1\n```')
    expect(blocks.map(b => b.type)).toEqual(['list', 'table', 'code'])
    expect(renderBlock(blocks[0]).querySelectorAll('.task-box.done').length).toBe(1)
  })

  it('renders links as non-navigating text', () => {
    const nodes = inline('see [docs](https://example.com)')
    const link = nodes.find(n => typeof n !== 'string') as HTMLElement
    expect(link.tagName).toBe('SPAN')
    expect(link.title).toBe('https://example.com')
  })

  it('tokenizes common languages', () => {
    expect(languageOf('a/b.tsx')).toBe('js')
    expect(languageOf('Dockerfile')).toBe('sh')
    expect(highlight('return "x" // c', 'js').map(t => t[0])).toEqual(['tok-keyword', '', 'tok-string', '', 'tok-comment'])
    expect(highlight('  "key": 1', 'json').map(t => t[0])).toContain('tok-prop')
  })
})

describe('router', () => {
  it('parses and builds routes relative to the pack root, including Visel mounts', () => {
    const pushed: unknown[] = []
    let popstate: (e: { state: unknown }) => void = () => {}
    const win = {
      location: { pathname: '/__visel__/k~abc/pr/72' },
      addEventListener: (_: string, fn: typeof popstate) => { popstate = fn },
      history: { state: null, replaceState() {}, pushState: (state: unknown) => pushed.push(state) },
    }
    const router = createRouter('http://x/__visel__/k~abc/', win)
    expect(router.current()).toEqual({ view: 'pr', id: '72' })
    // The sandboxed location never changes; the route travels in history state.
    router.go({ view: 'root' })
    expect(router.current()).toEqual({ view: 'root' })
    expect(pushed).toEqual([{ route: { view: 'root' } }])
    popstate({ state: { route: { view: 'pr', id: 'pr-41' } } })
    expect(router.current()).toEqual({ view: 'pr', id: 'pr-41' })
    popstate({ state: null })
    expect(router.current()).toEqual({ view: 'pr', id: '72' })
    expect(router.parse('/__visel__/k~abc/')).toEqual({ view: 'root' })
    expect(router.parse('/__visel__/k/pr/pr-41')).toEqual({ view: 'pr', id: 'pr-41' })
    expect(router.href({ view: 'pr', id: 'a b' })).toBe('http://x/__visel__/k~abc/pr/a-b')
    expect(slug('%2e/x')).toBe('2e-x')
  })
})
