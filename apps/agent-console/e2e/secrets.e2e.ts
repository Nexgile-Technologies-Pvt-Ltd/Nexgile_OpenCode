/** The page "Secrets" (TOL-1, #2150): secrets with a name, an owner and a day, which several places share and which are renewed once for all of them. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const list = (page: Page) => main(page).getByRole('table', { name: 'Secrets', exact: true })
const row = (page: Page, name: string) => list(page).getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
const heading = (page: Page, name: string, level = 1) => page.getByRole('heading', { level, name, exact: true })
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`
const SHARED = /^It signs in with this secret of the area: /

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'], path = 'secrets' }: { name?: string; roles?: string[]; path?: string } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  /** Without the page, as another window would. */
  const api = async (method: string, of: string, data?: object): Promise<{ status: number; body: any }> => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
    return { status: answer.status(), body: await answer.json().catch(() => null) }
  }
  const must = async (method: string, of: string, data?: object): Promise<any> => {
    const { status, body } = await api(method, of, data)
    expect(status, `${of}: ${JSON.stringify(body)}`).toBeLessThan(300)
    return body
  }
  return {
    page, id, api, must,
    go: (to: string) => page.goto(`${bench.address}/areas/${area}/${to}`),
    secret: (title: string, value?: string, more: object = {}) => must('POST', 'secrets', { title, place: 'stored', ...(value !== undefined && { value }), ...more, reason: 'For the test' }),
    ledgerly: async (connection: string, secret: { secret?: object | null; named?: object }) =>
      must('PUT', `connections/${connection}`, { kind: 'http', settings: { url: (await bench.tell('systems')).ledgerly.url, sign_in: { header: 'X-Api-Key' }, test_path: '/customers' }, test: false, ...secret, replaces: null, reason: 'For the test' }),
  }
}

/** Presses a button that asks for a reason, gives it, and presses the one that does it. */
async function confirm(page: Page, press: Locator, now: string | RegExp, reason: string | null = 'For the test', more?: (box: Locator) => Promise<unknown>): Promise<void> {
  await settled(page)
  await press.click()
  await expect(dialog(page)).toBeVisible()
  await more?.(dialog(page))
  if (reason !== null) await dialog(page).getByLabel(REASON).fill(reason)
  await settled(page)
  await dialog(page).getByRole('button', { name: now }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
}
/** What the page of a place says of the secret of the area that it uses. */
const shown = (within: Locator, name: string) => within.getByText(SHARED).getByRole('link', { name, exact: true })
const move = (page: Page, within: Locator, name: string): Promise<void> =>
  confirm(page, within.getByRole('button', { name: /^Make a named secret out of it/ }), 'Make the secret', 'Others will use it too', (box) => box.getByLabel('Name', { exact: true }).fill(name))
const take = (page: Page, within: Locator, title: string, button = /^Use a secret of the area/): Promise<void> =>
  confirm(page, within.getByRole('button', { name: button }), 'Use this one', 'It shares one', (box) => box.getByLabel('Secret of the area').selectOption({ label: title }))

/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    // 640: as a window of 1280 at a zoom of 200 %
    for (const width of [1440, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      if (width === 1440 || width === 320) await expectAccessible(page)
    }
  }
  await page.setViewportSize(before)
}

