#!/usr/bin/env node
// Local-only verification against a real @visel/core checkout (not part of CI: the package is unpublished).
// Discovers the pack through the filesystem convention, instantiates it, and drives it in Chromium
// through the real sandboxed bridge.
// Usage: VISEL_CORE=../visel/packages/core node scripts/verify-core.mjs [--out <dir>]

import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { batch, large } from '../tests/fixtures/data.mjs'
import { executablePath } from '../tests/harness/browser.mjs'

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)))
const { values } = parseArgs({ options: { out: { type: 'string' } } })
const core = resolve(process.env.VISEL_CORE ?? join(repo, '../visel/packages/core'))
const entry = join(core, 'dist/index.js')
if (!existsSync(join(core, 'dist/templates.js'))) {
  console.error(`@visel/core build not found at ${core}/dist. Build it (pnpm --dir <visel> build) or set VISEL_CORE.`)
  process.exit(2)
}
const { startRuntime } = await import(pathToFileURL(entry).href)

const dataDir = mkdtempSync(join(tmpdir(), 'visel-code-core-'))
async function boot() {
  for (let attempt = 0; attempt < 10; attempt++) {
    try { return await startRuntime({ dataDir, port: randomInt(49152, 65536), templateDirs: [join(repo, 'templates')] }) }
    catch (error) { if (/** @type {any} */ (error)?.cause?.code !== 'EADDRINUSE') throw error }
  }
  throw new Error('No free port for the runtime')
}
const runtime = await boot()
const session = runtime.store.openSession()
let id = 0
async function rpc(method, params) {
  const response = await fetch(runtime.origin + '/rpc', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  })
  return response.json()
}
const step = (name) => console.log('✓ ' + name)

