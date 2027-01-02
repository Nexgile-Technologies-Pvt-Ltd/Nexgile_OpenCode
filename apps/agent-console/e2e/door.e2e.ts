/**
 * An agent that was built with another kit works through the open door (ADK-7, docs/agents/open-door.md). The Console says which level
 * it has, what that level does not give, and when its program names no case. The Runtime, the door and the calls over HTTP are real.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => main(page).getByRole('region', { name })
const agentsAt = (bench: Bench, area: string) => `${bench.address}/areas/${area}/agents`
const runsAt = (bench: Bench, area: string) => `${bench.address}/areas/${area}/runs`
/** The runs of a list: with the part `runs`, they stand in a table that says the workflow in a column of its own. */
const runsOf = (page: Page) => (ALL_ON ? main(page).getByRole('row').filter({ has: page.getByRole('cell') }) : main(page).getByRole('listitem'))
const cameBy = (way: string) => (ALL_ON ? way : `mail · bookings · ${way}`)
const booker = (page: Page) => main(page).getByRole('listitem').filter({ hasText: 'Books refunds' })

async function open(bench: Bench, context: BrowserContext, area: string, address: string, roles = ['operator']): Promise<Page> {
  await bench.signInAs(context, 'Otto Meyer', { [area]: roles })
  const page = await context.newPage()
  await page.goto(address)
  return page
}

test('an agent of another kit is "governed": the list, its page and its runs say what that means, and that calls came without a case', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'moor', sponsor: 'Paula Sponsor', perCase: true })
  const page = await open(bench, context, 'moor', agentsAt(bench, 'moor'))
  // as long as nothing of it has a key for the door, it is an agent of this Runtime like the others
  await expect(booker(page)).toContainText(/Bookings 1\.0\.\d+ · native/)
  await expect(booker(page)).not.toContainText('open door')

  // the program of the other kit: one case with a refund, two reads that name no case, and a refund that names none
  const { answers } = await bench.tell('door', {
    area: 'moor',
    calls: [
      { caseId: 'letter 7', invoiceId: 'INV-7', amount: '10.00' },
      { tool: 'get-invoice', invoiceId: 'INV-7' },
      { tool: 'get-invoice', invoiceId: 'INV-7' },
      { invoiceId: 'INV-8', amount: '10.00' },
    ],
  })
  expect(answers.map(({ state }: { state: string }) => state)).toEqual(['done', 'done', 'done', 'refused'])
  // the refund of this package is done once for each case, so the door refuses it without one, and no run begins for it
  expect(answers[3]).toMatchObject({ code: 'bad_input', message: expect.stringContaining('this call names no case') })

  // the list asks again by itself, every 10 seconds
  await expect(booker(page)).toContainText(/Bookings 1\.0\.\d+ · governed/, { timeout: 25_000 })
  await expect(booker(page)).toContainText('3 new runs through the open door in 24 hours · 2 of them without a case')
  // the other agent of the package has no key, and stays what it was
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Reads the letter of the customer' })).toContainText('· native')
  await expectAccessible(page)

  await main(page).getByRole('link', { name: 'Books refunds' }).click()
  await expect(h1(page)).toHaveText('Books refunds')
  await expect(region(page, 'The agent')).toContainText('Governed: a program that was built with another kit works as this agent through the open door. The gateway checks each of its reads and actions. Its model and its steps are outside.')
  const door = region(page, 'The open door')
  await expect(door).toContainText('1 access key opens the door for it now. It began 3 runs through the door in the last 24 hours.')
  await expect(door).toContainText('2 calls in the last 24 hours named no case')
  await expect(door).toContainText('Each such call is a case of its own. Limits for a case do not hold for it, and its action is not checked against what the agent read before.')
  await expect(door).toContainText('The program around the agent has to send the header Nexgile-Case with each request.')
  await expect(door.getByRole('heading', { name: 'What this level does not give' })).toBeVisible()
  await expect(door.getByRole('listitem')).toHaveText([
    /^The Runtime does not see its model: not which one it is, what was sent to it or what it cost\. So “Today” above counts no run and no cost of it\./,
    'The Runtime does not run its steps. Nothing is started again after a failure, and nothing goes on where it stopped.',
    'The record holds what it asked for and what became of it, not why it asked.',
    'What it does without these tools is not seen here and cannot be stopped here. A stop holds at its next call.',
    'The Runtime believes the case that the program names. Only that program knows which calls belong together.',
    'No test of the Runtime says anything about the agent itself. The tests of the package try its actions.',
  ])
  // what it did through the door stands with what it did last, and the stop button is there as for every agent
  await expect(region(page, 'What it did last')).toContainText('Book a refund')
  await expect(main(page).getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await expectAccessible(page)

  // its runs: the case that its program named, and each call without a case as a run of its own
  await page.goto(runsAt(bench, 'moor'))
  const rows = runsOf(page)
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: 'letter 7' })).toContainText(cameBy('open door'))
  await expect(rows.filter({ hasText: 'letter 7' })).not.toContainText('without a case')
  await expect(rows.filter({ hasText: /^call / })).toHaveCount(2)
  await expect(rows.filter({ hasText: /^call / }).first()).toContainText(cameBy('open door, one call without a case'))
  await expectAccessible(page)

  await main(page).getByRole('link', { name: 'letter 7' }).click()
  await expect(h1(page)).toHaveText('letter 7')
  await expect(main(page)).toContainText('An agent of another kit works on this case through the open door')
  await expect(main(page)).toContainText('The agent “Books refunds” runs outside. This run has no steps: it holds the reads and actions that the agent asked for, and stays open until the agent closes the case or the time of the workflow is over.')
  await expect(main(page)).toContainText('“Book a refund” was done.')
  await expectAccessible(page)
  // the third depth says with which access key each call came, by the name of the key
  await page.getByRole('link', { name: 'Everything' }).click()
  await main(page).locator('summary').filter({ hasText: '“Book a refund” was done.' }).click()
  await expect(main(page)).toContainText('By agent refund-booker · With the access key “agent of moor”')
  await expectAccessible(page)
  await page.getByRole('link', { name: 'What happened' }).click()
  // the agent outside did not ask for three hours: for a run of the door that is no sign of trouble, so the page does not say "nothing has happened"
  const run = page.url().split('/').at(-1)!
  for (const number of [1, 2, 3]) await bench.tell('changeEvent', { run, number, at: new Date(Date.now() - 3 * 3_600_000).toISOString() })
  await page.reload()
  await expect(main(page)).toContainText('An agent of another kit works on this case through the open door')
  await expect(main(page)).toContainText('“Book a refund” was done.')
  await expect(main(page).getByText(/Nothing has happened since/)).toHaveCount(0)

  await page.goto(runsAt(bench, 'moor'))
  await rows.filter({ hasText: /^call / }).first().getByRole('link').click()
  await expect(h1(page)).toHaveText(/^call /)
  await expect(main(page)).toContainText('One call of an agent of another kit, without a case')
  await expect(main(page)).toContainText('The agent “Books refunds” named no case, so this call is a case of its own. Limits for a case do not hold for it, and an action in it is not checked against what the agent read before.')
  await expectAccessible(page)
})

