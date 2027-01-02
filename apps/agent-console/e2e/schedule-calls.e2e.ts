/** Schedules that call a web address by themselves (STP-6, #2174) in the Console with the real Runtime: made without a package, called at once, called by the clock, paused, and what is said when something does not fit. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, id: string) => page.locator(`[data-schedule="${id}"]`)
const form = (page: Page, name: string | RegExp = 'Call an address') => main(page).getByRole('region', { name })
const calls = (page: Page) => main(page).getByRole('region', { name: 'Last calls' })
const press = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const next = (page: Page) => main(page).getByRole('list', { name: 'Next five times' }).getByRole('listitem')

interface Stock {
  url: string
  secret: string
  asked: Array<{ method: string; path: string; headers: Record<string, string>; body: string }>
}

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = '' } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/starts/clock${path}`)
  return {
    page,
    stock: (next?: object[]): Promise<Stock> => bench.tell('stock', { area, ...(next && { next }) }),
    async api(method: string, of: string, data?: object): Promise<{ status: number; body: any }> {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
type Api = Awaited<ReturnType<typeof open>>['api']
/** One of the area, as another window would make it. */
async function make(api: Api, name: string, call: object = {}, more: object = {}): Promise<string> {
  const value = { title: 'Send the turnover of the day', at: ['30 6 * * 1-5'], timeZone: 'Europe/Berlin', call: { connection: 'stock', method: 'POST', path: '/v2/reports/day', ...call }, ...more }
  const answer = await api('PUT', `schedules/calls/call__${name}`, { value, replaces: null, reason: 'For a test' })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return `call._${name}`
}
async function keep(page: Page, reason = 'The warehouse needs it'): Promise<void> {
  await press(page, 'Keep').click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('a new call: from a whole address to the first call at once, kept, called by the clock, and its history', async ({ context, bench }) => {
  // the clock looks every half a minute whether somebody has changed a time
  test.setTimeout(120_000)
  const { page, stock } = await open(bench, context, 'telegraph')
  const { url } = await stock([{ status: 202, body: '{"id":"r-771","rows":12}', headers: { 'content-type': 'application/json' }, afterMs: 60 }])
  // no package is active here, and a call needs none
  await main(page).getByRole('link', { name: 'New schedule' }).click()
  await main(page).getByRole('radio', { name: 'Call an address' }).check()
  await expect(page).toHaveURL(/new=call$/)
  const its = form(page)
  await its.getByLabel('Title').fill('Send the turnover of the day')
  await its.getByLabel('Path').fill(`${url}/v2/reports/day?of=today`)
  await expect(its.getByRole('combobox', { name: 'Connection' })).toHaveValue('stock')
  await expect(its.getByLabel('Path')).toHaveValue('/v2/reports/day?of=today')
  await expect(its).toContainText(`It calls ${url}/v2/reports/day?of=today`)
  await its.getByLabel('Path').fill('/v2/reports/day')
  await its.getByLabel('Body').fill('{ "day": "",\n  "month": "{{month_start}}" }')
  await its.getByLabel('Body').evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(10, 10))
  await its.getByRole('button', { name: 'Put into the body' }).click()
  await expect(its.getByLabel('Body')).toHaveValue('{ "day": "{{day_before}}",\n  "month": "{{month_start}}" }')
  await expect(its.getByLabel('Body')).toBeFocused()
  await its.getByRole('combobox', { name: 'Every', exact: true }).selectOption('working day (Mo to Fr)')
  await its.locator('input[type="time"]').fill('06:30')
  await its.getByLabel('Largest status of a good answer').fill('204')
  await expect(next(page)).toHaveCount(5)
  await expect(calls(page)).toHaveCount(0)
  await expectAccessible(page)

  await press(page, 'Call now').click()
  await expect(dialog(page)).toContainText(`POST ${url}/v2/reports/day`)
  await expect(dialog(page)).toContainText(/"day": "20\d\d-\d\d-\d\d",\s+"month": "20\d\d-\d\d-01"/)
  await expect(dialog(page)).toContainText('It is a real call, and can change something in the other system.')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Call now' }).click()
  await hears(page, 'Called. What came back stands under “Last calls”.')
  await expect(calls(page).getByRole('row')).toHaveCount(2)
  await expect(calls(page)).toContainText('202 as expected')
  await expect(calls(page)).toContainText('{"id":"r-771","rows":12}')
  const { asked, secret } = await stock()
  expect(asked).toMatchObject([{ method: 'POST', path: '/v2/reports/day', headers: { 'x-api-key': secret } }])

  // it stands in the list from now on, and the call that was made before belongs to it
  await keep(page)
  await hears(page, 'The schedule is made. It starts at its next time.')
  await expect(page).toHaveURL(/open=call\._[a-z0-9]{8}$/)
  const id = new URL(page.url()).searchParams.get('open')!
  await expect(row(page, id)).toContainText('Send the turnover of the dayPOST /v2/reports/day · stock')
  await expect(row(page, id)).toContainText('Every working day at 06:30')
  await stock([{ status: 503, body: 'Service Unavailable' }])
  await bench.tell('due', { area: 'telegraph', schedule: id })
  await expect(calls(page).getByRole('row')).toHaveCount(3, { timeout: 45_000 })
  await expect(calls(page)).toContainText('503 not as expected')
  await expect(calls(page)).toContainText('Service Unavailable')
  // nobody knows whether the service did it, and its run says whose it is
  await expect(calls(page)).toContainText('That leaves open whether it happened.')
  await expectAccessible(page)
  await calls(page).getByRole('link', { name: /^Run of/ }).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`^Send the turnover of the day · ${id.slice(-8)} 20`))
  await expect(main(page)).not.toContainText('call._')
  await expect(main(page)).toContainText('The clock started “Call an address”.')
  await main(page).getByRole('link', { name: 'its schedule' }).click()
  await expect(calls(page).getByRole('row')).toHaveCount(3)
})

