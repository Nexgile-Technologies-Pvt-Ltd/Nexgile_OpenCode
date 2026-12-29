/**
 * Where the keyboard is after the last rule that waited for a person is decided, in Chromium. Two things are read again
 * then, and either may come first: the list, which is empty now, and the numbers of the run, with which the page goes on
 * to the rules whose new words wait to be accepted. The focus goes on with it both ways.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { RuleVerdictCounts } from '@nexgile/platform-client'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'browser/rules-focus-entry.tsx'))

describe.skipIf(fixture.isMissing)('the focus after the last decision', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const HEADING = 'section[data-recovery-rules] h2'
  const NEXT = '[data-recovery-rule="REQ-REM-002"]'
  const hasFocus = (page: Page, selector: string) => page.waitForFunction((wanted) => document.activeElement?.matches(wanted) === true, selector, { timeout: 5_000 })
  const happened = (page: Page) => page.evaluate(() => (window as unknown as { happened(): void }).happened())
  const counted = (page: Page, over: Partial<RuleVerdictCounts>) => page.evaluate((now) => (window as unknown as { counted(over: object): void }).counted(now), over)
  const decide = async (page: Page) => {
    await page.locator('[data-rule-choose="0"]').press('Enter')
    await page.locator('[data-recovery-rule-state="decided"]').waitFor()
  }
  const emptied = (page: Page) => page.locator('[data-recovery-rules-none]').waitFor()

  test('goes on with the list when the numbers come first', async () => {
    await fixture.open(async (page) => {
      await decide(page)
      await counted(page, { person: 0, decided: 1 })
      await hasFocus(page, NEXT)
    })
  }, 60_000)

  test('goes on with the list when the empty list comes first, and is on the heading until then', async () => {
    await fixture.open(async (page) => {
      await decide(page)
      await happened(page)
      await emptied(page)
      await hasFocus(page, HEADING)
      await counted(page, { person: 0, decided: 1 })
      await hasFocus(page, NEXT)
    })
  }, 60_000)

  test('stays on the heading when nothing is left, also when a rule comes later', async () => {
    await fixture.open(async (page) => {
      await decide(page)
      await happened(page)
      await emptied(page)
      await counted(page, { person: 0, decided: 1, toAccept: 0 })
      await hasFocus(page, HEADING)
      await page.waitForTimeout(400)
      await counted(page, { person: 0, decided: 1, toAccept: 1 })
      await page.locator(NEXT).waitFor()
      await page.waitForTimeout(300)
      expect(await page.evaluate((heading) => document.activeElement?.matches(heading), HEADING)).toBe(true)
    })
  }, 60_000)

  test('does not leave the place where the person is by then', async () => {
    await fixture.open(async (page) => {
      await decide(page)
      await happened(page)
      await emptied(page)
      await page.locator('[data-recovery-rules-show]').focus()
      await counted(page, { person: 0, decided: 1 })
      await page.locator(NEXT).waitFor()
      await page.waitForTimeout(300)
      expect(await page.evaluate(() => document.activeElement?.matches('[data-recovery-rules-show]'))).toBe(true)
    })
  }, 60_000)
})