test('an administrator makes a secret with the keyboard alone, changes what stands about it, and deletes it: its value is nowhere to be read', async ({ context, bench }) => {
  const VALUE = 'made-up-supplier-key-0001'
  const { page, must } = await open(bench, context, 'latchkey', { path: 'overview' })
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Secrets' }).press('Enter')
  await expect(heading(page, 'Secrets')).toBeFocused()
  await expect(main(page)).toContainText('The area has no secret with a name yet.')
  await expect(main(page).getByRole('search')).toHaveCount(0)
  await expectAccessible(page)

  await settled(page)
  await main(page).getByRole('button', { name: '+ New secret' }).press('Enter')
  const box = dialog(page)
  await expect(box.getByRole('heading')).toHaveText('A new secret')
  await expectAccessible(page)
  // nothing is written yet, and the keyboard stands where something is missing
  await settled(page)
  await box.getByRole('button', { name: 'Make the secret' }).press('Enter')
  await expect(box.getByLabel('Name', { exact: true })).toBeFocused()
  await expect(box).toContainText('Give it a name.')
  // a name of which no short name can be made
  await box.getByLabel('Name', { exact: true }).fill('مفتاح')
  await box.getByLabel(REASON).fill('The supplier has given it')
  await box.getByRole('button', { name: 'Make the secret' }).press('Enter')
  await expect(box).toContainText('The name has no letter from a to z and no digit, so write a short name.')
  await box.getByLabel('Name', { exact: true }).fill('Schlüssel des Lieferanten <b>🔑</b>')
  await expect(box.getByLabel('Short name')).toHaveValue('schlussel-des-lieferanten-b-b')
  await box.getByLabel('Short name').fill('supplier-key')
  await box.getByLabel('What it is for').fill('Orders at the supplier')
  await box.getByLabel('Looked after by').selectOption('Administrator')
  await box.getByLabel('Renew it by').fill('2020-01-01')
  await box.getByLabel('The value').fill(VALUE)
  await box.getByRole('button', { name: 'Make the secret' }).press('Enter')
  await expect(box).toContainText('This day is over. Take a later one.')
  await box.getByLabel('Renew it by').fill('2099-12-31')
  await box.getByRole('button', { name: 'Make the secret' }).press('Enter')
  await expect(box).toHaveCount(0)
  await hears(page, 'The secret is there.')
  await expect(page).toHaveURL(/\/areas\/latchkey\/secrets\/supplier-key$/)
  const title = 'Schlüssel des Lieferanten <b>🔑</b>'
  await expect(row(page, title)).toContainText('Orders at the supplier')
  await expect(row(page, title)).toContainText('nobody')
  await expect(region(page, `About “${title}”`)).toContainText('Administrator')
  await expect(region(page, `History of “${title}”`)).toContainText('Reason: The supplier has given it')
  await expectAccessible(page)

  await confirm(page, region(page, `About “${title}”`).getByRole('button', { name: 'Change' }), /^Save/, 'A better word', async (one) => {
    await expect(one.getByLabel('Name', { exact: true })).toHaveValue(title)
    await expectAccessible(page)
    await one.getByLabel('Name', { exact: true }).fill('Supplier key')
  })
  await expect(row(page, 'Supplier key')).toBeVisible()
  await expect(region(page, 'History of “Supplier key”')).toContainText('changed what stands about it')

  // no page and no answer has the value
  for (const text of [await page.content(), JSON.stringify(await must('GET', 'secrets')), JSON.stringify(await must('GET', 'secrets/supplier-key')), JSON.stringify(await must('GET', 'secrets/supplier-key/history')), JSON.stringify(await must('GET', 'settings'))]) expect(text).not.toContain(VALUE)

  await confirm(page, region(page, 'About “Supplier key”').getByRole('button', { name: 'Delete' }), 'Delete', 'The contract is over')
  await hears(page, 'It is deleted.')
  await expect(page).toHaveURL(/\/areas\/latchkey\/secrets$/)
  await expect(main(page)).toContainText('The area has no secret with a name yet.')
})

