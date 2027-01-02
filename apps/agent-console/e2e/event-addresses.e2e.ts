/** The addresses for events of an area in the Console with the real Runtime (FLW-2, #2063): made for a system that signs in its own way, given a secret and a new one, taught which value stands where, and looked at when something does not arrive. */
import { createHmac } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard } from './support/clipboard.ts'
import { fits as hasRoom } from './support/fits.ts'
import { opensTwentyTimes } from './support/opens-in.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, id: string) => page.locator(`[data-address="${id}"]`)
const form = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
/** What is shown one time: a secret, or an address with one in it. */
const once = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true }).locator('code')
const arrived = (page: Page) => main(page).getByRole('region', { name: 'What arrived' })
const lines = (page: Page) => arrived(page).locator('[data-arrival]')
const message = (page: Page) => main(page).locator('section[aria-labelledby="one-event"]')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
/** The page does not scroll sideways, and no field sticks out of its box. */
async function fits(page: Page): Promise<void> {
  await hasRoom(page)
  expect(await page.evaluate(() => [...document.querySelectorAll('main section :is(select, input:not([type=radio], [type=checkbox]), textarea, button)')].filter((one) => one.checkVisibility() && one.getBoundingClientRect().right > one.closest('section')!.getBoundingClientRect().right + 0.5).map((one) => one.outerHTML.slice(0, 120)))).toEqual([])
}
/** Does something, and waits until the Runtime has looked at what stands in the form then. */
async function looked(page: Page, words: string, act: () => Promise<unknown>): Promise<void> {
  const answer = page.waitForResponse((response) => response.url().endsWith('/event-addresses/look') && response.request().postData()!.includes(words))
  await act()
  await answer
  // a slow computer draws it a moment after it has come, and who presses before that hears it from the next window
  await page.waitForTimeout(400)
}
const REASON = 'Reason, for the record'
const BY_SHOP = 'orders.returns.shop'
/** One address in the package, with Standard Webhooks. */
const TRIGGERS = '- { id: desk, kind: manual }\n  - { id: shop, kind: event, title: Returned orders, proof: signature }'

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = '' } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/starts/systems${path}`)
  return {
    page, id,
    async api(method: string, of: string, data?: object): Promise<{ status: number; body: any }> {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
type Api = Awaited<ReturnType<typeof open>>['api']
const release = (bench: Bench, area: string, more: object = {}): Promise<unknown> => bench.tell('starts', { area, triggers: TRIGGERS, ...more })
const GITHUB = { title: 'Orders of the shop', sign: { form: 'github' }, take: ['order.returned'], input: { order: { from: 'body.id' }, note: { from: 'body.customer.id' } } }
/** A run needs the number of a customer, and not every message has one. */
const NEEDS_CUSTOMER = { ...GITHUB, input: { order: { from: 'body.customer.id' }, note: { from: 'body.id' } } }
/** One of the area, as another window would make it. */
async function make(api: Api, name: string, value: object = GITHUB, replaces: number | null = null): Promise<string> {
  const answer = await api('PUT', `settings/eventAddresses.orders_returns__${name}`, { value, replaces, reason: 'For a test' })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return `orders.returns._${name}`
}
const numberOf = async (api: Api, id: string): Promise<number> => (await api('GET', `event-addresses/${id}`)).body.setting.change.number
const secretOf = async (api: Api, id: string): Promise<string> => (await api('POST', `event-addresses/${id}/secret`, {})).body.secret
const arrivals = async (api: Api, id: string): Promise<any[]> => (await api('GET', `event-addresses/${id}/arrivals`)).body.arrivals
async function keep(page: Page, reason = 'It fits better'): Promise<void> {
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
}

/** As the documents of each system say. Nothing of this is shared with the Runtime. */
const signed = (secret: string, text: string, encoding: 'hex' | 'base64' = 'hex'): string => createHmac('sha256', secret).update(text).digest(encoding)
async function post(to: string, text: string, headers: Record<string, string>): Promise<{ status: number; text: string }> {
  const response = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: text })
  return { status: response.status, text: await response.text() }
}
const github = (to: string, secret: string, event: string, body: object, id: string = crypto.randomUUID()) => {
  const text = JSON.stringify(body)
  return post(to, text, { 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': `sha256=${signed(secret, text)}` })
}
const order = (id: string, customer: object = { id: `C-${id}` }) => ({ id, customer, pieces: 2, note: 'The lamp is broken' })

test('an address for GitHub: made, given a secret that is shown once, three values out of a message that arrived, and the run', async ({ context, browser, bench }) => {
  await release(bench, 'doorbell')
  await bench.signInAs(context, 'Adam Admin', { doorbell: ['administrator'] })
  await allowClipboard(context)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/doorbell/starts`)
  await page.getByRole('navigation', { name: 'What starts something' }).getByRole('link', { name: 'By other systems' }).click()
  await expect(page).toHaveURL(/\/areas\/doorbell\/starts\/systems$/)
  await expect(row(page, BY_SHOP)).toContainText('Returned orders')
  await expect(row(page, BY_SHOP)).toContainText('Without a secret')
  await expectAccessible(page)

  await main(page).getByRole('link', { name: 'New address' }).press('Enter')
  const its = form(page, 'New address')
  await expect(its.getByRole('heading', { level: 2 })).toBeFocused()
  await main(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(its.getByRole('combobox', { name: 'What starts' })).toBeFocused()
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await expect(its.getByLabel('Title')).toHaveValue('Take back an order')
  await its.getByLabel('Title').fill('Orders of the shop')
  await its.getByRole('combobox', { name: 'How it signs' }).selectOption('GitHub: X-Hub-Signature-256')
  await expect(its).toContainText('In GitHub under Settings, Webhooks: content type application/json, and this secret.')
  await expect(its).toContainText('The address and its secret are here as soon as you have kept it.')
  // the message itself is what the run gets, as long as nobody says it
  await expect(its.getByRole('radio', { name: 'The message itself, whose fields have the names of the values' })).toBeVisible()
  await its.getByRole('radio', { name: 'The message itself, whose fields have the names of the values' }).check()
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Make the address “Orders of the shop”?')
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await expectAccessible(page)
  await page.keyboard.type('The shop sends what comes back')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await hears(page, 'The address is made. Give it a secret, and enter both in the other system.')
  await expect(page).toHaveURL(/open=orders\.returns\._[a-z0-9]{8}$/)
  const id = new URL(page.url()).searchParams.get('open')!
  const mine = form(page, 'Orders of the shop')
  const to = await mine.getByRole('group', { name: 'Address for the other system' }).innerText()
  expect(to).toBe(`${bench.address}/api/v1/events/doorbell.${id}`)
  await expect(mine).toContainText('There is none yet, so every event is refused.')
  expect((await github(to, 'x'.repeat(32), 'order.returned', order('A-0'))).status).toBe(401)

  await mine.getByRole('button', { name: 'Make a secret' }).click()
  await expect(dialog(page)).toContainText('Make a secret for “Orders of the shop”')
  await settled(page)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(mine).toContainText('It is shown this one time. Copy it now.')
  const secret = await once(page, 'The secret of “Orders of the shop”').innerText()
  expect(secret).toMatch(/^[\w-]{43}$/)
  await expectAccessible(page)
  await mine.getByRole('button', { name: 'I have entered it' }).click()
  // the button that was pressed is gone, and whoever works with the keyboard stands beside it
  await expect(mine.getByRole('button', { name: 'Renew' })).toBeFocused()
  await expect(page.getByText(secret)).toHaveCount(0)
  await page.reload()
  await expect(mine).toContainText(/made on \d+ \w+ \d{4} at \d\d:\d\d by Adam Admin/)
  await expect(page.getByText(secret)).toHaveCount(0)

  // the first message does not fit, and the list says why
  const first = await github(to, secret, 'order.returned', order('88213'))
  expect(first.status).toBe(422)
  await expect(lines(page).first()).toContainText(/^\d\d:\d\d:\d\dEvent: order\.returned · \w{8}-\w{3}…/)
  await expect(lines(page).first()).toContainText('422, order is missing')
  await expect(arrived(page).getByRole('button', { name: /^Take again: order\.returned/ })).toBeVisible()

  // three values out of the message that arrived
  await page.reload()
  await mine.getByRole('radio', { name: 'Values out of the message' }).check()
  await expect(mine.getByRole('combobox', { name: 'Message to try it with' })).toContainText('order.returned')
  await expect(mine).toContainText('With this message no run would begin: order is missing.')
  await mine.getByRole('combobox', { name: 'Where order comes from' }).selectOption('Message')
  await mine.getByRole('combobox', { name: 'Place in the message for order' }).fill('body.id')
  await mine.getByRole('combobox', { name: 'Where pieces comes from' }).selectOption('Message')
  await mine.getByRole('combobox', { name: 'Place in the message for pieces' }).fill('body.pieces')
  await mine.getByRole('combobox', { name: 'Where note comes from' }).selectOption('Message')
  await mine.getByRole('combobox', { name: 'Place in the message for note' }).fill('body.customer.id')
  await expect(mine.locator('[data-field="input.order"]')).toContainText('In this message:')
  await expect(mine).toContainText('With this message a run would begin')
  // whoever may not see values of cases sees of which kind they are
  await expect(mine.locator('[data-field="input.order"]')).not.toContainText('88213')
  await mine.getByRole('combobox', { name: 'Which events it takes' }).selectOption('Only some events')
  await mine.getByRole('button', { name: 'Also take order.returned' }).click()
  await expect(mine.getByRole('textbox', { name: 'Take only the event' })).toHaveValue('order.returned')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('takes only order.returned')
  await dialog(page).getByLabel(REASON).fill('The three values of the shop')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await hears(page, 'Kept. It holds from now on.')

  // the same event ten times is one run
  const all = await Promise.all(Array.from({ length: 10 }, () => github(to, secret, 'order.returned', order('88214'), 'delivery-1')))
  expect(all.map(({ status }) => status)).toEqual(Array.from({ length: 10 }, () => 202))
  const runs = new Set(all.map(({ text }) => (JSON.parse(text) as { runId: string }).runId))
  expect(runs.size).toBe(1)
  expect((await github(to, secret, 'order.paid', order('88215'))).status).toBe(202)
  await expect(lines(page).first()).toContainText('order.paid')
  await expect(lines(page).first()).toContainText('202, not wanted')
  const show = async (what: string): Promise<void> => {
    await arrived(page).getByRole('combobox', { name: 'Show' }).selectOption(what)
    await arrived(page).getByRole('button', { name: 'Find' }).click()
  }
  await show('Were here before')
  await expect(lines(page)).toHaveCount(9)
  await expect(lines(page).filter({ hasText: 'was here before' }).first().getByRole('link', { name: '88214' })).toBeVisible()
  await expectAccessible(page)
  await show('Began a run')
  await expect(lines(page)).toHaveCount(1)
  await lines(page).getByRole('link', { name: '88214' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/doorbell/runs/${[...runs][0]}`))
  // the values of a case are for operators
  const other = await browser.newContext()
  const { page: theirs } = await open(bench, other, 'doorbell', { roles: ['operator'], name: 'Olga' })
  await theirs.goto(`${bench.address}/areas/doorbell/runs/${[...runs][0]}`)
  await expect(main(theirs)).toContainText('C-88214')
  await other.close()

  // the area keeps who has changed it and why, in words
  await page.goto(`${bench.address}/areas/doorbell/changes`)
  await expect(main(page)).toContainText('The three values of the shop')
})

test('Salesforce, in XML: the page reads what somebody pastes, the key stands in the address, and one message with two events makes two runs', async ({ context, bench }) => {
  await release(bench, 'letterbox')
  const { page, api } = await open(bench, context, 'letterbox', { path: '?new=yes' })
  const its = form(page, 'New address')
  const soap = (...ids: string[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><notifications xmlns="http://soap.sforce.com/2005/09/outbound"><OrganizationId>00D000000000001AAA</OrganizationId><ActionId>04k000000000001AAA</ActionId>
${ids.map((id) => `<Notification><Id>${id}</Id><sObject xsi:type="sf:Order" xmlns:sf="urn:sobject.enterprise.soap.sforce.com"><sf:Id>801-${id}</sf:Id><sf:OrderNumber>${id.toUpperCase()}</sf:OrderNumber></sObject></Notification>`).join('\n')}</notifications></soapenv:Body></soapenv:Envelope>`
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await its.getByRole('combobox', { name: 'How it signs' }).selectOption('Salesforce: outbound message')
  await its.getByRole('textbox', { name: 'Id of the organization' }).fill('00D000000000001AAA')
  const pasted = its.getByRole('textbox', { name: 'Message to try it with' })
  await pasted.fill('<notifications><Id>')
  await expect(its).toContainText('The Runtime cannot read this. JSON begins with { and XML with <.')
  await expect(pasted).toHaveAttribute('aria-invalid', 'true')
  await pasted.fill(soap('note-1', 'note-2'))
  await expect(its).toContainText('The message has 2 events. The first one is shown.')
  await its.getByRole('combobox', { name: 'Where order comes from' }).selectOption('Message')
  const place = its.getByRole('combobox', { name: 'Place in the message for order' })
  // the places of what was pasted are offered
  const offered = await page.locator(`datalist#${await place.getAttribute('list')} option`).evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value))
  expect(offered).toContain('body.Notification.sObject.OrderNumber')
  await place.fill('body.Notification.sObject.OrderNumber')
  await expect(its.locator('[data-field="input.order"]')).toContainText('In this message: NOTE-1')
  await expect(its).toContainText('With this message a run would begin, for the case NOTE-1.')
  await its.getByRole('combobox', { name: 'Where note comes from' }).selectOption('Fixed value')
  await its.locator('[data-field="input.note"]').getByRole('textbox').fill('From Salesforce')
  await expectAccessible(page)
  await keep(page, 'Orders of Salesforce')
  await hears(page, 'The address is made.')
  const id = new URL(page.url()).searchParams.get('open')!
  const mine = form(page, 'Take back an order')
  await mine.getByRole('button', { name: 'Make a secret' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  const to = await once(page, 'The address of “Take back an order” with its secret').innerText()
  expect(to).toMatch(/\/api\/v1\/events\/letterbox\.orders\.returns\._[a-z0-9]{8}\?key=[\w-]{43}$/)
  const answer = await post(to, soap('note-1', 'note-2'), { 'content-type': 'text/xml' })
  expect(answer).toMatchObject({ status: 200, text: expect.stringContaining('<Ack>true</Ack>') })
  await expect(lines(page)).toHaveCount(2)
  await expect(lines(page).filter({ hasText: 'NOTE-1' })).toContainText('Order · note-1')
  expect((await arrivals(api, id)).map(({ outcome, event }) => [outcome, event])).toEqual([['started', 'Order'], ['started', 'Order']])
  // the example of this address is a message of Salesforce
  await mine.getByRole('button', { name: 'Send an example' }).click()
  await expect(dialog(page).getByRole('textbox', { name: 'Message' })).toHaveValue(/<OrganizationId>00D000000000001AAA<\/OrganizationId>/)
  await expect(dialog(page).getByRole('textbox', { name: 'Name of the event' })).toHaveCount(0)
  await settled(page)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Send it' }).click()
  await hears(page, 'The example is sent. A run began.')
  await expect(lines(page).first()).toContainText('Example of Adam Admin')
  // another one is another event of another case
  await mine.getByRole('button', { name: 'Send an example' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Send it' }).click()
  await expect(lines(page)).toHaveCount(4)
  expect((await arrivals(api, id)).map(({ outcome }) => outcome)).toEqual(['started', 'started', 'started', 'started'])
})

test('a system that signs in a way of its own, described by hand', async ({ context, bench }) => {
  await release(bench, 'letterbox')
  const { page } = await open(bench, context, 'letterbox', { path: '?new=yes' })
  const its = form(page, 'New address')
  const sign = its.getByRole('combobox', { name: 'How it signs' })
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await its.getByLabel('Title').fill('The till')
  await sign.selectOption('Signature in a header (HMAC)')
  await its.getByRole('radio', { name: 'The message itself, whose fields have the names of the values' }).check()
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its.getByRole('textbox', { name: 'Header', exact: true })).toBeFocused()
  await expect(its).toContainText('Write the name of the header.')
  await its.getByRole('textbox', { name: 'Header', exact: true }).fill('X-Till-Signature')
  await its.getByRole('textbox', { name: 'What stands in front of it' }).fill('v1=')
  await its.getByRole('combobox', { name: 'Written as' }).selectOption('Base64')
  // a time that is not signed proves nothing
  await looked(page, 'x-till-time', () => its.getByLabel('Where the time of the signature stands').fill('headers.x-till-time'))
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its).toContainText('This header is not signed, so anybody could write another time.')
  await its.getByLabel('What is signed').fill('{headers.x-till-time}.{body}')
  await expectAccessible(page)
  await keep(page, 'Our till signs so')
  await hears(page, 'The address is made.')
  const mine = form(page, 'The till')
  await mine.getByRole('button', { name: 'Make a secret' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  const secret = await once(page, 'The secret of “The till”').innerText()
  const to = await mine.getByRole('group', { name: 'Address for the other system' }).innerText()
  const send = (text: string, secondsAgo = 0) => {
    const at = String(Math.floor(Date.now() / 1000) - secondsAgo)
    return post(to, text, { 'x-till-time': at, 'x-till-signature': `v1=${signed(secret, `${at}.${text}`, 'base64')}` })
  }
  expect((await send('{"order":"T-1"}')).status).toBe(202)
  expect((await send('{"order":"T-2"}', 360)).status).toBe(401)
  await expect(lines(page)).toHaveCount(2)
  await expect(lines(page).first()).toContainText(/401, .*(old|ago)/)
  // the ways that need no HMAC say what they need
  await main(page).getByRole('link', { name: 'New address' }).click()
  for (const [way, words] of [['Name and password', 'Name of the user'], ['Key in a header', 'Header']] as const) {
    await sign.selectOption(way)
    await expect(its.getByRole('textbox', { name: words, exact: true })).toBeVisible()
  }
  // the one that this installation is not ready for says so
  await expect(sign.locator('option', { hasText: 'Client certificate · not set up in the settings file' })).toBeDisabled()
  await expectAccessible(page)
})

test('a renewed secret: the old one holds beside it, the page says who still uses it, and ends it', async ({ context, bench }) => {
  await release(bench, 'porter')
  const { page, api } = await open(bench, context, 'porter')
  const id = await make(api, 'renewed0')
  const before = await secretOf(api, id)
  await page.goto(`${bench.address}/areas/porter/starts/systems?open=${id}`)
  const its = form(page, 'Orders of the shop')
  const to = await its.getByRole('group', { name: 'Address for the other system' }).innerText()
  await expect(its).toContainText('After “Renew” the old secret holds for 24 more hours.')
  await its.getByRole('button', { name: 'Renew' }).click()
  await expect(dialog(page)).toContainText('The old one holds for 24 more hours, so no event gets lost while the other system changes.')
  await settled(page)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Make it' }).click()
  await expect(its).toContainText('Enter it in the other system within 24 hours. Until then the old one holds too, so no event gets lost.')
  const now = await once(page, 'The secret of “Orders of the shop”').innerText()
  expect(now).not.toBe(before)
  await expect(its).toContainText(/The one of before holds until \d+ \w+ \d{4} at \d\d:\d\d\./)
  expect([(await github(to, before, 'order.returned', order('B-1'))).status, (await github(to, now, 'order.returned', order('B-2'))).status]).toEqual([202, 202])
  expect((await github(to, before, 'order.returned', order('B-3'))).status).toBe(202)
  await page.reload()
  await expect(its).toContainText('The last event was still signed with it.')
  await its.getByRole('button', { name: 'End it now' }).click()
  await expect(dialog(page)).toContainText('Events that are signed with one of them are refused from now on.')
  await settled(page)
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'End it now' }).click()
  await hears(page, 'The secrets of before have ended. Only the new one holds.')
  await expect(its).not.toContainText('The one of before')
  await expect(its.getByRole('button', { name: 'Renew' })).toBeFocused()
  expect([(await github(to, before, 'order.returned', order('B-4'))).status, (await github(to, now, 'order.returned', order('B-5'))).status]).toEqual([401, 202])
  await expect(lines(page).filter({ hasText: '401' })).toContainText('Unknown')
  await expect(lines(page).filter({ hasText: '401' })).toContainText('401, signature is wrong')
  // no page and no answer has it any more
  expect(JSON.stringify([(await api('GET', `event-addresses/${id}`)).body, (await api('GET', 'event-addresses')).body, await arrivals(api, id), (await api('GET', 'audit')).body])).not.toContain(now)
})

test('a person who asks what is known of them is found in what other systems have sent: where the case took less than came, and where no case came of it', async ({ context, browser, bench }) => {
  await release(bench, 'threshold')
  const admin = await browser.newContext()
  const { api } = await open(bench, admin, 'threshold')
  const id = await make(api, 'asks0000', NEEDS_CUSTOMER)
  const [secret, to] = [await secretOf(api, id), `${bench.address}/api/v1/events/threshold.${id}`]
  const send = async (number: string, customer: object): Promise<number> => (await github(to, secret, 'order.returned', order(number, customer))).status
  expect([await send('T-1', { id: 'C-1', name: 'Rosa Beispiel' }), await send('T-2', { name: 'Rosa Beispiel' }), await send('T-3', { id: 'C-3', name: 'Paul Muster' })]).toEqual([202, 422, 202])

  const { page, api: asOlga } = await open(bench, context, 'threshold', { roles: ['operator'], name: 'Olga' })
  const { number } = (await asOlga('POST', 'person-requests', {
    key: crypto.randomUUID(), what: 'delete', laws: ['gdpr'], came: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), by: 'letter', name: 'Rosa Beispiel', contact: null, texts: ['Rosa Beispiel'],
  })).body
  await page.goto(`${bench.address}/areas/threshold/requests/${number}`)
  await main(page).getByRole('radio', { name: /answered from an address or a number/ }).check()
  await main(page).getByRole('button', { name: 'It is this person' }).click()
  const [messages, cases] = [form(page, 'Messages from other systems'), form(page, 'Cases and runs')]
  await expect(messages).toContainText('2 things found', { timeout: 30_000 })
  await expect(cases).toContainText('Nothing found', { timeout: 30_000 })
  await expectAccessible(page)
  await hasRoom(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/requests-messages.png`, fullPage: true })

  // each leads to the message itself, so that somebody can say whether it is this person
  await messages.getByRole('link', { name: `Message to address ${id}` }).first().click()
  await expect(form(page, 'Orders of the shop')).toBeVisible()
  await expect(message(page)).toContainText('Rosa Beispiel')
  await page.goBack()
  await messages.getByRole('button', { name: /^Delete all 2/ }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(messages).toContainText('Deleted: 2', { timeout: 30_000 })

  // that something came still stands there, and what it was not
  await page.goto(`${bench.address}/areas/threshold/starts/systems?open=${id}`)
  await expect(lines(page)).toHaveCount(3)
  await lines(page).filter({ hasText: '422' }).getByRole('link').first().click()
  await expect(message(page)).toContainText('or somebody has deleted it')
  await expect(message(page)).not.toContainText('Rosa')
  await expect(message(page).getByRole('button', { name: /^Take again/ })).toHaveCount(0)
  expect(JSON.stringify(await arrivals(api, id))).not.toContain('T-2')
  await admin.close()
})

test('an operator sees in the message what is missing, and has it taken again once the address is repaired', async ({ context, browser, bench }) => {
  await release(bench, 'porter')
  const admin = await browser.newContext()
  const { api } = await open(bench, admin, 'porter')
  const id = await make(api, 'again000', NEEDS_CUSTOMER)
  const secret = await secretOf(api, id)
  const to = `${bench.address}/api/v1/events/porter.${id}`
  expect((await github(to, secret, 'order.returned', { ...order('88187', {}), number: 'N-88187' })).status).toBe(422)

  const { page } = await open(bench, context, 'porter', { roles: ['operator'], name: 'Olga', path: `?open=${id}` })
  const its = form(page, 'Orders of the shop')
  await expect(its).toContainText('Whoever has the role “administrator” changes it.')
  await expect(main(page).getByRole('button', { name: /^(Keep|Renew|Take it away)$/ })).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: 'New address' })).toHaveCount(0)
  await expect(lines(page).first()).toContainText('422, customer.id is missing')
  await lines(page).first().getByRole('link', { name: /order\.returned/ }).press('Enter')
  await expect(message(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(message(page)).toContainText('"customer": {},   ← id is missing')
  await expect(message(page)).toContainText('Kept for 14 days')
  await expect(message(page)).toContainText('Answer: 422, customer.id is missing.')
  await expectAccessible(page)
  // pressed too early, it says the same again
  await message(page).getByRole('button', { name: 'Take again' }).click()
  await hears(page, 'The message was read once more. No run began: customer.id is missing.')
  await expect(lines(page).first()).toContainText('Taken again by Olga')

  await make(api, 'again000', { ...GITHUB, input: { order: { from: 'body.number' }, note: { from: 'body.customer.id', or: 'nobody' } } }, await numberOf(api, id))
  await message(page).getByRole('button', { name: 'Take again' }).click()
  await hears(page, 'The message was read once more. A run began.')
  await expect(lines(page).first()).toContainText('202')
  await expect(lines(page).first().getByRole('link', { name: 'N-88187' })).toBeVisible()
  // and a second time makes no second run
  await message(page).getByRole('button', { name: 'Take again' }).click()
  await hears(page, 'The same event was here before, so no second run began.')
  expect((await arrivals(api, id)).map(({ outcome }) => outcome)).toEqual(['again', 'started', 'refused', 'refused'])
  await message(page).getByRole('button', { name: 'Close' }).click()
  await expect(message(page)).toHaveCount(0)
  await expect(lines(page).last().getByRole('link').first()).toBeFocused()

  // an example goes the way of every other event
  await its.getByRole('button', { name: 'Send an example' }).click()
  await expect(dialog(page)).toContainText('a real run begins and does its work')
  await expect(dialog(page).getByRole('textbox', { name: 'Name of the event' })).toHaveValue('order.returned')
  const body = dialog(page).getByRole('textbox', { name: 'Message' })
  await body.fill('{"number": ')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Send it' }).click()
  await expect(body).toBeFocused()
  await expect(dialog(page)).toContainText('This is no JSON.')
  await expectAccessible(page)
  await body.fill('{"number":"N-1","customer":{"id":"C-1"}}')
  await dialog(page).getByRole('button', { name: 'Send it' }).click()
  await hears(page, 'The example is sent. A run began.')
  await expect(lines(page).first()).toContainText('Example of Olga')
  await expect(lines(page).first().getByRole('link', { name: 'N-1' })).toBeVisible()

  // after its days, the message is gone and the line stays
  await bench.tell('forgetMessages', { area: 'porter' })
  await page.reload()
  await lines(page).last().getByRole('link').first().click()
  await expect(message(page)).toContainText('The message is not here any more: its days are over.')
  await expect(main(page).getByRole('button', { name: /^Take again/ })).toHaveCount(0)
  await expectAccessible(page)
  await admin.close()
})

test('who sees what: roles of the area read, somebody of a role of a package sees none, and nobody of another area hears that there is one', async ({ browser, bench }) => {
  await release(bench, 'knocker')
  const as = async (name: string, roles: Record<string, string[]>) => {
    const context = await browser.newContext()
    await bench.signInAs(context, name, roles)
    return { context, page: await context.newPage() }
  }
  const admin = await browser.newContext()
  const { api } = await open(bench, admin, 'knocker')
  const id = await make(api, 'knocker0', NEEDS_CUSTOMER)
  const secret = await secretOf(api, id)
  await github(`${bench.address}/api/v1/events/knocker.${id}`, secret, 'order.returned', order('geheim-7', {}))
  const [{ id: line }] = await arrivals(api, id)
  for (const role of ['auditor', 'builder', 'approver']) {
    const { context, page } = await as(role, { knocker: [role] })
    await page.goto(`${bench.address}/areas/knocker/starts/systems?open=${id}&event=${line}`)
    await expect(form(page, 'Orders of the shop')).toContainText('Whoever has the role “administrator” changes it.')
    await expect(main(page).getByRole('button', { name: /^(Keep|Renew|Take it away|Send an example|Take again.*)$/ })).toHaveCount(0)
    await expect(message(page)).toContainText('422, customer.id is missing')
    // values of cases are for operators and auditors
    if (role === 'auditor') await expect(message(page)).toContainText('geheim-7')
    else {
      await expect(message(page)).toContainText('of each value only what kind it is')
      await expect(page.getByText('geheim-7')).toHaveCount(0)
    }
    await expectAccessible(page)
    await page.goto(`${bench.address}/areas/knocker/starts/systems?new=yes`)
    await expect(row(page, id)).toBeVisible()
    await expect(form(page, 'New address')).toHaveCount(0)
    for (const [method, of] of [['POST', `event-addresses/${id}/secret`], ['POST', `event-addresses/${id}/secret/end-old`], ['POST', `event-addresses/${id}/example`], ['POST', `event-addresses/${id}/arrivals/${line}/again`], ['PUT', 'settings/eventAddresses.orders_returns__knocker0']] as const) {
      const data = method === 'PUT' ? { value: GITHUB, replaces: 1, reason: 'x' } : of.endsWith('example') ? { event: 'order.returned', body: '{}' } : {}
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/knocker/${of}`, { method, headers: { origin: new URL(bench.address).origin, 'idempotency-key': crypto.randomUUID() }, data })
      expect(answer.status(), `${role} ${of}`).toBe(403)
    }
    await context.close()
  }
  const mia = await as('Mia', { knocker: ['shop'] })
  await mia.page.goto(`${bench.address}/areas/knocker/starts/systems`)
  await expect(mia.page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(mia.page.getByText('Orders of the shop')).toHaveCount(0)
  await expect(mia.page.getByRole('link', { name: 'By other systems' })).toHaveCount(0)
  const stranger = await as('Stranger', { doorbell: ['administrator'] })
  for (const of of [`knocker/event-addresses`, `knocker/event-addresses/${id}`, `doorbell/event-addresses/${id}`, `doorbell/event-addresses/${id}/arrivals/${line}`]) expect((await stranger.page.request.get(`${bench.address}/api/v1/areas/${of}`)).status(), of).toBe(404)
  await Promise.all([admin.close(), mia.context.close(), stranger.context.close()])
})

