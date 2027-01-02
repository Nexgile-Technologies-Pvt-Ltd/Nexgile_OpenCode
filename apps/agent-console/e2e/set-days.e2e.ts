/**
 * "If we do not hear from you by 12 January, we hand it to our lawyer", and the case waits for a yes until the 15th (#2215, docs/agents/promises.md): whoever has to say yes or to answer
 * reads the day above it and finds it in front of what has more time, and whoever looks after the runs finds what nobody has.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const DAY = 86_400_000
const main = (page: Page): Locator => page.getByRole('main')
const notice = (page: Page): Locator => main(page).locator('[data-wanted]')
/** So many days from today where the area is, as a letter writes it. */
const day = (more: number, language = 'en-GB', style: 'long' | 'full' = 'long'): string => new Intl.DateTimeFormat(language, { timeZone: 'Asia/Tokyo', dateStyle: style }).format(new Date(Date.now() + more * DAY))
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/set-days-${name}.png`, fullPage: true })
}
async function open(bench: Bench, context: BrowserContext, name: string, area: string, path: string, roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
const euro = (value: string) => ({ value, currency: 'EUR' })
const refund = (area: string, number: string, days: number) => ({ area, caseKey: number, hours: days * 24, title: `Pay back ${number}`, input: { invoice_id: number, amount: '55.00', currency: 'EUR' }, amount: euro('55.00'), limits: [], together: null })
const wants = (bench: Bench, area: string, run: string | null, text: string, more: object = {}) => bench.tell('letterWants', { area, ...(run && { run }), text, ...more }) as Promise<{ run: string; id: string }>

test('the day stands above the yes, and what is nearest to it is the first of the list', async ({ browser, bench }) => {
  const area = 'ultimatum'
  await bench.tell('ask', refund(area, 'INV-1', 5))
  const { run } = (await bench.tell('ask', refund(area, 'INV-2', 14))) as { run: string }
  await wants(bench, area, run, `The lamp is broken. If we do not hear from you by ${day(3)}, we will hand the matter to our lawyer.`)
  const { run: late } = (await bench.tell('ask', refund(area, 'INV-3', 14))) as { run: string }
  await wants(bench, area, late, `Please refund the money by ${day(-1)}.`, { daysAgo: 8 })
  const context = await browser.newContext(ENGLISH)
  const page = await open(bench, context, 'Mia Meyer', area, 'inbox', ['approver'])

  const rows = main(page).getByRole('listitem').filter({ hasText: 'INV-' })
  await expect(rows).toHaveText([/INV-3/, /INV-2/, /INV-1/])
  await expect(rows.nth(0)).toContainText('The day by which something was wanted is over')
  await expect(rows.nth(1)).toContainText('An answer is wanted by')
  await expect(rows.nth(2)).not.toContainText('wanted')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'inbox')

  await rows.nth(1).getByRole('link').click()
  await expect(notice(page)).toContainText(`An answer is wanted by ${day(3, 'en-GB', 'full')}`)
  await expect(notice(page)).toContainText('A letter in this matter says so, and what happens otherwise. Nothing was done for it yet, as far as is known here.')
  await expect(notice(page)).toContainText(/What is asked here may wait until .+, and that is later\./)
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'yes')
  const request = page.url()
  await main(page).getByRole('button', { name: /^Pay back INV-2/ }).click()
  // the next one opens by itself, with the day of its own letter; the one that is decided has none any more
  await expect(main(page).getByRole('heading', { level: 1, name: 'Pay back INV-2' })).toHaveCount(0)
  await page.goto(request)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Pay back INV-2' })).toBeVisible()
  await expect(notice(page)).toHaveCount(0)

  await page.goto(`${bench.address}/areas/${area}/inbox`)
  await rows.filter({ hasText: 'INV-3' }).getByRole('link').click()
  await expect(notice(page)).toContainText('Money is wanted by')
  await expect(notice(page)).toContainText('That day is over, and nothing was done for it, as far as is known here.')
  await expect(notice(page)).not.toContainText('may wait until')
  await expectAccessible(page)
  await context.close()
})

test('on a phone, in German and in the dark, a question waits longer than an offer holds', async ({ browser, bench, browserName }) => {
  const area = 'reprieve'
  const { run } = (await bench.tell('question', { area, caseKey: 'OFFER-1', role: 'finance-lead', hours: 240 })) as { run: string }
  await wants(bench, area, run, `Unser Angebot ist bis zum ${day(2, 'de-DE')} gültig.`)
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  const page = await open(bench, context, 'Lea', area, 'inbox', ['finance-lead'])
  const row = main(page).getByRole('listitem').filter({ hasText: 'OFFER-1' })
  await expect(row).toContainText('Ein Angebot gilt bis')
  await fits(page)
  await row.getByRole('link').click()
  await expect(notice(page)).toContainText(`Ein Angebot gilt bis ${day(2, 'de-DE', 'full')}`)
  await expect(notice(page)).toContainText(/darf bis .+ warten, und das ist später/)
  await expect(notice(page)).not.toContainText('was sonst geschieht')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await context.close()
})

test('the page has both sides: what waits for a yes names the run, and a person says that it is done or no deadline', async ({ browser, bench }) => {
  const area = 'respite'
  const letter = `If we do not hear from you by ${day(3)}, we will hand the matter to our lawyer.`
  const { run } = (await bench.tell('ask', refund(area, 'INV-7', 14))) as { run: string }
  await wants(bench, area, run, letter)
  await wants(bench, area, null, `Please send us the signed form by ${day(1)}.`)
  await wants(bench, area, null, `We expect your statement by ${day(-2)}.`, { daysAgo: 9 })
  await wants(bench, area, null, `Please reply by ${day(6)}.`, { isOpen: true })
  await bench.tell('promised', { area, text: 'A colleague will call you within five days.' })
  const context = await browser.newContext(ENGLISH)
  const page = await open(bench, context, 'Max Bauer', area, 'promises', ['operator'])
  const rows = main(page).getByRole('list', { name: 'Promises and deadlines' }).getByRole('listitem')

  await expect(rows).toHaveText([/They want an answer by/, /They want something sent by/, /They want an answer by/, /Call or write by/])
  await expect(main(page)).toContainText('The day of 1 of them is over, and nobody has it.')
  await expect(rows.nth(2)).toContainText(`“${letter}”`)
  await expect(rows.nth(2)).toContainText('In this case something waits for a yes.')
  await expect(rows.nth(2).getByRole('link', { name: 'To that run' })).toHaveAttribute('href', new RegExp(`/runs/${run}$`))
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'page')

  await main(page).getByRole('radio', { name: 'What they want' }).check()
  await expect(rows).toHaveCount(3)
  await settled(page)
  await rows.nth(0).getByRole('button', { name: /^It is done: They want an answer by/ }).click()
  await expect(rows.nth(0)).toContainText('It is done.')
  await settled(page)
  await rows.nth(1).getByRole('button', { name: /^It is no deadline: They want something sent by/ }).click()
  await expect(rows.nth(1)).toContainText('It is no deadline.')
  await settled(page)
  await rows.nth(1).getByRole('button', { name: /^Undo/ }).click()
  await expect(rows.nth(1).getByRole('button', { name: /^It is no deadline/ })).toBeVisible()
  await page.reload()
  await expect(rows).toHaveText([/They want something sent by/, /They want an answer by/])

  // the way between the sides and the lists keeps the other choice
  await main(page).getByRole('radio', { name: 'Over' }).check()
  await expect(rows).toHaveText([/We expect your statement by.*It is done\.|We expect your statement by/s])
  await main(page).getByRole('radio', { name: 'In hand' }).check()
  await expect(rows).toHaveText([/Please reply by/])
  await main(page).getByRole('radio', { name: 'What we have promised' }).check()
  await expect(main(page)).toContainText('Nothing is in hand at the moment.')
  await main(page).getByRole('radio', { name: 'Nobody has it' }).check()
  await expect(rows).toHaveText([/Call or write by/])
  await context.close()
})
