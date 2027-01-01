import { type Download, test } from '@playwright/test'

let count = 0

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
