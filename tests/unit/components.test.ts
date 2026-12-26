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

describe('hostile or malformed data', () => {
  it('parses unmatched block syntax without stalling', () => {
    expect(parseBlocks('| standalone pipe')).toEqual([{ type: 'p', text: '| standalone pipe' }])
    expect(parseBlocks('## ')).toEqual([{ type: 'p', text: '##' }])
    expect(parseBlocks('| a |\n| b |\ntext').map(b => b.type)).toEqual(['p', 'p'])
    expect(parseBlocks('x\n## \ny')).toEqual([{ type: 'p', text: 'x ## y' }])
  })

  it('keeps snake_case identifiers literal while still italicizing _words_', () => {
    expect(inline('use max_line_length here').every(n => typeof n === 'string')).toBe(true)
    const em = inline('an _emphasized_ word').find(n => typeof n !== 'string') as HTMLElement
    expect(em.tagName).toBe('EM')
  })

  it('never resolves languages through the prototype chain', () => {
    expect(languageOf('a.constructor')).toBe('plain')
    expect(languageOf('x', 'toString')).toBe('plain')
    expect(highlight('const x = 1', 'toString')).toEqual([['', 'const x = 1']])
  })

  it('stores a finding decision for id "__proto__" as an own entry', async () => {
    const store = await createReviewStore({ bridge: createBridge({}), scope: 'proto' })
    store.decide('__proto__', 'accepted')
    expect(Object.hasOwn(store.draft.findingDecisions, '__proto__')).toBe(true)
    expect((store.draft.findingDecisions as any).status).toBeUndefined()
    store.decide('__proto__', 'open')
    expect(Object.keys(store.draft.findingDecisions)).toEqual([])
  })

  it('maps reserved or empty route ids to a safe segment', () => {
    expect(slug('__proto__')).toBe('pr')
    expect(slug('..')).toBe('pr')
    expect(normalize({ prs: [{ id: '__proto__', title: 'a', files: [] }, { title: 'b', files: [] }] }).prs[0].id).toBe('pr')
  })

  it('ignores empty translation keys and fractional heading levels', () => {
    const spec = normalize({ mode: 'spec', spec: { lang: '__proto__', markdown: 'x', translations: { '': { markdown: 'y' }, fr: { markdown: '## a' } } } }).spec!
    expect(spec.languages).toEqual(['__proto__', 'fr'])
    const levels = normalize({ mode: 'spec', spec: { sections: [{ title: 't', body: 'b', level: 2.5 }] } }).spec!
    expect(levels.variants.default.sections![0].level).toBe(2)
  })
})

describe('render lifecycle', () => {
  it('keeps the subscriber count constant across re-renders', async () => {
    const pr = normalize(compact).prs[0]
    const bridge = createBridge({})
    const store = await createReviewStore({ bridge, scope: 'leak' })
    let active = 0
    const subscribe = store.subscribe.bind(store)
    store.subscribe = fn => { active++; const off = subscribe(fn); return () => { active--; return off() } }
    const s = scope()
    const view = createFileView(pr.files[1], { pr, store, bridge, scope: s, mode: () => 'unified', showTier: false, findings: pr.findings })
    document.body.replaceChildren(view.el)
    const baseline = active
    for (let i = 0; i < 5; i++) view.render()
    store.decide(pr.findings[0].id, 'accepted')
    view.el.querySelector<HTMLButtonElement>('.ln[data-side="new"][data-line="3"]')!.click()
    expect(active).toBe(baseline)
    s.dispose()
    expect(active).toBe(0)
  })

  it('serializes concurrent context expansions and keeps line numbers contiguous', async () => {
    const lines = Array.from({ length: 560 }, (_, i) => `L${i + 1}`)
    const resolvers: (() => void)[] = []
    const visel = {
      request: async (method: string) => (method === 'kv.get' ? null : null),
      ready: Promise.resolve({}), log: async () => null,
      capability: {
        list: async () => ({ providers: [{ v: 1, id: 'visel-git', description: '', methods: { 'git.show': {} } }] }),
        call: (_p: string, _m: string, params: any) => new Promise(resolve => {
          resolvers.push(() => resolve({ content: lines.slice(params.startLine - 1, params.endLine).join('\n') + '\n' }))
        }),
      },
    }
    const bridge = createBridge({ visel })
    await bridge.capabilities()
    const pr = normalize(large).prs[0]
    const store = await createReviewStore({ bridge, scope: 'expand' })
    const view = createFileView(pr.files[1], { pr, store, bridge, scope: scope(), mode: () => 'unified', showTier: false, findings: [] })
    document.body.replaceChildren(view.el)
    const buttons = () => [...view.el.querySelectorAll<HTMLButtonElement>('.expand')]
    expect(buttons().length).toBe(3)
    buttons()[1].click()
    expect(buttons()[1].disabled).toBe(true)
    buttons()[0].click()
    buttons()[1].click()
    for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 0)); resolvers.shift()?.() }
    await new Promise(r => setTimeout(r, 0))
    const numbers = [...view.el.querySelectorAll('tr.line')].map(r => Number((r as HTMLElement).dataset.new)).filter(Boolean)
    expect(new Set(numbers).size).toBe(numbers.length)
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
    expect(numbers[0]).toBe(491)
  })

  it('hides expansion for added files', async () => {
    const visel = {
      request: async () => null, ready: Promise.resolve({}), log: async () => null,
      capability: { list: async () => ({ providers: [{ v: 1, id: 'visel-fs', description: '', methods: { 'fs.read': {} } }] }), call: async () => ({}) },
    }
    const bridge = createBridge({ visel })
    await bridge.capabilities()
    const pr = normalize(compact).prs[0]
    const store = await createReviewStore({ bridge, scope: 'added' })
    const view = createFileView(pr.files[1], { pr, store, bridge, scope: scope(), mode: () => 'unified', showTier: false, findings: [] })
    expect(view.el.querySelector('.expand')).toBeNull()
  })
})
