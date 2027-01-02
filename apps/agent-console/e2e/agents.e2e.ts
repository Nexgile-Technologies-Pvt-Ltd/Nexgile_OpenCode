/** Operators find an agent, see what it may do and what it costs, and stop it: in the Console with the real Runtime (CNS-4). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => main(page).getByRole('region', { name })
const dialog = (page: Page) => page.getByRole('dialog')
const listAt = (bench: Bench, area: string) => `${bench.address}/areas/${area}/agents`
const bookerAt = (bench: Bench, area: string) => `${listAt(bench, area)}/bookings/refund-booker`

/** Each test has an area of its own: what one stops, another would see. */
async function open(bench: Bench, context: BrowserContext, area: string, address = listAt(bench, area), roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(address)
  return page
}

async function stop(page: Page, reason: string): Promise<void> {
  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await dialog(page).getByLabel('Why?').fill(reason)
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
}

const holds = (page: Page) => main(page).getByRole('listitem').filter({ hasText: /^Stopped/ })

test('from the list to a stopped agent in less than 30 seconds: one click and one confirmation; then how the action ended that was at work', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'north', sponsor: 'Paula Sponsor', readers: 2 })
  await bench.tell('book', { area: 'north' })
  const page = await open(bench, context, 'north')
  await expect(main(page).getByText('1 to 4 of 4')).toBeVisible()
  const row = main(page).getByRole('listitem').filter({ hasText: 'Books refunds' })
  await expect(row).toContainText(/Bookings 1\.0\.\d+ · native.*Works.*Answers for it: Paula Sponsor.*1 run today/s)
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Reader number 1' })).toContainText('Nobody answers for it')
  await expectAccessible(page)
  await bench.tell('book', { area: 'north', isHeld: true })

  const began = Date.now()
  let clicks = 0
  await page.exposeFunction('clicked', () => clicks++)
  await main(page).getByRole('searchbox', { name: 'Name, package or person' }).fill('books')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('1 to 1 of 1')).toBeVisible()
  await main(page).getByRole('link', { name: 'Books refunds' }).click()
  await expect(h1(page)).toHaveText('Books refunds')
  await page.evaluate(() => document.addEventListener('click', () => (window as unknown as { clicked(): void }).clicked(), true))
  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(dialog(page)).toContainText('It begins nothing new. 1 run is open in its workflows')
  await expect(dialog(page)).toContainText('What is at a business system in this moment is not called back.')
  await expectAccessible(page)
  await page.keyboard.type('Odd amounts')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(holds(page)).toContainText('Stopped: the agent “Books refunds”')
  expect(Date.now() - began).toBeLessThan(30_000)
  expect(clicks).toBe(2)
  await expect(dialog(page)).toHaveCount(0)
  await expect(holds(page)).toContainText(/Otto Meyer stopped it on .*Odd amounts.*1 action was at work when the stop came:.*1 is still running/s)
  await expect(region(page, 'The agent')).toContainText('Stopped')
  await expectAccessible(page)

  await bench.tell('letAnswer')
  await expect(holds(page)).toContainText('1 was done')
  await expect(holds(page)).not.toContainText('still running')
  const invoiceId = 'INV-waits'
  const { runId } = await bench.tell('book', { area: 'north', invoiceId, waits: true })
  await expect(holds(page)).toContainText('1 run waits at it.')

  // the list says it too, and lets it go on
  await main(page).getByRole('link', { name: 'To all agents' }).click()
  await expect(region(page, 'What is stopped now')).toContainText('Stopped: the agent “refund-booker”')
  await main(page).getByRole('combobox', { name: 'Which ones' }).selectOption({ label: 'Stopped, also in part (1)' })
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page).getByText('1 to 1 of 1')).toBeVisible()
  await main(page).getByRole('button', { name: 'Let it go on' }).click()
  await dialog(page).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Write a reason first.')
  await dialog(page).getByLabel('Why may it go on?').fill('They were right')
  await dialog(page).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(holds(page)).toHaveCount(0)
  await expect(h1(page)).toBeFocused()
  await expect(main(page).getByText('No agent fits.')).toBeVisible()
  await bench.tell('ends', { area: 'north', runId })
})

