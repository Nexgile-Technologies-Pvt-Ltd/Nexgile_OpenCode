/** The other half of the page about agents of other platforms (OPN-4, #2060): which of ours they may ask, who may, the card that they read, and what came of it. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

/** Whoever looks sits somewhere else: the page has the times of the area. */
test.use({ timezoneId: 'America/Los_Angeles' })

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const they = (page: Page, name = 'They ask ours') => main(page).getByRole('region', { name, exact: true })
const row = (page: Page, title: string) => they(page).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: title }) })
const turn = (page: Page, title: string) => they(page).getByRole('switch', { name: `Others may ask “${title}”`, exact: true })
const area = (page: Page) => they(page).getByRole('switch', { name: 'They ask ours', exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)

const SHOP = [
  { id: 'refund', title: 'Refund a customer' },
  { id: 'goodwill', title: 'Goodwill after a complaint' },
]

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ['administrator'], query = '' } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections?list=agents${query}`)
  await expect(they(page)).toBeVisible()
  const list = async (): Promise<any> => (await page.request.get(`${bench.address}/api/v1/areas/${area}/asked`)).json()
  return { page, list }
}

/** A made-up agent of another platform asks, as the protocol has it. */
async function asks(bench: Bench, area: string, name: string, caller: { headers?: Record<string, string> }, input: object, messageId = crypto.randomUUID()) {
  const response = await fetch(`${bench.address}/a2a/${area}/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'A2A-Version': '1.0', ...caller.headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId, role: 'ROLE_USER', parts: [{ data: input }] }, configuration: { returnImmediately: false } } }),
  })
  return { status: response.status, body: (await response.json()) as any }
}

const reason = async (page: Page, now: string, text = 'The freight company asks about refunds'): Promise<void> => {
  await dialog(page).getByLabel(REASON).fill(text)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
}

test('an administrator lets two programs ask a workflow with the keyboard alone, they ask, and the page says who asked and what was refused', async ({ context, bench }) => {
  await bench.tell('offers', { area: 'agora', workflows: SHOP })
  const freight = await bench.tell('caller', { area: 'agora', name: 'Partner Freight' })
  await bench.tell('caller', { area: 'agora', name: 'shop assistant', clientId: 'shop' })
  const third = await bench.tell('caller', { area: 'agora', name: 'Third platform' })
  const { page, list } = await open(bench, context, 'agora')
  await expect(they(page)).toContainText('Nobody outside sees any of these.')
  await expect(row(page, 'Refund a customer')).toContainText('Nobody')
  await expect(they(page).getByRole('heading', { name: 'The card of “Goodwill after a complaint” that others would read' })).toBeVisible()
  await expectAccessible(page)
  expect((await asks(bench, 'agora', 'refund', freight, { order: 'A-1' })).status).toBe(404)

  await area(page).focus()
  await page.keyboard.press('Space')
  await expect(dialog(page).getByRole('heading')).toHaveText('Let agents of other platforms ask ours?')
  await expectAccessible(page)
  // it is not on before somebody has said why
  await expect(area(page)).not.toBeChecked()
  await dialog(page).getByRole('button', { name: 'Let them ask', exact: true }).press('Enter')
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await page.keyboard.type('The freight company asks about refunds')
  await dialog(page).getByRole('button', { name: 'Let them ask', exact: true }).press('Enter')
  await hears(page, 'Agents of other platforms can ask ours now.')
  await expect(area(page)).toBeChecked()
  await expect(area(page)).toBeFocused()

  await turn(page, 'Refund a customer').focus()
  await page.keyboard.press('Space')
  await expect(dialog(page).getByRole('heading')).toHaveText('Let others ask “Refund a customer”?')
  await dialog(page).getByRole('checkbox', { name: /^Partner Freight/ }).press('Space')
  await dialog(page).getByRole('checkbox', { name: /^shop assistant/ }).press('Space')
  await expect(dialog(page)).toContainText('Comes with a token of the sign-in service, as shop')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('Orders of the freight company')
  await dialog(page).getByRole('button', { name: 'Let them ask', exact: true }).press('Enter')
  await hears(page, 'Others can ask “Refund a customer” now.')
  await expect(turn(page, 'Refund a customer')).toBeChecked()
  await expect(row(page, 'Refund a customer')).toContainText('Partner Freight, shop assistant')
  // the one that others can ask is shown, with the address and the card that they find there
  await expect(they(page).getByRole('heading', { name: 'The card of “Refund a customer” that others read' })).toBeVisible()
  const address = `${bench.address}/a2a/agora/refund/.well-known/agent-card.json`
  await expect(they(page)).toContainText(address)
  const card = (await (await fetch(address)).json()) as { name: string }
  expect(card.name).toBe('Refund a customer')
  await expect(they(page).getByRole('group', { name: 'The card of “Refund a customer” that others read' })).toContainText('"name": "Refund a customer"')
  await they(page).getByRole('button', { name: 'Show the whole card' }).press('Enter')
  await expect(they(page).getByRole('group', { name: 'The card of “Refund a customer” that others read' })).toContainText('"securityRequirements"')
  await expect(they(page)).toContainText('Nobody has asked yet.')

  const asked = await asks(bench, 'agora', 'refund', freight, { order: 'A-1' })
  expect(asked.body.result.task.status.state).toBe('TASK_STATE_COMPLETED')
  expect((await asks(bench, 'agora', 'refund', third, { order: 'A-1' })).status).toBe(403)
  expect((await asks(bench, 'agora', 'refund', freight, {})).body.error).toBeTruthy()
  await page.reload()
  await expect(row(page, 'Refund a customer')).toContainText('Asked once, on')
  const { timeZone, offers } = await list()
  const { lastAt } = offers.find(({ name }: { name: string }) => name === 'refund').asked
  await expect(row(page, 'Refund a customer')).toContainText(`at ${new Date(lastAt).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' })}`)
  await expect(they(page)).toContainText('Partner Freight: once, on')
  await expect(they(page).getByRole('heading', { name: 'What was refused lately' })).toBeVisible()
  await expect(they(page)).toContainText('Third platform, on')
  await expectAccessible(page)

  // off again: its address answers as if nothing was there, and who may ask is still written down
  await turn(page, 'Refund a customer').click()
  await expect(dialog(page)).toContainText('At once, its address answers as if nothing was there.')
  await expect(dialog(page).getByRole('checkbox')).toHaveCount(0)
  await reason(page, 'Close it')
  await hears(page, 'Nobody from other platforms can ask “Refund a customer” now.')
  await expect(turn(page, 'Refund a customer')).not.toBeChecked()
  await expect(row(page, 'Refund a customer')).toContainText('Partner Freight, shop assistant')
  expect((await asks(bench, 'agora', 'refund', freight, { order: 'A-2' })).status).toBe(404)
  expect((await list()).offers.find((one: any) => one.name === 'refund')).toMatchObject({ on: false, asked: { tasks: 1 } })
})

