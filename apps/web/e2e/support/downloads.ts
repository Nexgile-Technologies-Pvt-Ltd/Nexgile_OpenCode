import { type Download, test } from '@playwright/test'

let count = 0

/** The name the page gave a file. Some of Playwright's builds of WebKit save it with `_` for each space (#823); its others, Chromium and Firefox keep the spaces. */
export const nameGiven = (saved: string, browserName: string): string => (browserName === 'webkit' ? saved.replaceAll('_', ' ') : saved)

/**
 * Where a file that a page gave lies on this machine. `download.path()` knows it only when the browser runs beside the tests: with the browser in Playwright's own container
 * (`PW_TEST_CONNECT_WS_ENDPOINT`, docs/agents/acceptance.md) it refuses, and the file is fetched from there.
 */
export async function savedAt(download: Download): Promise<string> {
  if (!process.env.PW_TEST_CONNECT_WS_ENDPOINT) return download.path()
  const path = test.info().outputPath('downloads', `${++count}-${download.suggestedFilename().replace(/[^\w.-]/g, '_')}`)
  await download.saveAs(path)
  return path
}
