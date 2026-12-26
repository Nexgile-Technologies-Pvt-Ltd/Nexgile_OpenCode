/**
 * After a form was saved, the button that opened it has the focus again, also on a busy machine, in Chromium: React draws
 * what an answer changed in a task of its own, and there the next frame comes before it. The button is not there in that
 * frame, so a focus that is moved in it is lost, and the keyboard starts again at the top of the page.
 */
import { afterAll, beforeAll, describe, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/focus-after-save-entry.tsx'))

describe.skipIf(fixture.isMissing)('the focus after a form was saved', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  const hasFocus = (page: Page, selector: string) => page.waitForFunction((wanted) => document.activeElement?.matches(wanted) === true, selector, { timeout: 5_000 })

  test('is on "Link a criterion to a rule" once the rule is linked', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-rule-link-open]').press('Enter')
      await page.locator('[data-rule-field="rule"]').selectOption({ index: 1 })
      await page.locator('[data-rule-save]').press('Enter')
      await page.locator('[data-spec-rule-change]').waitFor()
      await hasFocus(page, '[data-rule-link-open]')
    })
  }, 60_000)

  test('is on "Replace" once the value of a test account is replaced', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-test-account-replace="buyer.password"]').press('Enter')
      await page.locator('[data-test-account-secret="buyer.password"] [data-test-account-field="value"]').fill('made up')
      await page.keyboard.press('Enter')
      await hasFocus(page, '[data-test-account-replace="buyer.password"]')
    })
  }, 60_000)
})
