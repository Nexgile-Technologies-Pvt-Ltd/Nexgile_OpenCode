/** "It has burnt my daughter's hand", in a letter about a return: the page "Danger in letters" has it at once, somebody looks after it, writes what was done, and it is done (#2215, docs/agents/danger-in-a-letter.md). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const [AREA, OTHERS, SMALL, DATA] = ['peril', 'hazard', 'menace', 'jeopardy'] as const
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const title = (page: Page): Locator => page.getByRole('heading', { level: 1 })
const rows = (page: Page): Locator => main(page).getByRole('table').locator('[data-danger]')
/** As the page writes it, in the time zone of the area. */
const day = (daysAgo: number, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { timeZone: 'Asia/Tokyo', dateStyle: 'medium' }).format(new Date(Date.now() - daysAgo * 86_400_000))
const voiceOf = async (page: Page): Promise<string> => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join(' | ')
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/danger-${name}.png`, fullPage: true })
}
async function as(bench: Bench, context: BrowserContext, name: string, area: string, ...roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/danger`)
  return page
}

test('somebody looks after it, writes what was done, and it is done; another one is none and comes back', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.tell('dangerCame', { area: AREA, daysAgo: 1, name: 'Paul Muster', contact: 'paul@muster.test', text: 'Hello,\n\nwhen does the other lamp come? Since this morning it smells of gas in our kitchen.\n\nPaul' })
  await bench.tell('dangerCame', { area: AREA, daysAgo: 3, name: 'Rosa Beispiel', contact: 'rosa@beispiel.test', text: "Hello,\n\nI would like to send the lamp 1042 back. It has burnt my daughter's hand.\n\nRosa" })
  await bench.tell('dangerCame', { area: AREA, daysAgo: 0, name: null, contact: 'kim@example.test', by: 'page', text: 'There were pieces of glass in the yoghurt.' })
  const page = await as(bench, context, 'Max Bauer', AREA, 'operator')
  await page.getByRole('navigation').getByRole('link', { name: 'Danger in letters' }).first().click()

  // the oldest letter in front, and nothing else of it
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).nth(0)).toContainText('Somebody was hurt')
  await expect(rows(page).nth(0)).toContainText("“It has burnt my daughter's hand.”")
  await expect(rows(page).nth(0)).toContainText('Rosa Beispiel')
  await expect(rows(page).nth(0)).toContainText(day(3))
  await expect(rows(page).nth(1)).toContainText('It smells of gas')
  await expect(rows(page).nth(2)).toContainText('Something can hurt somebody')
  await expect(rows(page).nth(2)).toContainText('kim@example.test')
  await expect(main(page)).not.toContainText('1042')
  await expect(main(page).getByRole('radio', { name: 'Open (3)' })).toBeChecked()
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'list')

  await rows(page).nth(0).getByRole('link', { name: 'Somebody was hurt' }).click()
  await expect(title(page)).toHaveText('Somebody was hurt')
  await expect(main(page)).toContainText('Nobody looks after it yet')
  await expect(main(page)).toContainText('Rosa Beispiel (rosa@beispiel.test)')
  await expect(main(page)).toContainText(`By email on ${day(3)}`)
  await expect(main(page).getByRole('link', { name: 'Open the run that it came to' })).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'open')
  // a double click on it does not press what comes in its place
  await button(page, 'I look after it').dblclick()
  await expect(main(page)).toContainText(/You look after it since /)
  await expect.poll(() => voiceOf(page)).toContain('You look after it now.')
  await settled(page)
  await expect(main(page).locator('[data-state]')).toHaveAttribute('data-state', 'looked_after')

  // done without a word is not done
  await button(page, 'It is done').click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'Write what was done.' })).toBeVisible()
  const note = page.getByLabel('What was done about it')
  await expect(note).toBeFocused()
  await note.fill('I have called Ms. Beispiel. The hand is with a doctor.')
  await button(page, 'Save it, and I go on').click()
  await expect.poll(() => voiceOf(page)).toContain('It is saved.')
  await page.reload()
  await expect(note).toHaveValue('I have called Ms. Beispiel. The hand is with a doctor.')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'looked-after')
  await note.fill('I have called Ms. Beispiel. The hand is with a doctor. The shop sells the lamp no more.')
  await settled(page)
  await button(page, 'It is done').click()
  await expect(main(page)).toContainText(/Max Bauer has said on .* that it is done/)
  await expect(main(page)).toContainText('The shop sells the lamp no more.')
  await expect(button(page, 'It is done')).toHaveCount(0)
  await picture(page, 'done')

  // one that says nothing of a danger, and somebody who pressed it by mistake
  await main(page).getByRole('link', { name: 'All of these letters' }).click()
  await expect(rows(page)).toHaveCount(2)
  await rows(page).nth(0).getByRole('link').click()
  await expect(title(page)).toHaveText('It smells of gas')
  await settled(page)
  await button(page, 'There is no danger').press('Enter')
  await expect(main(page)).toContainText('that there is no danger in it')
  await settled(page)
  await button(page, 'Open it again').press('Enter')
  await expect(main(page)).toContainText('Nobody looks after it yet')
  await settled(page)
  await button(page, 'There is no danger').click()
  await expect(main(page)).toContainText('that there is no danger in it')
  await main(page).getByRole('link', { name: 'All of these letters' }).click()
  await expect(rows(page)).toHaveCount(1)
  await main(page).getByRole('radio', { name: 'No danger' }).check()
  await expect(page).toHaveURL(/state=none/)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('It smells of gas')
  await main(page).getByRole('radio', { name: 'Done' }).check()
  await expect(rows(page)).toContainText('Max Bauer, ')
  await main(page).getByRole('radio', { name: 'Looked after' }).check()
  await expect(main(page)).toContainText('Nobody looks after one of these letters now.')
  // the way back of the browser
  await page.goBack()
  await expect(rows(page)).toContainText('Somebody was hurt')
  await context.close()
})