test('the form says at its place what does not fit, and the Runtime what it alone knows', async ({ context, bench }) => {
  const { page, stock } = await open(bench, context, 'semaphore', { path: '?new=call' })
  const its = form(page)
  // nothing is chosen yet
  await press(page, 'Call now').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(its.getByRole('combobox', { name: 'Connection' })).toBeFocused()
  await expect(its).toContainText('Choose a connection.')
  await its.getByRole('combobox', { name: 'Connection' }).selectOption('stock')
  await expect(its).not.toContainText('Choose a connection.')
  for (const [path, words] of [
    ['https://other.example.com/x', 'This is a whole address, and it does not begin like that of a connection.'],
    ['v2/reports', 'The path begins with “/”.'],
    ['/v2/{{yesterday}}', 'A name between double braces is no value of the time.'],
    ['/../secrets', 'This path leads out of the address of the connection.'],
  ] as const) {
    await its.getByLabel('Path').fill(path)
    // what only the Runtime knows is on its way
    await settled(page)
    await expect(async () => {
      await press(page, 'Call now').click()
      if (await dialog(page).isVisible()) await page.keyboard.press('Escape')
      await expect(its).toContainText(words, { timeout: 500 })
    }).toPass()
    await expect(its.getByLabel('Path')).toBeFocused()
    await expectAccessible(page)
  }
  await its.getByLabel('Path').fill('/v2/reports')
  await its.getByText('Headers, words in the answer, the same call twice').click()
  await its.getByRole('button', { name: 'Another header' }).click()
  await expect(its.getByLabel('Name of header 1')).toBeFocused()
  await page.keyboard.type('X-Api-Key')
  await its.getByLabel('Value of header 1').fill('mine')
  await expect(async () => {
    await press(page, 'Call now').click()
    if (await dialog(page).isVisible()) await page.keyboard.press('Escape')
    await expect(its).toContainText('This header is part of the sign-in, which belongs to the connection.', { timeout: 500 })
  }).toPass()
  await its.getByRole('button', { name: 'Take out header 1' }).click()
  await expect(its.getByRole('button', { name: 'Another header' })).toBeFocused()
  // whoever wants new tries of a call that changes something reads when there will be none
  await its.getByText('Holidays, breaks and new tries').click()
  const none = its.getByText('a new try only begins when the call surely has not happened')
  await expect(none).toHaveCount(0)
  await its.getByLabel('How often').selectOption({ label: '3 times' })
  await expect(none).toBeVisible()
  await its.getByRole('switch', { name: 'The service can get the same call twice' }).click()
  await expect(none).toHaveCount(0)
  await its.getByRole('switch', { name: 'The service can get the same call twice' }).click()
  await its.getByLabel('How often').selectOption({ label: 'Never' })
  await its.getByLabel('At most, in seconds').fill('301')
  await its.getByLabel('Smallest status of a good answer').fill('300')
  await main(page).getByRole('switch', { name: 'when it took longer than' }).click()
  await main(page).getByLabel('Longer than so many seconds').fill('0')
  await press(page, 'Keep').click()
  for (const words of ['Write a number of seconds from 1 to 300.', 'Write two numbers from 200 to 599, the smaller one first.']) await expect(main(page)).toContainText(words)
  await expect(dialog(page)).toHaveCount(0)
  await its.getByLabel('At most, in seconds').fill('1')
  await its.getByLabel('Smallest status of a good answer').fill('200')
  await main(page).getByRole('switch', { name: 'when it took longer than' }).click()
  // the fields of the times need more room than their text, and the press that leaves the text counts all the same
  await its.getByText('As text, for experts').click()
  await its.getByLabel('Title').fill('Nobody keeps this')
  await its.getByLabel('Lines of five fields').fill('18 * * * *')
  await press(page, 'Keep').click()
  await expect(dialog(page)).toContainText('18 minutes past')
  await page.keyboard.press('Escape')
  await expect(its.getByLabel('minutes past the hour')).toHaveValue('18')
  // its times never come, and still it can go out now
  await its.getByLabel('Lines of five fields').fill('0 0 31 2 *')
  await expect(main(page)).toContainText('No day has this time.')
  expect((await stock()).asked).toEqual([])

  // three answers that are none: another address, too late, and one with a key in it that is no answer at all
  const goes = async (): Promise<void> => {
    await press(page, 'Call now').click()
    await settled(page)
    await dialog(page).getByRole('button', { name: 'Call now' }).click()
    await expect(dialog(page)).toHaveCount(0)
  }
  await stock([{ status: 302, headers: { location: 'http://127.0.0.1:1/other' } }, { status: 200, body: 'late', afterMs: 1500 }, { status: 500, body: `<script>alert(1)</script> مراجعة 🗓️ made-up-stock-9f2kd83jx7 ${'x'.repeat(3000)}` }])
  await goes()
  await expect(calls(page)).toContainText('It leads to another address, and that is not followed')
  await goes()
  await expect(calls(page)).toContainText('No answer in time')
  await goes()
  await expect(calls(page).getByRole('row')).toHaveCount(4)
  await expect(calls(page)).toContainText('<script>alert(1)</script> مراجعة 🗓️ •••')
  await expect(calls(page)).not.toContainText('9f2kd83jx7')
  await fits(page)
  await expectAccessible(page)
})