test('what does not fit is said at its field, two people at once hear of each other, and nothing that somebody wrote gets lost', async ({ context, bench }) => {
  await release(bench, 'keyhole')
  const { page, api } = await open(bench, context, 'keyhole')
  const name = '<b>Shop</b> 🗓️ مراجعة & Söhne'
  const id = await make(api, 'keyhole0', { ...GITHUB, title: name })
  await page.goto(`${bench.address}/areas/keyhole/starts/systems?open=${id}`)
  await expect(row(page, id).getByRole('link').first()).toHaveText(inItsPlace(name))
  const its = form(page, inItsPlace(name))
  const place = its.getByRole('combobox', { name: 'Place in the message for order' })
  const tried = its.getByRole('textbox', { name: 'Message to try it with' })
  await tried.fill('{"number":"A-7"}')
  await place.fill('customer id')
  // whoever tries a message hears why nothing can be said of it, before anything is kept
  await expect(its).toContainText('What this message would do cannot be said yet, because of “order”. This is no place in a message.')
  await expect(its).not.toContainText('With this message')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(place).toBeFocused()
  await expect(place).toHaveAttribute('aria-invalid', 'true')
  await expect(its).toContainText('This is no place in a message.')
  await expect(dialog(page)).toHaveCount(0)
  await place.fill('')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its).toContainText('Every run needs this value. Say where it stands in the message.')
  await place.fill('body.number')
  await expect(its).toContainText('With this message a run would begin, for the case A-7.')
  await expect(its).not.toContainText('cannot be said yet')
  await tried.fill('')
  await its.getByRole('textbox', { name: 'Take only the event' }).fill(' , ')
  await its.getByText('Limits of this address').click()
  await its.getByRole('textbox', { name: 'Events in a minute' }).fill('many')
  await its.getByRole('textbox', { name: 'Largest message, in kilobytes' }).fill('99999999')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its).toContainText('Name at least one event, or take all.')
  await expect(its).toContainText('Write a whole number.')
  await expectAccessible(page)
  await its.getByRole('textbox', { name: 'Take only the event' }).fill('order.*, refund.made')
  await its.getByRole('textbox', { name: 'Events in a minute' }).fill('60')
  await its.getByRole('textbox', { name: 'Largest message, in kilobytes' }).fill('1.000')

  // somebody else was faster
  expect((await api('PUT', 'settings/eventAddresses.orders_returns__keyhole0', { value: { ...GITHUB, title: name, take: ['order.paid'] }, replaces: await numberOf(api, id), reason: 'Only what is <b>paid</b>' })).status).toBe(200)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill('All of the shop')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toContainText('Adam Admin changed this address on')
  await expect(dialog(page)).toContainText('Only what is <b>paid</b>')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('All of the shop')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await hears(page, 'Kept. It holds from now on.')
  expect((await api('GET', `event-addresses/${id}`)).body.setting.value).toMatchObject({ title: name, take: ['order.*', 'refund.made'], most: { kilobytes: 1000, perMinute: 60 }, input: { order: { from: 'body.number' } } })

  // what nobody has kept is there after another page
  await its.getByRole('textbox', { name: 'Title' }).fill('The other shop')
  await page.getByRole('navigation', { name: 'What starts something' }).getByRole('link', { name: 'By hand' }).click()
  await page.goBack()
  await expect(its.getByRole('textbox', { name: 'Title' })).toHaveValue('The other shop')
  await its.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(its.getByRole('textbox', { name: 'Title' })).toHaveValue(name)

  // a secret of the other system is entered, and is refused when it could be guessed
  const slack = await make(api, 'keyhole1', { title: 'Messages of the team', sign: { form: 'slack' }, input: { order: { from: 'id' } } })
  await page.goto(`${bench.address}/areas/keyhole/starts/systems?open=${slack}`)
  const team = form(page, 'Messages of the team')
  await expect(team).toContainText('There is none yet, so every event is refused.')
  await team.getByRole('button', { name: 'Enter it' }).click()
  await expect(dialog(page)).toContainText('As the other system shows it.')
  const value = dialog(page).getByLabel('Secret', { exact: true })
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep the secret' }).click()
  await expect(value).toBeFocused()
  await value.fill('short')
  await dialog(page).getByRole('button', { name: 'Keep the secret' }).click()
  await expect(dialog(page)).toContainText('It could be guessed: it needs at least 24 signs.')
  await expectAccessible(page)
  const signing = '8f742231b10e8888abcd99yyyzzz85a5'
  await value.fill(signing)
  await dialog(page).getByRole('button', { name: 'Keep the secret' }).click()
  await hears(page, 'The secret is kept. Nobody can read it here any more.')
  await expect(team).toContainText(/entered on .* by Adam Admin/)
  // Slack asks the address first
  const at = String(Math.floor(Date.now() / 1000))
  const question = JSON.stringify({ type: 'url_verification', challenge: '3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P' })
  const answer = await post(`${bench.address}/api/v1/events/keyhole.${slack}`, question, { 'x-slack-request-timestamp': at, 'x-slack-signature': `v0=${signed(signing, `v0:${at}:${question}`)}` })
  expect(answer).toMatchObject({ status: 200, text: expect.stringContaining('3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P') })
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText('a question, answered')

  // a release without the workflow
  await release(bench, 'keyhole', { id: 'others', triggers: '- { id: desk, kind: manual }' })
  await page.goto(`${bench.address}/areas/keyhole/starts/systems?open=${id}`)
  await expect(row(page, id)).toContainText('No release has it')
  await expect(its).toContainText('No active release has its workflow any more, so its events are refused.')
  await expect(main(page).getByRole('button', { name: 'Send an example' })).toHaveCount(0)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(dialog(page)).toContainText('its secrets end at once')
  await dialog(page).getByLabel(REASON).fill('Nobody needs it')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await hears(page, 'The address is taken away.')
  await expect(row(page, id)).toHaveCount(0)
})

