/** What a person sees on every screen of a walk: in their language as a whole, for the width of their window, and readable for everybody. */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './axe.ts'
import { expect, test } from './fixtures.ts'
import { englishLeft } from './languages.ts'
import { hasLoaded } from './layout.ts'
import { onPhone } from './phone.ts'

export const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** What agents, people and the repository wrote, and the names that stay as they are. */
const WRITTEN = '[data-testid="all-work-row"], [data-testid="all-work-asked"], [data-testid="all-work-said"], [data-testid="all-work-result"], [data-testid="chat-message"], [data-message-role], [data-talk-answer], [data-talk-said]'

/** One screen of a walk: in German as a whole, for a phone, and readable for everybody. Every finding of a run is in one list. */
export async function looksRight(page: Page, what: string, { except = '', language = 'de' } = {}): Promise<void> {
  await hasLoaded(page)
  // "Done." is what the made-up agent of `plays` says
  if (language === 'de') expect.soft((await englishLeft(page, 'de', except ? `${WRITTEN}, ${except}` : WRITTEN)).filter(text => text !== 'Done.'), `${what}: in English`).toEqual([])
  if (page.viewportSize()!.width < 500) expect.soft(await onPhone(page), `${what}: for a phone`).toEqual({ wide: [], small: [] })
  await shot(page, what)
  await expectNoSeriousViolations(page).catch((error: Error) => expect.soft(error.message, `${what}: for everybody`).toBe(''))
}
