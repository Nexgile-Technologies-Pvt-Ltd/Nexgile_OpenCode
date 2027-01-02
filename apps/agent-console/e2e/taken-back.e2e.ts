/** "I have pressed Yes, and it was the wrong one" (END-5): for some seconds a decision does not count, and whoever decided takes it back with one press, wherever they stand by then. */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'
import { invoice, read, talking } from './support/talk.ts'
import { walkTo } from './support/walk.ts'

const euro = (value: string) => ({ value, currency: 'EUR' })
/** A role that only one test has: the tests of a worker share a Runtime. */
const newRole = () => `lead-${crypto.randomUUID().slice(0, 8)}`
const main = (page: Page): Locator => page.getByRole('main')
const h1 = (page: Page): Locator => page.getByRole('heading', { level: 1 })
const bar = (page: Page): Locator => page.getByRole('region', { name: 'What you have decided a moment ago' })
const back = (page: Page): Locator => bar(page).getByRole('button', { name: 'Take it back' })
/** So long somebody who has pressed the wrong one has in this area. */
const give = async (bench: Bench, area: string, seconds: number): Promise<void> => {
  const set = (value: number) => bench.tell('settings', { area, by: 'person-1', changes: [{ name: 'takeBackSeconds', value, reason: 'For a test' }] })
  // the test before has left another one, or the same
  await set(seconds).catch(async (err: Error) => {
    if (!/holds already/.test(err.message)) throw err
  })
}
async function open(bench: Bench, context: BrowserContext, area: string, role: string, path = '', name = 'Mia', more: string[] = ['approver']): Promise<Page> {
  await bench.signInAs(context, name, { [area]: [role, ...more] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/inbox${path && `/${path}`}`)
  return page
}
/** A button waits a moment after the page came, so that the second click of a double click decides nothing. */
const press = async (page: Page, button: Locator): Promise<void> => {
  await expect(button).toBeEnabled()
  await settled(page)
  await button.click()
}
const stateOf = async (page: Page, bench: Bench, area: string, id: string) =>
  (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/approvals/${id}`)).json()) as { state: string; countsAt: string | null; decisions: Array<{ person: string; answer: string; takenBackAt: string | null }> }

test('the wrong one: the next request stands there already, one press brings the other one back to everybody, and nothing has come of it', async ({ bench, context, browser }) => {
  await give(bench, 'ebb', 60)
  const role = newRole()
  const first = await bench.tell('ask', { area: 'ebb', role, title: 'Pay the first one', amount: euro('11.00'), hours: 1 })
  const second = await bench.tell('ask', { area: 'ebb', role, title: 'Pay the second one', amount: euro('22.00'), hours: 2 })
  const page = await open(bench, context, 'ebb', role, first.id)
  await expect(h1(page)).toHaveText('Pay the first one')
  await expect(main(page)).toContainText('For 1 minute after that, nothing happens, and you can take it back. Then it counts.')
  await expect(main(page)).not.toContainText('A decision cannot be taken back')
  const top = async () => (await h1(page).boundingBox())!.y
  await press(page, main(page).getByRole('button', { name: /^Pay the first one: EUR/ }))
  await expect(h1(page)).toHaveText('Pay the second one')
  const before = await top()
  await expect(bar(page)).toContainText('You said yes to “Pay the first one: EUR 11.00”.')
  await expect(bar(page)).toContainText(/It counts in \d+ seconds\. Until then nothing happens\./)
  // the bar lies over the page, and moves nothing in it
  expect(await top()).toBe(before)
  await expectAccessible(page)
  expect(await stateOf(page, bench, 'ebb', first.id)).toMatchObject({ state: 'open', countsAt: expect.any(String), decisions: [{ person: 'Mia', answer: 'yes', takenBackAt: null }] })

  // a colleague sees that it is decided, and cannot decide it once more
  const noah = await browser.newContext()
  const other = await open(bench, noah, 'ebb', role, first.id, 'Noah')
  await expect(main(other)).toContainText('Approved by Mia a moment ago')
  await expect(main(other)).toContainText('Until then nothing happens, and whoever has decided can take it back.')
  await expect(main(other).getByRole('button', { name: /^Pay the first one/ })).toHaveCount(0)
  await expect(main(other).getByRole('button', { name: 'Take it back' })).toHaveCount(0)

  await back(page).click()
  await expect(bar(page)).toContainText('Taken back. “Pay the first one: EUR 11.00” waits for a decision again.')
  await expect(bar(page).getByRole('link', { name: 'Open it' })).toBeFocused()
  await expectAccessible(page)
  // it waits for the colleague again, without a new page
  await expect(main(other).getByRole('button', { name: /^Pay the first one: EUR/ })).toBeVisible({ timeout: 15_000 })
  await expect(main(other)).toContainText('Mia took that back.')
  await bar(page).getByRole('link', { name: 'Open it' }).click()
  await expect(h1(page)).toHaveText('Pay the first one')
  await expect(bar(page)).toHaveCount(0)
  await expect(main(page)).toContainText('Mia took that back.')
  expect(await stateOf(page, bench, 'ebb', first.id)).toMatchObject({ state: 'open', countsAt: null, decisions: [{ person: 'Mia', answer: 'yes', takenBackAt: expect.any(String) }] })
  // and they decide as they meant to
  await press(page, main(page).getByRole('button', { name: 'No, with a reason' }))
  await main(page).getByLabel('Why not?').fill('This one is not ours.')
  await press(page, main(page).getByRole('button', { name: 'Say no' }))
  await expect(bar(page)).toContainText('You said no to')
  await bar(page).getByRole('button', { name: 'Do not wait' }).click()
  await expect(bar(page)).toHaveCount(0)
  expect(await stateOf(page, bench, 'ebb', first.id)).toMatchObject({ state: 'refused' })
  await noah.close()
  expect(second.id).not.toBe(first.id)
})

