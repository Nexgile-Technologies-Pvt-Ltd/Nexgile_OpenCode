/** Everything that somebody has to look at, in one place: in the Console with the real Runtime (CNS-4). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const NONE = 'Nothing is wrong: no run hangs or has failed'

/** Each test has an area of its own. */
async function open(bench: Bench, context: BrowserContext, area: string, roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/problems`)
  return page
}

test('a run that hangs, a connection that fails and an agent without a person: each is listed with the way to it, and goes when it is repaired', async ({ context, bench }) => {
  const page = await open(bench, context, 'quarry')
  await expect(main(page).getByText(NONE)).toBeVisible()
  await expectAccessible(page)

  await bench.tell('bookings', { area: 'quarry', readers: 1 })
  await expect(region(page, 'Agents').getByRole('listitem').filter({ hasText: 'Reader number 1' })).toContainText('Nobody answers for it', { timeout: 15_000 })
  await expect(main(page).getByText(NONE)).toHaveCount(0)
  await bench.tell('bookings', { area: 'quarry', sponsor: 'Paula Sponsor', looks: true })

  await bench.tell('refuses', { invoiceId: 'INV-away', status: 503 })
  const { runId } = await bench.tell('book', { area: 'quarry', workflow: 'look', invoiceId: 'INV-away', waits: true })
  const run = region(page, 'Runs that hang').getByRole('listitem').filter({ has: page.getByRole('link', { name: 'INV-away' }) })
  await expect(run).toContainText('A step fails and is tried again', { timeout: 20_000 })
  await expect(run).toContainText(/Look at an invoice · bookings, since .*Step “read”, at work since .*It failed/s)
  await expect(region(page, 'Agents').getByRole('listitem')).toHaveText([/^Reads the letter of the customer/])
  await expectAccessible(page)
  await run.getByRole('link', { name: 'INV-away' }).click()
  await expect(h1(page)).toContainText('INV-away')
  await page.goBack()
  await bench.tell('refuses', { invoiceId: 'INV-away' })
  await bench.tell('ends', { area: 'quarry', runId })

  await bench.tell('refuses', { invoiceId: 'INV-key', status: 401 })
  const { runId: waiting } = await bench.tell('book', { area: 'quarry', invoiceId: 'INV-key', waits: true })
  const noticed = region(page, 'What the Runtime has noticed')
  await expect(noticed.getByRole('heading', { name: 'The key of a model connection is refused' })).toBeVisible({ timeout: 20_000 })
  await expect(noticed.locator('p[lang=en]').first()).toContainText('own')
  // the workflow and the agent have the same account, which is one more
  const entryOf = (title: string): Locator => noticed.getByRole('listitem').filter({ hasText: title })
  for (const title of ['The key of a model connection is refused', 'Several agents use one account']) {
    // both say "I have seen it": whoever hears the page also hears of what
    await expect(entryOf(title).getByRole('button', { name: 'I have seen it' })).toHaveAccessibleDescription(new RegExp(`^${title}`))
  }
  // its agent waits for a key that is taken, and goes on with it
  await bench.tell('refuses', { invoiceId: 'INV-key' })
  await bench.tell('ends', { area: 'quarry', runId: waiting })
  // and nobody has to press anything: the key is taken again (docs/agents/problems.md)
  await expect(entryOf('The key of a model connection is refused')).toHaveCount(0, { timeout: 15_000 })
  await bench.tell('refuses', { invoiceId: 'INV-gone', status: 404 })
  await bench.tell('book', { area: 'quarry', workflow: 'look', invoiceId: 'INV-gone' })
  await page.reload()
  await expect(region(page, 'Runs that failed in the last 24 hours').getByRole('listitem')).toHaveText([/INV-gone.*Look at an invoice · bookings.*Failed/s])
  await expectAccessible(page)
  await entryOf('Several agents use one account').getByRole('button', { name: 'I have seen it' }).click()
  await expect(h1(page)).toBeFocused()
  await expect(noticed).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Show also what somebody has seen already' }).click()
  await expect(noticed).toContainText('Somebody has seen it on')
  await expect(noticed.getByRole('button')).toHaveCount(0)
  await bench.tell('refuses', { invoiceId: 'INV-gone' })
})

test('changed tools, outdated entries and results that nobody knows, each with the way to its own page', async ({ context, bench }) => {
  await bench.tell('changedTool', { area: 'orchard', id: 'pay-1' })
  await bench.tell('changedSource', { area: 'orchard', id: 'bill-1' })
  await bench.tell('changedSource', { area: 'orchard', id: 'bill-2', state: 'asked', until: '2027-03-01T10:00:00Z' })
  await bench.tell('unknown', { area: 'orchard' })
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
  const { id: yesterday } = await bench.tell('run', { area: 'orchard', caseKey: 'INV-yesterday', end: 'failed', at: hoursAgo(23) })
  await bench.tell('run', { area: 'orchard', parentRunId: yesterday, subject: 'BILL-7', end: 'failed', at: hoursAgo(1) })
  await bench.tell('run', { area: 'orchard', caseKey: 'INV-older', end: 'failed', at: hoursAgo(25) })
  const page = await open(bench, context, 'orchard')
  await expect(region(page, 'Changed tools')).toContainText('1 tool is not the approved one any more, and is not used.')
  await expect(region(page, 'Changed sources')).toContainText('2 entries of the business map rest on a source that has changed.')
  await expect(region(page, 'Runs that failed in the last 24 hours').getByRole('listitem')).toHaveText([/^BILL-7.+ · part of INV-yesterday/, /^INV-yesterday/])
  await expect(region(page, 'Results that nobody knows')).toContainText('1 result that nobody knows')
  await expect(main(page).getByText(NONE)).toHaveCount(0)
  await expectAccessible(page)
  for (const [link, heading] of [['To the changed tools', 'Changed tools'], ['To the changed sources', 'Changed sources'], ['To the results that nobody knows', 'Results that nobody knows'], ['To all runs that failed', 'Runs']] as const) {
    await main(page).getByRole('link', { name: link }).click()
    await expect(h1(page)).toHaveText(heading)
    await page.goBack()
  }
})

test('two operators at the same moment, and a problem that comes again while somebody reads: nothing goes away unseen', async ({ browser, bench }) => {
  const trouble = { area: 'harvest', code: 'release.taken_back', about: { release: 'r1', package: 'refunds', version: '1.2.0' }, message: 'refunds 1.2.0 was taken back in Studio. <img src=x onerror=alert(1)>' }
  await bench.tell('trouble', trouble)
  await bench.tell('trouble', { area: 'harvest', code: 'moon.full', about: {}, message: 'Nobody has a title for this.' })
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  const [one, two] = (await Promise.all(contexts.map((context, at) => open(bench, context, 'harvest', ['operator'], ['Otto', 'Mia'][at])))) as [Page, Page]
  const entry = (page: Page, text: string) => region(page, 'What the Runtime has noticed').getByRole('listitem').filter({ hasText: text })
  await expect(entry(one, 'moon')).toContainText('Something has to be repaired (moon.full)')
  await expect(entry(one, 'taken back')).toContainText('<img src=x onerror=alert(1)>')
  await expect(entry(one, 'taken back').getByRole('link', { name: 'To the release' })).toHaveAttribute('href', /\/areas\/harvest\/releases\/r1$/)

  // the pages stand still, so that both have the old number
  for (const page of [one, two]) await page.route('**/areas/harvest/troubles', (route) => new Promise((resolve) => setTimeout(resolve, 60_000)).then(() => route.continue()).catch(() => {}))
  await expect(entry(two, 'moon')).toBeVisible()
  await entry(one, 'moon').getByRole('button', { name: 'I have seen it' }).click()
  await expect(h1(one)).toBeFocused()
  await bench.tell('trouble', trouble)
  for (const page of [one, two]) await page.unroute('**/areas/harvest/troubles')
  await entry(two, 'taken back').getByRole('button', { name: 'I have seen it' }).click()
  await expect(entry(two, 'taken back').getByRole('alert')).toContainText('It has happened again, or somebody else has seen it already.')
  await expect(entry(two, 'taken back')).toContainText(/2 times, the last on .*The first on/s)
  await expect(entry(two, 'moon')).toHaveCount(0)
  await entry(two, 'taken back').getByRole('button', { name: 'I have seen it' }).click()
  await expect(main(two).getByText(NONE)).toBeVisible()
  await Promise.all(contexts.map((context) => context.close()))
})

test('keys that end soon: who may open the page for it has the way there, and who may not reads whom to ask', async ({ browser, bench }) => {
  const message = 'The access key "Build server" (nxr_abc123…) of a program with the role operator, made by Olivia, ends on 2027-03-31 at 11:00 (Europe/Berlin). An administrator makes a new one on the page "People and keys".'
  await bench.tell('trouble', { area: 'quarry', code: 'key.ends_soon', about: { key: 'key-1', state: 'ends' }, message })
  await bench.tell('trouble', { area: 'quarry', code: 'release.key_ends_soon', about: { name: 'Finance', key: '0123456789abcdef' }, message: 'The time of the release key "Finance" is over on 2027-02-01.' }) // gitleaks:allow: a test value, not a secret (OPS-05)
  for (const [role, isOpen] of [['administrator', true], ['operator', false]] as const) {
    const context = await browser.newContext()
    const page = await open(bench, context, 'quarry', [role], `Kay ${role}`)
    const entry = (title: string) => region(page, 'What the Runtime has noticed').getByRole('listitem').filter({ hasText: title })
    await expect(entry('An access key ends soon, or has ended')).toContainText(message)
    await expect(entry('An access key ends soon, or has ended').getByRole('link')).toHaveCount(isOpen ? 1 : 0)
    await expect(entry('The time of a release key ends soon, or is over').getByRole('link', { name: 'To the releases' })).toHaveAttribute('href', /\/areas\/quarry\/releases$/)
    await expectAccessible(page)
    if (isOpen) {
      await entry('An access key').getByRole('link', { name: 'To people and keys' }).click()
      await expect(h1(page)).toHaveText('People and keys')
    }
    await context.close()
  }
})

test('a part that the Runtime cannot say never counts as in order', async ({ context, bench }) => {
  await bench.signInAs(context, 'Otto Meyer', { moor: ['operator'] })
  const page = await context.newPage()
  await page.route('**/areas/moor/runs/in-trouble', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'req-7' } }) }))
  await page.goto(`${bench.address}/areas/moor/problems`)
  await expect(region(page, 'Runs that hang')).toContainText('Something went wrong in the Runtime.')
  await expect(main(page).getByText(NONE)).toHaveCount(0)
})

test('an auditor sees all of it and no button, in German on a small screen; an approver sees none of it', async ({ browser, bench }) => {
  await bench.tell('trouble', { area: 'meadow', code: 'worker.missing', about: { connection: 'legacy' }, message: `No worker takes the function "${'x'.repeat(200)}".` })
  await bench.tell('changedTool', { area: 'meadow', id: 'pay-1' })
  await bench.tell('unknown', { area: 'meadow' })
  const [auditor, approver] = await Promise.all([browser.newContext({ locale: 'de-DE', timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 640 } }), browser.newContext()])
  const page = await open(bench, auditor, 'meadow', ['auditor'], 'Ada Auditor')
  await expect(h1(page)).toHaveText('Probleme')
  await expect(region(page, 'Was die Runtime bemerkt hat')).toContainText('Kein Worker übernimmt einen Aufruf')
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  const headers = { origin: new URL(bench.address).origin }
  const at = `${bench.address}/api/v1/areas/meadow/troubles`
  const { troubles } = (await (await auditor.request.get(at)).json()) as { troubles: Array<{ id: string }> }
  expect((await auditor.request.post(`${at}/${troubles[0]!.id}/note`, { headers, data: { times: 1 } })).status()).toBe(403)

  const other = await open(bench, approver, 'meadow', ['approver'], 'Vera')
  await expect(main(other)).toBeVisible()
  await expect(other.getByRole('link', { name: 'Problems' })).toHaveCount(0)
  await expect(main(other).getByText('worker')).toHaveCount(0)
  await Promise.all([auditor, approver].map((context) => context.close()))
})