test('the own secret of a connection becomes one that a second connection shares, a wrong new value is refused by name, and the right one holds for both', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const { ledgerly: { key } } = await bench.tell('systems')
  const { page, api, must, go, ledgerly } = await open(bench, context, 'doorkey')
  const [first, second] = [unique('shop'), unique('returns')]
  await ledgerly(first, { secret: { key } })
  await ledgerly(second, { secret: { key } })
  const title = unique('Shop key')
  const name = title.toLowerCase().replace(' ', '-')

  await go(`connections/all/${first}`)
  await move(page, main(page), title)
  await expect(shown(main(page), name)).toBeVisible()
  await expectAccessible(page)
  await go(`connections/all/${second}`)
  await take(page, main(page), title)
  await shown(main(page), name).click()
  await expect(page).toHaveURL(new RegExp(`/secrets/${name}$`))

  const renews = region(page, `Renew “${title}”`)
  const places = renews.getByRole('table', { name: 'Used by' })
  await expect(places.getByRole('link')).toHaveText([`Connection “${second}”`, `Connection “${first}”`].sort())
  await expect(row(page, title)).toContainText('2 connections')
  // whoever needs it stands there, so it cannot be deleted
  await expect(region(page, `About “${title}”`).getByRole('button', { name: 'Delete' })).toBeDisabled()
  expect((await api('DELETE', `secrets/${name}`, { replaces: (await must('GET', `secrets/${name}`)).change, reason: 'All the same' })).status).toBe(409)

  await renews.getByLabel('The new value').fill('made-up-wrong-key')
  await settled(page)
  await renews.getByRole('button', { name: 'Test the new value' }).click()
  await expect(places.getByRole('row', { name: new RegExp(first) })).toContainText('refused', { timeout: 30_000 })
  await expect(places.getByRole('row', { name: new RegExp(second) })).toContainText('refused')
  await hears(page, '2 places do not take it.')
  await expect(renews).toContainText('The old value stays until every place has taken the new one.')
  await expectAccessible(page)
  // nothing has changed for them
  expect((await must('POST', `connections/${first}/test`, {})).ok).toBe(true)

  await settled(page)
  await renews.getByRole('button', { name: 'Type another one' }).click()
  await renews.getByLabel('The new value').fill('made-up-ledgerly-read-only-key')
  await settled(page)
  await renews.getByRole('button', { name: 'Test the new value' }).click()
  await expect(places.getByRole('row', { name: new RegExp(first) })).toContainText('works', { timeout: 30_000 })
  await confirm(page, renews.getByRole('button', { name: 'Take the new one' }), 'Take the new one', null, async (box) => {
    await expect(box).toContainText('Where the new one is refused, the old one is still tried for 24 hours.')
    await expectAccessible(page)
  })
  await hears(page, 'The new value holds now, for every place.')
  for (const connection of [first, second]) expect((await must('POST', `connections/${connection}/test`, {})).ok).toBe(true)
  await expect(region(page, `History of “${title}”`)).toContainText('renewed')
  await settled(page)
  await renews.getByRole('button', { name: 'End the old one now' }).click()
  await hears(page, 'The old value has ended.')

  // one of them gets its own again, and then nobody else is touched
  await go(`connections/all/${second}`)
  await main(page).getByRole('button', { name: /^Give it its own/ }).click()
  await main(page).getByLabel(/never shown again$/).fill(key)
  await confirm(page, main(page).getByRole('button', { name: 'Save', exact: true }), /^Save/)
  await expect(main(page).getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()
  await expect.poll(async () => (await must('GET', `secrets/${name}`)).uses.length).toBe(1)
})

/** Its own one gets a name, it chooses another one that others use, and it asks for its own again: the page of the secret names the place each time. */
async function movesAndTakes(page: Page, { must, secret }: Opened, { within, place, value, called }: { within: Locator; place: string; value: string; called: string }): Promise<{ moved: string }> {
  const [moved, other] = [unique('Moved'), unique('Other')]
  const uses = async (title: string): Promise<string[]> => (await must('GET', `secrets/${title.toLowerCase()}`)).uses.map((use: { id: string }) => use.id)
  await secret(other, value)
  await move(page, within, moved)
  await expect(shown(within, moved.toLowerCase())).toBeVisible()
  expect(await uses(moved)).toEqual([place])
  await take(page, within, other, /^Use another one/)
  await expect(shown(within, other.toLowerCase())).toBeVisible()
  expect([await uses(moved), await uses(other)]).toEqual([[], [place]])
  await expectAccessible(page)
  // the page of the secret leads back to where it is used
  await shown(within, other.toLowerCase()).click()
  await region(page, `Renew “${other}”`).getByRole('link', { name: called }).click()
  await expect(shown(within, other.toLowerCase())).toBeVisible()
  return { moved }
}
type Opened = Awaited<ReturnType<typeof open>>

