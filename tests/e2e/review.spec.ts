import { batch, compact, headFiles, large, lazy, lazyPatches, spec } from '../fixtures/data.mjs'
import { calls, expect, submissions, test } from './fixtures.js'

test.describe('compact review', () => {
  test('renders a single column with no rail, hub, or tabs', async ({ open }) => {
    const page = await open(compact)
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'compact')
    await expect(page.locator('.rail, [role="tablist"][aria-orientation], .hub')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(compact.pr.title)
    await expect(page.locator('.pr-meta')).toContainText('+27')
    await expect(page.locator('.pr-meta')).toContainText('2 files')
    await expect(page.locator('section.file')).toHaveCount(2)
    await expect(page.getByRole('button', { name: '3 checks passed' })).toBeVisible()
  })

  test('line-range annotation persists across reload and submits a structured payload', async ({ open }) => {
    const page = await open(compact)
    const file = page.locator('section.file').first()
    await file.locator('.ln[data-side="new"][data-line="9"]').click()
    await file.locator('.ln[data-side="new"][data-line="11"]').click({ modifiers: ['Shift'] })
    await expect(file.locator('.composer-target')).toHaveText('Lines 9–11')
    await file.getByRole('radio', { name: 'Must fix' }).click()
    await file.getByRole('textbox', { name: 'Comment' }).fill('Decode once, then validate.')
    await file.getByRole('button', { name: 'Comment', exact: true }).click()
    await expect(file.locator('.note-body')).toHaveText('Decode once, then validate.')
    await page.getByRole('textbox', { name: 'Review summary' }).fill('One blocker.')
    await page.waitForTimeout(400)

    await page.reload()
    await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true')
    await expect(page.locator('.note-body')).toHaveText('Decode once, then validate.')
    await expect(page.getByRole('textbox', { name: 'Review summary' })).toHaveValue('One blocker.')

    await page.locator('.strip .finding').getByRole('button', { name: 'Accept' }).click()
    await expect(page.locator('.finding-inline')).toHaveClass(/is-accepted/)
    await page.getByRole('button', { name: 'Request changes' }).click()
    await expect(page.locator('.decision-done')).toHaveText('Changes requested · 1 comment sent')
    const [entry] = await submissions(page)
    expect(entry.intent).toBe('main')
    expect(entry.data).toEqual({
      type: 'code_review.submitted', v: 1, prId: 'pr-41', verdict: 'request_changes', summary: 'One blocker.',
      annotations: [{ id: expect.any(String), file: 'packages/core/src/urls.ts', startLine: 9, endLine: 11, side: 'new', tag: 'must-fix', body: 'Decode once, then validate.' }],
      findingDecisions: { 'f-encoded-dot': { status: 'accepted' } },
      reviewedFiles: [],
    })
  })

  test('shows a submit error without losing the draft', async ({ open }) => {
    const page = await open(compact, { failSubmit: true })
    await page.getByRole('button', { name: 'Approve' }).click()
    await expect(page.getByRole('alert')).toHaveText('Internal error')
    await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })
})

