import { mkdirSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Where this machine keeps Playwright's browsers. The app runs with the test's home as HOME, where
 * Playwright would look for them (~/.cache/ms-playwright on Linux), so run_journeys is told the real
 * place, as a person's own HOME would give it (on the CI runners they are in the runner's home).
 */
export function playwrightBrowsers(): string {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright')
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'ms-playwright')
}

/** Installs Playwright Test in a folder: the app's own copy, linked in. */
export function linkPlaywrightTest(folder: string): void {
  const require = createRequire(join(process.cwd(), 'package.json'))
  const testPackage = dirname(require.resolve('@playwright/test/package.json'))
  const modules = dirname(dirname(testPackage))
  mkdirSync(join(folder, 'node_modules', '@playwright'), { recursive: true })
  symlinkSync(testPackage, join(folder, 'node_modules', '@playwright', 'test'))
  for (const dep of ['playwright', 'playwright-core']) symlinkSync(join(modules, dep), join(folder, 'node_modules', dep))
}
