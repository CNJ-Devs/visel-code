import { describe, expect, it, vi } from 'vitest'
import { createReviewStore, reviewPayload, specPayload } from '../../templates/code-review/assets/js/annotations.js'
import { createBridge } from '../../templates/code-review/assets/js/bridge.js'
import { normalize } from '../../templates/code-review/assets/js/data.js'
import { large } from '../fixtures/data.mjs'

function fakeVisel(initial: Record<string, unknown> = {}) {
  const kv = new Map(Object.entries(initial))
  const submissions: unknown[] = []
  const request = vi.fn(async (method: string, params: any = {}) => {
    if (method === 'kv.get') return kv.get(params.name) ?? null
    if (method === 'kv.set') { kv.set(params.name, params.value); return null }
    if (method === 'submit') { submissions.push(params); return params }
    throw { code: -32601, message: 'Method not found' }
  })
  return {
    kv, submissions, request,
    visel: {
      request, ready: Promise.resolve({ submissions: [] }), log: vi.fn(async () => null), templateData: { pr: large.pr },
      capability: {
        list: async () => ({ providers: [{ v: 1, id: 'visel-git', description: '', methods: { 'git.diff': {} } }] }),
        call: vi.fn(async () => ({ files: [] })),
      },
    },
  }
}

describe('bridge adapter', () => {
  it('uses kv, submit, and capability grants through the standard bridge', async () => {
    const fake = fakeVisel()
    const bridge = createBridge({ visel: fake.visel })
    expect(bridge.available).toBe(true)
    expect(bridge.templateData).toBe(fake.visel.templateData)
    await bridge.capabilities()
    expect(bridge.can('visel-git', 'git.diff')).toBe(true)
    expect(bridge.can('visel-git', 'git.show')).toBe(false)
    await bridge.save('x', { a: 1 })
    expect(await bridge.load('x')).toEqual({ a: 1 })
    await bridge.submit({ type: 't' })
    expect(fake.request).toHaveBeenCalledWith('submit', { data: { type: 't' }, intent: 'main' })
  })

  it('degrades to memory when no bridge is present', async () => {
    const bridge = createBridge({})
    expect(bridge.available).toBe(false)
    await bridge.save('k', 1)
    expect(await bridge.load('k')).toBe(1)
    expect((await bridge.capabilities()).size).toBe(0)
    await expect(bridge.call('visel-git', 'git.diff')).rejects.toThrow('Capability unavailable')
  })
})

describe('review store', () => {
  it('persists drafts through kv and restores them', async () => {
    vi.useFakeTimers()
    const fake = fakeVisel()
    const bridge = createBridge({ visel: fake.visel })
    const store = await createReviewStore({ bridge, scope: 'pr:pr-72' })
    store.addAnnotation({ file: 'a.ts', side: 'new', startLine: 3, endLine: 5, tag: 'must-fix', body: 'Fix' })
    store.toggleViewed('a.ts')
    store.decide('f1', 'accepted')
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    const saved = fake.kv.get('code-review:pr:pr-72') as any
    expect(saved.annotations).toHaveLength(1)
    expect(saved.viewed).toEqual(['a.ts'])
    const again = await createReviewStore({ bridge: createBridge({ visel: fakeVisel({ 'code-review:pr:pr-72': saved }).visel }), scope: 'pr:pr-72' })
    expect(again.draft.annotations[0]).toMatchObject({ file: 'a.ts', startLine: 3, endLine: 5, tag: 'must-fix' })
    expect(again.isViewed('a.ts')).toBe(true)
  })

  it('ignores malformed persisted values', async () => {
    const bridge = createBridge({ visel: fakeVisel({ 'code-review:x': { annotations: [null, { body: 'no file' }], viewed: [1, 'b'] } }).visel })
    const store = await createReviewStore({ bridge, scope: 'x' })
    expect(store.draft.annotations).toEqual([])
    expect(store.draft.viewed).toEqual(['b'])
  })

  it('builds the code_review.submitted v1 payload', async () => {
    const pr = normalize(large).prs[0]
    const store = await createReviewStore({ bridge: createBridge({}), scope: 'p' })
    store.addAnnotation({ file: pr.files[1].path, side: 'new', startLine: 520, endLine: 522, tag: 'question', body: 'Why?' })
    store.addSpecAnnotation({ section: 'goal', block: 0, quote: 'Let an agent', tag: 'nit', body: 'Wording' })
    store.decide('f-budget', 'dismissed', 'Receipt attached')
    store.decide('f-docs-wording', 'accepted')
    store.decide('f-docs-wording', 'open')
    store.toggleViewed(pr.files[0].path)
    store.toggleViewed('not/in/pr.ts')
    store.setSummary('  Looks close.  ')
    const payload = reviewPayload({ pr, draft: store.draft, verdict: 'request_changes' })
    expect(payload).toEqual({
      type: 'code_review.submitted', v: 1, prId: 'pr-72', verdict: 'request_changes', summary: 'Looks close.',
      annotations: [{ id: expect.any(String), file: 'packages/core/src/templates.ts', startLine: 520, endLine: 522, side: 'new', tag: 'question', body: 'Why?' }],
      specAnnotations: [{ id: expect.any(String), section: 'goal', block: 0, quote: 'Let an agent', tag: 'nit', body: 'Wording' }],
      findingDecisions: { 'f-budget': { status: 'dismissed', note: 'Receipt attached' } },
      reviewedFiles: ['packages/core/src/protocol.ts'],
    })
    expect(specPayload({ spec: { id: 's' }, draft: store.draft, verdict: 'approve' })).toMatchObject({
      type: 'spec_review.submitted', v: 1, specId: 's', verdict: 'approve', annotations: [{ section: 'goal' }],
    })
  })
})

describe('persisted draft validation', () => {
  it('drops malformed finding decisions instead of crashing the payload', async () => {
    const bridge = createBridge({ visel: fakeVisel({ 'code-review:m': { findingDecisions: { f1: null, f2: { status: 'bogus' }, f3: { status: 'accepted', note: 'ok' } } } }).visel })
    const store = await createReviewStore({ bridge, scope: 'm' })
    expect(Object.keys(store.draft.findingDecisions)).toEqual(['f3'])
    const pr = normalize(large).prs[0]
    expect(reviewPayload({ pr, draft: store.draft, verdict: 'comment' }).findingDecisions).toEqual({ f3: { status: 'accepted', note: 'ok' } })
  })

  it('persists the submitted state immediately after submit', async () => {
    const fake = fakeVisel()
    const store = await createReviewStore({ bridge: createBridge({ visel: fake.visel }), scope: 's' })
    store.markSubmitted({ verdict: 'approve', at: 'now', count: 0 })
    await store.flush()
    expect((fake.kv.get('code-review:s') as any).submitted).toEqual({ verdict: 'approve', at: 'now', count: 0 })
  })
})
