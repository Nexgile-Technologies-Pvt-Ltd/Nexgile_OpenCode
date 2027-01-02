/**
 * Documents that know the customers of the company map (USE-11, docs/agents/knowledge-facts.md, "Things of the company map"), with the real Runtime over two made-up databases: an owner takes the
 * customers into a base, somebody says which of two is meant and takes it back, and the page of a run shows whose documents were asked for and where each of them names the customer.
 *
 * With PAPERS_PICTURES=<folder> it writes pictures of both pages.
 */
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { answerOf, talking } from './support/talk.ts'
import { fits } from './support/work.ts'

const OWNER = ['administrator', 'finance-lead', 'operator', 'staff']
/** Pictures for people. */
const SHARP = process.env.PAPERS_PICTURES ? { deviceScaleFactor: 2 } : {}
const TWIN = 'Alderhain Technik'
const main = (page: Page): Locator => page.getByRole('main')
const open = (browser: Browser, more: BrowserContextOptions = {}) => browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB', ...more })
const said = async (page: Page): Promise<string[]> => (await heardOn(page)).map(({ text }) => text)
const addressOf = (bench: { address: string }, area: string, rest = ''): string => `${bench.address}/areas/${area}/knowledge-bases/contracts${rest}`

async function looksRight(page: Page, name?: string): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (name && process.env.PAPERS_PICTURES) await page.screenshot({ path: join(process.env.PAPERS_PICTURES, `${name}-${colorScheme}.png`), fullPage: true })
  }
}

test('an owner takes the customers into a base, and somebody says which of two is meant, by keyboard', async ({ bench, browser }) => {
  test.slow()
  await bench.tell('papers', { area: 'papers-one', put: [1, 2].map((at) => ({ key: `call-${at}.md`, title: `Note of call ${at}`, text: `# Call ${at}\n\n${TWIN} asked when we deliver.` })) })
  const context = await open(browser, SHARP)
  await listen(context)
  await bench.signInAs(context, 'Ada Admin', { 'papers-one': OWNER })
  const page = await context.newPage()
  await page.goto(addressOf(bench, 'papers-one'))
  await main(page).getByRole('link', { name: 'Company map' }).click()
  await expect(main(page).getByRole('heading', { name: 'Things of the company map' })).toBeVisible()
  await looksRight(page, 'map-empty')

  await main(page).getByRole('button', { name: 'Take in' }).first().focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => said(page)).toContain('“Customer” is in this base now, and its documents are being compared')
  const customer = main(page).getByRole('list', { name: 'Things of the company map' }).getByRole('listitem').first()
  await expect(customer).toContainText('Compared', { timeout: 30_000 })
  await expect(customer).toContainText(/300 in the list/)
  await expect(customer).toContainText(/1\d documents name one/)
  await expect(customer).toContainText('The list is read with the rights of Ada Admin')

  const names = main(page).getByRole('region', { name: 'Which one is meant?' })
  const first = names.getByRole('listitem').filter({ hasText: 'Note of call 1' })
  await expect(first).toContainText(`“${TWIN}”`)
  await expect(first.getByRole('button')).toHaveCount(3)
  await looksRight(page, 'map')
  const chosen = (await first.getByRole('button').nth(1).innerText()).trim()
  await first.getByRole('button').nth(1).focus()
  await page.keyboard.press('Enter')
  await expect(first).toHaveCount(0)
  await expect.poll(() => said(page)).toContain(`It is ${chosen}`)

  await names.getByRole('button', { name: 'Decided' }).click()
  await expect(first).toContainText(`It is ${chosen}`)
  await expect(first).toContainText('Decided by Ada Admin')
  await looksRight(page, 'map-decided')
  await page.reload()
  await first.getByRole('button', { name: 'Take back' }).click()
  await expect(first).toHaveCount(0)
  await names.getByRole('button', { name: 'To decide' }).click()
  await expect(first).toBeVisible({ timeout: 30_000 })

  // the way to the part of the document that has the name
  await first.getByRole('link', { name: 'Note of call 1' }).click()
  await expect(main(page)).toContainText(`${TWIN} asked when we deliver.`)
  await page.goBack()
  await customer.getByRole('button', { name: 'Take out' }).click()
  await customer.getByRole('button', { name: 'Go back' }).click()
  await expect(customer.getByRole('button', { name: 'Take out' })).toBeFocused()
  await customer.getByRole('button', { name: 'Take out' }).click()
  await customer.getByRole('button', { name: 'Take it out' }).click()
  await expect(names).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Take in' }).first()).toBeVisible()
  await context.close()
})