const browser = await chromium.launch({ executablePath: executablePath() })
try {
  const list = await rpc('template.list', {})
  assert.ok(list.result.templates.some(t => t.id === 'code-review'), 'template.list includes code-review')
  step('template.list discovers code-review from templates/')

  const detail = await rpc('template.get', { id: 'code-review' })
  assert.match(detail.result.instructions, /templateData/)
  for (const file of ['index.html', 'js/app.js', 'styles/tokens.css']) assert.ok(detail.result.fileList.includes(file), file)
  assert.deepEqual(detail.result.requiresCapabilities.map(c => c.provider), ['visel-git', 'visel-fs'])
  step(`template.get returns instructions and ${detail.result.fileList.length} assets`)

  const invalid = await rpc('template.instantiate', { templateId: 'code-review', key: 'bad', title: 'Bad', data: { pr: { files: [] } } })
  assert.equal(invalid.error?.message, 'Invalid template data')
  step('dataSchema rejects a PR without a title')

  const full = await rpc('template.instantiate', { templateId: 'code-review', key: 'review', title: 'PR #72', data: large })
  assert.equal(full.result?.templateId, 'code-review', JSON.stringify(full))
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(runtime.origin + '/solo/review?__visel_grant=' + full.result.launchGrant)
  const frame = page.frameLocator('iframe')
  await frame.locator('#app[data-ready="true"]').waitFor()
  assert.equal(await frame.locator('#app').getAttribute('data-view'), 'full')
  assert.deepEqual(await frame.locator('.tabs [role="tab"]').allTextContents(), ['Overview', 'Commits5', 'Spec', 'Files12'])
  await page.waitForFunction(() => getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(21, 24, 30)')
  assert.equal(Math.round((await page.locator('header').boundingBox()).height), 42)
  await page.locator('#theme').click()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(255, 255, 255)')
  await page.locator('#theme').click()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(21, 24, 30)')
  step('full workbench renders inside the sandboxed frame with harmonized light/dark outer chrome')

  const cleared = await rpc('template.instantiate', { templateId: 'code-review', key: 'review-plain', title: 'Plain', data: large, chrome: null })
  assert.equal(cleared.result?.chrome, undefined)
  const plainPage = await context.newPage()
  await plainPage.goto(runtime.origin + '/solo/review-plain?__visel_grant=' + cleared.result.launchGrant)
  await plainPage.frameLocator('iframe').locator('#app[data-ready="true"]').waitFor()
  assert.equal(Math.round((await plainPage.locator('header').boundingBox()).height), 44)
  await plainPage.waitForFunction(() => getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(9, 9, 11)')
  await plainPage.close()
  step('chrome: null preserves built-in Visel chrome without full-view clobbering')

  await frame.locator('.tabs').getByRole('tab', { name: /Files/ }).click()
  await frame.locator('.main-scroll').evaluate(el => { el.scrollTop = 120 })
  await page.waitForFunction(() => document.body.classList.contains('chrome-scrolled'))
  await frame.locator('.main-scroll').evaluate(el => { el.scrollTop = 0 })
  await page.waitForFunction(() => !document.body.classList.contains('chrome-scrolled'))
  step('scrolling .main-scroll triggers outer chrome onScroll transition')
  const file = frame.locator('section.file[data-path="packages/core/src/grants.ts"]')
  await file.locator('.ln[data-side="new"][data-line="44"]').click()
  await file.locator('.ln[data-side="new"][data-line="46"]').click({ modifiers: ['Shift'] })
  await file.getByRole('textbox', { name: 'Comment' }).fill('Validate raw grants before toMap.')
  await file.getByRole('button', { name: 'Comment', exact: true }).click()
  await page.waitForTimeout(500)
  await page.reload()
  await frame.locator('#app[data-ready="true"]').waitFor()
  await frame.locator('.note-body', { hasText: 'Validate raw grants before toMap.' }).waitFor({ state: 'attached' })
  step('annotation persists across reload through kv')

  await frame.getByRole('button', { name: 'Approve' }).click()
  await frame.locator('.decision-done').waitFor()
  const submissions = runtime.store.state('review').submissions
  assert.equal(submissions.length, 1)
  assert.equal(submissions[0].intent, 'main')
  assert.equal(submissions[0].data.type, 'code_review.submitted')
  assert.equal(submissions[0].data.verdict, 'approve')
  assert.deepEqual(submissions[0].data.annotations.map(a => [a.file, a.startLine, a.endLine, a.side]), [['packages/core/src/grants.ts', 44, 46, 'new']])
  step('submit delivers code_review.submitted v1 to the runtime store')
  if (values.out) {
    mkdirSync(values.out, { recursive: true })
    await frame.locator('.tabs').getByRole('tab', { name: 'Overview' }).click()
    await page.screenshot({ path: join(values.out, 'core-solo-full.png') })
  }

  const hub = await rpc('template.instantiate', { templateId: 'code-review', key: 'batch', title: 'Batch', data: batch })
  await page.goto(runtime.origin + '/dock/batch?__visel_grant=' + hub.result.launchGrant)
  await frame.locator('.hub-body .hub-row').first().waitFor()
  assert.equal(Math.round((await page.locator('header').boundingBox()).height), 56)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('header')).backgroundColor === 'rgb(13, 15, 18)')
  await page.goto(runtime.origin + '/solo/batch?__visel_grant=' + hub.result.launchGrant)
  await frame.locator('.hub-body .hub-row').first().waitFor()
  assert.equal(await frame.locator('.hub-body .hub-row').count(), 4)
  await frame.locator('.hub-row[data-pr="pr-41"]').click()
  await page.waitForURL(runtime.origin + '/solo/batch/pr/pr-41')
  await frame.getByRole('heading', { level: 1, name: /percent-encoded/ }).waitFor()
  await page.reload()
  await frame.getByRole('heading', { level: 1, name: /percent-encoded/ }).waitFor()
  await frame.getByRole('link', { name: '4 pull requests' }).click()
  await page.waitForURL(url => /\/solo\/batch\/?$/.test(url.pathname))
  await frame.locator('.hub-body .hub-row').first().waitFor()
  step('batch hub routes through the outer history, applies Dock/Solo chrome, and deep links survive reload')

  const theme = await frame.locator('html').getAttribute('data-theme')
  assert.ok(theme === 'light' || theme === 'dark')
  step(`ambient theme applied by the bridge (${theme})`)
  assert.deepEqual(errors, [])
  await context.close()
  console.log('real @visel/core verification passed')
} finally {
  await browser.close()
  await runtime.close()
  rmSync(dataDir, { recursive: true, force: true })
}
