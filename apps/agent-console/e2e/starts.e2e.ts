/** What starts runs, with the next time of a schedule and the runs that wait in a line (RTM-7). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

const TRIGGERS = `- { id: desk, kind: manual, title: Taken back at the desk, limit: { at_once: 5, per_hour: 1 } }
  - { id: from-app, kind: event, proof: access_key }
  - { id: from-shop, kind: event, proof: signature, title: "<img src=x onerror=alert(1)>" }
  - { id: nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), when_missed: never, input: { order: "\${run.startedAt}" } }
  - { id: programs, kind: api }`

test('an operator sees every start, the address of its events, its next time and its line', async ({ context, bench }) => {
  await bench.tell('starts', { area: 'ramp', triggers: TRIGGERS, runs: 3 })
  await bench.signInAs(context, 'Olga', { ramp: ['operator'] })
  // the first of the three begins a moment later, and the page asks again only after half a minute
  const waiting = async () => (await (await context.request.get(`${bench.address}/api/v1/areas/ramp/starts`)).json()).starts[0].line.waiting
  await expect.poll(waiting).toBe(2)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/ramp/overview`)
  await page.getByRole('link', { name: 'Starts' }).click()
  await expect(page.getByRole('heading', { name: 'Starts' })).toBeFocused()

  const starts = page.getByRole('region', { name: 'returns of orders' }).getByRole('listitem')
  await expect(starts).toHaveCount(5)
  const [desk, fromApp, fromShop, nightly, programs] = [starts.nth(0), starts.nth(1), starts.nth(2), starts.nth(3), starts.nth(4)]
  await expect(desk).toContainText('A person starts it.')
  await expect(desk).toContainText('At most 5 runs at once, one run in an hour.')
  await expect(desk).toContainText('2 runs wait in line, the first since')
  await expect(fromApp).toContainText('The sender shows an access key.')
  await expect(fromApp.getByRole('code')).toHaveText(`${bench.address}/api/v1/events/ramp.orders.returns.from-app`)
  await expect(fromApp).not.toContainText('secret')
  // A title is only text, and what stops all events of a start is said
  await expect(fromShop.getByRole('heading')).toHaveText('<img src=x onerror=alert(1)>')
  await expect(fromShop).toContainText('The settings of the Runtime name no secret for it, so all of its events are refused.')
  await expect(nightly).toContainText('30 2 * * * in Europe/Berlin · a time that was missed is left out')
  await expect(nightly).toContainText(/Next on \d+ \w+ \d{4} at 02:30$/)
  await expect(programs).toContainText('A program starts it, with an access key.')
  await expectAccessible(page)
})

test('a schedule that something holds says since when, on a phone and in German too', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'legal', heldSince: '2026-12-24T01:30:00Z', triggers: `- { id: ${'very-long-name-'.repeat(3)}nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), input: { order: "\${run.startedAt}" } }` })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Olga', { legal: ['auditor'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/legal/starts`)
  await expect(page.getByRole('heading', { name: 'Auslöser' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('Fällig seit 24. Dezember 2026 um 02:30. Ein Stopp hält ihn auf')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectAccessible(page)
  await context.close()
})

test('an area without a release says so', async ({ context, bench }) => {
  await bench.signInAs(context, 'Olga', { quality: ['builder'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/quality/starts`)
  await expect(page.getByText('No active release has a workflow that something starts.')).toBeVisible()
  await expectAccessible(page)
})
