/** A person starts a run on the page (#1485): a form of the input of the workflow, what is wrong at its field, and the way to the run. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const TRIGGERS = `- { id: desk, kind: manual, title: Taken back at the desk }
  - { id: from-shop, kind: api }`
const FIELDS = `    refund: { type: string, format: decimal, currency: EUR, minimum: "1.00", title: What the customer gets back }
    day: { type: string, format: date, title: Day }
    reason: { type: string, enum: [broken, late, wrong], title: Reason }
    customer:
      type: object
      title: Customer
      properties: { id: { type: string, title: Number }, mail: { type: string, format: email, title: Email } }
      required: [id]
    parts:
      type: array
      title: Parts
      maxItems: 3
      items: { type: object, title: Part, properties: { name: { type: string, title: Name, maxLength: 20 }, isBack: { type: boolean, title: Is it here? } }, required: [name] }
    words: { type: array, title: Words, items: { type: string, title: Word } }
    size: { type: string, enum: ["L ", XL], title: Size }
    parcel: { type: integer, title: Number of the parcel }
    sender:
      type: object
      title: Sender
      properties: { street: { type: string, title: Street }, floor: { type: string, nullable: true, title: Floor }, notes: { type: array, title: Notes, items: { type: string, title: Note } } }
      required: [street, floor, notes]
`
const FULL = { triggers: TRIGGERS, more: FIELDS, needs: 'order, customer, parts', testInput: { order: 'A-1', customer: { id: 'c-1' }, parts: [] }, about: 'Checks the order and pays the customer back. <b>Nobody</b> has to do anything.' }

async function open(bench: Bench, context: BrowserContext, area: string, role = 'operator'): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/starts`)
  return page
}
/** What can be started. An area with every part has a list of its own for each kind of start, and the page opens with those by hand. */
const starts = (page: Page) => page.getByRole('main').locator(':not(nav) > :is(ul, ol)').getByRole('listitem')
const startButton = (page: Page) => page.getByRole('button', { name: 'Start the run' })
const runsOf = async (page: Page, bench: Bench, area: string): Promise<Array<{ caseKey: string }>> => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs`)).json()).runs

test('an operator starts a run: what is wrong stands at its field, and the page leads to the run', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'cellar', ...FULL })
  const page = await open(bench, context, 'cellar')
  await page.getByRole('link', { name: 'Start “Taken back at the desk”' }).click()
  await expect(page.getByRole('heading', { name: 'Start: Take back an order' })).toBeFocused()
  await expect(page.getByRole('main')).toContainText('Checks the order and pays the customer back. <b>Nobody</b> has to do anything.')
  await expect(page.getByRole('main')).toContainText('From the package “Orders”.')
  await expectAccessible(page)
  await settled(page)

  // nothing is written: every field that has to be there says so, also in the group and in the list, and the first one is ready
  await startButton(page).click()
  await expect(page.getByLabel('order')).toBeFocused()
  await expect(page.getByText('This has to be filled in.')).toHaveCount(3)
  await expect(page.getByRole('alert')).toContainText('Nothing was started. Something does not fit at the marked fields.')
  const customer = page.getByRole('group', { name: 'Customer' })
  const parts = page.getByRole('group', { name: 'Parts' })
  await expect(customer.getByLabel('Number')).toHaveAccessibleDescription('This has to be filled in.')
  await expect(parts.getByLabel('Name')).toHaveAccessibleDescription('This has to be filled in.')

  // each value is wrong in another way
  await page.getByLabel('order').fill('A-17')
  await page.getByLabel('pieces').fill('two')
  await page.getByLabel('What the customer gets back').fill('0.50')
  await customer.getByLabel('Number').fill('c-1')
  await customer.getByLabel('Email').fill('ada')
  await parts.getByLabel('Name').fill('a name that is longer than it may be')
  await parts.getByRole('button', { name: 'Add one to “Parts”' }).click()
  const second = page.getByRole('group', { name: 'Part 2' })
  await expect(second.getByLabel('Name')).toBeFocused()
  await second.getByLabel('Name').fill('lid')
  await startButton(page).click()
  await expect(page.getByLabel('pieces')).toBeFocused()
  await expect(page.getByLabel('pieces')).toHaveAccessibleDescription('This is not of the right kind, such as a whole number.')
  await expect(page.getByLabel('What the customer gets back')).toHaveAccessibleDescription(/The least here is 1.00\.$/)
  await expect(customer.getByLabel('Email')).toHaveAccessibleDescription('This does not fit here. Check how it is written.')
  await expect(page.getByRole('group', { name: 'Part 1' }).getByLabel('Name')).toHaveAccessibleDescription('This is too much: 20 at most.')
  await expect(second.getByLabel('Name')).toHaveAccessibleDescription('')
  await expectAccessible(page)
  // the wrong part goes, and the other one keeps its values under its new number
  await page.getByRole('button', { name: 'Take out “Part 1”' }).click()
  await expect(parts.getByRole('button', { name: 'Add one to “Parts”' })).toBeFocused()
  await expect(second).toHaveCount(0)
  await expect(parts.getByLabel('Name')).toHaveValue('lid')
  await expect(parts.getByLabel('Name')).toHaveAccessibleDescription('')
  await expect(customer.getByLabel('Email')).toHaveAccessibleDescription('This does not fit here. Check how it is written.')

  // a number that two people read in two ways is not even sent
  await page.getByLabel('pieces').fill('2')
  await page.getByLabel('What the customer gets back').fill('1.250')
  await startButton(page).click()
  await expect(page.getByLabel('What the customer gets back')).toHaveAccessibleDescription(/This can be read in two ways\./)
  expect(await runsOf(page, bench, 'cellar')).toEqual([])

  await parts.getByRole('radio', { name: 'No' }).check()
  await page.getByRole('button', { name: 'Add one to “Words”' }).click()
  await expect(page.getByRole('textbox', { name: 'Word 1' })).toBeFocused()
  await page.getByRole('textbox', { name: 'Word 1' }).fill('urgent')
  await page.getByLabel('What the customer gets back').fill('1250,50')
  await page.getByLabel('Day').fill('2026-12-24')
  await page.getByRole('radio', { name: 'late' }).check()
  await customer.getByLabel('Email').fill('')
  await page.getByRole('radio', { name: 'L', exact: true }).check()
  await page.getByLabel('Number of the parcel').fill('1234567890123456')
  // nobody writes about the sender, and what a sender needs is no reason to stop
  await expect(page.getByRole('group', { name: 'Sender' })).toHaveAccessibleDescription('All of it can stay empty.')
  await startButton(page).dblclick()
  await expect(page).toHaveURL(/\/areas\/cellar\/runs\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('A-17')
  expect((await runsOf(page, bench, 'cellar')).map(({ caseKey }) => caseKey)).toEqual(['A-17'])
  const run = page.url().split('/').at(-1)!
  const { events } = await (await page.request.get(`${bench.address}/api/v1/areas/cellar/runs/${run}/events`)).json()
  expect(events[0].event.input).toEqual({ order: 'A-17', pieces: 2, refund: '1250.50', day: '2026-12-24', reason: 'late', customer: { id: 'c-1' }, parts: [{ name: 'lid', isBack: false }], words: ['urgent'], size: 'L ', parcel: 1234567890123456 })
})

test('a workflow that needs a person says so before anything is sent, and works in the name of whoever starts it', async ({ context, bench }) => {
  const asked = async (page: Page, order: string): Promise<{ inMyName?: boolean }> => {
    await page.goto(`${bench.address}/areas/stable/starts/orders.returns.desk`)
    await settled(page)
    await page.getByLabel('order').fill(order)
    const request = page.waitForRequest((one) => one.method() === 'POST' && one.url().endsWith('/workflows/returns/runs'))
    await startButton(page).click()
    await expect(page).toHaveURL(/\/runs\//)
    return (await request).postDataJSON()
  }
  const inName = (page: Page) => page.getByText('The run works in your name, and with your rights.')
  await bench.tell('starts', { area: 'stable', triggers: TRIGGERS })
  const page = await open(bench, context, 'stable')
  expect(await asked(page, 'C-1')).not.toHaveProperty('inMyName')

  await bench.tell('starts', { area: 'stable', triggers: TRIGGERS, asPerson: true })
  await page.goto(`${bench.address}/areas/stable/starts/orders.returns.desk`)
  await expect(inName(page)).toBeVisible()
  await expect(page.getByRole('main')).toContainText('It uses your own access in “The <b>books</b>”, and sees and does there only what you may. Where your account is not connected yet, it asks you and waits.')
  await expectAccessible(page)
  expect(await asked(page, 'C-2')).toMatchObject({ inMyName: true })
  const { id } = await (await page.request.get(`${bench.address}/api/v1/me`)).json()
  await expect.poll(async () => {
    const { events } = await (await page.request.get(`${bench.address}/api/v1/areas/stable/runs/${page.url().split('/').at(-1)}/events`)).json()
    return events.find(({ event }: any) => event.type === 'action.asked')?.event.forPerson
  }).toBe(id)

  await page.goto(`${bench.address}/areas/stable/starts/orders.returns.desk`)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(page.getByText('Der Lauf arbeitet in Ihrem Namen und mit Ihren Rechten.')).toBeVisible()
})

test('a case that has a run gets no second one, and what the area hides is not its name', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'attic', triggers: TRIGGERS })
  const page = await open(bench, context, 'attic', 'builder')
  await page.getByRole('link', { name: 'Start “Taken back at the desk”' }).click()
  await settled(page)
  await page.getByLabel('order').fill('4111 1111 1111 1111')
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('Nothing was started. The name of the case would show something that the rules of this area hide')
  await page.getByLabel('order').fill('B-1')
  await startButton(page).click()
  await expect(page).toHaveURL(/\/runs\//)
  const first = page.url()

  await page.goto(`${bench.address}/areas/attic/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('B-1')
  await page.getByLabel('note').fill('Another word')
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('This case has a run already, so nothing new was started.')
  await expectAccessible(page)
  // what was said about the case before goes with the next press
  await page.getByLabel('order').fill('4111 1111 1111 1111')
  await startButton(page).click()
  await expect(page.getByRole('alert')).toHaveText(/^Nothing was started\. The name of the case would show something/)
  await expect(page.getByRole('link', { name: 'Look at the run' })).toHaveCount(0)
  await page.getByLabel('order').fill('B-1')
  await startButton(page).click()
  await page.getByRole('link', { name: 'Look at the run' }).click()
  await expect(page).toHaveURL(first)
  expect((await runsOf(page, bench, 'attic')).map(({ caseKey }) => caseKey)).toEqual(['B-1'])

  // a field that may stay empty, and that gives the case its name
  await bench.tell('starts', { area: 'attic', triggers: TRIGGERS, key: '${input.note}', testInput: { order: 'A-1', note: 'x' } })
  await page.goto(`${bench.address}/areas/attic/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('B-2')
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('Nothing was started. The case gets its name from the marked field.')
  await expect(page.getByLabel('note')).toBeFocused()
})

test('after an answer that got lost, the button can be pressed again, and one run is there', async ({ context, bench }) => {
  // every start is a case of its own: only the name of the request protects against a second run
  await bench.tell('starts', { area: 'porch', triggers: TRIGGERS, key: '${run.id}' })
  const page = await open(bench, context, 'porch')
  await page.goto(`${bench.address}/areas/porch/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('C-1')
  await page.route('**/workflows/returns/runs', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('No answer came, so it is not known whether the run was started. Press the button again')
  await expect(page.getByLabel('order')).toHaveValue('C-1')
  await page.unroute('**/workflows/returns/runs')
  await startButton(page).click()
  await page.getByRole('link', { name: 'Look at the run' }).click()
  await expect(page).toHaveURL(/\/areas\/porch\/runs\//)
  expect(await runsOf(page, bench, 'porch')).toHaveLength(1)
})

test('what a check of the area refuses, and what is too large, is said below the form', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'barn', triggers: TRIGGERS })
  const page = await open(bench, context, 'barn')
  await page.goto(`${bench.address}/areas/barn/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('E-1')
  let next = { status: 500, error: {} }
  // one for all answers: with one for each, WebKit lets a request through now and then while they change
  await page.route('**/workflows/returns/runs', (route) => route.fulfill({ status: next.status, json: { error: { message: 'No.', ...next.error } } }))
  const answers = async (status: number, error: object) => {
    next = { status, error }
    await startButton(page).click()
  }
  await answers(400, { code: 'bad_request', reason: 'content_refused', message: 'The check "threats" does not let this input in: <b>Call the police</b>' })
  await expect(page.getByRole('alert')).toContainText('Nothing was started. The rules of this area do not let this input in.')
  await expect(page.getByRole('alert')).toContainText('The check "threats" does not let this input in: <b>Call the police</b>')
  await answers(413, { code: 'too_large' })
  await expect(page.getByRole('alert')).toHaveText('Nothing was started. This is more than one start can take.')
  await answers(409, { code: 'conflict', reason: 'release_revoked' })
  await expect(page.getByRole('alert')).toContainText('The active release cannot be used any more. An operator has to look at it.')
  // what the page has no words of its own for has the general ones
  await answers(409, { code: 'conflict', reason: 'something_new', requestId: 'r-77' })
  await expect(page.getByText('r-77')).toBeVisible()
  await expect(page.getByLabel('order')).toHaveValue('E-1')
})

test('of a text that a program has to read, the field says the line, the place and what belongs there', async ({ context, bench }) => {
  const more = `
    query: { type: string, title: Your query, format: sql, database: mysql }
    contract: { type: string, title: The contract, format: openapi }
`
  await bench.tell('starts', { area: 'library', triggers: TRIGGERS, more })
  const page = await open(bench, context, 'library')
  await page.goto(`${bench.address}/areas/library/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('Q-1')
  await page.getByLabel('Your query').fill('select name\nfrom customers\nwhere limit 5')
  await page.getByLabel('The contract').fill('openapi: 3.1.0\ninfo: { title: Orders }')
  await startButton(page).click()
  await expect(page.getByLabel('Your query')).toBeFocused()
  await expect(page.getByLabel('Your query')).toHaveAccessibleDescription(/^A program has to read this, and it cannot\. Line 3, place 7: /)
  await expect(page.getByLabel('The contract')).toHaveAccessibleDescription(/^A program has to read this, and it cannot\. .*version/)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page.getByLabel('Your query')).toHaveAccessibleDescription(/^Das muss ein Programm lesen können, und so geht es nicht\. Die Prüfung sagt auf Englisch: Line 3, place 7: /)
  await page.getByLabel('Your query').fill('select name from customers limit 5')
  await page.getByLabel('The contract').fill('')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page).toHaveURL(/\/runs\//)
})