test('others only read it: a builder, an operator and an auditor see which can be asked and by whom, and nothing to change', async ({ context, bench, browser }) => {
  await bench.tell('offers', { area: 'forum', workflows: SHOP })
  await bench.tell('caller', { area: 'forum', name: 'Partner Freight' })
  const { page } = await open(bench, context, 'forum')
  await area(page).click()
  await reason(page, 'Let them ask')
  await hears(page, 'Agents of other platforms can ask ours now.')
  await turn(page, 'Goodwill after a complaint').click()
  await dialog(page).getByRole('checkbox', { name: /^Partner Freight/ }).check()
  await reason(page, 'Let them ask')
  await expect(row(page, 'Goodwill after a complaint')).toContainText('Partner Freight')
  for (const role of ['builder', 'operator', 'auditor']) {
    const theirs = await browser.newContext()
    const { page: seen } = await open(bench, theirs, 'forum', { name: `Rosa ${role}`, roles: [role] })
    await expect(they(seen).getByText('On', { exact: true })).toBeVisible()
    await expect(row(seen, 'Goodwill after a complaint')).toContainText('Partner Freight')
    await expect(they(seen).getByRole('switch')).toHaveCount(0)
    await expect(they(seen).getByRole('button', { name: /^Choose/ })).toHaveCount(0)
    await expect(they(seen)).toContainText(`${bench.address}/a2a/forum/goodwill/.well-known/agent-card.json`)
    if (role === 'builder') await expectAccessible(seen)
    await theirs.close()
  }
})