test('with the keyboard: Control and Z takes back the last one, but not while somebody writes', async ({ bench, context }) => {
  await give(bench, 'ebb', 60)
  const role = newRole()
  const ids: string[] = []
  for (const [at, title] of ['Pay one', 'Pay two', 'Pay three'].entries()) ids.push((await bench.tell('ask', { area: 'ebb', role, title, amount: euro('5.00'), hours: at + 1 })).id)
  const page = await open(bench, context, 'ebb', role, ids[0])
  for (const title of ['Pay one', 'Pay two']) await press(page, main(page).getByRole('button', { name: new RegExp(`^${title}: EUR`) }))
  await expect(h1(page)).toHaveText('Pay three')
  await expect(back(page)).toHaveCount(2)
  await press(page, main(page).getByRole('button', { name: 'No, with a reason' }))
  const why = main(page).getByLabel('Why not?')
  await why.fill('Not ours')
  // there it takes back what was written, as everywhere
  await page.keyboard.press('Control+z')
  await expect(why).toHaveValue('')
  await expect(back(page)).toHaveCount(2)
  await why.fill('Not ours')
  await h1(page).focus()
  await page.keyboard.press('Control+z')
  await expect(bar(page)).toContainText('Taken back. “Pay two: EUR 5.00” waits for a decision again.')
  await expect(bar(page)).toContainText('You said yes to “Pay one: EUR 5.00”.')
  // what somebody wrote for the one that is open is still there
  await expect(why).toHaveValue('Not ours')
  expect((await stateOf(page, bench, 'ebb', ids[0]!)).countsAt).not.toBeNull()
  expect((await stateOf(page, bench, 'ebb', ids[1]!)).countsAt).toBeNull()
  // without a mouse the button is there too
  await walkTo(page, back(page))
  await page.keyboard.press('Enter')
  await expect(bar(page)).toContainText('Taken back. “Pay one: EUR 5.00” waits for a decision again.')
})