test('a connection to models uses a secret of the area, moves its own there, and gets its own again', async ({ context, bench }) => {
  const opened = await open(bench, context, 'keybox', { path: 'models' })
  const { page, must } = opened
  const { address, key } = await bench.tell('cloud')
  const name = unique('azure')
  await must('PUT', `models/connections/${name}`, { value: { kind: 'azure-openai', address, key: 'stored' }, keys: { key }, replaces: null, reason: 'For the test' })
  await page.reload()
  const card = main(page).getByRole('region', { name })
  const { moved } = await movesAndTakes(page, opened, { within: card, place: `modelConnections.${name}#key`, value: key, called: `Models “${name}”` })

  await settled(page)
  await card.getByRole('button', { name: /^Give it its own/ }).click()
  await card.getByRole('textbox', { name: /^Key/ }).fill(key)
  await confirm(page, card.getByRole('button', { name: 'Save', exact: true }), /^Save/)
  await expect(card.getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()

  // a new one chooses it at once, and nobody types it
  const next = unique('second')
  await main(page).getByRole('button', { name: '+ Add a provider' }).click()
  await dialog(page).getByLabel('Name', { exact: true }).fill(next)
  await dialog(page).getByLabel('Address', { exact: true }).fill(address)
  await dialog(page).getByRole('radio', { name: 'Key', exact: true }).check()
  await dialog(page).getByLabel('Its secret').selectOption({ label: `Secret of the area: ${moved}` })
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('A second one')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await must('GET', `secrets/${moved.toLowerCase()}`)).uses.map((use: { id: string }) => use.id)).toEqual([`modelConnections.${next}#key`])
})

test('an MCP server uses a secret of the area, moves its own there, and gets its own again', async ({ context, bench }) => {
  const opened = await open(bench, context, 'keybox')
  const { page, must, go } = opened
  const name = unique('ledger')
  const url = (await bench.tell('mcpServers')).ledger
  await must('PUT', `connections/${name}`, { kind: 'mcp', settings: { url, sign_in: 'bearer' }, secret: { token: 'made-up-key' }, test: false, replaces: null, reason: 'For the test' })
  await go(`connections/${name}`)
  const card = region(page, 'How it signs in')
  await movesAndTakes(page, opened, { within: card, place: `connections.${name}`, value: 'made-up-key', called: `MCP server “${name}”` })
  await settled(page)
  await card.getByRole('button', { name: /^Give it its own/ }).click()
  await expect(card.getByLabel('Its secret')).toHaveValue('')
  await card.locator('input[type="password"]').fill('made-up-key')
  await settled(page)
  await card.getByRole('button', { name: 'Look at it' }).click()
  await expect(region(page, 'Tools').or(main(page).getByRole('region', { name: /^Tools: / }))).toContainText('found')
  await main(page).getByLabel(REASON).fill('It gets its own')
  await main(page).getByRole('button', { name: /^Save/ }).click()
  await expect(card.getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()
})

test('an address for events uses a secret of the area, moves its own there, and gets its own again', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'keybox', triggers: '- { id: desk, kind: manual }' })
  const opened = await open(bench, context, 'keybox')
  const { page, must, go } = opened
  const name = crypto.randomUUID().slice(0, 8)
  await must('PUT', `settings/eventAddresses.orders_returns__${name}`, { value: { title: `Orders ${name}`, sign: { form: 'github' }, take: ['order.returned'], input: { order: { from: 'body.id' }, note: { from: 'body.customer.id' } } }, replaces: null, reason: 'For a test' })
  const { secret } = await must('POST', `event-addresses/orders.returns._${name}/secret`, {})
  await go(`starts/systems?open=orders.returns._${name}`)
  await movesAndTakes(page, opened, { within: main(page), place: `eventAddresses.orders_returns__${name}`, value: secret, called: `Address for events “Orders ${name}”` })
  await settled(page)
  await main(page).getByRole('button', { name: /^Give it its own/ }).click()
  await expect(main(page)).toContainText('It gets a secret of its own then, and refuses each event until it has one.')
  await confirm(page, main(page).getByRole('button', { name: 'Keep', exact: true }), 'Keep it', 'It gets its own')
  await expect(main(page).getByRole('button', { name: /^Use a secret of the area/ })).toBeVisible()
  await expectAccessible(page)
  expect((await must('GET', `secrets`)).secrets.flatMap((one: { uses: Array<{ id: string }> }) => one.uses.map(({ id }) => id))).not.toContain(`eventAddresses.orders_returns__${name}`)
})

