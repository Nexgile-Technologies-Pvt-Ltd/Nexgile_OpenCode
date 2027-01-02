/**
 * HubSpot on its page for everybody who comes there (ACT-7, #2141): each role sees and may what it is for, also past the page; times stand by the clock of the area in the
 * nights in which the clocks change; and whoever hears the page, sees no colours or wants no movement gets the same.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, isHeardInOrder, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'

const AREA = 'salesroom'
const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const inHub = (bench: Bench, command: string, input: object = {}) => bench.tell('inSystem', { system: 'hubspot', command, input }) as Promise<any>
const hub = (bench: Bench) => bench.tell('deskState', { system: 'hubspot' }) as Promise<any>
const newContact = async (bench: Bench): Promise<string> => (await inHub(bench, 'people', { count: 1 })).contacts[0]
const at = (bench: Bench, action: string) => `${bench.address}/areas/${AREA}/connections/ready/hubspot?connection=hubspot&action=${action}`
async function go(page: Page, bench: Bench, action: string): Promise<void> {
  await page.goto(at(bench, action))
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await settled(page)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 20_000 })
  return tries(page).first()
}
/** A try past the page, as somebody sends it who knows the route. */
const sends = (context: BrowserContext, bench: Bench, action: string, input: object) =>
  context.request.post(`${bench.address}/api/v1/areas/${AREA}/connections/hubspot/tries`, { headers: { origin: new URL(bench.address).origin }, data: { id: crypto.randomUUID(), action, input } })

/** What somebody with this role alone gets: all of it, all but the form, or the words that the page is for others. */
const GETS: ReadonlyArray<[name: string, role: string, gets: 'tries' | 'reads' | 'nothing']> = [
  ['Ada Admin', 'administrator', 'tries'], ['Bo Builder', 'builder', 'tries'], ['Otis Operator', 'operator', 'tries'], ['Aude Auditor', 'auditor', 'reads'], ['Anna Approver', 'approver', 'nothing'],
  // a role that the area does not know and only a package names
  ['Rita Role', 'sales-lead', 'nothing'],
]
const SEES = { tries: 'sees the actions and may try them', reads: 'sees the actions, without a button to try one, and the route says no too', nothing: 'reads whom the page is for and nothing of it, and the route says no too' }
for (const [name, role, gets] of GETS) {
  test(`${role}: ${SEES[gets]}`, async ({ page, context, bench }) => {
    const contact = await newContact(bench)
    await bench.signInAs(context, name, { [AREA]: [role] })
    await page.goto(at(bench, 'forget-person'))
    if (gets === 'nothing') {
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Your role does not show this page')
      await expect(page.locator('body')).not.toContainText('Forget a person')
    } else {
      const actions = main(page).getByRole('table', { name: 'Actions' })
      await expect(actions.getByRole('row').filter({ has: page.getByRole('link', { name: 'Forget a person', exact: true }) })).toContainText('Asks a person first')
      await expect(form(page)).toHaveCount(gets === 'tries' ? 1 : 0)
    }
    await expect(page.getByRole('button', { name: 'Try it', exact: true })).toHaveCount(gets === 'tries' ? 1 : 0)
    for (const action of ['read-contact', 'forget-person']) expect([role, action, (await sends(context, bench, action, { contact })).status()]).toEqual([role, action, gets === 'tries' ? 200 : 403])
    expect((await hub(bench)).contacts.some((one: any) => one.id === contact)).toBe(true)
  })
}

