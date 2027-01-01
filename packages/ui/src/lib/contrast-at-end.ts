/**
 * For browser tests: with `NEXGILE_E2E_CONTRAST_THEME=<file>` each page that a test leaves is looked at once more with a contrast theme of Windows
 * (`high-contrast.ts`), in the state to which the test has brought it. What is lost there is a line of that file (`apps/web/e2e/README.md`).
 */
import { appendFileSync } from 'node:fs'
import { lostInHighContrast } from './high-contrast.ts'

type Page = Parameters<typeof lostInHighContrast>[0] & { url(): string; isClosed(): boolean }

export async function contrastAtEnd(pages: readonly Page[], title: string, log: string | undefined = process.env.NEXGILE_E2E_CONTRAST_THEME): Promise<void> {
  if (!log) return
  for (const page of pages) {
    if (page.isClosed() || !page.url().startsWith('http')) continue
    // a page that goes away while it is looked at says nothing about its colours
    const lost = await lostInHighContrast(page, { stops: 0 }).catch((error: Error) => [`not looked at: ${error.message.split('\n')[0]}`])
    for (const what of lost) appendFileSync(log, `${JSON.stringify({ path: new URL(page.url()).pathname, what, title })}\n`)
  }
}