test('it counts by itself when the time is over, and then it is too late, also for a page that stood still', async ({ bench, context }) => {
  await give(bench, 'ebb', 2)
  const role = newRole()
  const one = await bench.tell('ask', { area: 'ebb', role, title: 'Pay this', amount: euro('11.00'), hours: 1 })
  const page = await open(bench, context, 'ebb', role, one.id)
  await press(page, main(page).getByRole('button', { name: /^Pay this: EUR/ }))
  await expect(bar(page)).toContainText('You said yes to “Pay this: EUR 11.00”.')
  // with so little time another button to press would only be one more that can go wrong
  await expect(bar(page).getByRole('button')).toHaveCount(1)
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(async () => (await stateOf(page, bench, 'ebb', one.id)).state).toBe('given')

  await give(bench, 'ebb', 60)
  const two = await bench.tell('ask', { area: 'ebb', role, title: 'Pay that', amount: euro('12.00'), hours: 1 })
  await page.goto(`${bench.address}/areas/ebb/inbox/${two.id}`)
  await press(page, main(page).getByRole('button', { name: /^Pay that: EUR/ }))
  await expect(back(page)).toBeVisible()
  // in another tab they do not wait
  const answer = await page.request.post(`${bench.address}/api/v1/areas/ebb/approvals/${two.id}/decide`, { headers: { origin: new URL(bench.address).origin }, data: { answer: 'yes' } })
  expect(answer.ok(), await answer.text()).toBe(true)
  // and the run has done it
  await bench.tell('yesIsUsed', { area: 'ebb', approval: two.id })
  await back(page).click()
  await expect(bar(page)).toContainText('You said yes to “Pay that: EUR 12.00”. It was too late to take that back: it counts already.')
  await expectAccessible(page)
  await bar(page).getByRole('button', { name: 'Close' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(main(page)).toBeFocused()
})

test('no connection: nobody hears that it is taken back before it is, and a second press does it', async ({ bench, context }) => {
  await give(bench, 'ebb', 60)
  const role = newRole()
  const { id } = await bench.tell('ask', { area: 'ebb', role, title: 'Pay this', amount: euro('11.00'), hours: 1 })
  const page = await open(bench, context, 'ebb', role, id)
  await press(page, main(page).getByRole('button', { name: /^Pay this: EUR/ }))
  await page.route(/\/approvals\/[^/]+(?:\/take-back)?$/, (route) => route.abort())
  await back(page).click()
  await expect(bar(page)).toContainText('No answer came. The page asks now whether it arrived.')
  await expect(bar(page)).toContainText('You said yes to')
  await expect(back(page)).toBeDisabled()
  // the page finds out by itself
  await page.unroute(/\/approvals\/[^/]+(?:\/take-back)?$/)
  await page.route('**/take-back', (route) => route.abort())
  await expect(bar(page)).toContainText('It was not taken back. Press again.')
  await expect(bar(page)).toContainText('You said yes to')
  await page.unroute('**/take-back')
  await expect(back(page)).toBeEnabled()
  // twice, as a nervous finger does
  await back(page).dblclick()
  await expect(bar(page)).toContainText('Taken back. “Pay this: EUR 11.00” waits for a decision again.')
  expect((await stateOf(page, bench, 'ebb', id)).decisions).toHaveLength(1)
})

test('several at once are one line, and one press brings all of them back', async ({ bench, context }) => {
  await give(bench, 'ebb', 60)
  const role = newRole()
  const ids: string[] = []
  for (const n of [1, 2, 3]) ids.push((await bench.tell('ask', { area: 'ebb', role, caseKey: `SMALL-${n}`, hours: n, input: { invoice_id: `INV-${n}`, amount: `${n}.10`, currency: 'EUR' }, amount: euro(`${n}.10`), together: 'Refunds below 25 EUR are alike.' })).id)
  const page = await open(bench, context, 'ebb', role, ids[0])
  const others = page.getByRole('region', { name: 'Others like this one' })
  for (const n of [1, 2, 3]) await others.getByRole('checkbox', { name: `SMALL-${n}` }).check()
  await press(page, others.getByRole('button', { name: 'Say yes to 3' }))
  await expect(back(page)).toHaveCount(1)
  await expect(bar(page)).toContainText('3 requests')
  for (const id of ids) expect((await stateOf(page, bench, 'ebb', id)).countsAt).not.toBeNull()
  await back(page).click()
  await expect(bar(page)).toContainText('Taken back. 3 requests wait for a decision again.')
  for (const id of ids) expect(await stateOf(page, bench, 'ebb', id)).toMatchObject({ state: 'open', countsAt: null })
  await bar(page).getByRole('link', { name: 'To the inbox' }).click()
  await expect(main(page).getByRole('link', { name: /Book the refund/ })).toHaveCount(3)
})

test('the first of two, and a yes for another time, are taken back where they stand, for as long as nothing has come of them', async ({ bench, context }) => {
  // also where a decision counts at once
  await give(bench, 'ebb', 0)
  const role = newRole()
  const two = await bench.tell('ask', { area: 'ebb', role, title: 'Pay with two', amount: euro('900.00'), twoPeople: true, hours: 1 })
  const later = await bench.tell('ask', { area: 'ebb', role, title: 'Pay later', amount: euro('7.00'), hours: 72, shows: { parts: [{ title: 'A post', text: 'Open on Saturday too.' }], facts: [] }, waitsUntil: null })
  const page = await open(bench, context, 'ebb', role, two.id)
  await press(page, main(page).getByRole('button', { name: /^Pay with two: EUR/ }))
  await expect(h1(page)).toHaveText('Pay later')
  await expect(bar(page)).toHaveCount(0)
  await main(page).getByLabel('When', { exact: true }).selectOption('tomorrow')
  await press(page, main(page).getByRole('button', { name: /^Pay later: EUR/ }))

  await page.goto(`${bench.address}/areas/ebb/inbox/${two.id}`)
  await expect(main(page)).toContainText('You have said yes. Until another person says yes too, you can take it back.')
  await expectAccessible(page)
  await press(page, main(page).getByRole('button', { name: 'Take it back' }))
  await expect(saidIn(main(page)).filter({ hasText: 'Taken back. It is as if you had not decided.' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: /^Pay with two: EUR/ })).toBeEnabled()
  await expect(main(page).getByRole('button', { name: 'Take it back' })).toHaveCount(0)

  await page.goto(`${bench.address}/areas/ebb/inbox/${later.id}`)
  await expect(main(page)).toContainText('When you take it back, it is open again, and everybody who may decide it can do so.')
  await press(page, main(page).getByRole('button', { name: 'Take it back' }))
  await expect(main(page).getByRole('button', { name: /^Pay later: EUR/ })).toBeEnabled()
  expect(await stateOf(page, bench, 'ebb', later.id)).toMatchObject({ state: 'open', goesAt: null, countsAt: null })
})

test('in a conversation: the card says that it does not count yet, and after the way back it asks again; nothing is booked before it counts', async ({ bench, context }) => {
  await give(bench, 'tide', 60)
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.00 back for ${number}.`, { area: 'tide', invoices: { [number]: '48.00' } })
  const one = card('Book a refund: EUR 48.00')
  const yes = one.getByRole('button', { name: 'Yes, do it' })
  await expect(one).toContainText('For 1 minute after that, nothing happens, and you can take it back.')
  await read(yes)
  await yes.click()
  await expect(bar(page)).toContainText('You said yes to “Book a refund: EUR 48.00”.')
  await expect(one).toContainText('Decided a moment ago')
  await expect(one).toContainText(/It counts in \d+ seconds\./)
  await expectAccessible(page)
  // from the card itself too
  await press(page, one.getByRole('button', { name: 'Take it back' }))
  await expect(yes).toBeVisible()
  await expect(one).toContainText('Waits for your yes')
  // the bar does not go on about a yes that is none any more
  await expect(bar(page)).toHaveCount(0)
  const booked = async (): Promise<unknown[]> => (await bench.tell('booked', { invoices: [number] })).refunds
  expect(await booked()).toHaveLength(0)
  await read(yes)
  await yes.click()
  await bar(page).getByRole('button', { name: 'Do not wait' }).click()
  await expect.poll(async () => (await booked()).length).toBe(1)
  await expect(one).toContainText('Done')
  await expect(one).not.toContainText('Somebody was faster')
})

test('taken back, or said otherwise, on its own page or in another window: the bar says no yes anew', async ({ bench, context }) => {
  await give(bench, 'ebb', 60)
  const role = newRole()
  const { id } = await bench.tell('ask', { area: 'ebb', role, title: 'Pay this', amount: euro('11.00'), hours: 1 })
  const page = await open(bench, context, 'ebb', role, id)
  const other = await context.newPage()
  await other.goto(page.url())
  const yes = (on: Page): Promise<void> => press(on, main(on).getByRole('button', { name: /^Pay this: EUR/ }))
  await yes(page)
  await expect(bar(page)).toContainText('You said yes to')
  // in the other window, which has no bar
  await expect(main(other)).toContainText('It counts in')
  await expect(bar(other)).toHaveCount(0)
  await press(other, main(other).getByRole('button', { name: 'Take it back' }))
  await expect(main(other)).toContainText('Mia took that back.')
  // the first window does not know it yet
  await bar(page).getByRole('button', { name: 'Do not wait' }).click()
  await expect(bar(page)).toContainText('Taken back. “Pay this: EUR 11.00” waits for a decision again.')
  expect(await stateOf(page, bench, 'ebb', id)).toMatchObject({ state: 'open', countsAt: null, decisions: [{ takenBackAt: expect.any(String) }] })

  // on its own page: the bar goes with it
  await bar(page).getByRole('link', { name: 'Open it' }).click()
  await yes(page)
  await expect(bar(page)).toContainText('You said yes to')
  await main(page).getByRole('link', { name: 'Pay this: EUR 11.00' }).click()
  await press(page, main(page).getByRole('button', { name: 'Take it back' }))
  await expect(saidIn(main(page)).filter({ hasText: 'Taken back. It is as if you had not decided.' })).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await yes(page)
  await bar(page).getByRole('button', { name: 'Do not wait' }).click()
  await expect(bar(page)).toHaveCount(0)
  expect(await stateOf(page, bench, 'ebb', id)).toMatchObject({ state: 'given' })
})

/** As the phone of somebody who has never been here. */
const phoneOf = async (browser: Browser, locale = 'en-GB'): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale })
  return { context, page: await context.newPage() }
}

test('somebody outside the company, behind the link of an email on a phone: they take their no back and say yes', async ({ bench, browser }) => {
  await give(bench, 'ebb', 60)
  const email = `jonas-${crypto.randomUUID().slice(0, 8)}@weber.test`
  const asked = await bench.tell('outsider', { area: 'ebb', about: 'approval', person: { email } })
  const { context, page } = await phoneOf(browser)
  const button = (name: string): Promise<void> => press(page, page.getByRole('button', { name, exact: true }))
  await page.goto(asked.page)
  await button('Send me the code')
  await page.getByLabel('The code from the email').fill(/\b(\d{3} \d{3})\b/.exec((await bench.tell('mail', { to: email, words: 'Your code is' })).text)![1]!)
  await button('Open the page')
  await expect(main(page)).toContainText('Your answer counts after 1 minute. Until then you can take it back.')
  await page.getByRole('radio', { name: 'No' }).check()
  await page.getByRole('textbox').fill('Too late for us.')
  await button('Send the answer')
  await expect(main(page)).toContainText(/It counts in \d+ seconds\. Until then you can take it back\./)
  await expectAccessible(page)
  await fits(page)
  expect((await page.getByRole('button', { name: 'Take it back' }).boundingBox())!.height).toBeGreaterThanOrEqual(THUMB)
  await button('Take it back')
  await expect(main(page)).toContainText('Taken back. You can answer again.')
  await expect(h1(page)).toBeFocused()
  await expectAccessible(page)
  await page.getByRole('radio', { name: 'Yes' }).check()
  await button('Send the answer')
  await expect(page.getByRole('button', { name: 'Take it back' })).toBeVisible()
  await context.close()
})

test('an administrator says how long, and on a phone in German everything fits', async ({ bench, browser }) => {
  await give(bench, 'ebb', 5)
  const role = newRole()
  const { context, page } = await phoneOf(browser, 'de-DE')
  await bench.signInAs(context, 'Ada', { ebb: ['administrator', 'approver', role] })
  await page.goto(`${bench.address}/areas/ebb`)
  const box = main(page).getByRole('region', { name: 'Wie lange sich eine Entscheidung zurücknehmen lässt' })
  await expect(box.getByRole('radio', { name: '5 Sekunden' })).toBeChecked()
  await box.getByRole('radio', { name: '30 Sekunden' }).check()
  await expectAccessible(page)
  await fits(page)
  await box.getByRole('button', { name: 'Speichern' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Bisher: 5 Sekunden. Ab jetzt: 30 Sekunden.')
  await dialog.getByRole('textbox').fill('Zu schnell für uns')
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(main(page)).toContainText('Gespeichert. Es gilt innerhalb von fünf Sekunden.')

  const one = await bench.tell('ask', { area: 'ebb', role, title: 'Die erste Rechnung mit einem recht langen Namen bezahlen', amount: euro('11.00'), hours: 1 })
  await bench.tell('ask', { area: 'ebb', role, title: 'Die zweite bezahlen', amount: euro('12.00'), hours: 2 })
  await page.goto(`${bench.address}/areas/ebb/inbox/${one.id}`)
  await expect(main(page)).toContainText('30 Sekunden')
  const button = main(page).getByRole('button', { name: /^Die erste Rechnung/ })
  await expect(button).toBeEnabled()
  await settled(page)
  await button.tap()
  const held = page.getByRole('region', { name: 'Was Sie gerade entschieden haben' })
  await expect(held).toContainText(/Sie haben „Die erste Rechnung.*“ zugestimmt\./)
  await expect(h1(page)).toHaveText('Die zweite bezahlen')
  await expectAccessible(page)
  await fits(page)
  const back = held.getByRole('button', { name: 'Zurücknehmen' })
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(THUMB)
  await back.tap()
  await expect(held).toContainText('Zurückgenommen.')
  await fits(page)
  await context.close()
})

test('the bar hides nothing for good: the end of the page comes out from behind it, the field of a conversation stays free, and nothing moves when it goes', async ({ bench, browser }) => {
  const isFree = (one: Locator): Promise<boolean> =>
    one.evaluate((it) => {
      const box = it.getBoundingClientRect()
      return [box.top + 3, box.bottom - 3].every((y) => it.contains(document.elementFromPoint(box.x + box.width / 2, y)))
    })
  await give(bench, 'ebb', 60)
  const role = newRole()
  const ids: string[] = []
  for (const n of [1, 2]) ids.push((await bench.tell('ask', { area: 'ebb', role, title: `Pay number ${n}`, amount: euro('5.00'), hours: n })).id)
  const { context, page } = await phoneOf(browser)
  await bench.signInAs(context, 'Mia', { ebb: [role, 'approver'] })
  await page.goto(`${bench.address}/areas/ebb/inbox/${ids[0]}`)
  await press(page, main(page).getByRole('button', { name: /^Pay number 1: EUR/ }))
  await expect(h1(page)).toHaveText('Pay number 2')
  await expect(back(page)).toBeVisible()
  const yes = main(page).getByRole('button', { name: /^Pay number 2: EUR/ })
  // with the keyboard, from behind the bar
  await settled(page)
  for (const one of await main(page).getByRole('button').all()) {
    await one.evaluate((it) => window.scrollBy({ top: it.getBoundingClientRect().top - window.innerHeight + 30, behavior: 'instant' }))
    await one.evaluate((it: HTMLElement) => it.focus())
    expect(await isFree(one), (await one.textContent()) ?? '').toBe(true)
  }
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
  const last = main(page).getByRole('button').or(main(page).getByRole('link')).last()
  expect(await isFree(last)).toBe(true)
  const where = (await yes.boundingBox())!.y
  // whoever does not want to see it puts it away, and the yes counts all the same
  await bar(page).getByRole('button', { name: 'Put this away. It counts all the same.' }).tap()
  await expect(bar(page)).toHaveCount(0)
  expect((await yes.boundingBox())!.y).toBe(where)
  expect((await stateOf(page, bench, 'ebb', ids[0]!)).countsAt).not.toBeNull()
  // there the way back stands too, and the next page has no more room than it needs
  await page.goto(`${bench.address}/areas/ebb/inbox/${ids[0]}`)
  await expect(main(page).getByRole('button', { name: 'Take it back' })).toBeVisible()

  await give(bench, 'tide', 60)
  const number = invoice()
  await bench.signInAs(context, 'Mia', { tide: ['employee'] })
  const talk = await talking(bench, context, `Please pay 48.00 back for ${number}.`, { area: 'tide', invoices: { [number]: '48.00' } })
  const agree = talk.card('Book a refund: EUR 48.00').getByRole('button', { name: 'Yes, do it' })
  await read(agree)
  await agree.click()
  await expect(back(talk.page)).toBeVisible()
  const field = talk.page.getByRole('textbox', { name: /^Write to/ })
  for (const to of [0, 200, 100_000]) {
    await talk.page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), to)
    await expect.poll(() => isFree(field), `scrolled to ${to}`).toBe(true)
    await expect.poll(() => isFree(back(talk.page)), `the way back, scrolled to ${to}`).toBe(true)
  }
  await field.fill('One more thing\nand another\nand a third')
  await expect.poll(() => isFree(field)).toBe(true)
  await context.close()
})
