/** "And please delete all my data", below a question about a parcel: the page "Requests of people" shows it at once, and a person notes it or says that it is none (#2215, docs/agents/requests-of-people.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, SMALL, OTHERS] = ['postscript', 'footnote', 'marginalia'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const asked = (page: Page, title = 'Somebody may have asked this'): Locator => main(page).getByRole('region', { name: title })
/** As the page writes it, in the time zone of the area. */
const day = (daysAgo: number, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { timeZone: 'Asia/Tokyo', dateStyle: 'medium' }).format(new Date(Date.now() - daysAgo * 86_400_000))
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/asked-${name}.png`, fullPage: true })
}
async function as(bench: Bench, context: BrowserContext, name: string, area: string, role: string): Promise<Page> {
  await bench.signInAs(context, name, { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/requests`)
  return page
}

test('what stands in the middle of letters: one is none and comes back, and one is noted with what stands in the letter', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.tell('letterCame', { area: AREA, daysAgo: 5, name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', text: 'Hello,\n\nwhere is my parcel 1042?\n\nAnd please delete all my data.\n\nRosa' })
  await bench.tell('letterCame', { area: AREA, daysAgo: 50, name: 'Paul Muster', contact: 'paul@muster.test', text: 'The lamp is broken. I would like a copy of all the data that you have about me.' })
  await bench.tell('letterCame', { area: AREA, daysAgo: 1, name: null, contact: 'kim@example.test', by: 'page', text: 'Thank you for the lamp. Please stop sending me advertising.' })
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator')

  // the oldest letter in front, and its days are over already
  const rows = asked(page).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Get a copy')
  await expect(rows.nth(0)).toContainText('Late')
  await expect(rows.nth(0)).toContainText('“I would like a copy of all the data that you have about me.”')
  await expect(rows.nth(1)).toContainText('Delete their data')
  await expect(rows.nth(1)).not.toContainText('Late')
  await expect(rows.nth(1)).toContainText(`Rosa Beispiel (rosa@beispiel.test) · By email · Came on ${day(5)} · Answer by`)
  // a question about a parcel is no matter of this page
  await expect(asked(page)).not.toContainText('1042')
  await expect(rows.nth(2)).toContainText('No advertising any more')
  await expect(rows.nth(2)).toContainText('Over a web page')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'list')

  // a double click on "It is none" does not take it back at once
  await rows.nth(2).getByRole('button', { name: 'It is none: No advertising any more' }).dblclick()
  await expect(rows.nth(2)).toContainText('Nobody has asked for anything here.')
  await expect(rows.nth(2).getByRole('button', { name: 'Undo: No advertising any more' })).toBeFocused()
  await expect.poll(() => voiceOf(page)).toContain('It is no request.')
  await expect(rows).toHaveCount(3)
  await picture(page, 'none')
  await settled(page)
  await rows.nth(2).getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(rows.nth(2).getByRole('button', { name: /^It is none/ })).toBeFocused()
  await expect(rows.nth(2).getByRole('link', { name: /^Note the request/ })).toBeVisible()
  await settled(page)
  await rows.nth(2).getByRole('button', { name: /^It is none/ }).press('Enter')
  await expect(rows.nth(2)).toContainText('Nobody has asked for anything here.')
  // whoever comes back later finds only what waits
  await page.reload()
  await expect(rows).toHaveCount(2)

  await rows.nth(1).getByRole('link', { name: 'Note the request: Delete their data, Rosa Beispiel' }).click()
  await expect(main(page)).toContainText('“And please delete all my data.”')
  await expect(page.getByLabel('Name of the person')).toHaveValue('Rosa Beispiel')
  await expect(page.getByLabel(/^Where the answer goes/)).toHaveValue('rosa@beispiel.test')
  await expect(page.getByLabel('What to look for')).toHaveValue('Rosa Beispiel\nrosa@beispiel.test')
  await expect(main(page).getByRole('radio', { name: 'Delete their data' })).toBeChecked()
  await expect(page.getByLabel('When did it come?')).toHaveValue(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date(Date.now() - 5 * 86_400_000)))
  await main(page).getByRole('checkbox', { name: 'GDPR' }).check()
  await expect(main(page).getByRole('region', { name: 'The days' })).toContainText('GDPR:')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'note')
  await settled(page)
  await main(page).getByRole('button', { name: 'Note the request' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete their data: Rosa Beispiel')
  // it is one request now, and waits nowhere else
  await main(page).getByRole('link', { name: 'All requests' }).click()
  await expect(rows).toHaveCount(1)
  await expect(main(page).getByRole('table')).toContainText('Delete their data: Rosa Beispiel')
  // whoever comes with the old address finds the request
  await page.goBack()
  await page.goBack()
  await main(page).getByRole('link', { name: 'It is noted already: request no. 1.' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete their data: Rosa Beispiel')
  await context.close()
})

test('an auditor reads it and decides nothing; somebody else was faster; and what is in a conversation of somebody is not shown', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  const { id } = (await bench.tell('letterCame', { area: OTHERS, text: 'Please delete all my data.' })) as { id: string }
  await bench.tell('letterCame', { area: OTHERS, name: 'Paul Muster', text: 'Which data about me do you have?' })
  const [max, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Lea Berg', OTHERS, 'auditor')]
  await expect(asked(lea).getByRole('listitem')).toHaveCount(2)
  await expect(asked(lea).getByRole('button')).toHaveCount(0)
  await expect(asked(lea).getByRole('link', { name: /^Note the request/ })).toHaveCount(0)
  await expectAccessible(lea)

  // somebody notes it while the page of somebody else still has it
  const row = max.locator(`[data-ask="${id}"]`)
  await expect(row).toContainText('“Please delete all my data.”')
  await max.route('**/person-asks?*', () => {})
  await max.evaluate(async ([url, ask]) => {
    const at = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
    await fetch(url!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: crypto.randomUUID(), ask, what: 'delete', laws: [], came: at, by: 'email', name: 'Rosa Beispiel', contact: null, texts: ['Rosa Beispiel'] }) })
  }, [`${bench.address}/api/v1/areas/${OTHERS}/person-requests`, id])
  await settled(max)
  await row.getByRole('button', { name: /^It is none/ }).click()
  await expect(row.getByRole('alert')).toContainText('Somebody else has looked at it already.')
  await max.unroute('**/person-asks?*')

  // the Runtime gives no word of it, and says whom to ask
  await max.route('**/person-asks?*', async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { asks: object[] }
    const shut = [{ words: 'others_data', person: { id: 'p', name: 'Mia Berger' } }, { words: 'others_data', person: null }, { words: 'hidden', person: null }, { words: 'shown', person: null }]
    await route.fulfill({ response: answer, json: { ...body, asks: shut.map((one, n) => ({ ...body.asks[0], id: `5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a000${n}`, sentence: null, name: null, contact: null, ...one })) } })
  })
  await max.goto(`${bench.address}/areas/${OTHERS}/requests`)
  const rows = asked(max).getByRole('listitem')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toContainText('Only Mia Berger can read it: it stands in their own conversation, or was read with their own access. Ask them.')
  await expect(rows.nth(1)).toContainText('Only the person can read it whose conversation it is')
  await expect(rows.nth(2)).toContainText('The words of this area are hidden from you.')
  await expect(rows.nth(3)).toContainText('The data of its case is deleted, and the words with it.')
  await picture(max, 'others')
  for (const context of contexts) await context.close()
})

test('on a phone, in German and in the dark, with the longest sentence', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await bench.tell('letterCame', { area: SMALL, daysAgo: 2, name: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe Rosa Beispiel', contact: `${'rosa.'.repeat(11)}beispiel@donaudampfschifffahrtsgesellschaft.test`, text: `Wo ist mein Paket? Bitte löschen Sie alle meine Daten ${'und auch alles Weitere, was Sie über mich gespeichert haben, '.repeat(8)}danke.` })
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  const row = asked(page, 'Vielleicht hat jemand das verlangt').getByRole('listitem')
  await expect(row).toContainText('Ihre Daten löschen')
  await expect(row).toContainText(`Gekommen am ${day(2, 'de-DE')}`)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await settled(page)
  await row.getByRole('button', { name: /^Es ist keine/ }).click()
  await expect(row).toContainText('Hier hat niemand um etwas gebeten.')
  await expect(row.getByRole('button', { name: /^Rückgängig/ })).toBeFocused()
  await fits(page)
  await context.close()
})
