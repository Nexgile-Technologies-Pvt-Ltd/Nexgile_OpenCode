/**
 * The one Chromium the browser tests of a `bun test` run share.
 *
 * Bun before 1.3.14 sometimes drops a child process's exit on Linux when another child exits at the
 * same time (Bun 1.3.14 registers the pidfd level-triggered). Once that has happened, a test file's
 * `browser.close()` never returns, and the process's next launches and spawns hang or fail
 * ("Failed to connect" ENOENT): app-starters, app-edges and the showcase failed in the full run after
 * an earlier file's browser had closed (DSK-13, docs/ci.md). So the files launch Chromium once per
 * process and each closes only what it opened; Playwright kills the browser when the process exits.
 */
import type { Browser } from 'playwright'

// On globalThis, so a copy of this module loaded under another path still finds the same browser
const SHARED = Symbol.for('nexgile.tests.sharedChromium')
type Holder = { [SHARED]?: Promise<Browser> }

/** Chromium for this test file: the process's browser, launched by the first file that asks. Throws as `chromium.launch()` does. */
export async function launchTestBrowser(): Promise<Browser> {
  const holder = globalThis as Holder
  const running = holder[SHARED]
  if (running) {
    const browser = await running.catch(() => null)
    if (browser?.isConnected()) return browser
  }
  const launching = import('playwright').then(({ chromium }) => chromium.launch())
  holder[SHARED] = launching
  return launching
}

/** Closes the contexts and pages the file opened (files run one after another), and leaves the browser to the next file. */
export async function releaseTestBrowser(browser: Browser | null | undefined): Promise<void> {
  if (!browser?.isConnected()) return
  await Promise.all(browser.contexts().map(context => context.close()))
}