test('where two people have to agree, a new address waits until a second administrator has said yes', async ({ context, browser, bench }) => {
  await release(bench, 'lintel')
  const { page, api } = await open(bench, context, 'lintel', { path: '?new=yes' })
  const its = form(page, 'New address')
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await its.getByLabel('Title').fill('Orders of the till')
  await its.getByRole('combobox', { name: 'How it signs' }).selectOption('Shopify: X-Shopify-Hmac-Sha256')
  await its.getByRole('radio', { name: 'The message itself, whose fields have the names of the values' }).check()
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree before it holds.')
  await dialog(page).getByLabel(REASON).fill('The till sends them')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await hears(page, 'Kept. It holds as soon as a second administrator agrees.')
  await expect(main(page)).toContainText('One new address waits for a second administrator.')
  expect((await api('GET', 'event-addresses')).body.addresses).toHaveLength(1)
  await expectAccessible(page)

  const other = await browser.newContext()
  const second = await open(bench, other, 'lintel', { name: 'Beate Binder' })
  await second.page.goto(`${bench.address}/areas/lintel/changes`)
  const waits = main(second.page).getByRole('region', { name: 'Waits for another administrator' })
  await expect(waits).toContainText('The till sends them')
  // whoever has to agree reads it in words
  await expect(waits).toContainText('Orders of the till: Shopify')
  await expectAccessible(second.page)
  for (const { id, digest } of (await second.api('GET', 'settings/proposals')).body.proposals) expect((await second.api('POST', `settings/proposals/${id}/approve`, { digest })).status).toBe(200)
  await other.close()
  await page.reload()
  await expect(main(page).locator('[data-address]').filter({ hasText: 'Orders of the till' })).toContainText('Without a secret')
  await expect(main(page)).not.toContainText('waits for a second administrator')
})

