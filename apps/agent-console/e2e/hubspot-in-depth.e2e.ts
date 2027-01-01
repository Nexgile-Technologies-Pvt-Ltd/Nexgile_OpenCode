/**
 * HubSpot in depth (ACT-7, #2141) on its page: products and quotes, campaigns and emails, many records at once and any kind of object, each tried with a made-up HubSpot.
 * What a customer sees, what goes out to many and what nobody brings back waits for a yes.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { focusShows, walkTo } from './support/walk.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name).first()
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const inHub = (bench: Bench, command: string, input: object = {}) => bench.tell('inSystem', { system: 'hubspot', command, input }) as Promise<any>
const hub = (bench: Bench) => bench.tell('deskState', { system: 'hubspot' }) as Promise<any>
/** A name that no other test has. */
const unique = (name: string): string => `${name} ${crypto.randomUUID().slice(0, 6)}`

async function go(page: Page, bench: Bench, action: string): Promise<void> {
  await page.goto(`${bench.address}/areas/salesroom/connections/ready/hubspot?connection=hubspot&action=${action}`)
  await expect(form(page)).toBeVisible()
  await settled(page)
}
async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { salesroom: ['administrator', 'builder'] })
  await go(page, bench, action)
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 20_000 })
  return tries(page).first()
}
async function sayYes(page: Page, one: Locator): Promise<void> {
  await settled(page)
  await one.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(one).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
}

/** A contact of its own, by its number. */
const newContact = async (bench: Bench): Promise<string> => (await inHub(bench, 'people', { count: 1 })).contacts[0]
const line = (page: Page, action: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name: action, exact: true }) })

test('every action stands under what it is about, in both languages, with whether it reads, changes or asks first, and is found by the words of people', async ({ page, context, bench }) => {
  await open(page, bench, context, 'change-many')
  const table = main(page).getByRole('table', { name: 'Actions' })
  const headings = ['Contacts and companies', 'Deals', 'Tickets and conversations', 'Products and quotes', 'Campaigns and emails', 'Many at once', 'Any kind of object', 'Around a person', 'Fields and pipelines']
  await expect(table.locator('tbody th[scope="rowgroup"], tbody th[scope="colgroup"]')).toHaveText(headings)
  for (const [action, effect] of [
    ['Make a product', 'Changes'], ['Quote for a deal', 'Changes'], ['Share a quote with the customer', 'Asks a person first'], ['Make a test version', 'Changes'], ['Numbers of an email', 'Reads'], ['Send an email', 'Asks a person first'],
    ['Read many', 'Reads'], ['Change many', 'Changes'], ['Archive many', 'Asks a person first'], ['Find objects', 'Reads'], ['Join records', 'Changes'], ['Forget a person', 'Asks a person first'],
  ] as const) await expect(line(page, action), action).toContainText(effect)
  for (const start of ['A record was made', 'A record was changed', 'Two records were joined', 'A form was sent in']) await expect(main(page).getByRole('table', { name: 'Starts a run' }).getByRole('link', { name: start, exact: true })).toBeVisible()
  await looksRight(page)

  const search = main(page).getByRole('searchbox', { name: 'Find an action' })
  for (const [words, found] of [
    ['bring a thousand contacts up to date', 'Change many'], ['tausend Kontakte aktualisieren', 'Change many'], ['offer for a deal', 'Quote for a deal'], ['Newsletter verschicken', 'Send an email'], ['delete the data of somebody', 'Forget a person'], ['Anruf protokollieren', 'Write down a call'],
  ] as const) {
    await search.fill(words)
    await expect(table.getByRole('link', { name: found, exact: true }), words).toBeVisible()
    await expect(table.getByRole('link', { name: 'Find colleagues', exact: true }), words).toHaveCount(0)
  }
  await search.fill('')
  await german(page)
  for (const heading of ['Produkte und Angebote', 'Kampagnen und E-Mails', 'Viele auf einmal', 'Jede Art von Datensatz']) await expect(main(page).getByRole('rowheader', { name: heading, exact: true })).toBeVisible()
  await fits(page)
  await looksRight(page)
})