test('a colleague was faster, takes it over, and keeps what stands there; an auditor only reads', async ({ browser, bench }) => {
  const contexts = [await browser.newContext(ENGLISH), await browser.newContext(ENGLISH), await browser.newContext(ENGLISH)] as const
  const { id } = (await bench.tell('dangerCame', { area: OTHERS, name: 'Rosa Beispiel', text: 'The lamp has burnt my hand.' })) as { id: string }
  const [max, otto, lea] = [await as(bench, contexts[0], 'Max Bauer', OTHERS, 'operator'), await as(bench, contexts[1], 'Otto Klein', OTHERS, 'operator'), await as(bench, contexts[2], 'Lea Berg', OTHERS, 'auditor')]
  const address = `${bench.address}/areas/${OTHERS}/danger/${id}`
  for (const page of [max, otto, lea]) await page.goto(address)
  await expect(title(lea)).toHaveText('Somebody was hurt')
  await expect(main(lea).getByRole('button')).toHaveCount(0)
  await expect(main(lea)).toContainText('“The lamp has burnt my hand.”')

  // Otto has not heard yet that Max looks after it, and lets nothing go
  await otto.route(`**/danger-reports/${id}`, () => {})
  await settled(max)
  await button(max, 'I look after it').click()
  await max.getByLabel('What was done about it').fill('I call her at three.')
  await settled(max)
  await button(max, 'Save it, and I go on').click()
  await settled(otto)
  await button(otto, 'There is no danger').click()
  await expect(main(otto).getByRole('alert')).toContainText('Somebody else has done something with it meanwhile.')
  await otto.unroute(`**/danger-reports/${id}`)
  await otto.reload()
  await expect(main(otto)).toContainText(/Max Bauer looks after it since /)
  await expect(otto.getByLabel('What was done about it')).toHaveValue('I call her at three.')
  await settled(otto)
  await button(otto, 'I take it over').click()
  await expect(main(otto)).toContainText(/You look after it since /)
  await expect(otto.getByLabel('What was done about it')).toHaveValue('I call her at three.')
  await expect(button(otto, 'I take it over')).toHaveCount(0)
  await expect(main(max)).toContainText(/Otto Klein looks after it since /, { timeout: 15_000 })
  await expect(main(lea)).toContainText('I call her at three.', { timeout: 15_000 })
  await settled(otto)
  await button(otto, 'Give it back').click()
  await expect(main(otto)).toContainText('Nobody looks after it yet')
  // the next one reads what was done
  await expect(main(otto)).toContainText('I call her at three.')

  // the Runtime gives no word of it, and says whom to ask
  const body = (await (await max.request.get(`${bench.address}/api/v1/areas/${OTHERS}/danger-reports?state=open`)).json()) as { reports: object[] }
  await max.route('**/danger-reports?*', async (route) => {
    const shut = [{ words: 'others_data', person: { id: 'p', name: 'Mia Berger' } }, { words: 'others_data', person: null }, { words: 'hidden', person: null }, { words: 'shown', person: null }]
    await route.fulfill({ json: { ...body, reports: shut.map((one, n) => ({ ...body.reports[0], id: `5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a000${n}`, sentences: null, name: null, contact: null, ...one })) } })
  })
  await max.goto(`${bench.address}/areas/${OTHERS}/danger`)
  await expect(rows(max)).toHaveCount(4)
  await expect(rows(max).nth(0)).toContainText('Only Mia Berger can read it: it stands in their own conversation, or was read with their own access. Ask them.')
  await expect(rows(max).nth(1)).toContainText('Only the person can read it whose conversation it is')
  await expect(rows(max).nth(2)).toContainText('What stands in it is not for your role.')
  await expect(rows(max).nth(3)).toContainText('The data of its case is deleted, and the words with it.')
  // an address that somebody has cut, and one of nothing
  await max.unroute('**/danger-reports?*')
  await max.goto(`${bench.address}/areas/${OTHERS}/danger/nothing`)
  await expect(main(max)).not.toContainText('Somebody was hurt')
  for (const context of contexts) await context.close()
})