test('what it may do, how much of a limit is used, and a cost that is the sum of the calls in the record of the day', async ({ context, bench }) => {
  // begins in the day of the area, which may have begun this minute
  const since = new Date(Math.floor((Date.now() + 9 * 3_600_000) / 86_400_000) * 86_400_000 - 9 * 3_600_000).toISOString()
  await bench.tell('bookings', { area: 'south', sponsor: 'Paula Sponsor', limit: '{ sum_of: "${input.amount}", currency: EUR, max: "500.00", per: day, for: agent }' })
  for (const [workflow, amount] of [['mail', '100.00'], ['phone', '120.50'], ['shop', '200.00']]) await bench.tell('book', { area: 'south', workflow, amount })
  const page = await open(bench, context, 'south', bookerAt(bench, 'south'))
  const may = region(page, 'What it may do')
  await expect(may).toContainText('It may use “Read an invoice” to read in “ledgerly”.')
  await expect(may).toContainText('It may do “Book a refund” in “ledgerly”.')
  await expect(may).toContainText('1 person with the role “finance lead” has to say yes under a condition.')
  await expect(may).toContainText(/At most EUR\s500\.00 a day, for each agent\..*EUR\s420\.50 of it is used\. More than 80% is used\. The count begins again on/s)
  await expect(region(page, 'What is wrong')).toContainText('A limit is nearly used up')
  const where = region(page, 'Where it works')
  for (const workflow of ['Refund by mail', 'Refund by phone', 'Refund in the shop']) await expect(where).toContainText(`In the workflow “${workflow}”. 0 runs are open.`)
  await expect(region(page, 'What it did last').getByRole('listitem')).toHaveCount(3)

  const { costUsd } = await bench.tell('spentSince', { area: 'south', since })
  expect(costUsd).toBeGreaterThan(0)
  await expect(region(page, 'The agent')).toContainText(`3 runs today · Cost today: USD ${costUsd.toFixed(4).replace(/(\.\d\d\d*?)0+$/, '$1')}`)
  await expect(region(page, 'The agent')).toContainText('Paula Sponsor · until ')
  await expectAccessible(page)

  await region(page, 'What it did last').getByRole('link', { name: 'Book a refund' }).first().click()
  await expect(h1(page)).toContainText('Book a refund')
})

test('an auditor sees everything and no button, and the Runtime refuses the call; an approver does not see the page', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'east', sponsor: 'Paula Sponsor' })
  const operator = await browser.newContext()
  const first = await open(bench, operator, 'east', bookerAt(bench, 'east'))
  await stop(first, 'A trial')
  await expect(holds(first)).toHaveCount(1)

  const auditor = await browser.newContext()
  const page = await open(bench, auditor, 'east', bookerAt(bench, 'east'), ['auditor'], 'Ada Auditor')
  await expect(holds(page)).toContainText('A trial')
  await expect(region(page, 'What it may do')).toContainText('Book a refund')
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await main(page).getByRole('link', { name: 'To all agents' }).click()
  await expect(holds(page)).toContainText('A trial')
  await expect(main(page).getByRole('button', { name: /Stop|Let it go on/ })).toHaveCount(0)
  const at = `${bench.address}/api/v1/areas/east/stops`
  const headers = { origin: new URL(bench.address).origin }
  expect((await auditor.request.post(at, { headers, data: { covers: 'agent', id: 'refund-booker', form: 'end', reason: 'x' } })).status()).toBe(403)
  const { stops } = (await (await auditor.request.get(at)).json()) as { stops: Array<{ stopId: string }> }
  expect((await auditor.request.delete(`${at}/${stops[0]!.stopId}`, { headers, data: { reason: 'x' } })).status()).toBe(403)
  expect(stops).toHaveLength(1)

  // the emails that say a stop still holds led to this address until January 2027
  await first.goto(listAt(bench, 'east').replace(/agents$/, 'stops'))
  await expect(first).toHaveURL(/\/areas\/east\/agents$/)
  await expect(holds(first)).toContainText('A trial')
  await expect(main(first).getByRole('button', { name: 'Let it go on' })).toBeVisible()

  const approver = await browser.newContext()
  const other = await open(bench, approver, 'east', listAt(bench, 'east'), ['approver'], 'Vera')
  await expect(main(other)).toBeVisible()
  await expect(other.getByRole('link', { name: 'Agents' })).toHaveCount(0)
  await expect(main(other).getByText('Books refunds')).toHaveCount(0)
  await Promise.all([operator, auditor, approver].map((context) => context.close()))
})