test('many at once: the answer says how many were changed, and names each that was not with its field and why', async ({ page, context, bench }) => {
  const contacts = await Promise.all(Array.from({ length: 4 }, () => newContact(bench))) as [string, string, string, string]
  const mailOf = async (id: string): Promise<string> => (await hub(bench)).contacts.find((one: any) => one.id === id).email
  await inHub(bench, 'merge', { contact: await mailOf(contacts[2]), into: await mailOf(contacts[3]) })
  const records = [[contacts[0], 'gold'], [contacts[1], 'platinum'], [contacts[2], 'silver'], ['99999999999', 'gold']] as const
  await open(page, bench, context, 'change-many')
  await expect(form(page)).toContainText('Made-up account')
  const all = form(page).getByRole('group', { name: 'The records', exact: true })
  const add = all.getByRole('button', { name: 'Add one to “The records”' })
  while ((await form(page).getByLabel('Number of the record').count()) < records.length) await add.click()
  for (const [at, [record, level]] of records.entries()) {
    const one = form(page).getByRole('group', { name: `The records ${at + 1}`, exact: true })
    if ((await one.getByLabel('Name of the field').count()) === 0) await one.getByRole('button', { name: /^Add one/ }).click()
    await one.getByLabel('Number of the record').fill(record)
    await one.getByLabel('Name of the field').fill('contract_level')
    await one.getByLabel(/^New value/).fill(level)
  }
  const done = await press(page)
  await expect(done).toHaveAttribute('data-state', 'done')
  await expect(done).toContainText('Changed: 2 · Refused: 1 · Not found: 1')
  const left = done.getByRole('table', { name: 'Those that are left' }).getByRole('row')
  await expect(left).toHaveCount(3)
  await expect(left.nth(1)).toContainText(/2.*refused.*contract_level.*has to be one of "gold", "silver", "none"/)
  await expect(left.nth(2)).toContainText(/99999999999.*not_found/)
  await expect(done.getByRole('table', { name: 'Records that were merged into another one' }).getByRole('row').nth(1)).toContainText(`${contacts[2]}${contacts[3]}`)
  await looksRight(page)
  const now = (await hub(bench)).contacts
  expect([contacts[0], contacts[1], contacts[3]].map((id) => now.find((one: any) => one.id === id).contract_level ?? null)).toEqual(['gold', null, 'silver'])
})