test.describe('full workbench', () => {
  test('shows only tabs with data and a complete file inventory', async ({ open }) => {
    const page = await open(large)
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'full')
    await expect(page.locator('.tabs').getByRole('tab')).toHaveText(['Overview', 'Commits5', 'Spec', 'Files12'])
    await expect(page.locator('.inv-item')).toHaveCount(12)
    await expect(page.locator('.pr-meta')).toContainText('+332')
    await expect(page.locator('.pr-meta')).toContainText('−49')
    await expect(page.locator('.tile')).toHaveCount(3)

    const bare = await open({ pr: { title: 'No extras', files: Array.from({ length: 4 }, (_, i) => ({ path: `src/f${i}.ts`, additions: 1, deletions: 0 })) } })
    await expect(bare.locator('.tabs').getByRole('tab')).toHaveText(['Overview', 'Files4'])
  })

  test('finding jumps to its diff line and records a decision', async ({ open }) => {
    const page = await open(large)
    await page.locator('.findings-list .finding', { hasText: 'Empty grant check' }).getByRole('button', { name: /grants\.ts:47/ }).click()
    await expect(page.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true')
    const row = page.locator('section.file[data-path="packages/core/src/grants.ts"] tr.line[data-new="47"]')
    await expect(row).toBeInViewport()
    await expect(row).toHaveClass(/flash/)
    const inline = page.locator('section.file[data-path="packages/core/src/grants.ts"] .finding-inline', { hasText: 'Empty grant check' })
    await inline.getByRole('button', { name: 'Dismiss' }).click()
    await expect(inline).toHaveClass(/is-dismissed/)
  })

  test('severity filter narrows the findings list', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('tab', { name: /Medium/ }).click()
    await expect(page.locator('.findings-list .finding')).toHaveCount(2)
  })

  test('commit and chapter filters scope the diff list', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('tab', { name: /Commits/ }).click()
    await page.locator('.commit', { hasText: 'validate grants' }).getByRole('button', { name: '2 files' }).click()
    await expect(page.locator('section.file:visible')).toHaveCount(2)
    await expect(page.locator('.filter-chip')).toContainText('b83d7e1')
    await page.getByRole('button', { name: 'Clear commit filter' }).click()
    await expect(page.locator('section.file:visible')).toHaveCount(12)

    await page.getByRole('tab', { name: 'Overview' }).click()
    await page.getByRole('button', { name: 'Start' }).click()
    await expect(page.locator('.tour-step')).toHaveText('Chapter 1 of 4')
    await expect(page.locator('section.file:visible')).toHaveCount(1)
    await page.getByRole('button', { name: 'Next chapter' }).click()
    await expect(page.locator('.tour-title')).toHaveText('Registry validates grants against the pack hint')
    await expect(page.locator('section.file:visible')).toHaveCount(2)
  })

  test('search, tier, and status filters work on the inventory', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('tab', { name: /Files/ }).click()
    await page.getByRole('searchbox', { name: 'Filter files' }).fill('grants')
    await expect(page.locator('.inv-item')).toHaveCount(3)
    await page.getByRole('searchbox', { name: 'Filter files' }).fill('')
    await page.locator('.pill', { hasText: 'Redline' }).click()
    await expect(page.locator('.inv-item')).toHaveCount(3)
    await page.locator('.pill', { hasText: 'Added' }).click()
    await expect(page.locator('.inv-item')).toHaveCount(1)
  })

  test('typing in the file filter keeps focus and never triggers shortcuts', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('tab', { name: /Files/ }).click()
    const search = page.getByRole('searchbox', { name: 'Filter files' })
    await search.click()
    await search.pressSequentially('grants')
    await expect(search).toHaveValue('grants')
    await expect(search).toBeFocused()
    await expect(page.locator('.inv-item')).toHaveCount(3)
    await expect(page.locator('section.file:visible table.diff-split').first()).toBeVisible()
    await expect(page.locator('section.file:visible table.diff-unified')).toHaveCount(0)
    await expect(page.locator('.inv-foot')).toContainText('0 of 12 viewed')
  })

  test('finding notes take focus and save on Enter', async ({ open }) => {
    const page = await open(large)
    const card = page.locator('.findings-list .finding', { hasText: 'Defensive copy' })
    await card.getByRole('button', { name: 'Note', exact: true }).click()
    const input = card.getByRole('textbox', { name: 'Finding note' })
    await expect(input).toBeFocused()
    await input.pressSequentially('Cache later; not hot yet.')
    await input.press('Enter')
    await expect(card.locator('.finding-note')).toContainText('Cache later; not hot yet.')
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
  })

  test('shortcuts pause while the checks drawer is open', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('button', { name: '1 of 6 checks failed' }).click()
    await page.keyboard.press('j')
    await page.keyboard.press('u')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: /Files/ }).click()
    await expect(page.locator('table.diff-split').first()).toBeVisible()
  })

  test('keyboard shortcuts move between files, toggle viewed, and switch layouts', async ({ open }) => {
    const page = await open(large)
    await page.keyboard.press('j')
    await expect(page.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('j')
    await expect(page.locator('.inv-item.is-current')).toContainText('templates.ts')
    await page.keyboard.press('v')
    await expect(page.locator('section.file[data-path="packages/core/src/templates.ts"] .file-body')).toBeHidden()
    await expect(page.locator('.inv-foot')).toContainText('1 of 12 viewed')
    await page.keyboard.press('u')
    await expect(page.locator('table.diff-unified').first()).toBeVisible()
    await page.keyboard.press('s')
    await expect(page.locator('table.diff-split').first()).toBeVisible()
    await page.keyboard.press('n')
    await expect(page.locator('section.file[data-path="packages/core/src/templates.ts"] tr.line[data-new="525"]')).toBeInViewport()
  })

  test('receipts drawer shows raw output and closes on Escape', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('button', { name: '1 of 6 checks failed' }).click()
    const drawer = page.getByRole('dialog', { name: 'Checks' })
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('.receipt')).toHaveCount(6)
    await expect(drawer.locator('.receipt[data-status="fail"] pre')).toContainText('granted applet lists only granted methods')
    await expect(drawer.locator('.receipt[data-status="pass"] details').first()).not.toHaveAttribute('open')
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
  })

  test('spec tab offers a language switch only when translations exist', async ({ open }) => {
    const page = await open(large)
    await page.getByRole('tab', { name: 'Spec' }).click()
    const lang = page.getByRole('radiogroup', { name: 'Language' })
    await expect(lang.getByRole('radio')).toHaveText(['English', '中文（中国）'])
    await lang.getByRole('radio', { name: '中文（中国）' }).click()
    await expect(page.locator('#panel-spec')).toContainText('让 agent 在一次请求中完成模板实例化与能力授权')

    const noTranslations = await open({ ...large, pr: { ...large.pr, spec: undefined } })
    await noTranslations.getByRole('tab', { name: 'Description' }).click()
    await expect(noTranslations.getByRole('radiogroup', { name: 'Language' })).toHaveCount(0)
    await expect(noTranslations.locator('#panel-spec')).toContainText('Agents had to call')
  })

  test('picks the translation matching the ambient locale', async ({ open }) => {
    const page = await open(large, { locale: 'zh-CN' })
    await page.getByRole('tab', { name: 'Spec' }).click()
    await expect(page.getByRole('radio', { name: '中文（中国）' })).toHaveAttribute('aria-checked', 'true')
  })
})

