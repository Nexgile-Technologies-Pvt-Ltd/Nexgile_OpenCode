/** What starts runs, with the next time of a schedule and the runs that wait in a line (RTM-7). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const TRIGGERS = `- { id: desk, kind: manual, title: Taken back at the desk, limit: { at_once: 5, per_hour: 1 } }
  - { id: from-app, kind: event, proof: access_key }
  - { id: from-shop, kind: event, proof: signature, title: "<img src=x onerror=alert(1)>" }
  - { id: nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), when_missed: never, input: { order: "\${run.startedAt}" } }
  - { id: programs, kind: api }`

test('an operator sees every start, the address of its events, its next time and its line', async ({ context, bench }) => {
  await bench.asWritten('ramp')
  await bench.tell('starts', { area: 'ramp', triggers: TRIGGERS, runs: 3 })
  await bench.signInAs(context, 'Olga', { ramp: ['operator'] })
  // the first of the three begins a moment later, and the page asks again only after half a minute
  const waiting = async () => (await (await context.request.get(`${bench.address}/api/v1/areas/ramp/starts`)).json()).starts[0].line.waiting
  await expect.poll(waiting).toBe(2)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/ramp/overview`)
  await page.getByRole('link', { name: 'Starts' }).click()
  await expect(page.getByRole('heading', { name: 'Starts' })).toBeFocused()

  const starts = page.getByRole('region', { name: 'Take back an order · orders' }).getByRole('listitem')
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
  // so few of them stand on one screen
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expectAccessible(page)
})

test('among many starts a person finds one by its name or by its workflow, and the way back leads to the search', async ({ context, bench }) => {
  await bench.asWritten('fort')
  const triggers = Array.from({ length: 11 }, (_, index) => `- { id: desk-${index + 1}, kind: manual, title: Counter number ${index + 1} }`).join('\n  ')
  await bench.tell('starts', { area: 'fort', triggers })
  await bench.signInAs(context, 'Olga', { fort: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/fort/starts`)
  const starts = page.getByRole('main').getByRole('listitem')
  const find = async (words: string) => {
    await page.getByRole('searchbox', { name: 'Workflow, package or start' }).fill(words)
    await page.keyboard.press('Enter')
  }
  await expect(starts).toHaveCount(11)
  await expectAccessible(page)
  for (const [words, count] of [['NUMBER 1', 3], ['desk-7', 1], ['take back an ORDER', 11], ['returns', 11], ['orders', 11]] as const) {
    await find(words)
    await expect(starts, words).toHaveCount(count)
  }
  await find('number 7')
  await expect(starts.getByRole('heading')).toHaveText(['Counter number 7'])
  await expect(page.getByRole('searchbox')).toBeFocused()
  await starts.getByRole('link', { name: 'Start “Counter number 7”' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Start: Take back an order')
  await page.goBack()
  await expect(page.getByRole('searchbox')).toHaveValue('number 7')
  await expect(starts).toHaveCount(1)
  await find('counter number 12')
  await expect(page.getByText('No start fits. The search looks at the workflow, the package and the name of the start.').first()).toBeVisible()
  await expect(starts).toHaveCount(0)
  await expectAccessible(page)
  // nothing asked is all of them again
  await find('')
  await expect(starts).toHaveCount(11)
  await expect(page).toHaveURL(/\/areas\/fort\/starts$/)
})

test('a schedule that something holds says since when, on a phone and in German too', async ({ browser, bench }) => {
  await bench.asWritten('legal')
  await bench.tell('starts', { area: 'legal', heldSince: '2026-12-24T01:30:00Z', triggers: `- { id: ${'very-long-name-'.repeat(3)}nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), input: { order: "\${run.startedAt}" } }` })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Olga', { legal: ['auditor'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/legal/starts`)
  await expect(page.getByRole('heading', { name: 'Auslöser' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('listitem')).toContainText('Fällig seit 24. Dezember 2026 um 02:30. Ein Stopp hält ihn auf')
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('an area without a release says so', async ({ context, bench }) => {
  await bench.asWritten('quality')
  await bench.signInAs(context, 'Olga', { quality: ['builder'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/quality/starts`)
  await expect(page.getByText('No active release has a workflow that something starts. An administrator installs and activates one under “Releases”.')).toBeVisible()
  await expectAccessible(page)
})

test('a start that waits for a ready connection says what for, how the Runtime hears of it, and what holds it up, in both languages', async ({ context, bench }) => {
  await bench.asWritten('bakery')
  await bench.tell('appStarts', { area: 'bakery' })
  await bench.signInAs(context, 'Olga', { bakery: ['operator'] })
  // the Runtime has asked for both once: the page itself asks again only after half a minute
  const asked = async () => (await (await context.request.get(`${bench.address}/api/v1/areas/bakery/starts`)).json()).starts.map(({ app }: { app: { askedAt: string | null; problem: { code: string } | null } }) => (app.askedAt ? 'yes' : app.problem?.code))
  await expect.poll(asked, { timeout: 20_000 }).toEqual(['no_secret', 'yes'])
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/bakery/starts`)
  const starts = page.getByRole('region', { name: 'Take back an order · orders' }).getByRole('listitem')
  await expect(starts).toHaveCount(2)
  const [works, waits] = [starts.filter({ hasText: 'with-key' }), starts.filter({ hasText: 'to-dos' })]
  await expect(works).toContainText('Something that happens in another system starts it.')
  await expect(works).toContainText('Todoist: A task was finished. The connection is “with-key”.')
  await expect(works).toContainText(/The Runtime asks Todoist every 5 minutes what is new\. Last answer on \d+ \w+ \d{4} at \d+:\d+\./)
  await expect(works.getByRole('code')).toHaveText(`${bench.address}/api/v1/connection-events/bakery.with-key`)
  // the key of a person proves no event, and that is no fault: the Runtime asks
  await expect(works).toContainText('The settings of the connection do not say yet how its events show who sent them')
  await expect(waits).toContainText('No answer came yet.Nobody can ask Todoist now, because the connection has no account and no key yet. What happens until then is not lost.')
  await expect(waits).not.toContainText('do not say yet how its events show')
  await expect(waits.getByRole('link', { name: 'Write the address down in Todoist' })).toHaveAttribute('href', 'https://app.todoist.com/app/settings/integrations/app-management')
  await expect(starts.getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(works).toContainText('Todoist: Eine Aufgabe wurde erledigt. Die Verbindung ist „with-key“.')
  await expect(works).toContainText('Die Runtime fragt Todoist alle 5 Minuten, was es Neues gibt.')
  await expect(waits).toContainText('Niemand kann Todoist jetzt fragen')
})
