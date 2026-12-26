/** The form for a proof, in Chromium: what is missing is said when the person adds it, and not of the fields of another kind. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/proof-fields-entry.tsx'))

describe.skipIf(fixture.isMissing)('the form for a proof', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('another kind of proof starts without a fault, and an address with a password says why it is none', async () => {
    await fixture.open(async (page) => {
      const kind = page.locator('[data-proof-field="kind"]')
      const add = page.locator('[data-proof-save]')
      const form = page.locator('[data-proof-form]')
      await page.locator('[data-proof-field="url"]').fill('https://anna:secret@audit.test/report')
      await add.click()
      expect(await form.innerText()).toContain('has no user name or password in it')
      await kind.selectOption('file')
      expect(await form.innerText()).not.toContain('Choose a file.')
      await add.click()
      expect(await form.innerText()).toContain('Choose a file.')
    })
  }, 60_000)
})