test('a quote for a deal: whoever says yes to its link sees every line and the sum, and the customer sees nothing before', async ({ page, context, bench }) => {
  const title = unique('Offer <b>äöü</b> 🖨')
  await open(page, bench, context, 'make-quote-for-deal')
  // the last one is of the quote itself, and those before of its lines
  await form(page).getByRole('button', { name: /more fields that are not needed/ }).last().click()
  await field(page, 'Number of the deal').fill((await hub(bench)).deals[0].id)
  await field(page, /^Title/).fill(title)
  const made = await press(page)
  await expect(made).toHaveAttribute('data-state', 'done')
  const { id: quote } = (await hub(bench)).quotes.find((one: any) => one.hs_title === title)
  await go(page, bench, 'share-quote')
  await field(page, 'Number of the quote').fill(quote)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText(title)
  // each line stands on a page of its own, with its sum
  const lines = (await hub(bench)).line_items.filter((one: any) => one.links.includes(`quotes/${quote}`))
  expect(lines.length).toBeGreaterThan(1)
  for (const { name, hs_post_tax_amount: sum } of lines) {
    await waits.getByRole('button', { name: 'The next one' }).click()
    await expect(waits.getByRole('figure').first()).toContainText(new RegExp(`${name}.* = ${sum} EUR`))
  }
  const total = /In all\s*([\d.]+ [A-Z]{3})/.exec((await waits.innerText()).replaceAll('\n', ' '))?.[1]
  expect(total).toBeDefined()
  await looksRight(page)
  const stateOf = async () => (await hub(bench)).quotes.find((one: any) => one.id === quote).hs_status
  expect(await stateOf()).toBe('DRAFT')
  await sayYes(page, waits)
  expect(await stateOf()).not.toBe('DRAFT')
  await expect(waits.getByRole('figure', { name: 'What HubSpot says' })).toContainText(total!.split(' ')[0]!)
  await expect(waits.getByRole('figure', { name: 'What HubSpot says' }).getByText(/^https:\/\//).first()).toBeVisible()
})

test('an email goes to exactly those who stood beside the question: when somebody says no in between, the same person is asked again', async ({ page, context, bench }) => {
  const name = unique('April')
  await open(page, bench, context, 'copy-marketing-email')
  await field(page, /^Number of the email/).fill('60000000001')
  await field(page, /^Name/).fill(name)
  await expect(await press(page)).toHaveAttribute('data-state', 'done')
  const { id: email } = (await hub(bench)).marketing_emails.find((one: any) => one.name === name)
  const [{ email: gone }] = (await hub(bench)).contacts.filter((one: any) => one.email === 'kim@kunde.test')
  await inHub(bench, 'consent', { email: gone, says: 'yes' })

  await go(page, bench, 'send-marketing-email')
  await field(page, /^Number of the email/).fill(email)
  const waits = await press(page)
  await expect(waits).toContainText('because it goes to many people')
  const people = async () => Number(/Goes to (\d+) (?:people|person)/.exec(await waits.innerText())?.[1])
  const before = await people()
  expect(before).toBeGreaterThan(1)
  await looksRight(page)
  await inHub(bench, 'consent', { email: gone, says: 'no' })
  await settled(page)
  await waits.getByRole('button', { name: 'Yes, do it' }).click()
  await expect.poll(people).toBe(before - 1)
  const sentTo = async () => (await hub(bench)).sent.filter((one: any) => String(one.email) === String(email)).map((one: any) => one.to)
  expect(await sentTo()).toEqual([])
  await sayYes(page, waits)
  const to = await sentTo()
  expect([to.length, to.includes(gone)]).toEqual([before - 1, false])
})

test('a person is forgotten for good only after a yes, and nothing of them is left over there', async ({ page, context, bench }) => {
  const id = await newContact(bench)
  const { email } = (await hub(bench)).contacts.find((one: any) => one.id === id)
  await open(page, bench, context, 'forget-person')
  await field(page, 'Number of the contact').fill(id)
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('It cannot be taken back.')
  // the record of it is kept, so it does not say who it is
  await expect(waits).not.toContainText(email)
  await looksRight(page)
  await waits.getByRole('button', { name: 'No', exact: true }).click()
  await expect(waits).not.toContainText('Waits for your yes')
  expect(JSON.stringify(await hub(bench))).toContain(email)
  await sayYes(page, await press(page))
  expect(JSON.stringify(await hub(bench))).not.toContain(email)
})

test('1,000 contacts: they are there on the page, and the page of HubSpot opens in less than a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  await inHub(bench, 'people', { count: 1_000 })
  await bench.tell('minutesGoBy', { minutes: 2 })
  await open(page, bench, context, 'find-contacts')
  await field(page, /^Mail address/).fill('')
  await field(page, /^Changed since/).fill('')
  await field(page, /^Words in it/).fill('Person')
  const found = await press(page)
  await expect(found).toHaveAttribute('data-state', 'done')
  await expect(found).toContainText(/\d{2,} entries/)
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(`${bench.address}/areas/salesroom/connections/ready/hubspot?connection=hubspot${time % 2 === 0 ? '' : '&action=change-many'}`)
    await expect(main(page).getByRole('link', { name: 'Forget a person', exact: true })).toBeVisible()
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the page of HubSpot, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})

test('strange names stay as they were typed, and a fault, the end of the sign-in, a slow HubSpot and a second press lose nothing and make one product', async ({ page, context, bench }) => {
  const name = unique(`Zoë’s <b>Drucker</b> 🧾 \u05ea\u05e9\u05dc\u05d5\u05dd ${'sehr lang '.repeat(18)}`)
  await open(page, bench, context, 'make-product')
  await field(page, /^Name/).fill(name)
  await field(page, /^Price/).fill('19.90')
  const everythingStands = async () => {
    await expect(field(page, /^Name/)).toHaveValue(name)
    await expect(field(page, /^Price/)).toHaveValue('19.90')
  }
  const again = form(page).getByRole('button', { name: 'Try it', exact: true })
  const isTry = (url: URL) => /\/connections\/hubspot\/tries?$/.test(url.pathname)
  await page.route(isTry, (route) => (route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } })))
  await again.click()
  await expect(main(page).getByRole('alert')).toContainText('r-42')
  await everythingStands()
  await page.unroute(isTry)

  const signIn = await signInEnds(page)
  await again.click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await page.keyboard.press('Escape')
  await everythingStands()

  let sent = 0
  await page.route(isTry, async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    sent++
    await new Promise((done) => setTimeout(done, 5_000))
    await route.continue()
  })
  const before = await tries(page).count()
  await again.dblclick()
  await expect(tries(page)).toHaveCount(before + 1, { timeout: 20_000 })
  await expect(tries(page).first()).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  // a long one ends with a sign that there is more
  await expect(tries(page).first()).toContainText(name.slice(0, 40))
  await fits(page)
  expect([sent, (await hub(bench)).products.filter((one: any) => one.name === name).length]).toEqual([1, 1])
})

