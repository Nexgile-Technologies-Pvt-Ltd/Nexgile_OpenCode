/**
 * For browser tests: each page that a test leaves is looked at once more, in the state to which the test has brought it. What is found is a line of
 * the file that the switch names (`apps/web/e2e/README.md`).
 *
 * - `NEXGILE_E2E_CONTRAST_THEME=<file>`: what gets lost with a contrast theme of Windows (`high-contrast.ts`).
 * - `NEXGILE_E2E_PALE_PARTS=<file>`: what has no words and is too pale, in light and in dark (`pale-parts.ts`).
 * - `NEXGILE_E2E_SLOW_KEYS=<file>`: how long each field, each choice and each thing that opens lets a person wait on a slow computer (`slow-keys.ts`). With
 *   `--timeout=300000`, since it uses the page for a minute or two.
 */
import { appendFileSync } from 'node:fs'
import { lostInHighContrast } from './high-contrast.ts'
import { palePartsOf } from './pale-parts.ts'
import { slowKeysOf } from './slow-keys.ts'

/** What is needed of Playwright's `Page`, which this package does not depend on. */
interface Page {
  evaluate<Result>(run: () => Result): Promise<Result>
  evaluate<Result, Given>(run: (given: Given) => Result, given: Given): Promise<Result>
  emulateMedia(options: { media?: 'print' | null; forcedColors?: 'active' | null; colorScheme?: 'light' | 'dark' | null }): Promise<void>
  keyboard: Parameters<typeof slowKeysOf>[0]['keyboard']
  mouse: Parameters<typeof slowKeysOf>[0]['mouse']
  waitForTimeout(ms: number): Promise<void>
  context(): ReturnType<Parameters<typeof slowKeysOf>[0]['context']>
  goto(url: string, ...options: never[]): Promise<unknown>
  url(): string
  isClosed(): boolean
}

/** `onLook`: hears of a page before it is looked at, because its test has ended there. */
export async function looksAtEnd(pages: readonly Page[], title: string, onLook: (page: object) => void = () => {}): Promise<void> {
  const { NEXGILE_E2E_CONTRAST_THEME: contrast, NEXGILE_E2E_PALE_PARTS: pale, NEXGILE_E2E_SLOW_KEYS: slow } = process.env
  for (const page of pages) {
    if (page.isClosed() || !page.url().startsWith('http')) continue
    onLook(page)
    const say = (log: string, what: string) => appendFileSync(log, `${JSON.stringify({ path: new URL(page.url()).pathname, what, title })}\n`)
    // a page that goes away while it is looked at says nothing about its colours
    const gone = (error: Error) => [`not looked at: ${error.message.split('\n')[0]}`]
    if (contrast) for (const what of await lostInHighContrast(page, { stops: 0 }).catch(gone)) say(contrast, what)
    // a test may have left the page as it is printed: that is not how it is used
    if (pale) for (const colorScheme of ['light', 'dark'] as const) {
      const found = await page.emulateMedia({ media: null, colorScheme }).then(() => palePartsOf(page)).catch(gone)
      for (const what of found) say(pale, `${colorScheme}: ${what}`)
    }
    if (slow) for (const { what, ms } of await slowKeysOf(page).catch((error: Error) => [{ what: gone(error)[0]!, ms: 0 }])) say(slow, `${ms} ms: ${what}`)
  }
}

/** What is needed of Playwright's `Browser`. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{ pages(): readonly Page[]; newPage(): Promise<Page>; close(...options: never[]): Promise<void> }>
}

/**
 * The browser of a worker: each window that a test opens is looked at before it closes, also the one of a colleague or of a test without an
 * organisation of its own. Most tests of Studio leave their page for `about:blank` by themselves, so that it asks nothing more: it is looked at before that.
 */
export function withLooksAtEnd<Browser extends OpensContexts>(browser: Browser, titleOf: () => string, onLook?: (page: object) => void): Browser {
  const { NEXGILE_E2E_CONTRAST_THEME: contrast, NEXGILE_E2E_PALE_PARTS: pale, NEXGILE_E2E_SLOW_KEYS: slow } = process.env
  if (!contrast && !pale && !slow) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    const { close, newPage } = context
    context.newPage = async () => {
      const page = await newPage.call(context)
      const { goto } = page
      page.goto = async (url, ...rest) => {
        if (url === 'about:blank') await looksAtEnd([page], titleOf(), onLook)
        return goto.call(page, url, ...rest)
      }
      return page
    }
    context.close = async (...why) => {
      await looksAtEnd(context.pages(), titleOf(), onLook)
      await close.apply(context, why)
    }
    return context
  }
  return browser
}