test('a stop that does not reach the server is said loudly, with the command for the server, and that command stops it', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'west', sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'west', bookerAt(bench, 'west'))
  await expect(h1(page)).toHaveText('Books refunds')
  let isAway = true
  await page.route('**/areas/west/stops', (route) => (isAway && route.request().method() === 'POST' ? new Promise(() => {}) : route.continue()))
  const reason = `It's "odd" $(touch /tmp/never) \`x\` \\ -- ü`
  await stop(page, reason)
  const notice = dialog(page).getByRole('alert').filter({ hasText: 'Nothing was stopped' })
  // the rest of the Runtime answers, and has no such stop
  await expect(notice).toContainText('No answer came, and there is no such stop. Everything goes on as before.')
  await expect(dialog(page).getByLabel('Why?')).toHaveValue(reason)
  await expect(holds(page)).toHaveCount(0)
  await expectAccessible(page)
  const command = (await notice.locator('code').textContent())!
  const { exit, said } = await bench.tell('onServer', { command })
  expect([exit, said]).toEqual([0, expect.anything()])

  // the page finds out that it holds now. It is not a stop of this person, so the dialog stays
  await expect(main(page).getByText('What holds it now')).toBeVisible()
  await expect(main(page).locator('blockquote')).toHaveText(reason)
  isAway = false
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(holds(page)).toHaveCount(2)
})

test('while the Runtime is down: the notice comes, the command for the server stops it, and the page shows that once the Runtime is back', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'harbour' })
  const page = await open(bench, context, 'harbour', bookerAt(bench, 'harbour'))
  await expect(h1(page)).toHaveText('Books refunds')
  await bench.tell('stop')
  try {
    await stop(page, 'The Runtime is down')
    const notice = dialog(page).getByRole('alert').filter({ hasText: 'Nobody knows whether it was stopped' })
    await expect(notice).toContainText('The Runtime does not answer. Take it that everything goes on as before.')
    expect((await bench.tell('onServer', { command: await notice.locator('code').textContent() })).exit).toBe(0)
  } finally {
    await bench.tell('start')
  }
  await expect(main(page).locator('blockquote')).toHaveText('The Runtime is down', { timeout: 20_000 })
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await holds(page).getByRole('button', { name: 'Let it go on' }).click()
  await dialog(page).getByLabel('Why may it go on?').fill('It is back')
  await dialog(page).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(holds(page)).toHaveCount(0)
})

test('an answer that is lost after the Runtime has stopped it: the page finds the stop and does not call it a failure', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'airport', sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'airport', bookerAt(bench, 'airport'))
  await expect(h1(page)).toHaveText('Books refunds')
  await page.route('**/areas/airport/stops', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await stop(page, 'Once')
  await expect(holds(page)).toHaveCount(1)
  await expect(dialog(page)).toHaveCount(0)
})

test('one run is stopped from its own page, first to wait and then for good; an auditor finds no button there', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'heath', sponsor: 'Paula Sponsor' })
  const { runId } = await bench.tell('book', { area: 'heath', invoiceId: 'INV-heath', isHeld: true })
  const [operator, auditor] = await Promise.all([browser.newContext(), browser.newContext()])
  const at = `${bench.address}/areas/heath/runs/${runId}`
  const page = await open(bench, operator, 'heath', at)
  const other = await open(bench, auditor, 'heath', at, ['auditor'], 'Ada Auditor')
  await expect(h1(other)).toHaveText('INV-heath')
  await expect(main(other).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)

  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Stop the run “INV-heath”?')
  await expect(dialog(page)).toContainText('It waits where it is, and goes on when the stop is taken away.')
  await expect(dialog(page).getByRole('combobox', { name: 'What' }).getByRole('option')).toHaveText(['the run “INV-heath”', 'the workflow “Refund by mail”', 'everything in the area “Heath”'])
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await stop(page, 'The wrong customer')
  await expect(holds(page)).toContainText(/Stopped: the run “INV-heath”.*The wrong customer.*1 is still running/s)
  await expect(holds(other)).toContainText('The wrong customer')
  await expect(main(other).getByRole('button', { name: /Stop|Let it go on/ })).toHaveCount(0)
  await expectAccessible(page)

  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await dialog(page).getByRole('radio', { name: 'End the open runs' }).check()
  await expect(dialog(page)).toContainText('It is ended now, and that cannot be taken back.')
  await dialog(page).getByLabel('Why?').fill('For good')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await bench.tell('letAnswer')
  await expect(main(page).getByText('Broken off', { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  // over: there is nothing to stop, and nothing holds it
  await expect(main(page).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  await expect(holds(page)).toHaveCount(0)
  await Promise.all([operator, auditor].map((context) => context.close()))
})

test('two operators at the same moment: both stops are listed, and it goes on only after both are taken away', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'station', sponsor: 'Paula Sponsor' })
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  const [one, two] = (await Promise.all(contexts.map((context, at) => open(bench, context, 'station', bookerAt(bench, 'station'), ['operator'], ['Otto', 'Mia'][at])))) as [Page, Page]
  await Promise.all([stop(one, 'Reason of Otto'), stop(two, 'Reason of Mia')])
  for (const page of [one, two]) {
    await expect(holds(page)).toHaveCount(2)
    await expect(holds(page).filter({ hasText: 'Reason of Otto' })).toContainText('Otto stopped it on')
    await expect(holds(page).filter({ hasText: 'Reason of Mia' })).toContainText('Mia stopped it on')
  }
  // both take away the same one
  for (const page of [one, two]) {
    await expect(holds(page).filter({ hasText: 'Reason of Otto' }).getByRole('button', { name: 'Let it go on' })).toHaveAccessibleDescription(/Otto stopped it on/)
    await holds(page).filter({ hasText: 'Reason of Otto' }).getByRole('button', { name: 'Let it go on' }).click()
    await dialog(page).getByLabel('Why may it go on?').fill('Over')
  }
  await dialog(one).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(holds(one)).toHaveCount(1)
  await dialog(two).getByRole('button', { name: 'Take the stop away' }).click()
  await expect(holds(two)).toHaveCount(1, { timeout: 2000 })
  await expect(region(one, 'The agent')).toContainText('Stopped')
  await holds(one).getByRole('button', { name: 'Let it go on' }).click()
  await dialog(one).getByLabel('Why may it go on?').fill('Over too')
  await dialog(one).getByRole('button', { name: 'Take the stop away' }).click()
  for (const page of [one, two]) {
    await expect(holds(page)).toHaveCount(0)
    await expect(region(page, 'The agent')).toContainText('Works')
  }
  await Promise.all(contexts.map((context) => context.close()))
})