test('a memory service uses a secret of the area, moves its own there, and gets its own again', async ({ context, bench }) => {
  test.setTimeout(120_000)
  const opened = await open(bench, context, 'keybox', { path: 'memory/where?service=mem0' })
  const { page, secret } = opened
  const { address } = await bench.tell('memoryService', { fault: 'none' })
  const title = unique('Of memory')
  await secret(title, 'm0-first')
  await page.reload()
  // it begins with a secret of the area, and nobody types a key
  await confirm(page, main(page).getByRole('button', { name: 'Connect: Mem0' }), 'Try it and connect', 'We have a contract', async (box) => {
    await box.getByLabel('Address').fill(address)
    await box.getByLabel('Its secret').selectOption({ label: `Secret of the area: ${title}` })
    await expect(box.getByLabel('Key', { exact: true })).toHaveCount(0)
    await box.getByRole('checkbox', { name: /^I agree that what agents remember/ }).check()
  })
  const card = region(page, 'How it is now')
  await expect(card).toContainText('This database keeps a copy of everything.', { timeout: 30_000 })
  await expect(shown(card, title.toLowerCase().replace(' ', '-'))).toBeVisible()
  const givesOwn = (): Promise<void> => confirm(page, card.getByRole('button', { name: 'Give it its own' }), 'Try it and save', 'It gets its own', (box) => box.getByLabel(/^Key/).fill('m0-first'))
  await givesOwn()
  await movesAndTakes(page, opened, { within: card, place: 'memoryServices.mem0', value: 'm0-again', called: 'Memory service “Mem0”' })
  await givesOwn()
  await expect(card.getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()
})

test('a channel uses a secret of the area, moves its own there, and gets its own again', async ({ context, bench }) => {
  const bot = await bench.tell('teamsBot', { area: 'keybox' })
  const opened = await open(bench, context, 'keybox', { path: 'channels' })
  const { page, must, go } = opened
  await must('PUT', 'channels/teams', { settings: { appId: bot.appId, tenant: bot.tenant, name: 'Finance agents', agents: ['helpdesk.refunds'] }, secrets: { secret: bot.secret }, replaces: null, reason: 'We work in Teams' })
  await go('channels?open=teams')
  const card = region(page, 'Microsoft Teams')
  await movesAndTakes(page, opened, { within: card, place: 'channels.teams#secret', value: bot.secret, called: 'Channel “Microsoft Teams”' })
  await settled(page)
  await card.getByRole('button', { name: /^Give it its own/ }).click()
  await card.locator('input[type="password"]').fill(bot.secret)
  await confirm(page, card.getByRole('button', { name: 'Save', exact: true }), /^Save/)
  await expect(card.getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()
})