test('a key that was taken back: the page says that nothing comes in, and still shows what came before', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'ferry', sponsor: 'Paula Sponsor' })
  await bench.tell('door', { area: 'ferry', calls: [{ caseId: 'letter 1', invoiceId: 'INV-1', amount: '10.00' }], revoke: true })
  const page = await open(bench, context, 'ferry', `${agentsAt(bench, 'ferry')}/bookings/refund-booker`, ['auditor'])
  const door = region(page, 'The open door')
  await expect(door).toContainText('No access key of it is valid now, so nothing of it comes in. It began 1 run through the door in the last 24 hours.')
  // every call named its case, so there is no notice about that
  await expect(door).not.toContainText('named no case')
  await expect(region(page, 'The agent')).toContainText('Governed:')
  await expect(main(page).getByRole('link', { name: 'Book a refund', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
})

test('in German on a phone: the level, what it does not give and the calls without a case fit and can be read', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'gate', sponsor: 'Paula Sponsor' })
  await bench.tell('door', { area: 'gate', calls: [{ tool: 'get-invoice', invoiceId: 'INV-1' }] })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'gate', agentsAt(bench, 'gate'))
  await expect(booker(page)).toContainText('kontrolliert')
  await expect(booker(page)).toContainText('1 neuer Lauf durch die offene Tür in 24 Stunden · 1 davon ohne Fall')
  await fits(page)
  await main(page).getByRole('link', { name: 'Books refunds' }).click()
  const door = region(page, 'Die offene Tür')
  await expect(door).toContainText('1 Zugangsschlüssel öffnet ihm jetzt die Tür. Er hat in den letzten 24 Stunden 1 Lauf durch die Tür begonnen.')
  await expect(door).toContainText('1 Aufruf in den letzten 24 Stunden hat keinen Fall genannt')
  await expect(door.getByRole('heading', { name: 'Was diese Stufe nicht gibt' })).toBeVisible()
  await expect(door.getByRole('listitem')).toHaveCount(6)
  await fits(page)
  await expectAccessible(page)
  await page.goto(runsAt(bench, 'gate'))
  await expect(runsOf(page)).toContainText('offene Tür, ein Aufruf ohne Fall')
  await fits(page)
  await runsOf(page).getByRole('link').first().click()
  await expect(main(page)).toContainText('Ein Aufruf eines Agenten eines anderen Kits, ohne Fall')
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