test.describe('capabilities', () => {
  test('loads omitted patches lazily through visel-git', async ({ open }) => {
    const page = await open(lazy, { grants: { 'visel-git': ['git.diff'] }, patches: lazyPatches })
    await page.getByRole('tab', { name: /Files/ }).click()
    const file = page.locator('section.file[data-path="packages/core/src/protocol.ts"]')
    await expect(file.locator('tr.line.add')).toHaveCount(1)
    expect(await calls(page)).toContain('capability.call')
  })

  test('falls back to an offline message without grants', async ({ open }) => {
    const page = await open(lazy)
    await page.getByRole('tab', { name: /Files/ }).click()
    await expect(page.locator('section.file[data-path="packages/core/src/protocol.ts"] .file-msg')).toHaveText('Diff not included in review data.')
    await expect(page.locator('.expand')).toHaveCount(0)
  })

  test('expands unchanged context through git.show', async ({ open }) => {
    const page = await open(large, { grants: { 'visel-git': ['git.show'] }, files: headFiles })
    await page.getByRole('tab', { name: /Files/ }).click()
    const file = page.locator('section.file[data-path="packages/core/src/templates.ts"]')
    await expect(file.locator('tr.line[data-new="510"]')).toHaveCount(0)
    await file.locator('tr.hunk-row').first().getByRole('button', { name: 'Show 20 more lines' }).click()
    await expect(file.locator('tr.line[data-new="510"] td.code').last()).toContainText('templates.ts line 510')
    await expect(file.locator('tr.line[data-new="491"]')).toHaveCount(1)
  })
})