/** The page in an area whose clocks change: those of the bench are in Tokyo, where none does. */
const inBerlin = (context: BrowserContext) => context.route(/\/api\/v1\/areas\/salesroom\//, async (route) => {
  const answer = await route.fetch()
  const text = await answer.text()
  await route.fulfill({ response: answer, body: text.replaceAll('"timeZone":"Asia/Tokyo"', '"timeZone":"Europe/Berlin"') })
})
/** Also the fields that the example leaves out. */
async function showAll(page: Page): Promise<void> {
  const more = form(page).getByRole('button', { expanded: false })
  if (await more.count()) await more.click()
}
/** By the clock of somebody in New York, in UTC, and as the area in Berlin reads it. An hour that is not there or comes twice says how far it is from UTC. */
const NIGHTS: ReadonlyArray<[there: string, utc: string, here: string]> = [
  ['2027-03-27T20:30', '2027-03-28T00:30:00', '28 Mar 2027, 01:30'],
  ['2027-03-27T21:30', '2027-03-28T01:30:00', '28 Mar 2027, 03:30 (GMT+2)'],
  ['2027-10-30T20:30', '2027-10-31T00:30:00', '31 Oct 2027, 02:30 (GMT+2)'],
  ['2027-10-30T21:30', '2027-10-31T01:30:00', '31 Oct 2027, 02:30 (GMT+1)'],
]
test('a moment that somebody elsewhere chooses stands by the clock of the area, also in the nights in which its clocks change, before the yes and afterwards', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'America/New_York' })
  await inBerlin(context)
  const page = await context.newPage()
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'builder'] })
  const contact = await newContact(bench)
  const meetings = async () => ((await hub(bench)).meetings as any[]).filter(({ hs_meeting_title }) => String(hs_meeting_title).startsWith(contact))
  await go(page, bench, 'write-down-meeting')
  await showAll(page)
  for (const [there, utc] of NIGHTS) {
    for (const one of await form(page).getByRole('textbox').all()) await one.fill('')
    await form(page).getByLabel('Number of the contact').fill(contact)
    await form(page).getByLabel(/^Title/).fill(`${contact} ${there}`)
    await form(page).getByLabel(/^Begins at/).fill(there)
    await form(page).getByLabel(/^Ends at/).fill(there.replace(':30', ':45'))
    const one = await press(page)
    await expect(one).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
    expect((await meetings()).at(-1)).toMatchObject({ hs_meeting_start_time: expect.stringContaining(utc), hs_meeting_end_time: expect.stringContaining(utc.replace(':30:', ':45:')) })
  }
  await go(page, bench, 'read-event')
  await form(page).getByRole('radio', { name: 'meeting', exact: true }).check()
  for (const [there, , here] of NIGHTS) {
    await form(page).getByLabel(/^Number/).fill(String((await meetings()).find(({ hs_meeting_title }) => hs_meeting_title.endsWith(there)).id))
    const found = await press(page)
    await expect(found).toHaveAttribute('data-state', 'done')
    await expect(found, there).toContainText(here)
    await expect(found, there).toContainText(here.replace(':30', ':45'))
  }
  await expect(main(page)).toContainText('Europe/Berlin, the time zone of this area')
  // and where somebody says yes to a moment
  await go(page, bench, 'send-marketing-email')
  await form(page).getByLabel(/^Number of the email/).fill('60000000001')
  await showAll(page)
  await form(page).locator('input[type=datetime-local]').fill(NIGHTS[1]![0])
  const waits = await press(page)
  await expect(waits).toHaveAttribute('data-state', 'waits')
  await expect(waits).toContainText(NIGHTS[1]![2])
  await settled(page)
  await waits.getByRole('button', { name: /^No/ }).click()
  await expect(waits).not.toHaveAttribute('data-state', 'waits')
  expect((await hub(bench)).marketing_emails.find(({ id }: any) => String(id) === '60000000001').state).toBe('DRAFT')
  await context.unrouteAll({ behavior: 'ignoreErrors' })
  await context.close()
})

test('whoever hears the page gets every field with its name, each state in words and in time, and nothing is said by a colour or slides', async ({ page, context, bench }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await listen(context)
  const contact = await newContact(bench)
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'builder'] })
  await go(page, bench, 'forget-person')
  // what a screen reader goes through: first what there is, then the form with its name, and its one field before the button
  const order = await main(page).evaluate((root) => [...root.querySelectorAll('h1, h2, [role=searchbox], input[type=search], form input, form textarea, form select, form button[type=submit]')].filter((one) => (one as HTMLElement).offsetParent !== null).map((one) => one.tagName))
  expect(order[0]).toBe('H1')
  expect(order.join(' ')).toMatch(/^H1 INPUT (H2 )+TEXTAREA BUTTON/)
  const nameless = await main(page).evaluate((root) => [...root.querySelectorAll<HTMLInputElement>('input, select, textarea, button, a[href]')].filter((one) => !(one.getAttribute('aria-label') ?? '').trim() && !one.getAttribute('aria-labelledby') && !(one.textContent ?? '').trim() && ![...(one.labels ?? [])].some((label) => label.textContent!.trim())).map((one) => one.outerHTML.slice(0, 160)))
  expect(nameless).toEqual([])
  const moving = () => page.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running' && Number(one.effect?.getComputedTiming().duration) > 1).map((one) => (one as CSSTransition).transitionProperty ?? (one as CSSAnimation).animationName))

  await form(page).getByLabel('Number of the contact').fill('no number')
  const wrong = await press(page)
  await expect(wrong).toHaveAttribute('data-state', /^(failed|refused|waits)$/)
  await form(page).getByLabel('Number of the contact').fill(contact)
  const waits = await press(page)
  await expect(waits).toHaveAttribute('data-state', 'waits')
  expect(await moving()).toEqual([])
  // the state is a word, and not only the colour of its pill
  await expect(waits.getByText('Waits for your yes', { exact: true })).toBeVisible()
  // the question stands before its buttons, and the yes before the no
  const words = await waits.innerText()
  const places = ['Waits for your yes', 'It cannot be taken back.', 'Yes, do it', 'No'].map((one) => words.indexOf(one))
  expect(places).toEqual([...places].sort((a, b) => a - b))
  expect(places[0]).toBeGreaterThanOrEqual(0)
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(waits).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  expect(await moving()).toEqual([])
  const said = (await heardOn(page)).filter(({ by }) => by === 'voice' || by === 'alert').map(({ text }) => text)
  expect(isHeardInOrder(said, [/Forget a person/, /Forget a person: Waits for your yes/, /Forget a person: /]), JSON.stringify(said)).toBe(true)
  // and with no colours at all the states can still be told apart
  const pills = await tries(page).evaluateAll((all) => all.map((one) => [one.getAttribute('data-state'), one.querySelector('td')!.textContent!.trim()]))
  expect(new Set(pills.map(([state]) => state)).size).toBe(new Set(pills.map(([, text]) => text)).size)
  expect(pills.every(([, text]) => text !== '')).toBe(true)
})