test('the next five times go on while the page stays open', async ({ context, bench }) => {
  const { page, api } = await open(bench, context, 'semaphore')
  const id = await make(api, 'openlong')
  const soon = new Date(Date.now() + 8000).toISOString()
  let asked = 0
  // the first answer says that one of them is a few seconds away
  await page.route('**/schedules/look', async (route) => {
    const answer = await route.fetch()
    if (asked++ > 0) return await route.fulfill({ response: answer })
    const { next: [, ...others], ...more } = await answer.json()
    await route.fulfill({ response: answer, json: { ...more, next: [{ at: soon, leftOut: null }, ...others] } })
  })
  await page.goto(`${bench.address}/areas/semaphore/starts/clock?open=${id}`)
  const first = next(page).first().locator('time')
  await expect(first).toHaveAttribute('datetime', soon)
  await expect(first).not.toHaveAttribute('datetime', soon, { timeout: 20_000 })
  await expect(next(page)).toHaveCount(5)
  expect(asked).toBe(2)
})

test('an operator pauses it, lets it go on and calls it once more, an auditor only reads, and neither sees more than their role may', async ({ context, bench, browser }) => {
  const { api } = await open(bench, context, 'switchroom')
  const id = await make(api, 'k3f9a2xy', { body: '{"day":"{{day}}"}', sameTwice: {} })
  const theirs = await browser.newContext()
  const { page, stock } = await open(bench, theirs, 'switchroom', { roles: ['operator'], name: 'Olga', path: `?open=${id}` })
  await expect(form(page, 'Send the turnover of the day')).toContainText('An administrator changes this.')
  await expect(form(page, 'Send the turnover of the day')).toContainText('/v2/reports/day')
  await expect(main(page).getByRole('link', { name: 'New schedule' })).toHaveCount(0)
  await expect(press(page, 'Keep')).toHaveCount(0)
  await expect(calls(page)).toContainText('Nothing was called yet. The first call stands here as soon as it has gone out.')
  await calls(page).getByRole('button', { name: 'Pause' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Pause' }).click()
  await expect(row(page, id)).toContainText('Paused')
  await calls(page).getByRole('button', { name: 'Go on' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Go on' }).click()
  await expect(row(page, id)).toContainText('On')
  await stock([{ status: 200, body: '{"rows":3}' }])
  await calls(page).getByRole('button', { name: 'Call now' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Call now' }).click()
  await expect(calls(page)).toContainText('called by Olga')
  await expect(calls(page)).toContainText('{"rows":3}')
  await expectAccessible(page)
  const third = await browser.newContext()
  const { page: auditor } = await open(bench, third, 'switchroom', { roles: ['auditor'], name: 'Rita', path: `?open=${id}` })
  await expect(calls(auditor)).toContainText('200 as expected')
  await expect(calls(auditor)).toContainText('What the services answered is shown only to operators and administrators.')
  await expect(calls(auditor)).not.toContainText('rows')
  await expect(main(auditor).getByRole('button', { name: /Pause|Call now|Keep/ })).toHaveCount(0)
  await expectAccessible(auditor)
  await Promise.all([theirs.close(), third.close()])
})

test('when its connection goes away it says so and calls nothing, and goes on when there is one again', async ({ context, bench }) => {
  // the clock looks every half a minute whether somebody has changed a time
  test.setTimeout(120_000)
  const { page, api, stock } = await open(bench, context, 'intercom', { path: '?new=call' })
  const { url, secret } = await stock()
  // one of the settings file is there, and the one of this test comes and goes
  const connect = async (replaces: number | null): Promise<void> => {
    const answer = await api('PUT', 'connections/stock', { kind: 'http', settings: { url, sign_in: { header: 'X-Api-Key' } }, secret: { key: secret }, test: false, replaces, reason: 'For a test' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  }
  const last = async (): Promise<number> => (await api('GET', 'settings/changes?limit=200')).body.changes.filter((one: any) => one.name === 'connections.stock')[0].number
  await connect(null)
  const id = await make(api, 'k3f9a2xy', { body: undefined })
  // who takes the connection away sees first what calls over it
  await page.goto(`${bench.address}/areas/intercom/connections`)
  await expect(main(page).getByRole('row', { name: /^stock/ })).toContainText('Send the turnover of the day')
  await page.goto(`${bench.address}/areas/intercom/connections/all/stock`)
  await expect(main(page)).toContainText('Schedules that call it')
  await expect(main(page).getByRole('link', { name: 'Send the turnover of the day' })).toHaveAttribute('href', new RegExp(`open=${id.replace('.', '\\.')}$`))
  await expectAccessible(page)
  await press(page, 'Remove').click()
  await expect(dialog(page)).toContainText('The schedule Send the turnover of the day calls an address over it. Without it, nothing is called at its times.')
  await dialog(page).getByLabel(REASON).fill('The warehouse has a new one')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Remove it now' }).click()
  // it is asked once more, because something stops with it
  await dialog(page).getByRole('checkbox').check()
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Remove it now' }).click()
  await expect(dialog(page)).toHaveCount(0)

  await page.goto(`${bench.address}/areas/intercom/starts/clock?open=${id}`)
  await expect(row(page, id)).toContainText('Its connection is missing')
  await expect(form(page, 'Send the turnover of the day')).toContainText('The area has no connection “stock” any more, so nothing is called. It goes on by itself when there is one with this name again, or choose another one.')
  await expectAccessible(page)
  await press(page, 'Call now').first().click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await stock()).asked).toEqual([])
  await connect(await last())
  // the clock hears of it within half a minute, and the page asks again after that
  await expect(row(page, id)).toContainText('On', { timeout: 45_000 })
  await expect(form(page, 'Send the turnover of the day')).not.toContainText('any more')
  await stock([{ status: 200, body: 'back again' }])
  await bench.tell('due', { area: 'intercom', schedule: id })
  await expect(calls(page)).toContainText('back again', { timeout: 45_000 })
})

test('where two people have to agree, the second one sees what will be called before they say yes', async ({ context, bench, browser }) => {
  const { page, stock } = await open(bench, context, 'pigeonry', { path: '?new=call' })
  const its = form(page)
  await its.getByLabel('Title').fill('Send the turnover')
  await its.getByRole('combobox', { name: 'Connection' }).selectOption('stock')
  await its.getByLabel('Path').fill('/v2/reports/day')
  await its.getByLabel('Body').fill('{"day":"{{day_before}}"}')
  await keep(page)
  await expect(main(page)).toContainText('It holds as soon as a second administrator agrees.')
  const second = await browser.newContext()
  const { page: other } = await open(bench, second, 'pigeonry', { name: 'Berta' })
  await other.goto(`${bench.address}/areas/pigeonry/changes`)
  await expect(main(other)).toContainText('POST /v2/reports/day · stock')
  await expectAccessible(other)
  expect((await stock()).asked).toEqual([])
  await second.close()
})

test('a thousand calls of the settings file and a year of answers are there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  const { page, api, stock } = await open(bench, context, 'ticker')
  await expect(main(page)).toContainText('Counter number 1')
  const id = await make(api, 'manycall', { method: 'GET', body: undefined })
  await stock([{ status: 200, body: 'the first' }])
  await page.goto(`${bench.address}/areas/ticker/starts/clock?search=turnover&open=${id}`)
  await press(page, 'Call now').first().click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Call now' }).click()
  await expect(calls(page)).toContainText('the first')
  await bench.tell('pastCalls', { area: 'ticker', schedule: id, count: 1000 })
  const times: number[] = []
  for (let i = 0; i < 21; i++) {
    const from = Date.now()
    await page.reload()
    await expect(calls(page).getByRole('row')).toHaveCount(11)
    await expect(row(page, id)).toBeVisible()
    times.push(Date.now() - from)
  }
  console.log('page with 1,001 schedules and 1,001 calls', times.toSorted((a, b) => a - b).join(' '))
  expect(times.toSorted((a, b) => a - b)[19]!).toBeLessThan(1000)
  await calls(page).getByRole('button', { name: 'Older ones' }).click()
  await expect(calls(page)).toContainText('503 not as expected')
  await expectAccessible(page)
})

test('on a telephone and in German nothing sticks out, and the keyboard alone is enough', async ({ context, bench }) => {
  const { page, api, stock } = await open(bench, context, 'heliograph')
  const title = `<b>Umsatz</b> مراجعة 🗓️ ${'Donaudampfschifffahrt'.repeat(6)}`
  const id = await make(api, 'hhhhhhhh', { body: '{"day":"{{day_before}}"}', headers: { 'X-Kind': 'day' }, tell: { failed: 1, slowerThan: 2 } }, { title, whileRunning: 'leave_out' })
  await stock([{ status: 500, body: `{"error":"${'wort'.repeat(300)}"}` }])
  await page.goto(page.url().replace(/clock.*/, `clock?open=${id}`))
  // from the heading of the form to the call and its answer without a mouse
  await press(page, 'Call now').last().focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('button', { name: 'Call now' })).toBeVisible()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Call now' }).focus()
  await page.keyboard.press('Enter')
  await expect(calls(page)).toContainText('500 not as expected')
  await expect(dialog(page)).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByRole('region', { name: 'Letzte Aufrufe' })).toContainText('500 nicht wie erwartet')
  for (const [width, colorScheme] of [[390, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await fits(page)
  await expectAccessible(page)
})