test('an account number: as it stands on the paper, and a wrong digit is said at its field before anything starts', async ({ context, bench }) => {
  const more = `
    account: { type: string, title: Account, format: iban }
    tax: { type: string, title: Tax number, format: vat-id }
`
  await bench.tell('starts', { area: 'museum', triggers: TRIGGERS, more })
  const page = await open(bench, context, 'museum')
  await page.goto(`${bench.address}/areas/museum/starts/orders.returns.desk`)
  await settled(page)
  await expect(page.getByLabel('Account')).toHaveAccessibleDescription('As it stands there, with or without spaces.')
  await page.getByLabel('order').fill('S-1')
  await page.getByLabel('Account').fill('DE89 3704 0044 0532 0138 00')
  await page.getByLabel('Tax number').fill('DE 123.456.788')
  await startButton(page).click()
  await expect(page.getByLabel('Account')).toBeFocused()
  await expect(page.getByLabel('Account')).toHaveAccessibleDescription(/At least one digit or letter in this number is wrong or missing\. Compare it with the paper/)
  await expect(page.getByLabel('Tax number')).not.toHaveAttribute('aria-invalid', 'true')
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page.getByLabel('Account')).toHaveAccessibleDescription(/In dieser Nummer ist mindestens eine Ziffer oder ein Buchstabe falsch oder fehlt\./)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await page.getByLabel('Account').fill('meine alte')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page.getByLabel('Account')).not.toHaveAccessibleDescription(/mindestens eine Ziffer/)
  await expect(page.getByLabel('Account')).toHaveAttribute('aria-invalid', 'true')
  await page.getByLabel('Account').fill('IBAN de89 3704 0044 0532 0130 00')
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page).toHaveURL(/\/runs\//)
})