test.describe('batch hub', () => {
  test('lists every PR and routes into a single review and back', async ({ open, origin }) => {
    const page = await open(batch)
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'hub')
    await expect(page.locator('.hub-body .hub-row')).toHaveCount(4)
    await expect(page.locator('.hub-row[data-pr="pr-72"] .gate-badge')).toHaveText('1 of 6 failed')
    await page.locator('.hub-row[data-pr="pr-41"]').click()
    await expect(page).toHaveURL(origin + '/pr/pr-41')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(compact.pr.title)
    await page.getByRole('link', { name: '4 pull requests' }).click()
    await expect(page).toHaveURL(origin + '/')
    await expect(page.locator('.hub-body .hub-row')).toHaveCount(4)
    await page.goBack()
    await expect(page).toHaveURL(origin + '/pr/pr-41')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(compact.pr.title)
  })

  test('deep links survive reload and progress shows on the hub', async ({ open, origin }) => {
    const page = await open(batch, { path: '/pr/pr-77' })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clarify template packs in README')
    await page.getByRole('checkbox', { name: /Mark README.md as viewed/ }).check()
    await page.getByRole('button', { name: 'Approve' }).click()
    await expect(page.locator('.decision-done')).toContainText('Approved')
    await page.getByRole('link', { name: '4 pull requests' }).click()
    await expect(page).toHaveURL(origin + '/')
    await expect(page.locator('.hub-row[data-pr="pr-77"] .verdict')).toHaveText('Approved')
  })

  test('a single PR ignores unknown /pr routes instead of showing a hub', async ({ open }) => {
    const page = await open(compact, { path: '/pr/does-not-exist' })
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'compact')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(compact.pr.title)
  })

  test('never renders the hub for a single PR', async ({ open }) => {
    const page = await open({ mode: 'multi-pr', prs: [compact.pr] })
    await expect(page.locator('.hub')).toHaveCount(0)
    await expect(page.locator('.crumb-link')).toHaveCount(0)
  })
})

test.describe('spec review', () => {
  test('annotates blocks and submits spec_review.submitted', async ({ open }) => {
    const page = await open(spec)
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'spec')
    const block = page.locator('.doc-section[data-section="open-questions"] .doc-block').first()
    await block.hover()
    await block.getByRole('button', { name: 'Comment on this block' }).click()
    await page.getByRole('radio', { name: 'Question' }).click()
    await page.getByRole('textbox', { name: 'Comment' }).fill('Cap compact at 3 files regardless.')
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(block.locator('.note-body')).toHaveText('Cap compact at 3 files regardless.')
    await page.getByRole('button', { name: 'Comment', exact: true }).last().click()
    const [entry] = await submissions(page)
    expect(entry.data).toMatchObject({
      type: 'spec_review.submitted', v: 1, specId: 'plan-code-review-pack', verdict: 'comment',
      annotations: [{ section: 'open-questions', block: 0, tag: 'question', body: 'Cap compact at 3 files regardless.', quote: expect.stringContaining('layout: "compact"') }],
    })
  })
})

test.describe('theme', () => {
  test('follows ambient theme from the bridge', async ({ open }) => {
    const page = await open(compact, { theme: 'dark' })
    const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(dark).toBe('rgb(13, 15, 18)')
    await page.evaluate(() => (window as any).__harness.setTheme('light'))
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(244, 245, 247)')
  })
})

