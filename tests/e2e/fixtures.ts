import { test as base, expect, type Page } from '@playwright/test'
import { installHarnessBridge } from '../harness/bridge.js'
import { startServer } from '../harness/server.mjs'

type OpenOptions = {
  theme?: 'light' | 'dark'
  locale?: string
  grants?: Record<string, string[]>
  files?: Record<string, string>
  patches?: Record<string, string>
  kv?: Record<string, unknown>
  path?: string
  failSubmit?: boolean
}

export const test = base.extend<{ open: (data: unknown, options?: OpenOptions) => Promise<Page> }, { origin: string }>({
  origin: [async ({}, use) => {
    const server = await startServer() as { origin: string, close: () => Promise<void> }
    await use(server.origin)
    await server.close()
  }, { scope: 'worker' }],
  open: async ({ page, context, origin }, use) => {
    let first = true
    await use(async (data, options = {}) => {
      const { path = '/', ...config } = options
      // Each call gets a fresh page: the emulated bridge is installed once per document.
      const target = first ? page : await context.newPage()
      first = false
      const errors: Error[] = []
      target.on('pageerror', error => { errors.push(error) })
      await target.addInitScript(installHarnessBridge, { data, ...config })
      await target.goto(origin + path)
      await expect(target.locator('#app')).toHaveAttribute('data-ready', 'true')
      expect(errors).toEqual([])
      return target
    })
  },
})

export { expect }

export const submissions = (page: Page) => page.evaluate(() => (window as any).__harness.submissions())
export const calls = (page: Page) => page.evaluate(() => (window as any).__harness.calls.map((c: any) => c.method))