test('the page of a run: whose documents were asked for, where each of them says it, and whom it names, also on a phone and in German', async ({ bench, browser }) => {
  test.slow()
  const area = 'papers-two'
  const { questions } = await bench.tell('papers', { area })
  const owner = await open(browser)
  await bench.signInAs(owner, 'Ada Admin', { [area]: OWNER })
  const setting = await owner.newPage()
  await setting.goto(addressOf(bench, area, '/map'))
  await main(setting).getByRole('button', { name: 'Take in' }).first().click()
  await expect(main(setting).getByRole('listitem').filter({ hasText: 'Customer' }).first()).toContainText('Compared', { timeout: 30_000 })

  const context = await open(browser, SHARP)
  const { page, get, conversation } = await talking(bench, context, questions[0], { area, name: 'Olga', roles: OWNER })
  await expect(main(page)).toContainText('This stands in "Frame contract 2024-101"')
  const { run } = await answerOf({ get, conversation }, 1)
  await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
  const card = main(page).getByRole('region', { name: 'Knowledge base “Contracts”' })
  await expect(card).toContainText('Searched for Wiesenbek Textil GmbH, Customer C-004071 of the company map')
  await expect(card.locator('[data-paper]')).toContainText(['Frame contract 2024-101, Payment: “Each invoice is due 10 days after its date”'])
  await expect(card.locator('[data-paper]').first()).toContainText('Customer C-004071')
  await looksRight(page, 'run')
  await card.getByRole('link', { name: 'Frame contract 2024-101' }).click()
  await expect(page.getByRole('heading', { name: 'Frame contract 2024-101' })).toBeVisible()
  const signedIn = await context.storageState()
  await context.close()

  const phone = await open(browser, { ...SHARP, storageState: signedIn, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce', locale: 'de-DE' })
  const small = await phone.newPage()
  await small.goto(`${bench.address}/areas/${area}/runs/${run}`)
  const karte = main(small).getByRole('region', { name: 'Wissensbasis „Contracts“' })
  await expect(karte).toContainText('Gesucht wurde nach Wiesenbek Textil GmbH, Customer C-004071 der Unternehmenskarte')
  await looksRight(small, 'run-phone-de')
  await small.goto(addressOf(bench, area, '/map'))
  await expect(main(small)).toContainText('Die Liste wird mit den Rechten von Ada Admin gelesen')
  await looksRight(small, 'map-phone-de')
  await phone.close()

  // whoever may not read what the run has read sees neither the customer nor that there is one
  const other = await open(browser)
  await bench.signInAs(other, 'Otto Operator', { [area]: ['operator'] })
  const foreign = await other.newPage()
  await foreign.goto(`${bench.address}/areas/${area}/runs/${run}`)
  await expect(main(foreign)).toContainText('The run is done.')
  await expect(main(foreign)).not.toContainText(/Wiesenbek|4071|Knowledge base “Contracts”/)
  await other.close()
  await owner.close()
})

test('in an area without the part there is no tab, and its address says nothing', async ({ bench, browser }) => {
  await bench.asWritten('papers-off')
  await bench.tell('papers', { area: 'papers-off' })
  const context = await open(browser, SHARP)
  await bench.signInAs(context, 'Ada Admin', { 'papers-off': OWNER })
  const page = await context.newPage()
  await page.goto(addressOf(bench, 'papers-off'))
  await expect(main(page).getByRole('link', { name: 'Documents' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Company map' })).toHaveCount(0)
  await context.close()
})
