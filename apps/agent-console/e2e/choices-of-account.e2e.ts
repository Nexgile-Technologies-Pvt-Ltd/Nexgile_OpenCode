/**
 * One of several accounts for each run in the Console, with the real Runtime and three made-up suppliers behind one name (TOL-2, #2151): an administrator says
 * what there is to choose, a person starts with one of them and finds the runs again, others see only what is for them, and a list of 1,000 stays quick.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const REASON = 'Reason, for the record'
const START = 'orders.order.by-hand'
const SETTING = 'connectionChoices.orders_supplier'
const suppliers = (page: Page) => main(page).getByRole('group', { name: 'Which supplier' })
const choice = (page: Page, name: string) => suppliers(page).getByRole('radio', { name })
const card = (page: Page) => main(page).getByRole('region', { name: 'Choices of “supplier”' })

const THREE = {
  title: 'Supplier',
  choices: {
    north: { title: 'North', connection: 'shop-north' }, south: { title: 'South', connection: 'shop-south' },
    west: { title: 'West', connection: 'shop-west', for: { roles: ['purchasing-head'] } },
  },
}

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = '' } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}${path}`)
  return {
    page, id,
    async api(method: string, of: string, data?: object): Promise<{ status: number; body: any }> {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
type Api = Awaited<ReturnType<typeof open>>['api']
/** As another window would do it. */
async function say(api: Api, value: object, replaces: number | null = null): Promise<void> {
  const answer = await api('PUT', `settings/${SETTING}`, { value, replaces, reason: 'For a test' })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
}
const didAll = (bench: Bench): Promise<Record<string, string[]>> => bench.tell('suppliersDid')
const who = async (bench: Bench, what: string): Promise<string[]> => Object.entries(await didAll(bench)).flatMap(([name, did]) => (did.includes(what) ? [name] : []))

