/** The window of an export, in Chromium: what is asked for with and without the pages of Knowledge (KNW-2), and why it was refused. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { ExportPage } from './fixtures/export-dialog-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/export-dialog-entry.tsx'))

describe.skipIf(fixture.isMissing)('Export to repository', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const asked = (page: Page) => page.evaluate(() => (window as unknown as ExportPage).asked)
  const pages = (page: Page) => page.getByRole('checkbox', { name: 'Include the pages of Knowledge', exact: true })
  const start = (page: Page) => page.locator('[data-export-start]')
  const open = (what: string, work: (page: Page) => Promise<void>) =>
    fixture.open(async (page) => {
      await page.getByRole('button', { name: `Export ${what}`, exact: true }).click()
      await work(page)
    })

  test('the pages of Knowledge stay out until somebody asks for them', async () => {
    await open('all', async (page) => {
      expect(await pages(page).isChecked()).toBe(false)
      await start(page).click()
      await page.locator('[data-export-close]').waitFor()
      expect(await asked(page)).toEqual([{ repositoryId: 'r1', includeProjectDocuments: true, baseBranch: 'main' }])
    })
  }, 60_000)

  test('with them, for everything and for one spec; which pages go is said with the box', async () => {
    for (const [what, more] of [['all', { includeProjectDocuments: true }], ['one', { includeProjectDocuments: false, specIds: ['s1'] }]] as const) {
      await open(what, async (page) => {
        const said = await pages(page).evaluate((box) => document.getElementById(box.getAttribute('aria-describedby')!)!.textContent)
        expect(said).toContain('pages for named people stay out')
        await pages(page).focus()
        await page.keyboard.press('Space')
        await start(page).click()
        await page.locator('[data-export-close]').waitFor()
        expect(await asked(page)).toEqual([{ repositoryId: 'r1', baseBranch: 'main', includeKnowledge: true, ...more }])
      })
    }
  }, 60_000)

  test('too much text in the pages: what to do is said, and is gone once they are left out', async () => {
    await open('all', async (page) => {
      await page.evaluate(() => void ((window as unknown as ExportPage).refuse = { status: 422, code: 'limit_reached', details: { limit: 'export_knowledge_bytes', max: 1 } }))
      await pages(page).check()
      await start(page).click()
      const refused = page.getByRole('alert')
      await refused.waitFor()
      expect(await refused.innerText()).toContain('The pages of Knowledge are more than an export can hold (50 MB). Leave them out.')
      await pages(page).uncheck()
      await refused.waitFor({ state: 'detached' })
      await start(page).click()
      await page.locator('[data-export-close]').waitFor()
      expect((await asked(page)).map((body) => body['includeKnowledge'])).toEqual([true, undefined])
    })
  }, 60_000)
})