test('where the settings file has the last word, the page shows it and changes nothing', async ({ context, bench }) => {
  await release(bench, 'portico')
  const { page } = await open(bench, context, 'portico', { path: '?open=orders.returns._ofthefil' })
  await expect(row(page, 'orders.returns._ofthefil')).toContainText('Of the file')
  await expect(main(page).getByRole('link', { name: 'New address' })).toHaveCount(0)
  await expect(form(page, 'Of the file')).toContainText('This installation does not let a page change it')
  await expect(main(page).getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0)
  await expectAccessible(page)
})

test('an area to which nothing sends events says what to do first', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'peephole')
  await expect(main(page)).toContainText('No address for events yet. With “New address” another system can start a workflow.')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'New address' }).click()
  await expect(form(page, 'New address')).toContainText('No active release has a workflow that an event can start.')
  await expectAccessible(page)
})

test('a thousand addresses, and a thousand events at one: each page is there within a second, and one is found', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  await release(bench, 'vestibule')
  const { page, api } = await open(bench, context, 'vestibule')
  const rows = main(page).locator('[data-address]')
  await expect.poll(async () => (await api('GET', 'event-addresses?limit=1')).body.count, { timeout: 40_000 }).toBe(1001)
  await bench.tell('pastArrivals', { area: 'vestibule', address: BY_SHOP, count: 1000 })
  const timed = async (path: string, what: string): Promise<number> => {
    const { p50, p95 } = await opensTwentyTimes(page, `${bench.address}/areas/vestibule/starts/systems${path}`, what)
    console.log(`1,000 ${path === '' ? 'addresses' : 'events'}: p50 ${p50} ms, p95 ${p95} ms`)
    return p95
  }
  expect(await timed('', 'main [data-address]')).toBeLessThan(1000)
  await expect(rows.first()).toBeVisible()
  await expectAccessible(page)
  const shown = await rows.count()
  await main(page).getByRole('navigation', { name: 'More addresses' }).getByRole('button', { name: 'The next ones' }).click()
  await expect(page).toHaveURL(/after=/)
  await expect(rows).toHaveCount(shown)
  await main(page).getByRole('searchbox').first().fill('NUMBER 777')
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Counter number 777')
  await main(page).getByRole('searchbox').first().fill('no such <b>')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No address fits this.')

  expect(await timed(`?open=${BY_SHOP}`, 'main [data-arrival]')).toBeLessThan(1000)
  await expect(lines(page)).toHaveCount(10)
  await expectAccessible(page)
  await arrived(page).getByRole('button', { name: 'Older' }).click()
  await expect(lines(page).first()).toContainText('evt-11')
  await arrived(page).getByRole('searchbox').fill('evt-1000')
  await page.keyboard.press('Enter')
  await expect(lines(page)).toHaveCount(1)
  await expect(lines(page)).toContainText('refund.made · evt-1000')
  await arrived(page).getByRole('searchbox').fill('no such <b>')
  await page.keyboard.press('Enter')
  await expect(arrived(page)).toContainText('Nothing that arrived fits this.')
})

