// Capture 1440x900 screenshots of each layout in light and dark through the emulated bridge.
// Usage: node scripts/screenshots.mjs --out <dir>

import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { batch, compact, headFiles, large, spec } from '../tests/fixtures/data.mjs'
import { installHarnessBridge } from '../tests/harness/bridge.js'
import { executablePath } from '../tests/harness/browser.mjs'
import { startServer } from '../tests/harness/server.mjs'

const { values } = parseArgs({ options: { out: { type: 'string', default: 'screenshots' }, only: { type: 'string' } } })
const out = resolve(values.out)
mkdirSync(out, { recursive: true })

const seededDraft = {
  'code-review:pr:pr-72': {
    annotations: [{
      id: 'a-seed-1', file: 'packages/core/src/templates.ts', side: 'new', startLine: 520, endLine: 522, tag: 'must-fix',
      body: 'Run pack.validate first. A grant error here masks the data error the agent actually needs to fix.',
    }],
    specAnnotations: [],
    findingDecisions: { 'f-docs-wording': { status: 'accepted' } },
    viewed: ['packages/core/src/protocol.ts'],
    summary: '',
    submitted: null,
  },
}

const scenarios = [
  { name: 'compact', data: compact, path: '/' },
  { name: 'full-overview', data: large, path: '/' },
  {
    name: 'full-files-split', data: large, path: '/', kv: seededDraft,
    async prepare(page) {
      await page.getByRole('tab', { name: /Files/ }).click()
      await page.locator('.inv-item', { hasText: 'templates.ts' }).click()
      await page.waitForTimeout(200)
    },
  },
  {
    name: 'full-receipts-drawer', data: large, path: '/', kv: seededDraft,
    async prepare(page) {
      await page.getByRole('button', { name: /checks failed/ }).click()
      await page.waitForTimeout(400)
    },
  },
  { name: 'hub', data: batch, path: '/' },
  { name: 'spec', data: spec, path: '/' },
]

const server = await startServer()
const browser = await chromium.launch({ executablePath: executablePath() })
const written = []
try {
  for (const scenario of scenarios) {
    if (values.only && !scenario.name.includes(values.only)) continue
    for (const theme of /** @type {const} */ (['light', 'dark'])) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
      const page = await context.newPage()
      await page.addInitScript(installHarnessBridge, {
        data: scenario.data, theme, files: headFiles, kv: scenario.kv,
        grants: { 'visel-git': ['git.diff', 'git.show'], 'visel-fs': ['fs.read'] },
      })
      await page.goto(server.origin + scenario.path)
      await page.locator('#app[data-ready="true"]').waitFor()
      await scenario.prepare?.(page)
      await page.evaluate(() => document.fonts.ready)
      const file = join(out, `${scenario.name}-${theme}.png`)
      await page.screenshot({ path: file })
      written.push(file)
      await context.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
for (const file of written) console.log(file)
