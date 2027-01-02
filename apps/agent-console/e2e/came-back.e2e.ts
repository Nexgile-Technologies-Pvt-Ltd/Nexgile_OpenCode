/** An answer to a customer comes back as "undeliverable" after the run is done: the page "Mails that came back" has it, the run says so, and a person says what became of it (#2215, docs/agents/came-back.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, OTHERS, SMALL] = ['boomerang', 'rebound', 'ricochet'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const rowsOf = (page: Page): Locator => main(page).locator('[data-letter]')
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/came-back-${name}.png`, fullPage: true })
}
const cameBack = (bench: Bench, area: string, mail: object = {}) => bench.tell('mailCameBack', { area, ...mail }) as Promise<{ id: string; run: string }>
async function as(bench: Bench, context: BrowserContext, name: string, area: string, role: string, path = 'came-back'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}

test('somebody sees to one, the address of another one is right, and the run says that its mail came back', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  const { run, id } = await cameBack(bench, AREA)
  const full = await cameBack(bench, AREA, { to: 'paul@example.test', why: 'full', said: '552 5.2.2 The mailbox is over its quota.' })
  const late = await cameBack(bench, AREA, { to: 'kim@example.test', why: 'not_reached', isLate: true, said: '451 4.4.1 No answer from the host.' })
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator', 'runs')

  // where the runs stand, and on the page of the run, which is done all the same
  await expect(main(page).locator('[data-came-back]')).toHaveCount(2)
  await expect(main(page).locator('[data-came-back]').first()).toHaveText('A mail came back')
  await page.goto(`${bench.address}/areas/${AREA}/runs/${run}`)
  const notice = main(page).locator('[data-came-back]')
  await expect(notice).toContainText('A mail of this run came back as undeliverable')
  await expect(main(page)).toContainText('had sent came back as undeliverable: there is no such address.')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'run')
  await settled(page)
  await notice.getByRole('link', { name: 'To the mails that came back' }).click()

  const rows = rowsOf(page)
  await expect(rows).toHaveCount(2)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Mails that came back' })).toHaveAttribute('aria-current', 'page')
  const [gone, filled] = [page.locator(`[data-letter="${id}"]`), page.locator(`[data-letter="${full.id}"]`)]
  await expect(gone).toContainText('There is no such address')
  await expect(gone).toContainText('For anna@example.test')
  await expect(gone).toContainText('“550 5.1.1 The email account that you tried to reach does not exist.”')
  await expect(gone).toContainText('with “write-to-customer” (mail)')
  await expect(filled).toContainText('The mailbox is full')
  // only what the next mail waits for can be right after all
  await expect(filled.getByRole('button', { name: /^The address is right/ })).toHaveCount(0)
  await expect(main(page)).toContainText('The next mail of an agent to an address that there is not waits for a person')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'list')

  // a double click on "I have seen to it" does not take it back at once
  await filled.getByRole('button', { name: 'I have seen to it: The mailbox is full, paul@example.test' }).dblclick()
  await expect(filled).toContainText('Somebody has seen to it.')
  await expect(filled.getByRole('button', { name: /^Undo/ })).toBeFocused()
  await expect.poll(() => voiceOf(page)).toContain('Somebody has seen to it.')
  await expect(rows).toHaveCount(2)
  await settled(page)
  await filled.getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(filled.getByRole('button', { name: /^I have seen to it/ })).toBeFocused()
  await settled(page)
  await filled.getByRole('button', { name: /^I have seen to it/ }).press('Enter')
  await expect(filled).toContainText('Somebody has seen to it.')
  await settled(page)
  await gone.getByRole('button', { name: /^The address is right/ }).click()
  await expect(gone).toContainText('The address is right.')
  await settled(page)
  await picture(page, 'pressed')

  // whoever comes back later finds only what waits
  await page.reload()
  await expect(main(page)).toContainText('No mail has come back that nobody has seen to.')
  await main(page).getByRole('radio', { name: 'Delayed' }).check()
  await expect(rows).toHaveCount(1)
  await expect(page.locator(`[data-letter="${late.id}"]`)).toContainText('Still tried')
  await expect(rows.getByRole('button')).toHaveCount(0)
  await main(page).getByRole('radio', { name: 'Seen to' }).check()
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('The address is right.')
  await expect(rows.nth(0)).toContainText('Max Bauer')
  await expectAccessible(page)
  await picture(page, 'over')
  await settled(page)
  await rows.nth(0).getByRole('button', { name: /^Undo/ }).press('Enter')
  await expect(rows.nth(0).getByRole('button', { name: /^I have seen to it/ })).toBeFocused()
  await settled(page)
  await rows.nth(0).getByRole('link', { name: 'The run' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}$`))
  await expect(notice).toBeVisible()
  // and the run of the other one says nothing of it any more
  await page.goto(`${bench.address}/areas/${AREA}/runs/${full.run}`)
  await expect(main(page)).toContainText('had sent came back as undeliverable: the mailbox is full.')
  await expect(notice).toHaveCount(0)
  await context.close()
})

test('an auditor reads it and decides nothing; the Runtime says no; and what is for somebody else is not shown', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  const { run } = await cameBack(bench, OTHERS)
  const [max, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Lea Berg', OTHERS, 'auditor')]
  await expect(rowsOf(lea)).toHaveCount(1)
  await expect(rowsOf(lea).getByRole('button')).toHaveCount(0)
  await expectAccessible(lea)
  // a builder sees at the run that it came back, and has no way to a page that is not for them
  const ben = await as(bench, contexts[2], 'Ben Maurer', OTHERS, 'builder', `runs/${run}`)
  await expect(main(ben).locator('[data-came-back]')).toContainText('A mail of this run came back as undeliverable')
  await expect(main(ben).getByRole('link', { name: 'To the mails that came back' })).toHaveCount(0)
  await expect(ben.getByRole('navigation').getByRole('link', { name: 'Mails that came back' })).toHaveCount(0)

  await settled(max)
  await max.route('**/came-back/*/state', (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'There is no such mail in this area.' } } }))
  await rowsOf(max).getByRole('button', { name: /^I have seen to it/ }).click()
  await expect(rowsOf(max).getByRole('alert')).toBeVisible()
  await expect(rowsOf(max).getByRole('button', { name: /^I have seen to it/ })).toBeVisible()
  await max.unroute('**/came-back/*/state')

  // for whom it was is not for everybody; and where nobody can look, that stands above the list
  await max.route('**/api/v1/areas/*/came-back?*', async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { letters: object[] }
    const shut = [{ words: 'others_data', person: { id: 'p', name: 'Mia Berger' } }, { words: 'others_data', person: null }, { words: 'hidden', person: null }, { words: 'shown', person: null }]
    await route.fulfill({ response: answer, json: { ...body, letters: shut.map((one, n) => ({ ...body.letters[0], id: `5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a000${n}`, who: null, said: null, ...one })), notAsked: [{ connection: 'mail-sales', why: 'http_403', count: 3 }, { connection: 'mail-old', why: 'no_answer', count: 1 }] } })
  })
  await max.goto(`${bench.address}/areas/${OTHERS}/came-back`)
  await expect(rowsOf(max)).toHaveCount(4)
  await expect(rowsOf(max).nth(0)).toContainText('Only Mia Berger can see for whom it was')
  await expect(rowsOf(max).nth(1)).toContainText('Only the person can see for whom it was whose conversation it is')
  await expect(rowsOf(max).nth(2)).toContainText('For whom it was is not for your role.')
  await expect(rowsOf(max).nth(3)).toContainText('The data of its case is deleted, and with it for whom it was.')
  await expect(main(max).locator('[data-not-asked="mail-sales"]')).toContainText('mail-sales, 3 mails of the last days:')
  await expect(main(max).locator('[data-not-asked="mail-old"]')).toContainText('mail-old, 1 mail of the last days:')
  await expectAccessible(max)
  await picture(max, 'not-asked')
  for (const context of contexts) await context.close()
})

test('on a phone, in German and in the dark, with the longest address; and nothing when nothing is left', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await cameBack(bench, SMALL, { to: `${'donaudampfschifffahrts'.repeat(2)}gesellschaft@${'lange-'.repeat(20)}adresse.test`, said: `550 5.1.1 ${'x'.repeat(300)}` })
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zurückgekommene E-Mails')
  await expect(rowsOf(page)).toContainText('Diese Adresse gibt es nicht')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await settled(page)
  await rowsOf(page).getByRole('button', { name: /^Ich habe mich gekümmert/ }).click()
  await expect(rowsOf(page)).toContainText('Jemand hat sich gekümmert.')
  await page.reload()
  await expect(main(page)).toContainText('Keine E-Mail ist zurückgekommen, um die sich noch niemand gekümmert hat.')
  await expectAccessible(page)
  await context.close()
})