test.describe('responsive side-pane layout', () => {
  test('keeps full-workbench tabs accessible, sticky headers unclipped, and decision controls non-overflowing across narrow widths', async ({ open }) => {
    const page = await open(large)
    await page.setViewportSize({ width: 440, height: 860 })
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'full')
    await expect(page.locator('.inventory')).toBeHidden()
    const filesTab = page.locator('.tabs').getByRole('tab', { name: /Files/ })
    await expect(filesTab).toBeVisible()
    await filesTab.click()
    await expect(page.locator('section.file').first()).toBeVisible()

    // Scroll past the first file's top inside .main-scroll and confirm sticky .file-head sits flush (0 ± 1px)
    await page.locator('.main-scroll').evaluate(ms => {
      const firstFile = ms.querySelector('section.file')!
      ms.scrollTop += Math.ceil(firstFile.getBoundingClientRect().top - ms.getBoundingClientRect().top) + 120
    })
    const stickyDelta = await page.evaluate(() => {
      const ms = document.querySelector('.main-scroll')!.getBoundingClientRect()
      const fh = document.querySelector('.file-head')!.getBoundingClientRect()
      return Math.round(fh.top - ms.top)
    })
    expect(Math.abs(stickyDelta)).toBeLessThanOrEqual(1)

    // Decision metadata stays readable both before and after submit, and fits at 360px with zero horizontal overflow
    const beforeSubmit = await page.locator('.decision-counts').evaluate(el => ({
      scrollW: el.scrollWidth, clientW: el.clientWidth, text: el.textContent,
    }))
    expect(beforeSubmit.text).toContain('0/12 viewed')
    expect(beforeSubmit.scrollW).toBeLessThanOrEqual(beforeSubmit.clientW + 1)

    await page.getByRole('button', { name: 'Request changes' }).click()
    await expect(page.locator('.decision-done')).toBeVisible()
    const afterSubmit = await page.locator('.decision-counts').evaluate(el => ({
      scrollW: el.scrollWidth, clientW: el.clientWidth,
    }))
    expect(afterSubmit.scrollW).toBeLessThanOrEqual(afterSubmit.clientW + 1)

    await page.setViewportSize({ width: 360, height: 860 })
    const narrow360 = await page.evaluate(() => {
      const inner = document.querySelector('.decision-inner')!.getBoundingClientRect()
      const btns = [...document.querySelectorAll('.decision-actions button')].map(b => b.getBoundingClientRect())
      return {
        docScrollW: document.documentElement.scrollWidth,
        winW: window.innerWidth,
        allButtonsContained: btns.every(b => b.left >= inner.left - 1 && b.right <= inner.right + 1),
      }
    })
    expect(narrow360.docScrollW).toBeLessThanOrEqual(narrow360.winW)
    expect(narrow360.allButtonsContained).toBe(true)
  })

  test('wraps compact PR header cleanly and keeps sticky file headers unclipped at 440px', async ({ open }) => {
    const page = await open(compact)
    await page.setViewportSize({ width: 440, height: 860 })
    await expect(page.locator('#app')).toHaveAttribute('data-view', 'compact')
    const headMainW = await page.locator('.pr-head-main').evaluate(el => Math.round(el.getBoundingClientRect().width))
    expect(headMainW).toBeGreaterThanOrEqual(300)
    await page.locator('.main-scroll').evaluate(ms => {
      const firstFile = ms.querySelector('section.file')!
      ms.scrollTop += Math.ceil(firstFile.getBoundingClientRect().top - ms.getBoundingClientRect().top) + 120
    })
    const stickyDelta = await page.evaluate(() => {
      const ms = document.querySelector('.main-scroll')!.getBoundingClientRect()
      const fh = document.querySelector('.file-head')!.getBoundingClientRect()
      return Math.round(fh.top - ms.top)
    })
    expect(Math.abs(stickyDelta)).toBeLessThanOrEqual(1)
  })
})