test('who may ask is changed without a switch, an ended program is named as ended, and what no release has any more says so', async ({ context, bench }) => {
  const NAME = `Rückgabe „ÄÖÜß“ 🧾 مرتجع <b>fett</b> ${'Donaudampfschifffahrt'.repeat(5)}`
  await bench.tell('offers', { area: 'rostrum', workflows: [{ id: 'refund', title: NAME }, ...SHOP.slice(1)] })
  const freight = await bench.tell('caller', { area: 'rostrum', name: 'Partner <i>Freight</i> شحن' })
  await bench.tell('caller', { area: 'rostrum', name: 'shop assistant' })
  const { page, list } = await open(bench, context, 'rostrum')
  const its = they(page).getByRole('listitem').filter({ hasText: 'Rückgabe' })
  await its.getByRole('switch').click()
  await expect(dialog(page).getByRole('heading')).toContainText('<b>fett</b>')
  await dialog(page).getByRole('checkbox', { name: /Freight/ }).check()
  await reason(page, 'Let them ask')
  await expect(its).toContainText('Partner <i>Freight</i> شحن')
  // the area is still off, and the page does not let anybody believe otherwise
  await expect(they(page)).toContainText('This part is off, so nobody outside sees any of these, also not those that are switched on.')
  await expect(they(page).getByRole('heading', { name: /that others would read$/ })).toBeVisible()

  await its.getByRole('button', { name: /^Choose who may ask/ }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText(/^Who may ask/)
  await expect(dialog(page).getByRole('checkbox', { checked: true })).toHaveCount(1)
  await dialog(page).getByRole('checkbox', { name: /^shop assistant/ }).check()
  await reason(page, 'Save')
  await hears(page, 'Saved who may ask')
  await expect(its).toContainText(/Partner <i>Freight<\/i> شحن\u2069, shop assistant/)
  await expect(its.getByRole('switch')).toBeChecked()

  await bench.tell('endKey', { area: 'rostrum', id: freight.id })
  await bench.tell('offers', { area: 'rostrum', workflows: SHOP.slice(1) })
  await page.reload()
  // its title was in the release, so only its name is left
  const gone = row(page, 'refund')
  await expect(gone).toContainText('Partner <i>Freight</i> شحن\u2069 (ended)')
  await expect(gone).toContainText('No active release has it now, so nobody can ask it.')
  // it can still be switched off, and then not on again
  await gone.getByRole('switch').click()
  await reason(page, 'Close it')
  await expect(gone.getByRole('switch')).toBeDisabled()
  await expect(gone.getByRole('switch')).toHaveAccessibleDescription('No active release has it now, so nobody can ask it.')
  expect((await list()).offers).toHaveLength(2)
  await fits(page)
})

test('two administrators change it at the same time: the second one hears of it, and nothing of the first one is lost', async ({ context, bench, browser }) => {
  await bench.tell('offers', { area: 'podium', workflows: SHOP })
  await bench.tell('caller', { area: 'podium', name: 'Partner Freight' })
  await bench.tell('caller', { area: 'podium', name: 'shop assistant' })
  const { page, list } = await open(bench, context, 'podium')
  const other = await browser.newContext()
  const { page: theirs } = await open(bench, other, 'podium', { name: 'Olivia Owner' })
  await turn(page, 'Refund a customer').click()
  await dialog(page).getByRole('checkbox', { name: /^Partner Freight/ }).check()
  await turn(theirs, 'Refund a customer').click()
  await dialog(theirs).getByRole('checkbox', { name: /^shop assistant/ }).check()
  await reason(theirs, 'Let them ask')
  await hears(theirs, 'Others can ask “Refund a customer” now.')
  await reason(page, 'Let them ask')
  await expect(dialog(page)).toContainText('Somebody else has just changed it.')
  expect((await list()).offers.find((one: any) => one.name === 'refund').callers.map(({ name }: any) => name)).toEqual(['shop assistant'])
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(row(page, 'Refund a customer')).toContainText('shop assistant')
  await expect(turn(page, 'Refund a customer')).toBeChecked()
  await other.close()
})

test('which card is shown stands in the address, so Back, Forward and a second tab show the same one', async ({ context, bench }) => {
  await bench.tell('offers', { area: 'lectern', workflows: SHOP })
  const { page } = await open(bench, context, 'lectern')
  const shown = (title: string) => expect(they(page).getByRole('heading', { name: `The card of “${title}” that others would read` })).toBeVisible()
  await shown('Goodwill after a complaint')
  await row(page, 'Refund a customer').getByRole('link').click()
  await shown('Refund a customer')
  await expect(they(page).getByRole('group', { name: 'The card of “Refund a customer” that others would read' })).toContainText('/a2a/lectern/refund')
  await expect(row(page, 'Refund a customer').getByRole('link')).toHaveAttribute('aria-current', 'true')
  await page.goBack()
  await shown('Goodwill after a complaint')
  await page.goForward()
  await shown('Refund a customer')
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(they(second).getByRole('heading', { name: 'The card of “Refund a customer” that others would read' })).toBeVisible()
  // one that is not there: the first one is shown, and no mistake
  await second.goto(`${bench.address}/areas/lectern/connections?list=agents&card=workflow/orders/nothing`)
  await expect(they(second).getByRole('heading', { name: 'The card of “Goodwill after a complaint” that others would read' })).toBeVisible()
})

test('nothing to ask, nobody to name: the page says what comes first', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'pulpit')
  await expect(they(page)).toContainText('Activate a release first.')
  await expect(they(page).getByRole('listitem')).toHaveCount(0)
  await expectAccessible(page)
  await bench.tell('offers', { area: 'pulpit', workflows: SHOP })
  await page.reload()
  await turn(page, 'Refund a customer').click()
  await expect(dialog(page)).toContainText('No program can be named yet.')
  await dialog(page).getByRole('link', { name: 'Add a program under “People and keys”' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
})

test('an agent that people talk with, and a workflow that only people start, are asked only by programs that can stand for a person', async ({ context, bench }) => {
  await bench.tell('helpDesk', { area: 'talk-outside' })
  await bench.tell('caller', { area: 'talk-outside', name: 'Partner Freight' })
  await bench.tell('caller', { area: 'talk-outside', name: 'Chat of the company', clientId: 'company-chat' })
  const { page } = await open(bench, context, 'talk-outside')
  const its = they(page).getByRole('listitem').filter({ hasText: 'people talk with it' })
  await expect(its).toHaveCount(1)
  await its.getByRole('switch').click()
  await expect(dialog(page)).toContainText('so a program can ask only with a token of a person who has signed in to it')
  await expect(dialog(page).getByRole('checkbox', { name: /^Partner Freight/ })).toBeDisabled()
  await expect(dialog(page)).toContainText('Comes with a key and stands for no person, so it cannot ask this.')
  await dialog(page).getByRole('checkbox', { name: /^Chat of the company/ }).check()
  await reason(page, 'Let them ask')
  await expect(its).toContainText('Chat of the company')
  await expect(its.getByRole('switch')).toBeChecked()
})

test('a thousand workflows: the page is there at once, one is found by its name, and it fits a phone', { tag: '@speed' }, async ({ context, bench }) => {
  // a package has at most a hundred of them
  for (let first = 1; first < 1000; first += 100) await bench.tell('offers', { area: 'tribune', name: `from-${first}`, workflows: Array.from({ length: 100 }, (_, at) => ({ id: `flow-${first + at}`, title: `Workflow number ${first + at}` })) })
  const { page } = await open(bench, context, 'tribune')
  const count = () => page.evaluate(() => document.querySelectorAll('section[aria-labelledby="they"] ul > li').length)
  await expect.poll(count).toBe(1000)
  const times: number[] = []
  for (let round = 0; round < 20; round++) {
    await (ALL_ON ? page.getByRole('navigation', { name: 'Lists' }).getByRole('link', { name: 'MCP servers' }) : page.getByRole('link', { name: 'People and keys' })).click()
    await expect.poll(count).toBe(0)
    if (ALL_ON) await page.getByRole('navigation', { name: 'Lists' }).getByRole('link', { name: 'Agents of other platforms' }).waitFor()
    // from the click until the thousand stand there, with the answer of the Runtime. In the page: a test that asks from outside measures itself
    times.push(await page.evaluate(async (list) => {
      const link = document.querySelector<HTMLAnchorElement>(`nav a[href$="/connections${list}"]`)!
      const start = performance.now()
      link.click()
      while (document.querySelectorAll('section[aria-labelledby="they"] ul > li').length < 1000) await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return performance.now() - start
      // beside systems of other kinds, the workflows stand on a list of the page
    }, ALL_ON ? '?list=agents' : ''))
  }
  times.sort((one, other) => one - other)
  console.log(`1,000 workflows: p50 ${Math.round(times[9]!)} ms, p95 ${Math.round(times[18]!)} ms`)
  expect(times[18]).toBeLessThan(1000)
  const search = they(page).getByLabel(/^Find in 1,?000 workflows and agents/)
  await search.fill('number 777')
  await expect(they(page).getByRole('listitem')).toHaveCount(1)
  await row(page, 'Workflow number 777').getByRole('link').click()
  await expect(they(page).getByRole('heading', { name: /^The card of “Workflow number 777”/ })).toBeVisible()
  await search.fill('nothing like it')
  await expect(they(page)).toContainText('Nothing here has these words.')
  await search.fill('')
  await expect(row(page, 'Workflow number 1000')).toHaveCount(1)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await settled(page)
    await fits(page)
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await search.fill('number 77')
  await expect(they(page).getByRole('listitem')).toHaveCount(11)
  await expectAccessible(page)
})

test('in German, with the words of the area', async ({ context, bench }) => {
  await bench.tell('offers', { area: 'forum', workflows: SHOP })
  const { page } = await open(bench, context, 'forum')
  await page.getByLabel('Language').selectOption('de')
  const theirs = they(page, 'Sie fragen unsere')
  await expect(theirs).toContainText('Wer fragen darf')
  await expect(main(page).getByRole('region', { name: 'Was aus einer Frage von ihnen wird' })).toContainText('Zwischen zwei Schritten abgebrochen')
  await theirs.getByRole('switch', { name: 'Andere dürfen „Refund a customer“ fragen' }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Andere „Refund a customer“ fragen lassen?')
  await expectAccessible(page)
})