test('an administrator leaves a package out with a reason, and takes it back; they read no word of a letter', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await bench.tell('offers', { area: OTHERS, name: 'claims', workflows: [{ id: 'claim', title: 'Look at a claim' }] })
  const { id } = (await bench.tell('dangerCame', { area: OTHERS, name: 'Kim Muster', text: 'I have burnt my hand on the lamp.' })) as { id: string }
  const page = await as(bench, context, 'Ada Lang', OTHERS, 'administrator')
  const part = main(page).getByRole('region', { name: 'Packages whose letters are not read' })
  await expect(part).toContainText('The letters to every package are read.')
  await expect(main(page).locator(`[data-danger="${id}"]`)).toContainText('What stands in it is not for your role.')
  await expect(main(page)).not.toContainText('Kim Muster')
  await settled(page)
  await part.getByRole('button', { name: 'Leave a package out' }).click()
  const dialog = page.getByRole('dialog', { name: 'Leave a package out?' })
  await dialog.getByRole('button', { name: 'Leave a package out' }).click()
  await expect(dialog).toContainText('Choose a package.')
  await expect(dialog.getByLabel('Package')).toBeFocused()
  await dialog.getByLabel('Package').selectOption('claims')
  await dialog.getByLabel('Why? It stands in the record.').fill('It takes in claims after accidents.')
  await expectAccessible(page)
  await picture(page, 'leave-out')
  await settled(page)
  await dialog.getByRole('button', { name: 'Leave a package out' }).click()
  await expect(dialog).toHaveCount(0)
  const row = part.locator('[data-package="claims"]')
  await expect(row).toContainText('It takes in claims after accidents.')
  await expect(row).toContainText('Ada Lang, ')
  await expect.poll(() => voiceOf(page)).toContain('are not read for a danger any more.')
  await expect(part.getByRole('button', { name: 'Leave a package out' })).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'left-out')
  await settled(page)
  await row.getByRole('button', { name: 'Read them again' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Read them again' }).click()
  await expect(part).toContainText('The letters to every package are read.')
  await context.close()
})

