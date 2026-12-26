// Chromium resolution shared by Playwright config and scripts. Offline machines may have the
// bundled Chromium or system Chrome without the separate headless shell download.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

export function executablePath() {
  if (process.env.CI) return undefined
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const executable = chromium.executablePath()
  const registry = /^(.*[/\\])chromium-(\d+)[/\\]/.exec(executable)
  const hasShell = registry && existsSync(join(registry[1], 'chromium_headless_shell-' + registry[2], 'INSTALLATION_COMPLETE'))
  if (hasShell) return undefined
  if (existsSync(executable)) return executable
  return existsSync(chrome) ? chrome : undefined
}