test('when another release became active meanwhile, the page says so and shows its fields', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'yard', triggers: TRIGGERS })
  const page = await open(bench, context, 'yard')
  await page.goto(`${bench.address}/areas/yard/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('D-1')
  await bench.tell('starts', { area: 'yard', triggers: TRIGGERS, more: '    shop: { type: string, title: Which shop }\n', needs: 'order, shop', testInput: { order: 'A-1', shop: 'North' } })
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('Nothing was started. The workflow has changed since this page came.')
  await expect(page.getByLabel('Which shop')).toBeVisible()
  await expect(page.getByLabel('order')).toHaveValue('D-1')
  await page.getByLabel('Which shop').fill('North')
  await startButton(page).click()
  await expect(page).toHaveURL(/\/areas\/yard\/runs\//)

  // and one that nobody starts by hand any more
  await page.goto(`${bench.address}/areas/yard/starts/orders.returns.desk`)
  await settled(page)
  await page.getByLabel('order').fill('D-2')
  await bench.tell('starts', { area: 'yard', triggers: '- { id: from-shop, kind: api }' })
  await startButton(page).click()
  await expect(page.getByRole('alert')).toContainText('Nothing was started. The active release does not have this start any more.')
  await expect(page.getByLabel('order')).toHaveValue('D-2')
  await page.getByRole('link', { name: 'All starts of this area' }).click()
  await expect(page.getByRole('heading', { name: 'Starts' })).toBeFocused()
  await expect(starts(page)).toHaveCount(ALL_ON ? 0 : 1)
  await expect(starts(page).getByRole('link')).toHaveCount(0)
})

test('nobody but an operator and a builder gets the button, and only for what a person starts', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'barn', triggers: TRIGGERS })
  for (const role of ['auditor', 'approver', 'administrator']) {
    const context = await browser.newContext({ locale: 'en-US' })
    const page = await open(bench, context, 'barn', role)
    await expect(starts(page)).toHaveCount(ALL_ON ? 1 : 2)
    await expect(starts(page).getByRole('link')).toHaveCount(0)
    await page.goto(`${bench.address}/areas/barn/starts/orders.returns.desk`)
    await expect(page.getByRole('alert')).toContainText('Your role does not allow this.')
    await expect(startButton(page)).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'All starts of this area' })).toBeVisible()
    await context.close()
  }
  const context = await browser.newContext({ locale: 'en-US' })
  const page = await open(bench, context, 'barn')
  await expect(starts(page).getByRole('link')).toHaveCount(1)
  await page.goto(`${bench.address}/areas/barn/starts/orders.returns.from-shop`)
  await expect(page.getByRole('main')).toContainText('No person starts this.')
  await expect(startButton(page)).toHaveCount(0)
  await context.close()
})

test('in German, on a phone, in the dark: nothing is wider than the page, and all of it can be read', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'services', ...FULL, triggers: `- { id: desk, kind: manual, title: ${'Rückgabeannahme'.repeat(5)} }` })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark', hasTouch: true })
  const page = await open(bench, context, 'services')
  await page.getByRole('link', { name: /starten$/ }).click()
  await expect(page.getByRole('heading', { name: 'Starten: Take back an order' })).toBeVisible()
  await settled(page)
  const add = page.getByRole('button', { name: 'Zu „Parts“ hinzufügen' })
  await add.click()
  await add.click()
  // the workflow takes three at most
  await expect(add).toBeDisabled()
  await page.getByRole('button', { name: 'Lauf starten' }).click()
  await expect(page.getByText('Das muss ausgefüllt sein.')).toHaveCount(5)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

const LONG_TITLE = `Größe <b>مرحبا بالعالم</b> 🏭 ${'Donaudampfschifffahrt'.repeat(6)}`
const EXAMPLES = [
  { id: 'broken', title: 'Two parts arrived broken', input: { order: 'B-2', pieces: 2, refund: '1250.50', day: '2027-05-03', reason: 'broken', customer: { id: 'c-2', mail: 'c@example.test' }, parts: [{ name: 'Lid', isBack: true }, { name: 'Cup', isBack: false }], words: ['urgent'], size: 'XL', parcel: 12 } },
  { id: 'late', title: LONG_TITLE, input: { order: 'L-3', customer: { id: 'c-3' }, parts: [{ name: 'Lamp' }] } },
]

test('in a Runtime for trials an example fills the form in: that of the address, or another one, and the person changes what they like', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'stage', ...FULL, examples: EXAMPLES })
  const page = await open(bench, context, 'stage')
  await page.goto(`${bench.address}/areas/stage/starts/orders.returns.desk?example=broken`)
  const box = page.locator('[data-examples="3"]')
  const chosen = box.getByRole('combobox', { name: 'Take an example' })
  const part = (number: number) => page.getByRole('group', { name: `Part ${number}` })
  await expect(box.locator('[data-example="broken"]')).toHaveText('The form holds the example “Two parts arrived broken”. Look at it, and start the run.')
  await expect(chosen).toHaveValue('broken')
  await expect(page.getByLabel('order')).toHaveValue('B-2')
  await expect(page.getByLabel('What the customer gets back')).toHaveValue('1250.50')
  await expect(page.getByLabel('Day')).toHaveValue('2027-05-03')
  await expect(page.getByRole('radio', { name: 'broken' })).toBeChecked()
  await expect(part(2).getByLabel('Name')).toHaveValue('Cup')
  await expect(part(2).getByRole('radio', { name: 'No' })).toBeChecked()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // another one, by the keyboard: nothing of the one before stays, and its name is shown as it was typed
  await chosen.focus()
  await chosen.selectOption('late')
  await expect(page.getByLabel('order')).toHaveValue('B-2')
  await page.keyboard.press('Tab')
  await expect(box.getByRole('button', { name: 'Fill it in' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(box.locator('[data-example="late"]')).toContainText(LONG_TITLE)
  await expect(page.getByRole('status').filter({ hasText: 'The form holds the example' })).toHaveCount(1)
  await expect(page.getByLabel('order')).toHaveValue('L-3')
  await expect(page.getByLabel('Day')).toHaveValue('')
  await expect(part(2)).toHaveCount(0)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // what goes to the Runtime is what stands in the form
  await page.getByLabel('order').fill('L-4')
  await settled(page)
  await startButton(page).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('L-4')
  const { events } = await (await page.request.get(`${bench.address}/api/v1/areas/stage/runs/${page.url().split('/').at(-1)}/events`)).json()
  expect(events[0].event.input).toEqual({ ...EXAMPLES[1]!.input, order: 'L-4' })

  // an address with an example that is not there any more: the form is empty, and the examples are there
  await page.goto(`${bench.address}/areas/stage/starts/orders.returns.desk?example=gone`)
  await expect(box).toBeVisible()
  await expect(box.locator('[data-example]')).toHaveCount(0)
  await expect(page.getByLabel('order')).toHaveValue('')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(page.getByRole('combobox', { name: 'Ein Beispiel nehmen' })).toBeVisible()
})

test('an area that is no trial has no examples, also when an address asks for one', async ({ context, bench }) => {
  // `hosted` makes an area one for trials
  await bench.asWritten('backstage')
  await bench.tell('starts', { area: 'backstage', ...FULL, examples: EXAMPLES })
  const page = await open(bench, context, 'backstage')
  await page.goto(`${bench.address}/areas/backstage/starts/orders.returns.desk?example=broken`)
  await expect(startButton(page)).toBeVisible()
  await expect(page.locator('[data-examples]')).toHaveCount(0)
  await expect(page.getByLabel('order')).toHaveValue('')
})