test('in German with the keyboard alone, at twice the size: a deletion that two tabs ask for happens once, and the second one hears that nobody is there any more', async ({ page, context, bench }) => {
  // a window of 1280 pixels at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  const id = await newContact(bench)
  await open(page, bench, context, 'find-contacts')
  await german(page)
  const each = () => focusShows(page)
  await walkTo(page, main(page).getByRole('searchbox', { name: 'Eine Aktion finden' }), { each })
  await page.keyboard.type('alle Daten einer Person löschen')
  await walkTo(page, main(page).getByRole('link', { name: 'Eine Person vergessen', exact: true }), { each })
  await page.keyboard.press('Enter')
  const tryIt = main(page).getByRole('region', { name: /^Ausprobieren: / })
  await expect(tryIt).toBeVisible()
  await settled(page)
  await walkTo(page, tryIt.getByLabel('Number of the contact').first(), { each })
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(id)
  await walkTo(page, tryIt.getByRole('button', { name: 'Ausprobieren', exact: true }), { each })
  await page.keyboard.press('Enter')
  const waits = main(page).locator('tbody[data-try-of]').first()
  await expect(waits).toHaveAttribute('data-state', 'waits', { timeout: 20_000 })
  await fits(page)
  const other = await context.newPage()
  await other.goto(page.url())
  // a press in the first moment of the form counts as the second one of a double click
  await expect(main(other).getByRole('region', { name: /^Ausprobieren: / })).toBeVisible()
  await settled(other)
  await other.getByLabel('Number of the contact').first().fill(id)
  await main(other).getByRole('button', { name: 'Ausprobieren', exact: true }).click()
  const there = main(other).locator('tbody[data-try-of]').first()
  await expect(there).toHaveAttribute('data-state', 'waits', { timeout: 20_000 })
  await settled(page)
  await walkTo(page, waits.getByRole('button', { name: 'Ja, ausführen' }), { each })
  await page.keyboard.press('Enter')
  await expect(waits).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
  await expect(page.locator('body')).not.toBeFocused()
  await fits(page)
  await settled(other)
  await there.getByRole('button', { name: 'Ja, ausführen' }).click()
  await expect(there).toHaveAttribute('data-state', 'failed', { timeout: 20_000 })
  await expect(there).toContainText('HubSpot has no contact with this number')
  expect((await hub(bench)).contacts.some((one: any) => one.id === id)).toBe(false)
})

test('who has no role in the area sees nothing of it, and who only looks on cannot try anything', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Vera Viewer', { salesroom: ['auditor'] })
  await page.goto(`${bench.address}/areas/salesroom/connections/ready/hubspot?connection=hubspot&action=change-many`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await settled(page)
  await expect(page.getByRole('button', { name: 'Try it', exact: true })).toHaveCount(0)
  await bench.signInAs(context, 'Grace Globex', { visits: ['administrator'] })
  await page.goto(`${bench.address}/areas/salesroom/connections/ready/hubspot?connection=hubspot&action=change-many`)
  await expect(page.getByRole('heading', { level: 1, name: 'There is no such area, or you have no role in it' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Forget a person')
})
