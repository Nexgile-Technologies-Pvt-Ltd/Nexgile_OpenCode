/** "My husband died on 3 December", in a letter about an invoice: the page "Requests of people" has it at once, and one press ends every letter of an agent to him (#2215, docs/agents/somebody-has-died.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, OTHERS, SMALL, INBOX] = ['epitaph', 'obituary', 'elegy', 'requiem'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const title = (page: Page): Locator => page.getByRole('heading', { level: 1 })
const died = (page: Page, name = 'Somebody has died'): Locator => main(page).getByRole('region', { name })
const asked = (page: Page): Locator => main(page).getByRole('region', { name: 'Somebody may have asked this' })
const day = (daysAgo: number, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { timeZone: 'Asia/Tokyo', dateStyle: 'medium' }).format(new Date(Date.now() - daysAgo * 86_400_000))
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const LETTER = 'Hello,\n\nwhere is the invoice of November? My husband died on 3 December. His customer number was K-4711. Please write no more to karl@muster.test.\n\nAnna Muster\n+49 170 1234567'
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/died-${name}.png`, fullPage: true })
}
async function as(bench: Bench, context: BrowserContext, name: string, area: string, ...roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/requests`)
  return page
}

test('whoever has died is noted with what stands in the letter, and nothing goes to them any more', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.tell('letterCame', { area: AREA, daysAgo: 2, name: 'Anna Muster', contact: 'anna@muster.test', text: LETTER })
  await bench.tell('letterCame', { area: AREA, daysAgo: 1, name: 'Tom Beispiel', contact: 'tom@beispiel.test', text: 'My father has passed away. Please delete all my data.' })
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator')

  const rows = died(page).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('A letter of Anna Muster')
  await expect(rows.nth(0)).toContainText('“My husband died on 3 December.”')
  await expect(rows.nth(0)).toContainText(`Anna Muster (anna@muster.test) · By email · Came on ${day(2)}`)
  // it asks for nothing by a day, and nothing else of the letter stands here
  await expect(died(page)).not.toContainText('Answer by')
  await expect(died(page)).not.toContainText('K-4711')
  await expect(asked(page).getByRole('listitem')).toHaveCount(1)
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'list')

  // nothing to do, and back
  await rows.nth(1).getByRole('button', { name: 'Nothing to do: A letter of Tom Beispiel' }).dblclick()
  await expect(rows.nth(1)).toContainText('There is nothing to do here.')
  await expect.poll(() => voiceOf(page)).toContain('Nothing is to be done about it.')
  await settled(page)
  await rows.nth(1).getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(rows.nth(1).getByRole('button', { name: /^Nothing to do/ })).toBeFocused()

  await rows.nth(0).getByRole('link', { name: 'Nothing goes to them any more: A letter of Anna Muster' }).click()
  await expect(title(page)).toHaveText('Somebody has died')
  await expect(main(page)).toContainText('“My husband died on 3 December.”')
  // his number stands there, and what can be of the family has to be taken
  await expect(page.getByLabel('Kind of entry 1')).toHaveValue('number')
  await expect(page.getByLabel('Entry 1', { exact: true })).toHaveValue('K-4711')
  await expect(page.getByLabel('Entry 2', { exact: true })).toHaveCount(0)
  await expect(main(page).getByRole('radio')).toHaveCount(0)
  await expect(main(page).locator('[data-in-letter] li')).toHaveText([/^karl@muster\.test/, /^\+49 170 1234567/, /^anna@muster\.test \(from there the letter came\)/])
  await expectAccessible(page)
  await fits(page)
  await button(page, 'It was theirs: karl@muster.test').click()
  await expect(page.getByLabel('Entry 2', { exact: true })).toHaveValue('karl@muster.test')
  await expect(page.getByLabel('Entry 2', { exact: true })).toBeFocused()
  await expect(page.getByLabel('Kind of entry 2')).toHaveValue('email')
  await expect(main(page).locator('[data-in-letter] li')).toHaveCount(2)
  await settled(page)
  await picture(page, 'form')
  await button(page, 'Add to the list').click()
  await expect(title(page)).toHaveText('Requests of people')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Tom Beispiel')
  await expect.poll(() => voiceOf(page)).toContain('It holds now, as no. 1.')

  // it stands in the list with the others who get no letters, and is found by the address alone
  await page.goto(`${bench.address}/areas/${AREA}/requests/said-no?what=died`)
  await expect(main(page).getByRole('table')).toContainText('They have died')
  await expectAccessible(page)
  // whoever comes with the old address finds the entry
  await page.goBack()
  await page.goBack()
  await main(page).getByRole('link', { name: 'It is noted already, as no. 1.' }).click()
  await expect(main(page).getByRole('table')).toContainText('They have died')
  await context.close()
})

test('a colleague was faster, an auditor only reads, and a letter without a number has an empty line', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  const { id } = (await bench.tell('letterCame', { area: OTHERS, name: null, contact: 'anna@muster.test', by: 'page', text: 'My mother passed away in November.' })) as { id: string }
  const [max, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Lea Berg', OTHERS, 'auditor')]
  const form = `${bench.address}/areas/${OTHERS}/requests/said-no/new?ask=${id}`
  await expect(died(lea).getByRole('listitem')).toContainText('A letter')
  await expect(died(lea).getByRole('button')).toHaveCount(0)
  await lea.goto(form)
  await expect(main(lea)).toContainText('“My mother passed away in November.”')
  await expect(button(lea, 'Add to the list')).toHaveCount(0)

  await max.goto(form)
  await settled(max)
  await expect(max.getByLabel('Entry 1', { exact: true })).toHaveValue('')
  await button(max, 'Add to the list').click()
  await expect(main(max)).toContainText('Write an address or a number.')
  // the address takes the place of the empty line
  await button(max, 'It was theirs: anna@muster.test').click()
  await expect(max.getByLabel('Entry 1', { exact: true })).toHaveValue('anna@muster.test')
  await expect(max.getByLabel('Entry 2', { exact: true })).toHaveCount(0)
  await expect(main(max).locator('[data-in-letter]')).toHaveCount(0)
  // somebody else says meanwhile that there is nothing to do, and this page has not heard it yet
  await max.route(`**/person-asks/${id}`, () => {})
  await max.evaluate(async (url) => {
    await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: 'none' }) })
  }, `${bench.address}/api/v1/areas/${OTHERS}/person-asks/${id}/state`)
  await button(max, 'Add to the list').click()
  await expect(main(max).getByRole('form')).toContainText('Somebody else has looked at it already.')
  await max.unroute(`**/person-asks/${id}`)
  await max.reload()
  await expect(main(max)).toContainText('Somebody has said that nothing is to be done about it.')
  for (const context of contexts) await context.close()
})

test('whoever decides about the answer reads first what has happened, and comes to the letter', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  const { id } = (await bench.tell('letterCame', { area: INBOX, daysAgo: 1, text: LETTER })) as { id: string }
  const text = 'Dear Ms. Muster,\n\nwe are sorry for your loss. The contract ends this month.\n\nKind regards\nYour lamp shop'
  const reason = 'A letter behind this says that somebody has died. Read to whom it goes and what it says before it goes out.'
  const request = await bench.tell('ask', { area: INBOX, title: 'Write to the customer', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'died-check', because: null, died: [id], checks: [{ check: 'somebody has died', reason }] })
  await bench.signInAs(context, 'Mia Meyer', { [INBOX]: ['approver', 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${INBOX}/inbox/${request.id}`)
  const box = main(page).locator(`[data-died="${id}"]`)
  await expect(box).toContainText('A letter behind this says that somebody has died')
  await expect(box).toContainText(`From what came on ${day(1)}:`)
  await expect(box).toContainText('“My husband died on 3 December.”')
  await expect(box).toContainText('Nobody has looked at the letter yet.')
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Somebody has died, as a letter behind this or one of your systems says.')
  const yes = main(page).getByRole('button', { name: /^Write to the customer/ })
  expect((await box.boundingBox())!.y).toBeLessThan((await yes.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await fits(page)
  await settled(page)
  await picture(page, 'approval')
  await box.getByRole('link', { name: 'Open the letter' }).click()
  await expect(title(page)).toHaveText('Somebody has died')
  await settled(page)
  await button(page, 'Add to the list').click()
  await expect(title(page)).toHaveText('Requests of people')
  await page.goto(`${bench.address}/areas/${INBOX}/inbox/${request.id}`)
  await expect(box).toContainText('Whoever has died is noted since, and no agent writes to them any more.')
  await context.close()
})

test('on a phone, in German and in the dark, with the longest name', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await bench.tell('letterCame', { area: SMALL, daysAgo: 2, name: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe Anna Muster', contact: `${'anna.'.repeat(11)}muster@donaudampfschifffahrtsgesellschaft.test`, text: 'Mein Mann ist am 3. Dezember verstorben. Seine Kundennummer war K-4711.' })
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  const row = died(page, 'Jemand ist verstorben').getByRole('listitem')
  await expect(row).toContainText('„Mein Mann ist am 3. Dezember verstorben.“')
  const inside = await row.evaluate((item) => [...item.querySelectorAll('h3, p')].every((one) => one.scrollWidth <= one.clientWidth && one.getBoundingClientRect().right <= item.getBoundingClientRect().right + 1))
  expect(inside).toBe(true)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await row.getByRole('link', { name: /^An diese Person geht nichts mehr/ }).click()
  await expect(title(page)).toHaveText('Jemand ist verstorben')
  await expect(page.getByLabel('Eintrag 1', { exact: true })).toHaveValue('K-4711')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone-form')
  await context.close()
})