test('an administrator adds the accounts, a person starts with one of them, and the list finds its runs', async ({ context, browser, bench }) => {
  const area = 'haberdashery'
  await bench.tell('suppliersToChoose', { area })
  const { page } = await open(bench, context, area, { path: '/connections?list=choices' })

  await test.step('nothing to choose yet: the page says what to do first', async () => {
    await expect(main(page).getByRole('heading', { name: 'With one connection' })).toBeVisible()
    await expect(main(page).getByRole('button', { name: '+ Choice for “supplier”' })).toBeVisible()
    await expectAccessible(page)
  })

  await test.step('the first one, with the keyboard alone, and what is missing is said at its field', async () => {
    await main(page).getByRole('button', { name: '+ Choice for “supplier”' }).focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await settled(page)
    await expectAccessible(page)
    await dialog(page).getByLabel('Name', { exact: true }).fill('North')
    await expect(dialog(page).getByLabel('Key', { exact: true })).toHaveValue('north')
    await dialog(page).getByLabel(REASON).fill('We have two accounts now')
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    await expect(dialog(page)).toContainText('Choose the connection that this leads to.')
    await expect(dialog(page).getByLabel('Leads to this connection')).toBeFocused()
    await dialog(page).getByLabel('Leads to this connection').selectOption('shop-north')
    await dialog(page).getByLabel('What the form of a start asks for').fill('Supplier')
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(card(page).getByRole('row', { name: /North/ })).toBeVisible()
  })

  await test.step('two more: one is only for a role', async () => {
    for (const [title, connection, role, before] of [['South', 'shop-south', null, 'north'], ['West', 'shop-west', 'purchasing-head', 'south']] as const) {
      await card(page).getByRole('button', { name: '+ Choice for “Supplier”' }).click()
      await dialog(page).getByLabel('Name', { exact: true }).fill(title)
      await dialog(page).getByLabel('Leads to this connection').selectOption(connection)
      if (role) {
        await dialog(page).getByRole('radio', { name: 'Only these' }).check()
        await dialog(page).getByLabel('Another role').fill('Purchasing head')
        await dialog(page).getByLabel(REASON).fill('Another account')
        await dialog(page).getByRole('button', { name: 'Save' }).click()
        await expect(dialog(page)).toContainText('A role has small letters, digits and hyphens')
        await expect(dialog(page).getByLabel('Another role')).toBeFocused()
        await dialog(page).getByLabel('Another role').fill(role)
      }
      await dialog(page).getByLabel(REASON).fill('Another account')
      // the dialog can be open before the list has the one that was added last, and nobody is told that they were faster than themselves
      await expect(card(page).locator(`[data-choice="${before}"]`)).toHaveCount(1)
      await settled(page)
      await dialog(page).getByRole('button', { name: 'Save' }).click()
      await expect(dialog(page)).toHaveCount(0)
    }
    await expect(card(page).getByRole('row')).toHaveCount(4)
    await expect(card(page)).toContainText('A start without a choice is refused: there is no usual one.')
    await expectAccessible(page)
  })

  // an operator starts it
  const other = await browser.newContext()
  const { page: his, api } = await open(bench, other, area, { roles: ['operator'], name: 'Otto Operator', path: `/starts/${START}` })
  await test.step('a start says which one, and without a choice nothing starts', async () => {
    // the form offers only what this person may choose, and who looks after the area sees why it cannot be ticked
    await expect(suppliers(his).getByRole('radio')).toHaveCount(2)
    await expect(suppliers(his)).not.toContainText('West')
    await expectAccessible(his)
    const both = await browser.newContext()
    const { page: hers } = await open(bench, both, area, { roles: ['operator', 'administrator'], name: 'Bea Both', path: `/starts/${START}` })
    await expect(suppliers(hers).getByRole('radio')).toHaveCount(3)
    await expect(choice(hers, 'West')).toBeDisabled()
    await expect(suppliers(hers)).toContainText('Only the role “purchasing head”')
    await expect(card(hers).getByRole('row')).toHaveCount(4)
    await expect(card(hers).getByRole('button')).toHaveText(['+ Choice'])
    await expect(card(hers).getByRole('link', { name: 'Change or take away a choice' })).toHaveAttribute('href', new RegExp(`${area}/connections\\?list=choices$`))
    await expectAccessible(hers)
    await both.close()
    await main(his).getByLabel('order', { exact: true }).fill('E-1')
    await main(his).getByRole('button', { name: 'Start the run' }).click()
    await expect(suppliers(his)).toContainText('Choose one of these.')
    await choice(his, 'South').check()
    await main(his).getByRole('button', { name: 'Start the run' }).click()
    await expect.poll(() => who(bench, 'booked E-1')).toEqual(['south'])
  })
  expect((await api('POST', 'workflows/order/runs', { input: { order: 'E-2' }, connections: { supplier: 'north' } })).status).toBe(201)
  await expect.poll(() => who(bench, 'booked E-2')).toEqual(['north'])
  await test.step('the run says it, and the list of runs has a column and a filter for it', async () => {
    await his.goto(`${bench.address}/areas/${area}/runs?search=E-1`)
    await main(his).getByRole('link', { name: /E-1/ }).first().click()
    await expect(main(his)).toContainText('SupplierSouth')
    await expectAccessible(his)
    await his.goto(`${bench.address}/areas/${area}/runs?choice=orders/supplier:south`)
    await expect(main(his).getByText('E-1').first()).toBeVisible()
    await expect(main(his).getByText('E-2')).toHaveCount(0)
    await expect(main(his)).toContainText('Supplier: South')
  })
  await other.close()
})

test('a release that needs one of several accounts leads to the choices, and can be activated as soon as they are there', async ({ context, bench }) => {
  const area = 'glovery'
  await bench.tell('sparesToActivate', { area })
  const { page } = await open(bench, context, area, { roles: ['administrator', 'operator'], path: '/releases' })
  await main(page).getByRole('link', { name: /^spares/ }).click()
  await expect(main(page)).toContainText('This area does not have these connections: depot.')
  await main(page).getByRole('link', { name: 'Or this area has several accounts for it: say which ones' }).click()

  const waits = 'The release that needs it is not active yet.'
  const depot = main(page).getByRole('region', { name: 'Choices of “depot”' })
  await expect(main(page).getByRole('listitem').filter({ hasText: 'depot' })).toContainText(waits)
  await expectAccessible(page)
  for (const [title, connection] of [['North', 'shop-north'], ['South', 'shop-south']] as const) {
    await main(page).getByRole('button', { name: '+ Choice for “depot”' }).click()
    await dialog(page).getByLabel('Name', { exact: true }).fill(title)
    await dialog(page).getByLabel('Leads to this connection').selectOption(connection)
    await dialog(page).getByLabel(REASON).fill('We have two depots')
    // a button hears nobody who presses it the moment that it comes
    await page.waitForTimeout(700)
    await dialog(page).getByRole('button', { name: 'Save' }).click()
    // with the first one the line becomes a card, with a button of its own
    await expect(depot.getByRole('row', { name: title })).toBeVisible()
  }
  await expect(depot).toContainText(waits)

  await page.goto(`${bench.address}/areas/${area}/releases`)
  await main(page).getByRole('link', { name: /^spares/ }).click()
  await expect(main(page)).not.toContainText('These connections')
  await main(page).getByRole('button', { name: /^Activate/ }).click()
  await dialog(page).getByRole('textbox').fill('Both depots are there')
  await page.waitForTimeout(700)
  await dialog(page).getByRole('button', { name: 'Activate now' }).click()
  await expect(main(page)).toContainText('Active')
  await page.goto(`${bench.address}/areas/${area}/connections?list=choices`)
  await expect(depot).toBeVisible()
  await expect(depot).not.toContainText(waits)
})

