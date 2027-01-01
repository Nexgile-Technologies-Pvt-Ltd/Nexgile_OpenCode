/**
 * For browser tests: `NEXGILE_E2E_KEEP_FILES=<folder>` keeps each file that a page gives, under the name that the browser gives it, in a folder
 * with the title of its test (`apps/web/e2e/README.md`). A test reads such a file with the code that wrote it; from here any other program can
 * open it, as the computer of a person does.
 */
import { join } from 'node:path'

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface Download { suggestedFilename(): string; saveAs(path: string): Promise<void> }
interface Page { on(event: 'download', listener: (download: Download) => void): unknown }
interface Context { on(event: 'page', listener: (page: Page) => void): unknown; close(...options: never[]): Promise<void> }
interface OpensContexts { newContext(...options: never[]): Promise<Context> }

/** The folder of a file: its test, in signs that every computer takes, and a number, because two files may have one name. */
export const placeOf = (folder: string, title: string, count: number, name: string): string =>
  join(folder, title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'test', String(count), name.replaceAll('/', '_'))

/** The browser of a worker: each window that a test opens from now on leaves its files in `folder`, also when it closes right after. */
export function withKeptFiles<Browser extends OpensContexts>(browser: Browser, titleOf: () => string, folder = process.env.NEXGILE_E2E_KEEP_FILES): Browser {
  if (!folder) return browser
  const { newContext } = browser
  let count = 0
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    const { close } = context
    const kept = new Set<Promise<void>>()
    context.on('page', (page) => {
      page.on('download', (download) => {
        // one that the test broke off or the browser refused is no file
        const one = download.saveAs(placeOf(folder, titleOf(), ++count, download.suggestedFilename())).catch(() => {}).finally(() => kept.delete(one))
        kept.add(one)
      })
    })
    context.close = async (...why) => {
      // a test may hold a file back for ever
      await Promise.race([Promise.all(kept), new Promise((go) => setTimeout(go, 5_000))])
      await close.apply(context, why)
    }
    return context
  }
  return browser
}