test('2,000 agents: found by name, by person and page by page; every part of one can be stopped', async ({ context, bench }) => {
  test.slow()
  // `refund-booker`, one that reads letters, and 48 others in each package
  for (let shop = 1; shop <= 40; shop++) await bench.tell('bookings', { area: 'market', name: `shop-${shop}`, title: `Shop ${shop}`, readers: 48, ...(shop === 7 && { sponsor: 'Paula Sponsor' }) })
  const page = await open(bench, context, 'market')
  await expect(main(page).getByText('1 to 100 of 2,000')).toBeVisible()
  await main(page).getByRole('button', { name: 'The next ones' }).click()
  await expect(main(page).getByText('101 to 200 of 2,000')).toBeVisible()
  await main(page).getByRole('button', { name: 'The ones before' }).click()
  await expect(main(page).getByText('1 to 100 of 2,000')).toBeVisible()
  const search = main(page).getByRole('searchbox', { name: 'Name, package or person' })
  await search.fill('paula')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('1 to 1 of 1')).toBeVisible()
  await search.fill('nobody at all')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('No agent fits.')).toBeVisible()

  await page.goto(`${listAt(bench, 'market')}/shop-7/refund-booker`)
  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  const what = dialog(page).getByRole('combobox', { name: 'What' })
  expect((await what.getByRole('option').allTextContents()).map((text) => text.replace(/ 1\.0\.\d+/, ''))).toEqual([
    'the agent “Books refunds”',
    'the tool “Read an invoice”',
    'the tool “Book a refund”',
    'the workflow “Refund by mail”',
    'the workflow “Refund by phone”',
    'the workflow “Refund in the shop”',
    'the release “Shop 7”',
    'the connection “ledgerly”',
    'the model “made-up”',
    'everything in the area “Market”',
  ])
  await what.selectOption('the tool “Book a refund”')
  await expect(dialog(page).getByRole('radio')).toHaveCount(0)
  await expect(dialog(page)).toContainText('Steps that use this tool wait.')
  await what.selectOption('the model “made-up”')
  await expect(dialog(page).getByRole('checkbox', { name: 'The reserve model may answer in its place' })).toBeVisible()
  await what.selectOption('the workflow “Refund by phone”')
  await dialog(page).getByRole('radio', { name: 'End the open runs' }).check()
  await expect(dialog(page)).toContainText('0 open runs are ended now, and that cannot be taken back.')
  await dialog(page).getByLabel('Why?').fill('Phones are down')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(holds(page)).toContainText('Stopped, and its runs are ended: the workflow “Refund by phone”')
  await expect(region(page, 'The agent')).toContainText('Stopped in part')
})