test('with 1,000 accounts the form and the list are there at once, and a part of a name finds one, with the keyboard alone', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  const area = 'milliner'
  await bench.tell('suppliersToChoose', { area })
  const { page, api } = await open(bench, context, area, { roles: ['administrator', 'operator'] })
  const accounts = ['shop-north', 'shop-south', 'shop-west']
  await say(api, { title: 'Subsidiary', choices: Object.fromEntries(Array.from({ length: 1_000 }, (_, at) => [`branch-${at + 1}`, { title: `Branch ${at + 1}`, connection: accounts[at % 3] }])) })
  const field = () => main(page).getByRole('group', { name: 'Which Subsidiary' })
  /** Until so many of these are there, by the clock of the page: an assertion looks again only half a second later. */
  const timed = async (path: string, what: string, count: number, there: () => Promise<void>): Promise<number> => {
    const times: number[] = []
    for (let round = 0; round < 20; round++) {
      await page.goto(`${bench.address}/areas/${area}/overview`)
      await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
      await page.goto(`${bench.address}/areas/${area}${path}`, { waitUntil: 'commit' })
      times.push(await (await page.waitForFunction(([one, many]) => document.querySelectorAll(one).length === many && performance.now(), [what, count] as const, { polling: 'raf' })).jsonValue() as number)
      await there()
    }
    // the first one of all brings the parts of the page along
    return Math.round(times.toSorted((a, b) => a - b)[18]!)
  }
  const form = await timed(`/starts/${START}`, 'main input[type=radio]', 50, () => expect(field().getByRole('radio')).toHaveCount(50))
  const list = await timed('/connections?list=choices', 'main tr', 51, () => expect(card(page).getByRole('row')).toHaveCount(51))
  console.log(`1,000 choices, p95 of 20: the form is there after ${form} ms, the list after ${list} ms`)
  expect(Math.max(form, list)).toBeLessThan(1_000)

  // "Branch 2" stands before "Branch 10"
  await expect(card(page).getByRole('row').nth(2)).toContainText('branch-2')
  await expect(card(page)).toContainText('950 more. Write a part of the name to find one.')
  await card(page).getByRole('searchbox', { name: 'Find a choice for “Subsidiary”' }).fill('branch 977')
  await expect(card(page).getByRole('row')).toHaveCount(2)
  await expectAccessible(page)
  await card(page).getByRole('searchbox').fill('nowhere')
  await expect(card(page)).toContainText('Nothing has this in its name.')
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/${area}/starts/${START}`)
  await main(page).getByLabel('order', { exact: true }).fill('M-97')
  await page.keyboard.press('Tab')
  await expect(field().getByRole('searchbox', { name: 'Find a choice for “Subsidiary”' })).toBeFocused()
  await page.keyboard.type('Branch 977')
  await expect(field().getByRole('radio')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(field().getByRole('radio', { name: 'Branch 977' })).toBeChecked()
  // the chosen one stays in sight, whatever somebody looks for now
  await field().getByRole('searchbox').fill('branch 98')
  await expect(field().getByRole('radio', { name: 'Branch 977' })).toBeChecked()
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Start the run' }).click()
  // 976 is 1 more than a multiple of 3
  await expect.poll(() => who(bench, 'booked M-97')).toEqual(['south'])
  await expect(main(page)).toContainText('SubsidiaryBranch 977')
})

test('a yes says which account pays, a conversation works with one from its first message, and both hold when the choice goes away', async ({ context, browser, bench }) => {
  const area = 'tailory'
  await bench.tell('suppliersToChoose', { area })
  const { page, api } = await open(bench, context, area)
  await say(api, THREE)
  const other = await browser.newContext()
  const { page: his, api: ask } = await open(bench, other, area, { roles: ['operator', 'finance-lead', 'finance-head', 'shop-lead'], name: 'Otto Operator' })
  await test.step('an approval names the account', async () => {
    expect((await ask('POST', 'workflows/order/runs', { input: { order: 'X-600' }, connections: { supplier: 'south' } })).status).toBe(201)
    await expect.poll(async () => (await ask('GET', 'inbox')).body.entries.length).toBe(1)
    // the choice goes away while the run waits: the person still sees what they say yes to
    const { number } = (await api('GET', 'connection-choices')).body.names[0].setting.change
    await say(api, { ...THREE, choices: { north: THREE.choices.north } }, number)
    await his.goto(`${bench.address}/areas/${area}/inbox`)
    await main(his).locator('a[href*="/inbox/"]').first().click()
    await expect(main(his)).toContainText(/Supplier: south/i)
    await expectAccessible(his)
  })
  await test.step('a new conversation asks before the first message', async () => {
    const { number } = (await api('GET', 'connection-choices')).body.names[0].setting.change
    await say(api, THREE, number)
    await his.goto(`${bench.address}/work/${area}/chat`)
    await expect(suppliers(his).getByRole('radio')).toHaveCount(2)
    await expect(suppliers(his)).toContainText('Every answer of this conversation works with it.')
    await expectAccessible(his)
    const message = main(his).getByRole('textbox').first()
    await message.fill('Where is order E-9?')
    await his.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(suppliers(his)).toContainText('Choose one of these before you send your message.')
    await expect(message).toHaveValue('Where is order E-9?')
    await choice(his, 'North').check()
    await his.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(his).toHaveURL(/\/chat\/[0-9a-f-]{36}$/)
    const its = (await ask('GET', `conversations/${his.url().split('/').at(-1)}`)).body
    expect(JSON.stringify(its)).toContain('"key":"north"')
    await expect(his.locator('body')).toContainText(/Supplier: North/)
    await expectAccessible(his)
  })
  await page.close()
  await other.close()
})

test('a schedule and an address say which account their runs work with, and a word in the message can say it', async ({ context, bench }) => {
  const area = 'clothworks'
  await bench.tell('suppliersToChoose', { area })
  const { page, api } = await open(bench, context, area, { roles: ['administrator', 'operator'] })
  await say(api, THREE)
  const keep = () => main(page).getByRole('button', { name: 'Keep', exact: true })
  await test.step('by the clock', async () => {
    await page.goto(`${bench.address}/areas/${area}/starts/clock`)
    await main(page).getByRole('link', { name: 'New schedule' }).click()
    await main(page).getByRole('combobox', { name: 'What starts' }).selectOption('Order from a supplier')
    await expect(suppliers(page)).toContainText('Every start by the clock works with it.')
    await main(page).getByRole('textbox', { name: 'order', exact: true }).fill('C-1')
    await settled(page)
    await keep().click()
    await expect(suppliers(page)).toContainText('Choose one of these.')
    await expectAccessible(page)
    await choice(page, 'West').check()
    await keep().click()
    await dialog(page).getByLabel(REASON).fill('Each morning')
    await settled(page)
    await dialog(page).getByRole('button', { name: 'Keep it' }).click()
    await expect(page).toHaveURL(/open=orders\.order\._[a-z0-9]{8}$/)
    const id = new URL(page.url()).searchParams.get('open')!
    expect(JSON.stringify((await api('GET', `schedules/${id}`)).body)).toContain('"supplier":"west"')
    await expect(choice(page, 'West')).toBeChecked()
  })
  await test.step('by another system, with a word of the message', async () => {
    await page.goto(`${bench.address}/areas/${area}/starts/systems`)
    await main(page).getByRole('link', { name: 'New address' }).click()
    await main(page).getByRole('combobox', { name: 'What starts' }).selectOption('Order from a supplier')
    await expect(suppliers(page).getByRole('radio', { name: 'The same for every event' })).toBeChecked()
    await main(page).getByRole('combobox', { name: 'How it signs' }).selectOption('GitHub: X-Hub-Signature-256')
    await suppliers(page).getByRole('radio', { name: 'A word in the message says which one' }).check()
    await settled(page)
    await keep().click()
    await expect(suppliers(page)).toContainText('Write at least one word and what belongs to it.')
    await expectAccessible(page)
    await main(page).getByRole('combobox', { name: 'Place in the message for order' }).fill('body.id')
    await suppliers(page).getByLabel('Where the word for Supplier stands').fill('body.branch')
    await suppliers(page).getByLabel('Word 1', { exact: true }).fill('Köln')
    await suppliers(page).getByLabel('Supplier for word 1').selectOption('north')
    await suppliers(page).getByRole('button', { name: 'Add a word' }).click()
    await suppliers(page).getByLabel('Word 2', { exact: true }).fill('Köln')
    await suppliers(page).getByLabel('Supplier for word 2').selectOption('south')
    await keep().click()
    await expect(suppliers(page)).toContainText('Each word can stand here only once.')
    await suppliers(page).getByLabel('Word 2', { exact: true }).fill('Wien')
    await expectAccessible(page)
    await keep().click()
    await dialog(page).getByLabel(REASON).fill('The warehouse sends them')
    await settled(page)
    await dialog(page).getByRole('button', { name: 'Keep it' }).click()
    await expect(page).toHaveURL(/open=orders\.order\._[a-z0-9]{8}$/)
    const id = new URL(page.url()).searchParams.get('open')!
    expect(JSON.stringify((await api('GET', `event-addresses/${id}`)).body)).toContain('"Wien":"south"')
  })
})

test('on a phone and in a window with large letters, in German and in the dark, with names that are long and strange', async ({ browser, bench }) => {
  const area = 'hosiery'
  const strange = `Süd <b>GmbH</b> 🧵 مورد ${'Handelsgesellschaft '.repeat(9)}`.slice(0, 200).trim()
  await bench.tell('suppliersToChoose', { area })
  // 640: a window of 1280 pixels at 200 %
  for (const width of [390, 320, 640, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, locale: 'de-DE', colorScheme: 'dark', hasTouch: width < 640, isMobile: width < 640 })
    const { page, api } = await open(bench, context, area, { roles: ['administrator', 'operator'] })
    if (width === 390) await say(api, { ...THREE, choices: { ...THREE.choices, south: { title: strange, connection: 'shop-south' } } })
    for (const path of [`/starts/${START}`, '/connections?list=choices']) {
      await page.goto(`${bench.address}/areas/${area}${path}`)
      await expect(main(page)).toContainText(strange)
      await expect(main(page)).toContainText('Nur die Rolle „purchasing head“')
      await fits(page)
      await expectAccessible(page)
      await page.emulateMedia({ colorScheme: 'light' })
      await expectAccessible(page)
      await page.emulateMedia({ colorScheme: 'dark' })
    }
    await main(page).getByRole('button', { name: 'Auswahl für „Supplier“' }).click()
    await expect(dialog(page)).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await context.close()
  }
})

test('two tabs, a choice that goes away while a form is open, and an answer that never comes: nothing is lost and nothing is overwritten', async ({ context, bench }) => {
  const area = 'drapery'
  await bench.tell('suppliersToChoose', { area })
  const { page, api } = await open(bench, context, area, { roles: ['administrator', 'operator'], path: `/starts/${START}` })
  await say(api, THREE)
  await page.reload()
  await main(page).getByLabel('order', { exact: true }).fill('D-1')
  await choice(page, 'South').check()
  // the second tab takes the choice away, and the form of the first one still has it
  const second = await context.newPage()
  await second.goto(`${bench.address}/areas/${area}/connections?list=choices`)
  await card(second).getByRole('button', { name: 'Take away “South”' }).click()
  await dialog(second).getByLabel(REASON).fill('We left them')
  await settled(second)
  await expectAccessible(second)
  await dialog(second).getByRole('button', { name: 'Take it away' }).click()
  await expect(card(second).getByRole('row')).toHaveCount(3)
  await main(page).getByRole('button', { name: 'Start the run' }).click()
  await expect(suppliers(page)).toContainText('This one cannot be chosen any more. Choose another one.')
  await expect(main(page).getByLabel('order', { exact: true })).toHaveValue('D-1')
  // no answer comes, and what was typed stays; the same button again starts one run and not two
  let isAway = true
  await page.route('**/workflows/order/runs', async (route) => (isAway ? route.abort() : route.continue()))
  await choice(page, 'North').check()
  await main(page).getByRole('button', { name: 'Start the run' }).click()
  await expect(main(page)).toContainText('No answer came, so it is not known whether the run was started.')
  await expect(choice(page, 'North')).toBeChecked()
  isAway = false
  await main(page).getByRole('button', { name: 'Start the run' }).dblclick()
  await expect.poll(() => who(bench, 'booked D-1')).toEqual(['north'])
  expect((await didAll(bench)).north!.filter((what) => what === 'booked D-1')).toHaveLength(1)

  // two people change the same thing: the second one is told
  const third = await context.newPage()
  await third.goto(`${bench.address}/areas/${area}/connections?list=choices`)
  for (const tab of [second, third]) {
    await card(tab).getByRole('button', { name: 'Change “North”' }).click()
    await dialog(tab).getByLabel('Name', { exact: true }).fill(tab === second ? 'North of the second' : 'North of the third')
    await dialog(tab).getByLabel(REASON).fill('A better name')
    await settled(tab)
  }
  await dialog(second).getByRole('button', { name: 'Save' }).click()
  await expect(card(second)).toContainText('North of the second')
  await dialog(third).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(third).getByRole('alert')).toContainText(/meanwhile|changed/i)
  await expect(dialog(third).getByLabel('Name', { exact: true })).toHaveValue('North of the third')
  expect((await api('GET', 'connection-choices')).body.names[0].choices[0].title).toBe('North of the second')
})

test('each role sees what it may, and what a page does not offer, its route refuses too', async ({ browser, context, bench }) => {
  const area = 'lacework'
  await bench.tell('suppliersToChoose', { area })
  const { api } = await open(bench, context, area)
  await say(api, THREE)
  for (const [role, sees, starts] of [['operator', true, 2], ['builder', true, 2], ['auditor', true, null], ['approver', false, null], ['purchasing-head', false, 0]] as const) {
    const own = await browser.newContext()
    const { page, api: ask } = await open(bench, own, area, { roles: [role], name: `Only ${role}`, path: '/connections?list=choices' })
    expect([role, (await ask('GET', 'connection-choices')).status]).toEqual([role, sees ? 200 : 403])
    if (sees) {
      await expect(card(page).getByRole('row')).toHaveCount(4)
      await expect(card(page).getByRole('button')).toHaveCount(0)
    } else await expect(main(page).getByRole('row')).toHaveCount(0)
    expect([role, (await ask('PUT', `settings/${SETTING}`, { value: THREE, replaces: null, reason: 'I want to' })).status]).toEqual([role, 403])
    const start = await ask('POST', 'workflows/order/runs', { input: { order: `L-${role}` }, connections: { supplier: 'west' } })
    // who may start nothing here is not told that it exists
    expect([role, start.status]).toEqual([role, starts === null ? 403 : starts === 0 ? 404 : 400])
    if (starts) {
      expect(JSON.stringify(start.body)).toContain('north')
      expect(JSON.stringify(start.body)).not.toContain('purchasing-head')
      await page.goto(`${bench.address}/areas/${area}/starts/${START}`)
      await expect(suppliers(page).getByRole('radio')).toHaveCount(starts)
    }
    await own.close()
  }
})

test('without the switch nothing of it is there, and a start works as before', async ({ context, bench }) => {
  const area = 'buttonhole'
  await bench.asWritten(area)
  await bench.tell('suppliersToChoose', { area })
  const { page, api } = await open(bench, context, area, { roles: ['administrator', 'operator'], path: `/starts/${START}` })
  await main(page).getByLabel('order', { exact: true }).fill('B-1')
  await expect(suppliers(page)).toHaveCount(0)
  // a button hears nobody who presses it the moment that it comes
  await page.waitForTimeout(700)
  await main(page).getByRole('button', { name: 'Start the run' }).click()
  await expect.poll(() => who(bench, 'booked B-1')).toEqual(['north'])
  await expect(main(page)).not.toContainText('Supplier')
  expect([(await api('GET', 'connection-choices')).status, (await api('PUT', `settings/${SETTING}`, { value: THREE, replaces: null, reason: 'I want to' })).status]).toEqual([404, 404])
})
