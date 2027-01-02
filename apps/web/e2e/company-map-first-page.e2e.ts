/**
 * The first page of an empty company map (PRV-5), with the walks that were made through all of it (PRV-6): what stands there and in which order, in both themes and two languages, on a phone, and as
 * close as 400 %. On the local stack.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-first-page') })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setCompanyMap(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([speaks(page, org, null), setCompanyMap(page, org, false)])
})

/** What somebody chose for themselves: their profile says it, and everything else keeps its language. */
async function speaks(page: Page, org: TestOrg, language: 'de' | null): Promise<void> {
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('me.update', { body: { language } })
  if (language === null) await setLanguages(page.request, org, false)
}
const walks = (page: Page) => page.locator('[data-walks]')
async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(`/o/${org.slug}/map`)
  await expect(page.locator('[data-map-first]')).toBeVisible({ timeout: 60_000 })
  await expect(walks(page).locator('[data-walk]')).toHaveCount(6)
  await hasLoaded(page)
}

/** A window of 1,440 by 900, the same at 200 %, a phone, and 1,280 by 1,024 at 400 %, which WCAG 2.2 asks for (1.4.10). */
const SIZES = [[1440, 900], [1280, 900], [720, 450], [390, 780], [320, 256]] as const
for (const language of ['en', 'de'] as const) {
  test(`the steps and the walks fit at every width, and nothing serious is found in light and dark: ${language}`, async ({ page, org }) => {
    test.setTimeout(180_000)
    if (language === 'de') await speaks(page, org, language)
    await open(page, org)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const found: string[] = []
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height })
      await hasLoaded(page)
      for (const { kind, text, where } of await layoutProblems(page)) found.push(`${width}: ${kind}, ${text} (${where})`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), String(width)).toBeLessThanOrEqual(0)
      if (width !== 1440 && width !== 390) continue
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
    }
    expect(found).toEqual([])
  })
}

test('the walks stand below the four steps, each with who made it, how it ended and that it is done', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 1100 })
  await open(page, org)
  const [steps, card] = await Promise.all([page.locator('[data-first-step]').last().boundingBox(), walks(page).boundingBox()])
  expect(card!.y).toBeGreaterThan(steps!.y + steps!.height)
  const table = page.getByRole('table', { name: '' }).and(walks(page).locator('table'))
  await expect(table.getByRole('row')).toHaveCount(7)
  await expect(table.getByRole('row').nth(1)).toHaveText(/From nothing to the first answer.*Olivia, owner.*in under 60 minutes.*done/)
  const folder = process.env.NEXGILE_E2E_PICTURES
  if (folder) await page.screenshot({ path: `${folder}/first-page.png`, fullPage: true })
  // on a phone each walk is a card of its own, and a table for whoever hears it
  await page.setViewportSize({ width: 390, height: 780 })
  await expect(table.getByRole('row')).toHaveCount(7)
  const row = walks(page).locator('[data-walk="places"]')
  const [title, ends] = await Promise.all([row.getByRole('rowheader').boundingBox(), row.getByRole('cell').nth(1).boundingBox()])
  expect(ends!.y).toBeGreaterThan(title!.y + title!.height - 1)
  if (folder) await page.screenshot({ path: `${folder}/first-page-phone.png`, fullPage: true })
})
