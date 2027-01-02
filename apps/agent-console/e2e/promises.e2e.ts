/** "A colleague will call you on Friday", and on Friday nobody in the company knows of it: the page "Promises" has those that nobody has, and a person says what became of them (#2215, docs/agents/promises.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, SMALL, OTHERS] = ['avowal', 'pledge', 'troth'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const rowsOf = (page: Page, title = 'Promises and deadlines'): Locator => main(page).getByRole('list', { name: title }).getByRole('listitem')
/** As the page writes it, in the time zone of the area. */
const day = (daysAgo: number, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { timeZone: 'Asia/Tokyo', dateStyle: 'medium' }).format(new Date(Date.now() - daysAgo * 86_400_000))
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/promises-${name}.png`, fullPage: true })
}
const promised = (bench: Bench, area: string, text: string, daysAgo = 0, more: object = {}) => bench.tell('promised', { area, text, daysAgo, ...more }) as Promise<{ id: string; run: string }>
async function as(bench: Bench, context: BrowserContext, name: string, area: string, role: string): Promise<Page> {
  await bench.signInAs(context, name, { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/promises`)
  return page
}

test('the nearest day in front: one is kept, one is none, and another system does all of a kind', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await promised(bench, AREA, 'Thank you for your letter. A colleague will call you tomorrow about the broken lamp.', 4)
  const { run } = await promised(bench, AREA, 'Your lamp is on its way. We will refund the postage of 4.90 euros by today.')
  await promised(bench, AREA, 'We will send you a new shade within five days.')
  await promised(bench, AREA, 'We will send you the invoice within six days.')
  await promised(bench, AREA, 'The lamp is checked. We will get back to you.', 1)
  await promised(bench, AREA, 'A colleague will call you tomorrow.', 0, { isOpen: true })
  await promised(bench, AREA, 'Your lamp comes tomorrow.').catch(() => null)
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator')

  const rows = rowsOf(page)
  await expect(rows).toHaveCount(5)
  await expect(main(page)).toContainText('The day of 1 of them is over, and nobody has it.')
  await expect(rows.nth(0)).toContainText('Call or write by')
  await expect(rows.nth(0)).toContainText('Overdue')
  await expect(rows.nth(0)).toContainText('“A colleague will call you tomorrow about the broken lamp.”')
  await expect(rows.nth(0)).toContainText(`Said on ${day(4)} in a conversation`)
  await expect(rows.nth(1)).toContainText('Pay by')
  await expect(rows.nth(1)).toContainText('Today')
  await expect(rows.nth(2)).toContainText('It names no day. This is the third working day after it.')
  await expect(rows.nth(3)).toContainText('Send it by')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'list')

  // a double click on "It is kept" does not take it back at once
  await rows.nth(0).getByRole('button', { name: /^It is kept: Call or write by/ }).dblclick()
  await expect(rows.nth(0)).toContainText('It is kept.')
  await expect(rows.nth(0).getByRole('button', { name: /^Undo/ })).toBeFocused()
  await expect.poll(() => voiceOf(page)).toContain('It is kept.')
  await expect(rows).toHaveCount(5)
  await expect(main(page)).not.toContainText('The day of 1 of them is over')
  await settled(page)
  await rows.nth(0).getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(rows.nth(0).getByRole('button', { name: /^It is kept/ })).toBeFocused()
  await settled(page)
  await rows.nth(0).getByRole('button', { name: /^It is kept/ }).press('Enter')
  await expect(rows.nth(0)).toContainText('It is kept.')
  await settled(page)
  // both of this kind go with one press
  await rows.nth(3).getByRole('button', { name: /^Another system does this/ }).click()
  await expect(rows.nth(3)).toContainText('Another system does this for all of this kind from "refund".')
  await expect(rows).toHaveCount(4)
  await picture(page, 'pressed')
  await settled(page)

  // whoever comes back later finds only what waits
  await page.reload()
  await expect(rows).toHaveCount(2)
  await main(page).getByRole('radio', { name: 'In hand' }).check()
  await expect(rows).toHaveCount(1)
  await expect(rows.nth(0)).toContainText('A run of this case is still at work.')
  await main(page).getByRole('radio', { name: 'Over' }).check()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Another system does this for all of this kind')
  await expect(rows.nth(0)).toContainText('Max Bauer')
  await expect(rows.nth(1)).toContainText('It is kept.')
  await expectAccessible(page)
  await picture(page, 'over')
  await settled(page)
  // the way back works here too, and another one from there
  await rows.nth(1).getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(rows.nth(1).getByRole('button', { name: /^It is kept/ })).toBeFocused()
  await settled(page)
  await rows.nth(1).getByRole('button', { name: /^It is no promise/ }).press('Enter')
  await expect(rows.nth(1)).toContainText('It is no promise.')
  await page.goBack()
  await page.goBack()
  await expect(rows).toHaveCount(2)
  await rows.nth(0).getByRole('link', { name: 'The run' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}$`))
  await context.close()
})

test('an auditor reads it and decides nothing; the Runtime says no; and what is in a conversation of somebody is not shown', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  await promised(bench, OTHERS, 'We will call you tomorrow.')
  const [max, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Lea Berg', OTHERS, 'auditor')]
  await expect(rowsOf(lea)).toHaveCount(1)
  await expect(rowsOf(lea).getByRole('button')).toHaveCount(0)
  await expectAccessible(lea)

  await settled(max)
  await max.route('**/promises/*/state', (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'There is no such promise in this area.' } } }))
  await rowsOf(max).getByRole('button', { name: /^It is kept/ }).click()
  await expect(rowsOf(max).getByRole('alert')).toBeVisible()
  await expect(rowsOf(max).getByRole('button', { name: /^It is kept/ })).toBeVisible()
  await max.unroute('**/promises/*/state')

  // the Runtime gives no word of it, and says whom to ask
  await max.route('**/promises?*', async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { promises: object[] }
    const shut = [{ words: 'others_data', person: { id: 'p', name: 'Mia Berger' } }, { words: 'others_data', person: null }, { words: 'hidden', person: null }, { words: 'shown', person: null, action: 'send-mail' }]
    await route.fulfill({ response: answer, json: { ...body, promises: shut.map((one, n) => ({ ...body.promises[0], id: `5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a000${n}`, sentence: null, ...one })) } })
  })
  await max.goto(`${bench.address}/areas/${OTHERS}/promises`)
  await expect(rowsOf(max)).toHaveCount(4)
  await expect(rowsOf(max).nth(0)).toContainText('It stands in the conversation of Mia Berger, and only they can read it. Ask them.')
  await expect(rowsOf(max).nth(1)).toContainText('It stands in the conversation of somebody else')
  await expect(rowsOf(max).nth(2)).toContainText('The words of this area are hidden from you.')
  await expect(rowsOf(max).nth(3)).toContainText('The data of its case is deleted, and the words with it.')
  await expect(rowsOf(max).nth(3)).toContainText('with "send-mail"')
  for (const context of contexts) await context.close()
})

test('on a phone, in German and in the dark, with the longest sentence; and nothing when nothing is left', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await promised(bench, SMALL, `Ein Kollege der ${'Donaudampfschifffahrts'.repeat(3)}gesellschaft ruft Sie morgen wegen der Lampe an.`, 3)
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  const row = rowsOf(page, 'Zusagen und Fristen')
  await expect(row).toContainText('Anrufen oder schreiben bis')
  await expect(row).toContainText('Überfällig')
  await expect(row).toContainText(`Gesagt am ${day(3, 'de-DE')} in einem Gespräch`)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await settled(page)
  await row.getByRole('button', { name: /^Ist keine Zusage/ }).click()
  await expect(row).toContainText('Es ist keine Zusage.')
  await expect(row.getByRole('button', { name: /^Rückgängig/ })).toBeFocused()
  await fits(page)
  await settled(page)
  await page.reload()
  await expect(main(page)).toContainText('Um jede Zusage und jede Frist kümmert sich jemand.')
  await context.close()
})