for (const { width, scheme } of [{ width: 390, scheme: 'light' }, { width: 320, scheme: 'dark' }] as const) {
  test(`on a phone of ${width} pixels, in German and ${scheme}: the list, the form, what arrived and a message fit, with long names`, async ({ browser, bench }) => {
    const long = `Donaudampfschifffahrtsgesellschaft ${'x'.repeat(100)} 🗓️ مراجعة`
    await release(bench, 'gatepost')
    const context = await browser.newContext({ locale: 'de-DE', colorScheme: scheme, viewport: { width, height: 760 }, hasTouch: true })
    const { page, api } = await open(bench, context, 'gatepost')
    const name = `phone${width}`
    const id = await make(api, name, { ...NEEDS_CUSTOMER, title: long, take: undefined })
    const secret = await secretOf(api, id)
    const to = `${bench.address}/api/v1/events/gatepost.${id}`
    await github(to, secret, `order.${'y'.repeat(150)}`, order(`P-${width}`), 'z'.repeat(200))
    await github(to, secret, 'order.returned', { ...order('88187', {}), text: 'w'.repeat(300) })
    await secretOf(api, id)
    await page.goto(`${bench.address}/areas/gatepost/starts/systems?open=${id}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Auslöser' })).toBeVisible()
    await expect(row(page, id)).toContainText('Empfängt')
    await expect(page.locator('[data-arrival]')).toHaveCount(2)
    await fits(page)
    await expectAccessible(page)
    await page.locator('[data-arrival]').first().getByRole('link').first().click()
    await expect(message(page)).toContainText('← id fehlt')
    await message(page).locator('summary').click()
    await fits(page)
    await expectAccessible(page)
    for (const wide of [1440, 1280, 1024, 768, 640, width]) {
      await page.setViewportSize({ width: wide, height: 760 })
      await fits(page)
    }
    await main(page).getByRole('button', { name: 'Erneuern' }).click()
    await expect(dialog(page)).toBeVisible()
    await settled(page)
    await fits(page)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await main(page).getByRole('button', { name: 'Beispiel senden' }).click()
    await expect(dialog(page)).toBeVisible()
    await settled(page)
    await fits(page)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await main(page).getByRole('link', { name: 'Neue Adresse' }).click()
    await main(page).getByRole('combobox', { name: 'Was startet' }).selectOption({ index: 1 })
    for (const way of ['hmac', 'basic', 'salesforce']) {
      await main(page).getByRole('combobox', { name: 'Wie es unterschreibt' }).selectOption({ value: way })
      await fits(page)
    }
    await expectAccessible(page)
    await context.close()
  })
}
