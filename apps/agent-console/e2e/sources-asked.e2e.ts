/**
 * An answer that the Runtime put together out of several sources (ACR-4, #2459, docs/agents/questions-across.md), in a conversation with the real Runtime over the five systems of the made-up
 * company Lumina Lamps: under "How this was asked" each system has a line with what it was asked for, its rows, its size and its time, and no row of any of them is there.
 *
 * With ACROSS_PICTURES=<folder> it writes pictures of the card.
 */
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { talking } from './support/talk.ts'
import { fits } from './support/work.ts'

const QUESTION = 'How many orders do we have from customers with an open claim, by region?'
const SAYS = 'Most of these orders come from the North'
const STAFF = { roles: ['staff'] }
const cards = (page: Page): Locator => page.getByRole('main').getByRole('group', { name: /^(What the tables say|Was die Tabellen sagen)$/ })
const sourcesOf = (card: Locator): Locator => card.locator('[data-sources-asked]')
const open = (browser: Browser, more: BrowserContextOptions = {}) => browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB', acceptDownloads: true, ...more })

async function looksRight(page: Page, name?: string): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (name && process.env.ACROSS_PICTURES) await page.screenshot({ path: join(process.env.ACROSS_PICTURES, `console-${name}-${colorScheme}.png`) })
  }
}

test('one question over three systems: what each of them was asked, by keyboard, and the same after a reload', async ({ bench, browser }) => {
  test.slow()
  const context = await open(browser)
  await listen(context)
  const { page, write } = await talking(bench, context, QUESTION, { area: 'lamps-one', ...STAFF })
  const card = cards(page).first()
  await expect(page.getByRole('main').getByText(SAYS).first()).toBeVisible()
  await expect(card).toContainText('Checked against the rules')
  await card.locator('details > summary').first().focus()
  await page.keyboard.press('Enter')

  const sources = sourcesOf(card)
  await expect(sources.getByRole('columnheader')).toHaveText(['Source', 'Asked for', 'Rows', 'Read', 'Time', 'Statement'])
  await expect(sources.locator('[data-source]')).toHaveCount(4)
  for (const name of ['CRM', 'ERP', 'Support']) await expect(sources.locator('[data-source]', { hasText: name }).first().locator('[data-source-rows]')).toHaveText(/^\d/)
  await expect(sources.locator('[data-source]').last()).toHaveText(/^Here.*put together/)
  await sources.scrollIntoViewIfNeeded()
  await looksRight(page, 'wide')

  const erp = sources.locator('[data-source]', { hasText: 'ERP' }).first()
  await erp.getByRole('button', { name: /Statement/ }).focus()
  await page.keyboard.press('Enter')
  await expect(erp.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
  await expect(sources.locator('[data-source-sql] pre')).toContainText('"dbo"."VBAK"')
  await expect(erp.getByRole('button')).toBeFocused()
  await looksRight(page, 'statement')
  // neither a row of a system nor one of the keys that were sent to another one
  expect(await sources.innerText()).not.toMatch(/C-\d{6}|\b0{3,}\d{3,}/)
  // whoever does not see it hears the sentence, and no line of a table
  expect((await heardOn(page)).filter(({ text }) => text.includes('VBAK') || /put together/.test(text))).toEqual([])

  await page.reload()
  await expect(page.getByRole('main').getByText(SAYS).first()).toBeVisible()
  await card.locator('details > summary').first().click()
  await expect(sources.locator('[data-source]')).toHaveCount(4)

  // a question that one system answers alone looks as it always did
  await write('How many customers do we have?')
  await expect(cards(page)).toHaveCount(2)
  await cards(page).last().locator('details > summary').first().click()
  await expect(cards(page).last().locator('pre')).toBeVisible()
  await expect(sourcesOf(cards(page).last())).toHaveCount(0)
  await context.close()
})

test('a number that is made of several systems: each of its parts has a line', async ({ bench, browser }) => {
  const context = await open(browser)
  const { page } = await talking(bench, context, "Ask exactly: SELECT region, turnover, claims_per_1000_orders FROM customer WHERE during('2026') GROUP BY region", { area: 'lamps-one', name: 'Nora', ...STAFF })
  const card = cards(page).first()
  await expect(card).toContainText('North')
  await card.locator('details > summary').first().click()
  const lines = sourcesOf(card).locator('[data-source]')
  await expect(lines.nth(3)).toBeVisible()
  // no two of them are the same one
  const parts = await lines.evaluateAll((all) => all.map((one) => one.getAttribute('data-source')))
  expect(new Set(parts).size).toBe(parts.length)
  await looksRight(page, 'numbers')
  await context.close()
})

for (const width of [390, 320]) {
  test(`on a phone of ${width} pixels, with a finger`, async ({ bench, browser }) => {
    const context = await open(browser, { viewport: { width, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
    const { page } = await talking(bench, context, QUESTION, { area: 'lamps-two', name: `Mia ${width}`, ...STAFF })
    const card = cards(page).first()
    await card.locator('details > summary').first().tap()
    const sources = sourcesOf(card)
    await expect(sources.locator('[data-source]')).toHaveCount(4)
    for (const button of await sources.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThan(THUMB)
    await sources.getByRole('button').first().tap()
    await expect(sources.locator('[data-source-sql] pre')).toBeVisible()
    await sources.scrollIntoViewIfNeeded()
    await looksRight(page, `phone-${width}`)
    await context.close()
  })
}

test('in German', async ({ bench, browser }) => {
  const context = await open(browser, { locale: 'de-DE' })
  const { page } = await talking(bench, context, QUESTION, { area: 'lamps-two', name: 'Max', ...STAFF })
  const card = cards(page).first()
  await card.locator('details > summary').first().click()
  const sources = sourcesOf(card)
  await expect(sources.getByRole('columnheader')).toHaveText(['Quelle', 'Gefragt nach', 'Zeilen', 'Gelesen', 'Zeit', 'Anweisung'])
  await expect(sources.locator('[data-source]').last()).toHaveText(/^Hier.*zusammengesetzt/)
  await looksRight(page, 'german')
  await context.close()
})

test('where nobody has switched the part on, the release of such an agent is not activated, and the page names the part', async ({ bench, browser }) => {
  await bench.asWritten('lamps-off')
  const { releaseId } = await bench.tell('lamps', { area: 'lamps-off' })
  const context = await open(browser)
  await bench.signInAs(context, 'Otto Meyer', { 'lamps-off': ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/lamps-off/releases/${releaseId}`)
  await page.getByRole('main').getByRole('button', { name: /^Activate/ }).click()
  await page.getByRole('dialog').getByLabel('Why?').fill('Sales asked for it')
  await page.getByRole('dialog').getByRole('button', { name: 'Activate now' }).click()
  await expect(page.locator('body')).toContainText('Questions across sources')
  await looksRight(page, 'off')
  await context.close()
})
