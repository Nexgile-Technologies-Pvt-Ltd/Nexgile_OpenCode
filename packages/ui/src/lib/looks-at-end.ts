/**
 * For browser tests: each page that a test leaves is looked at once more, in the state to which the test has brought it. What is found is a line of
 * the file that the switch names (`apps/web/e2e/README.md`).
 *
 * - `NEXGILE_E2E_CONTRAST_THEME=<file>`: what gets lost with a contrast theme of Windows (`high-contrast.ts`).
 * - `NEXGILE_E2E_PALE_PARTS=<file>`: what has no words and is too pale, in light and in dark (`pale-parts.ts`).
 */
import { appendFileSync } from 'node:fs'
import { lostInHighContrast } from './high-contrast.ts'
import { palePartsOf } from './pale-parts.ts'

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<Result>(run: () => Result): Promise<Result>
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  emulateMedia(options: { media?: 'print' | null; forcedColors?: 'active' | null; colorScheme?: 'light' | 'dark' | null }): Promise<void>
  keyboard: { press(key: string): Promise<void> }
  url(): string
  isClosed(): boolean
}

export async function looksAtEnd(pages: readonly Page[], title: string): Promise<void> {
  const { NEXGILE_E2E_CONTRAST_THEME: contrast, NEXGILE_E2E_PALE_PARTS: pale } = process.env
  for (const page of pages) {
    if (page.isClosed() || !page.url().startsWith('http')) continue
    const say = (log: string, what: string) => appendFileSync(log, `${JSON.stringify({ path: new URL(page.url()).pathname, what, title })}\n`)
    // a page that goes away while it is looked at says nothing about its colours
    const gone = (error: Error) => [`not looked at: ${error.message.split('\n')[0]}`]
    if (contrast) for (const what of await lostInHighContrast(page, { stops: 0 }).catch(gone)) say(contrast, what)
    // a test may have left the page as it is printed: that is not how it is used
    if (pale) for (const colorScheme of ['light', 'dark'] as const) {
      const found = await page.emulateMedia({ media: null, colorScheme }).then(() => palePartsOf(page)).catch(gone)
      for (const what of found) say(pale, `${colorScheme}: ${what}`)
    }
  }
}

/** What is needed of Playwright's `Browser`. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{ pages(): readonly Page[]; close(...options: never[]): Promise<void> }>
}

/**
 * The browser of a worker: each window that a test opens is looked at before it closes, also the one of a colleague or of a test without an
 * organisation of its own. A page that was left for `about:blank` before has been looked at already.
 */
export function withLooksAtEnd<Browser extends OpensContexts>(browser: Browser, titleOf: () => string): Browser {
  const { NEXGILE_E2E_CONTRAST_THEME: contrast, NEXGILE_E2E_PALE_PARTS: pale } = process.env
  if (!contrast && !pale) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    const { close } = context
    context.close = async (...why) => {
      await looksAtEnd(context.pages(), titleOf())
      await close.apply(context, why)
    }
    return context
  }
  return browser
}