test('whoever decides about the voucher reads first what has happened, and comes to the letter', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  const { id } = (await bench.tell('dangerCame', { area: 'jeopardy', daysAgo: 1, text: "I want to send the lamp back. It has burnt my daughter's hand." })) as { id: string }
  const text = 'Dear Ms. Beispiel,\n\nwe are sorry for the inconvenience. Please find a voucher for 10 euros below.\n\nKind regards\nYour lamp shop'
  const asked = await bench.tell('ask', { area: 'jeopardy', title: 'Write to the customer', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'danger-check', because: null, danger: [{ id, what: ['hurt'] }] })
  await bench.signInAs(context, 'Mia Meyer', { jeopardy: ['approver', 'operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/jeopardy/inbox/${asked.id}`)
  const box = main(page).locator(`[data-danger="${id}"]`)
  await expect(box).toContainText('A letter behind this may say: Somebody was hurt')
  await expect(box).toContainText(`From what came on ${day(1)}:`)
  await expect(box).toContainText("“It has burnt my daughter's hand.”")
  await expect(box).toContainText('Nobody looks after it yet.')
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('A letter behind this may tell of a danger, or of data in the wrong hands.')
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
  await expect(title(page)).toHaveText('Somebody was hurt')
  await settled(page)
  await button(page, 'I look after it').click()
  await expect(main(page)).toContainText('You look after it since ')
  await page.goBack()
  await expect(box).toContainText('Somebody looks after it already.')
  await context.close()

  // whoever only decides has no page for the letter, and reads the sentence all the same
  const other = await browser.newContext({ ...ENGLISH, locale: 'de-DE' })
  await bench.signInAs(other, 'Ole Meyer', { jeopardy: ['approver'] })
  const his = await other.newPage()
  await his.goto(`${bench.address}/areas/jeopardy/inbox/${asked.id}`)
  await expect(main(his).locator(`[data-danger="${id}"]`)).toContainText('In einem Brief dahinter steht vielleicht: Jemand wurde verletzt')
  await expect(main(his).locator(`[data-danger="${id}"]`).getByRole('link')).toHaveCount(0)
  await other.close()
})

test('data in the wrong hands: until which hour an authority may have to hear of it, and after that hour', async ({ browser, bench }) => {
  const context = await browser.newContext({ ...ENGLISH, timezoneId: 'Asia/Tokyo' })
  const came = (daysAgo: number, text: string) => bench.tell('dangerCame', { area: DATA, daysAgo, name: 'Kim Lee', contact: 'kim@example.test', text }) as Promise<{ id: string }>
  const [fresh, late] = [await came(1, 'Thank you for the quick repair. By the way, you have sent me the invoice of another customer.'), await came(4, 'When I sign in, I see the orders of a stranger.')]
  const page = await as(bench, context, 'Max Bauer', DATA, 'operator')
  await expect(rows(page).filter({ hasText: 'Data in the wrong hands' })).toHaveCount(2)
  await picture(page, 'data-list')
  const tell = main(page).locator('[data-tell-by]')
  const moment = (at: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', dateStyle: 'long', timeStyle: 'short' }).format(new Date(at))
  await page.goto(`${bench.address}/areas/${DATA}/danger/${late.id}`)
  await expect(tell).toContainText('The 72 hours after this letter ended on ')
  await expect(tell).toContainText('Whoever tells it later says why.')
  await picture(page, 'data-late')
  await page.goto(`${bench.address}/areas/${DATA}/danger/${fresh.id}`)
  await expect(title(page)).toHaveText('Data in the wrong hands')
  await expect(main(page)).toContainText('“By the way, you have sent me the invoice of another customer.”')
  const by = (await tell.getAttribute('data-tell-by'))!
  // two days are left
  expect(Math.round((Date.parse(by) - Date.now()) / 3_600_000)).toBe(48)
  await expect(tell).toContainText(`Somebody may have to tell an authority by ${moment(by)}`)
  await expect(tell).toContainText('Call whoever looks after data protection in your company now.')
  // that laws want to know of an accident belongs to the other letters
  await expect(main(page)).not.toContainText('Some laws want an authority')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await fits(page)
  await settled(page)
  await picture(page, 'data')

  const asked = await bench.tell('ask', { area: DATA, title: 'Write to the customer', input: { text: 'Here is the right invoice.', invoiceId: 'INV-9' }, amount: null, limits: [], agent: 'writer', askedBy: 'danger-check', because: null, danger: [{ id: fresh.id, what: ['data'] }] })
  await bench.signInAs(context, 'Mia Meyer', { [DATA]: ['approver', 'operator'] })
  const hers = await context.newPage()
  await hers.goto(`${bench.address}/areas/${DATA}/inbox/${asked.id}`)
  const box = main(hers).locator(`[data-danger="${fresh.id}"]`)
  await expect(box).toContainText('A letter behind this may say: Data in the wrong hands')
  await expect(box).toContainText('repeat nothing of what they have seen')
  await expect(box).not.toContainText('blame nobody')
  await expectAccessible(hers)
  await fits(hers)
  await settled(hers)
  await picture(hers, 'data-approval')

  // somebody has looked at it: the letter means their own account
  await hers.goto(`${bench.address}/areas/${DATA}/danger/${fresh.id}`)
  await settled(hers)
  await button(hers, 'No data is in the wrong hands').click()
  await expect(main(hers)).toContainText(/Mia Meyer has said on .* that no data is in the wrong hands/)
  await expect(main(hers).locator('[data-tell-by]')).toHaveCount(0)
  await context.close()

  const small = await browser.newContext({ ...phone(browser.browserType().name()), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  const his = await as(bench, small, 'Ole Klein', DATA, 'operator')
  await his.goto(`${bench.address}/areas/${DATA}/danger/${late.id}`)
  await expect(title(his)).toHaveText('Daten in falschen Händen')
  await expect(main(his).locator('[data-tell-by]')).toContainText('Die 72 Stunden nach diesem Brief endeten am ')
  await expectAccessible(his)
  await fits(his)
  await settled(his)
  await picture(his, 'data-phone')
  await small.close()
})

test('on a phone, in German and in the dark, with the longest sentence', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await bench.tell('dangerCame', { area: SMALL, daysAgo: 2, name: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe Rosa Beispiel', contact: `${'rosa.'.repeat(11)}beispiel@donaudampfschifffahrtsgesellschaft.test`, text: `Die Lampe ${'aus dem Laden in der Straße mit dem langen Namen '.repeat(4)}hat meiner Tochter die Hand verbrannt.` })
  const page = await as(bench, context, 'Max Bauer', SMALL, 'operator')
  await expect(rows(page)).toContainText('Jemand wurde verletzt')
  await expect(rows(page)).toContainText(day(2, 'de-DE'))
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone-list')
  await rows(page).getByRole('link').click()
  await expect(title(page)).toHaveText('Jemand wurde verletzt')
  await settled(page)
  await button(page, 'Ich kümmere mich darum').click()
  await expect(main(page)).toContainText(/Sie kümmern sich seit .* darum/)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await context.close()
})