test('in German on a small screen, with the keyboard alone, for a person in another time zone', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'bridge', sponsor: 'Paula Sponsor' })
  const context = await browser.newContext({ locale: 'de-DE', timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'bridge')
  await expect(main(page).getByText('„Heute“ ist der Tag in Asia/Tokyo, der Zeitzone dieses Bereichs.')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Books refunds' }).focus()
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText('Books refunds')
  await fits(page)
  const stopIt = main(page).getByRole('button', { name: 'Stopp', exact: true })
  await stopIt.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('heading')).toHaveText('Stoppen: der Agent „Books refunds“?')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(stopIt).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Zur Probe')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('Gestoppt: der Agent „Books refunds“')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('an auditor asks which agents read personal data: which data, for which work, and where it comes from; also in German on a small screen', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'spring', sponsor: 'Paula Sponsor', readers: 1, personal: true })
  await bench.tell('bookings', { area: 'spring', sponsor: 'Paula Sponsor', name: 'plain', title: 'Without a word', booker: 'Books on' })
  const context = await browser.newContext()
  const page = await open(bench, context, 'spring', listAt(bench, 'spring'), ['auditor'], 'Aldo Auditor')
  await expect(main(page).getByText('1 to 5 of 5')).toBeVisible()
  // the list says it only to whoever asks for it
  await expect(main(page).getByText('“Invoice”: Number of the customer')).toHaveCount(0)
  await main(page).getByLabel('Which ones').selectOption({ label: 'Reads personal data (3)' })
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page).getByText('1 to 3 of 3')).toBeVisible()
  await expect(page).toHaveURL(/[?&]only=personal/)
  const row = main(page).getByRole('listitem').filter({ hasText: 'Books refunds' })
  await expect(row).toContainText(/“Invoice”: Number of the customer.*For: Refund by mail, Refund by phone, and Refund in the shop/s)
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Reader number 1' })).toContainText('“Invoice”: Number of the customer')
  await expectAccessible(page)
  await row.getByRole('link').click()
  const data = region(page, 'Personal data that it may read')
  await expect(data).toContainText(/“Invoice”: Number of the customer.*From: Read an invoice.*A letter, an email or a document can hold personal data too/s)
  await expectAccessible(page)
  await data.getByRole('link', { name: 'What is looked for in texts' }).click()
  await expect(page).toHaveURL(/\/areas\/spring\/overview$/)
  await expect(main(page).getByRole('heading', { name: 'What is looked for in texts' })).toBeVisible()
  await page.goto(`${listAt(bench, 'spring')}/plain/refund-booker`)
  await expect(data).toContainText('The package marks nothing that it reads as personal.')
  await context.close()

  const small = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const german = await open(bench, small, 'spring', `${listAt(bench, 'spring')}?only=personal`, ['auditor'], 'Aldo Auditor')
  await expect(main(german).getByRole('listitem').filter({ hasText: 'Books refunds' })).toContainText(/„Invoice“: Number of the customer.*Für: Refund by mail, Refund by phone und Refund in the shop/s)
  await fits(german)
  await expectAccessible(german)
  await main(german).getByRole('link', { name: 'Books refunds' }).click()
  await expect(region(german, 'Personenbezogene Daten, die er lesen darf')).toContainText('Aus: Read an invoice')
  await fits(german)
  await expectAccessible(german)
  await small.close()
})

test('how many agents a filter finds is said as soon as it is known, and stays while the next answer is on the way', async ({ context, bench }) => {
  const page = await open(bench, context, 'finance')
  const which = main(page).getByRole('combobox', { name: 'Which ones' })
  const choices = () => which.getByRole('option').allTextContents()
  await expect(which).toContainText(/All agents \(\d+\)/)
  const known = await choices()
  let goOn = (): void => undefined
  const hold = async (): Promise<void> => {
    const held = new Promise<void>((resolve) => (goOn = resolve))
    await page.route('**/api/v1/areas/finance/agents**', async (route) => (await held, route.continue()))
  }
  await hold()
  await which.selectOption({ index: 1 })
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(page).toHaveURL(/only=problems/)
  expect(await choices()).toEqual(known)
  goOn()
  await expect(main(page).getByText('No agent fits.').or(main(page).getByText(/^1 to /))).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  await hold()
  await page.reload()
  // no 0 that says nothing is wrong
  await expect(which).toContainText('With a problem (…)')
  goOn()
  await expect.poll(choices).toEqual(known)
})

test('an area without an agent, and an agent that is not there', async ({ context, bench }) => {
  const page = await open(bench, context, 'island')
  await expect(main(page).getByText('No active release in this area has an agent yet. An operator installs and activates one under “Releases”.')).toBeVisible()
  await page.goto(`${listAt(bench, 'island')}/bookings/refund-booker`)
  await expect(h1(page)).toHaveText('Agent')
  await expect(main(page).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
})
