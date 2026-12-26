/** The proofs of a control, in Chromium: what one of them does leaves the form for another one alone. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/control-section-entry.tsx'))

describe.skipIf(fixture.isMissing)('the proofs of a control', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('renewing a proof keeps what is typed in the form for a new one; adding that one closes it', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-proof-add]').click()
      const address = page.locator('[data-proof-field="url"]')
      await address.fill('https://audit.test/report')
      await page.locator('[data-proof-field="title"]').fill('Report 2027')
      await page.locator('[data-proof-renew]').click()
      const day = `${new Date().getUTCFullYear() + 1}-06-30`
      await page.locator('[data-proof] input[type="date"]').fill(day)
      await page.locator('[data-proof-renew-save]').click()
      await page.locator('[data-proof-renew]').waitFor()
      expect(await address.inputValue()).toBe('https://audit.test/report')
      await page.locator('[data-proof-form] input[type="date"]').fill(day)
      await page.locator('[data-proof-save]').click()
      await page.locator('[data-proof-add]').waitFor()
      expect(await page.locator('[data-proof-form]').count()).toBe(0)
    })
  }, 60_000)
})
