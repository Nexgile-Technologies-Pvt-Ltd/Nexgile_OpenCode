/** A schedule whose run is tried again as a whole when it fails, in the Console with the real Runtime (STP-5, #2173): the form, the history, both buttons, the page of a run, and who may what. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const NIGHTLY = 'repairs.repair.nightly'
const REASON = 'Reason, for the record'
const FIVE = '{ times: 5, pause: 30m, longer: true, not_after: "06:00", errors: [any] }'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page) => page.locator(`[data-schedule="${NIGHTLY}"]`)
const its = (page: Page) => main(page).getByRole('region', { name: /^When “.+” starts$/ })
const tries = (page: Page) => its(page).getByRole('group', { name: 'When it fails, try again' })
const field = (page: Page, name: string) => tries(page).getByRole('combobox', { name, exact: true })
const history = (page: Page) => main(page).getByRole('region', { name: /^History of “/ })
const times = (page: Page) => history(page).locator('[data-start]')
const openTries = (page: Page) => page.locator('[data-open-tries]')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const card = (page: Page) => main(page).getByRole('region', { name: 'Tries of this run' })
/** Two o'clock in the night so many days ago, in the time zone of the made-up areas. */
const night = (back: number): string => {
  const day = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
  const utc = Date.parse(`${day}T02:00:00Z`)
  const there = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric' }).format(utc)
  return new Date(utc - (Number(there) - 2) * 3_600_000).toISOString()
}

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator', 'operator'], name = 'Adam Admin', path = `starts/clock?open=${NIGHTLY}` } = {}) {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return {
    page,
    async api(method: string, of: string, data?: object): Promise<{ status: number; body: any }> {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
/** `says`: what the dialog says of the schedule before anybody agrees to it. */
async function keep(page: Page, reason: string, says = ''): Promise<void> {
  await its(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(dialog(page)).toContainText(says)
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Keep it' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator says how a schedule is tried again, with the keyboard and without a release, and takes it back', async ({ context, bench }) => {
  await bench.tell('nights', { area: 'dusk', safeAgain: 'from_failed_step' })
  const { page, api } = await open(bench, context, 'dusk')
  const kept = async () => (await api('GET', `schedules/${NIGHTLY}`)).body
  // without a word about it nothing is tried again, and nothing more is asked
  await expect(field(page, 'How often')).toHaveValue('0')
  await expect(tries(page).getByRole('combobox')).toHaveCount(1)
  await expect(tries(page).getByRole('switch')).toHaveCount(0)
  await expect(history(page)).toBeVisible()
  await expect(history(page).getByRole('columnheader', { name: 'Tries' })).toHaveCount(0)

  await field(page, 'How often').focus()
  await page.keyboard.type('5')
  await expect(field(page, 'How often')).toHaveValue('5')
  await expect(field(page, 'Pause')).toHaveValue('30m true')
  await page.keyboard.press('Tab')
  await expect(field(page, 'Pause')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(field(page, 'Not after')).toBeFocused()
  await field(page, 'Not after').selectOption('06:00')
  await page.keyboard.press('Tab')
  await expect(field(page, 'A new run')).toBeFocused()
  await expect(field(page, 'A new run')).toHaveValue('from_failed_step')
  const chips = tries(page).getByRole('group', { name: 'After which failures' }).getByRole('button')
  await expect(chips).toHaveText(['A system was away ✓', 'Time was up ✓', 'Any, but no refusal by a rule or a person'])
  await page.keyboard.press('Tab')
  await expect(chips.nth(0)).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Space')
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(tries(page).getByRole('switch', { name: 'Tell the operators at each try.' })).toBeFocused()
  await expect(tries(page)).toContainText('Now: only after the last one.')
  await expectAccessible(page)
  await keep(page, 'The bank rests from two to four', 'tried again up to 5 times when it fails, first after 30 minutes, then later each time')
  await hears(page, 'Kept. It holds from now on.')
  // what is as it is without a word is not written down: the package says how a try begins, and both failures count anyway
  const WHOLE = { times: 5, pause: '30m', longer: true, notAfter: '06:00' }
  expect((await kept()).schedule.tryAgain).toEqual(WHOLE)

  // it stands there after the page has come again, the history has a place for the tries, and a change of something else leaves it as it is
  await bench.tell('night', { area: 'dusk', books: ['there'] })
  await page.reload()
  await expect(field(page, 'How often')).toHaveValue('5')
  await expect(field(page, 'Not after')).toHaveValue('06:00')
  await expect(history(page).getByRole('columnheader', { name: 'Tries' })).toBeVisible()
  await its(page).getByRole('textbox', { name: 'Title' }).fill('Close of the books')
  await keep(page, 'It is called so')
  expect((await kept()).schedule).toMatchObject({ title: 'Close of the books', tryAgain: WHOLE })

  // a time of one's own, one kind of failure alone, always the same pause, and each try told
  await field(page, 'Pause').selectOption('1h false')
  await field(page, 'Not after').selectOption('Another time …')
  await tries(page).getByLabel('The time after which no try begins').fill('05:45')
  await chips.nth(0).click()
  await field(page, 'A new run').selectOption('Only when nothing was changed outside')
  await tries(page).getByRole('switch', { name: 'Tell the operators at each try.' }).click()
  await expect(tries(page)).toContainText('Now: at each one that failed.')
  await keep(page, 'The books close at six', 'tried again up to 5 times when it fails, 1 hour later')
  expect((await kept()).schedule.tryAgain).toEqual({ times: 5, pause: '1h', notAfter: '05:45', errors: ['time_up'], begins: 'unchanged', tellEach: true })
  await page.reload()
  await expect(field(page, 'Not after')).toHaveValue('05:45')
  await field(page, 'Not after').selectOption('Another time …')
  await expect(tries(page).getByLabel('The time after which no try begins')).toHaveValue('05:45')

  // the area keeps what it was and what it is, and why
  await page.goto(`${bench.address}/areas/dusk/changes`)
  await expect(main(page)).toContainText('The books close at six')
  await page.goBack()
  await main(page).getByRole('button', { name: 'As the package says' }).click()
  await dialog(page).getByLabel(REASON).fill('Not needed any more')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'As the package says' }).click()
  await expect(field(page, 'How often')).toHaveValue('0')
  expect((await kept()).schedule.tryAgain).toBeNull()
})

test('what is not whole is said at its field, and what the package does not allow cannot be chosen', async ({ context, bench }) => {
  await bench.tell('nights', { area: 'cockcrow', tryAgain: '{ times: 2, not_after: 90m }' })
  const { page, api } = await open(bench, context, 'cockcrow')
  // what the package says stands there, also a span that is not in the list
  await expect(field(page, 'How often')).toHaveValue('2')
  await expect(field(page, 'Not after')).toHaveValue('90m')
  await expect(field(page, 'Not after').locator('option:checked')).toHaveText('90 minutes after its time')
  // the package does not say that this work can be done again
  await expect(field(page, 'A new run').locator('option')).toHaveCount(3)
  await expect(field(page, 'A new run').locator('option:disabled')).toHaveCount(2)
  await expect(tries(page)).toContainText('The other ways are there when the package says that this work can be done again safely.')

  await field(page, 'Not after').selectOption('Another time …')
  const chips = tries(page).getByRole('group', { name: 'After which failures' }).getByRole('button')
  await chips.nth(0).click()
  await chips.nth(1).click()
  await its(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(tries(page)).toContainText('Write the time after which no try begins.')
  await expect(tries(page)).toContainText('Choose at least one kind of failure.')
  await expect(tries(page).getByLabel('The time after which no try begins')).toHaveAttribute('aria-invalid', 'true')
  await expectAccessible(page)
  await tries(page).getByLabel('The time after which no try begins').fill('04:30')
  await expect(tries(page)).not.toContainText('Write the time after which no try begins.')
  await chips.nth(2).click()
  await keep(page, 'Any failure is one too many')
  expect((await api('GET', `schedules/${NIGHTLY}`)).body.schedule.tryAgain).toMatchObject({ times: 2, notAfter: '04:30', errors: ['any'] })

  // past the page, the Runtime refuses it too
  const { setting } = (await api('GET', `schedules/${NIGHTLY}`)).body
  const refused = await api('PUT', `settings/${setting.name}`, { value: { ...setting.value, tryAgain: { times: 2, begins: 'from_start' } }, replaces: setting.change.number, reason: 'Try it' })
  expect(refused.status).toBe(400)
  expect(JSON.stringify(refused.body)).toMatch(/tryAgain/)
  // and never again: the others are gone, and stay gone
  await field(page, 'How often').selectOption('Never')
  await expect(tries(page).getByRole('combobox')).toHaveCount(1)
  await keep(page, 'We look ourselves')
  expect((await api('GET', `schedules/${NIGHTLY}`)).body.schedule.tryAgain).toBeNull()
  await page.reload()
  await expect(field(page, 'How often')).toHaveValue('0')
})

test('the history shows the tries of each night, a night that waits for a person leads on, and both buttons do what they say', async ({ context, bench }) => {
  test.slow()
  const area = 'midnight'
  await bench.tell('nights', { area, tryAgain: FIVE })
  await bench.tell('night', { area, books: ['after_part'], at: night(5) })
  await bench.tell('night', { area, books: ['there'], at: night(3) })
  await bench.tell('night', { area, books: ['away', 'away', 'there'], at: night(2) })
  const late = new Date(Date.now() + 20 * 60_000)
  await bench.tell('night', { area, books: ['away'], at: night(1), nextAt: late.toISOString() })
  const { page, api } = await open(bench, context, area)
  await expect(times(page)).toHaveCount(4)
  const [waits, third, well, asks] = [0, 1, 2, 3].map((index) => times(page).nth(index)) as [ReturnType<typeof times>, ReturnType<typeof times>, ReturnType<typeof times>, ReturnType<typeof times>]
  await expect(waits.locator('[data-try]')).toHaveText([/^02:00 failed · ledgerly was away$/])
  await expect(waits).toContainText(/tried again at .*\d\d:\d\d/)
  await expect(third.locator('[data-try]')).toHaveText([/^02:00 failed · ledgerly was away$/, /^02:30 failed · ledgerly was away$/, /^03:30 done$/])
  await expect(third).toContainText('done at the third try')
  await expect(well.locator('[data-try]')).toHaveText([/^02:00 done$/])
  await expect(asks).toContainText('No new run: 1 action was done outside already.')
  await expect(asks.getByRole('link', { name: /^Go on from the step, run of / })).toBeVisible()
  // the list alone says how the last night stands, and leads to its last run
  await expect(row(page).getByRole('link', { name: /02:00: tried again at .*\d\d:\d\d/ })).toBeVisible()
  await expect(openTries(page)).toHaveCount(1)
  await expect(openTries(page)).toContainText('Tries are open now')
  await expect(openTries(page)).toContainText(/Next at .*\d\d:\d\d/)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  // each try leads to its run, and the page of each run shows all of them
  await third.getByRole('link', { name: 'Run of 02:30' }).click()
  await expect(card(page).locator('[data-try]')).toHaveCount(3)
  await expect(card(page).locator('[data-try]').nth(1)).toContainText('(this run)')
  await expect(card(page).locator('[data-try]').nth(1).getByRole('link')).toHaveCount(0)
  await expect(card(page)).toContainText('done at the third try')
  await expect(card(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await page.goBack()
  // whoever goes on by hand comes to the step that failed
  await asks.getByRole('link', { name: /^Go on from the step, run of / }).click()
  await expect(page).toHaveURL(/\/runs\/[^/]+\/repeat|repeat=|again/)
  await page.goBack()
  // the night that went well has no word about tries on the page of its run
  await well.getByRole('link', { name: 'Run of 02:00' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page)).toContainText('Done')
  await expect(card(page)).toHaveCount(0)
  await page.goBack()

  // the next one now
  await bench.tell('booksAre', { area, books: 'away' })
  await openTries(page).getByRole('button', { name: 'Try now' }).press('Enter')
  await expect(dialog(page)).toContainText('nothing is done twice')
  await expect(dialog(page)).toContainText('It counts as one of the tries.')
  await expectAccessible(page)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Try now' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The next try has begun.')
  await expect(main(page).getByRole('link', { name: 'Look at the run' })).toBeVisible()
  await expect(waits.locator('[data-try]')).toHaveCount(2)
  await expect(waits.locator('[data-try]').nth(1)).toContainText('begun by Adam Admin')
  await expect(waits.locator('[data-try]').nth(1)).toContainText('failed · ledgerly was away')
  await expect(openTries(page).getByRole('button', { name: 'Try now' })).toBeVisible()

  // and no more of them
  await openTries(page).getByRole('button', { name: 'Stop the tries' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Stop the tries' }).click()
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByLabel(REASON).fill('The bank is closed today <b>')
  await dialog(page).getByRole('button', { name: 'Stop the tries' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The tries are stopped.')
  await expect(openTries(page)).toHaveCount(0)
  await expect(waits).toContainText('Adam Admin stopped the tries')
  await expect(row(page).getByRole('link', { name: /02:00: Adam Admin stopped the tries/ })).toBeVisible()
  await expectAccessible(page)
  const { series } = (await api('GET', `runs/${(await api('GET', `schedules/${NIGHTLY}/starts`)).body.starts[0].run.id}/tries`)).body
  expect(series).toMatchObject({ state: 'stopped', why: 'by_person', next: null })
  expect(series.tries).toHaveLength(2)
  expect((await api('POST', `runs/${series.id}/tries/now`)).body.error).toMatchObject({ code: 'conflict' })
})

test('Problems leaves out what is tried again, and what went well in the end; when the last try has failed, one run stands there and one entry', async ({ context, bench }) => {
  const area = 'gloaming'
  await bench.tell('nights', { area, tryAgain: '{ times: 1, pause: 10h }' })
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
  await bench.tell('night', { area, books: ['away', 'there'], at: inHours(-3) })
  const { page } = await open(bench, context, area, { path: 'problems' })
  const failed = page.getByRole('region', { name: 'Runs that failed in the last 24 hours' })
  const entry = page.getByRole('region', { name: 'What the Runtime has noticed' }).getByRole('listitem').filter({ hasText: 'A run failed, and it is not tried again any more' })
  // its agents have nobody who answers for them: that stands there as soon as the Runtime has answered
  const nothingOfTheRuns = async (): Promise<void> => {
    await expect(page.getByRole('region', { name: 'Agents' }).getByRole('listitem').first()).toBeVisible()
    await expect(page.getByText('Loading…')).toHaveCount(0)
    await expect(failed).toHaveCount(0)
    await expect(entry).toHaveCount(0)
  }
  await nothingOfTheRuns()
  await bench.tell('night', { area, books: ['away'], at: inHours(-2), nextAt: inHours(1) })
  await page.reload()
  await nothingOfTheRuns()
  await bench.tell('night', { area, books: ['away', 'away'], at: inHours(-1) })
  await page.reload()
  await expect(failed.getByRole('listitem')).toHaveCount(1)
  await expect(entry).toHaveCount(1)
  await expectAccessible(page)
})

test('on the page of a run its tries stand too, and a try begins from there', async ({ context, bench }) => {
  const area = 'moonrise'
  await bench.tell('nights', { area, tryAgain: '{ times: 1, pause: 10h }' })
  const { run } = await bench.tell('night', { area, books: ['away'] }) as { run: string }
  const { page } = await open(bench, context, area, { path: `runs/${run}` })
  await expect(card(page).locator('[data-try]')).toHaveCount(1)
  await expect(card(page)).toContainText('and it is the last one')
  await bench.tell('booksAre', { area, books: 'there' })
  await card(page).getByRole('button', { name: 'Try now' }).click()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Try now' }).click()
  await hears(page, 'The next try has begun.')
  await expect(card(page).locator('[data-try]')).toHaveCount(2)
  await expect(card(page)).toContainText('done at the second try')
  await expect(card(page).getByRole('button')).toHaveCount(0)
  await card(page).getByRole('link', { name: 'Look at the run' }).click()
  await expect(page).not.toHaveURL(new RegExp(run))
  await expect(card(page).locator('[data-try]').nth(1)).toContainText('(this run)')
  await expect(card(page).locator('[data-try]').nth(0).getByRole('link')).toBeVisible()
  // the run says itself that it is a try
  await expect(main(page)).toContainText(/tried again|second try/i)
  await expectAccessible(page)

  // two people press at once: one begins it, the other hears so, and nothing begins twice
  await bench.tell('night', { area, books: ['away'] })
  await page.goto(`${bench.address}/areas/${area}/starts/clock?open=${NIGHTLY}`)
  const other = await context.newPage()
  await other.goto(page.url())
  for (const one of [page, other]) {
    await openTries(one).getByRole('button', { name: 'Try now' }).click()
    await expect(dialog(one)).toBeVisible()
  }
  await settled(other)
  await Promise.all([page, other].map((one) => dialog(one).getByRole('button', { name: 'Try now' }).click()))
  // it hears so in the answer, or the page has asked again a moment before the press arrives and has closed the question
  const said = async (one: Page): Promise<string> => {
    const words = one.getByText(/The next try has begun\.|No try waits any more|The question is closed, because the page has changed/)
    await expect(words.first()).toBeVisible()
    return (await words.first().textContent())!.includes('begun') ? 'begun' : 'too late'
  }
  expect((await Promise.all([said(page), said(other)])).sort()).toEqual(['begun', 'too late'])
  await page.reload()
  await expect(times(page).first().locator('[data-try]')).toHaveCount(2)
})

test('the list says how the last night ended with all of its tries, and a run that an operator lets go on after the last one ends the night well', async ({ context, bench }) => {
  test.slow()
  const area = 'smallhours'
  await bench.tell('nights', { area, tryAgain: '{ times: 1, pause: 30m, errors: [any] }' })
  await bench.tell('night', { area, books: ['away', 'there'], at: night(2) })
  const { page, api } = await open(bench, context, area, { path: 'starts/clock' })
  const line = main(page).getByRole('row').filter({ hasText: 'Close of the day' })
  await expect(line).toContainText(/02:00: done at the second try/)
  const { schedules } = (await api('GET', 'schedules')).body
  expect(schedules[0].last).toMatchObject({ run: { state: 'failed' }, series: { state: 'done', tries: [{ state: 'failed' }, { state: 'done' }] } })
  // it leads to the run that did the work
  await line.getByRole('link', { name: /02:00/ }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${schedules[0].last.series.tries[1].runId}`))

  await bench.tell('night', { area, books: ['away', 'away'], at: night(1) })
  await page.goto(`${bench.address}/areas/${area}/starts/clock`)
  await expect(line).toContainText(/02:00: .*last try/)
  await expectAccessible(page)
  const troubles = async () => (await api('GET', 'troubles')).body.troubles.filter(({ code }: any) => code === 'tries.over').length
  expect(await troubles()).toBe(1)
  await bench.tell('booksAre', { area, books: 'there' })
  await line.getByRole('link', { name: /02:00/ }).click()
  await main(page).getByRole('button', { name: 'Try the step again' }).click()
  await dialog(page).getByLabel('Why?').fill('It answers again')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Try again now' }).click()
  await expect(card(page)).toContainText('done at the second try')
  await expect.poll(troubles).toBe(0)
  await page.goto(`${bench.address}/areas/${area}/starts/clock`)
  await expect(line).toContainText(/02:00: done at the second try/)
})

test('the answer of “Try now” gets lost, and the person presses again: one try has begun, and the page says so', async ({ context, bench }) => {
  const area = 'afterglow'
  await bench.tell('nights', { area, tryAgain: '{ times: 5, pause: 10h }' })
  const { run } = await bench.tell('night', { area, books: ['away'] }) as { run: string }
  const { page, api } = await open(bench, context, area)
  let isAway = false
  await page.route('**/api/v1/**', async (route) => {
    if (!isAway) return route.fallback()
    // it arrives, and nothing comes back
    if (route.request().url().endsWith('/tries/now')) await route.fetch()
    return route.abort()
  })
  await openTries(page).getByRole('button', { name: 'Try now' }).click()
  await settled(page)
  isAway = true
  const now = dialog(page).getByRole('button', { name: 'Try now' })
  await now.click()
  await expect(dialog(page)).toContainText('No answer came, so nobody knows yet whether the try has begun.')
  // it has failed as well meanwhile, so the next one waits already
  await expect.poll(async () => { const { state, tries: all } = (await api('GET', `runs/${run}/tries`)).body.series; return [state, all.length] }).toEqual(['waits', 2])
  isAway = false
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The next try has begun.')
  await expect(times(page).first().locator('[data-try]')).toHaveCount(2)
  expect((await api('GET', `runs/${run}/tries`)).body.series.tries).toHaveLength(2)

  // and this time the second press is there before the page has asked again
  await bench.tell('booksAre', { area, books: 'there' })
  await openTries(page).getByRole('button', { name: 'Try now' }).click()
  await settled(page)
  isAway = true
  await now.click()
  await expect(dialog(page)).toContainText('No answer came, so nobody knows yet whether the try has begun.')
  await expect.poll(async () => (await api('GET', `runs/${run}/tries`)).body.series.state).toBe('done')
  await page.unroute('**/api/v1/**')
  await page.route('**/schedules/**', (route) => route.abort())
  await now.click()
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The next try has begun.')
  await page.unroute('**/schedules/**')
  await expect(times(page).first()).toContainText('done at the third try')
  expect((await api('GET', `runs/${run}/tries`)).body.series.tries).toHaveLength(3)
})

test('who sees what: an auditor and a builder read, a person who only starts something does not, and nobody of another area hears of it', async ({ browser, bench }) => {
  const area = 'owlery'
  await bench.tell('nights', { area, tryAgain: FIVE })
  const { run } = await bench.tell('night', { area, books: ['away'], at: night(1), nextAt: new Date(Date.now() + 3_600_000).toISOString() }) as { run: string }
  for (const role of ['auditor', 'builder', 'approver']) {
    const context = await browser.newContext()
    const { page, api } = await open(bench, context, area, { roles: [role], name: `Ada ${role}` })
    await expect(times(page)).toHaveCount(1)
    await expect(openTries(page)).toContainText('Tries are open now')
    await expect(main(page).getByRole('button', { name: /^(Try now|Stop the tries)$/ })).toHaveCount(0)
    expect((await api('POST', `runs/${run}/tries/now`)).status).toBe(403)
    expect((await api('POST', `runs/${run}/tries/stop`, { reason: 'I may not' })).status).toBe(403)
    await expectAccessible(page)
    await context.close()
  }
  // whoever has a role of the package alone sees neither the history nor a run that is not theirs, and somebody of another area hears of nothing
  for (const [name, roles, hears] of [['Paula Plain', { [area]: ['employee'] }, [404, 403, 403]], ['Fred Foreign', { dusk: ['administrator', 'operator'] }, [404, 404, 404]]] as const) {
    const context = await browser.newContext()
    await bench.signInAs(context, name, roles as unknown as Record<string, string[]>)
    const page = await context.newPage()
    const at = `${bench.address}/api/v1/areas/${area}/runs/${run}/tries`
    const headers = { origin: new URL(bench.address).origin }
    const answers = [await page.request.get(at), await page.request.post(`${at}/now`, { headers }), await page.request.post(`${at}/stop`, { headers, data: { reason: 'None of mine' } })]
    expect({ name, answers: answers.map((one) => one.status()) }).toEqual({ name, answers: hears })
    await page.goto(`${bench.address}/areas/${area}/starts/clock?open=${NIGHTLY}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText('Close of the day')).toHaveCount(0)
    await context.close()
  }
})

test('a thousand nights with their tries: each page is there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  const area = 'nightfall'
  await bench.tell('nights', { area, tryAgain: FIVE })
  await bench.tell('night', { area, books: ['away', 'away', 'there'], at: night(1) })
  await bench.tell('nightsBefore', { area, count: 999 })
  const { page } = await open(bench, context, area)
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/${area}/starts/clock?open=${NIGHTLY}`)
    await expect(times(page).first().locator('[data-try]')).toHaveCount(3)
    took.push(Date.now() - from)
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`1,000 nights with 3,000 runs: p50 ${took[10]} ms, p95 ${p95} ms`)
  expect(p95).toBeLessThan(1000)
  const newest = await times(page).first().getAttribute('data-start')
  await history(page).getByRole('button', { name: 'Older' }).click()
  await expect(times(page).first()).not.toHaveAttribute('data-start', newest!)
  await expect(times(page).first()).toContainText('done at the third try')
  await expect(openTries(page)).toHaveCount(0)
  await expectAccessible(page)
})

for (const { width, scheme } of [{ width: 390, scheme: 'light' }, { width: 320, scheme: 'dark' }] as const) {
  test(`on a phone of ${width} pixels, in German and ${scheme}: the form, the tries and the buttons fit`, async ({ browser, bench }) => {
    const area = width === 390 ? 'daybreak' : 'twilight'
    await bench.tell('nights', { area, tryAgain: FIVE, safeAgain: 'from_failed_step', title: `Donaudampfschifffahrtsgesellschaft ${'x'.repeat(100)} 🗓️ مراجعة` })
    await bench.tell('night', { area, books: ['away', 'away', 'there'], at: night(2) })
    const { run } = await bench.tell('night', { area, books: ['away'], at: night(1), nextAt: new Date(Date.now() + 3_600_000).toISOString() }) as { run: string }
    const context = await browser.newContext({ locale: 'de-DE', colorScheme: scheme, viewport: { width, height: 760 }, hasTouch: true })
    const { page } = await open(bench, context, area)
    const part = main(page).getByRole('group', { name: 'Wenn es fehlschlägt, noch einmal versuchen' })
    await expect(part.getByRole('combobox')).toHaveCount(4)
    await expect(main(page)).toContainText('fertig beim dritten Versuch')
    for (const wide of [1440, 1280, 1024, 768, 640, width]) {
      await page.setViewportSize({ width: wide, height: 760 })
      await fits(page)
    }
    await expectAccessible(page)
    await openTries(page).getByRole('button').last().click()
    await expect(dialog(page)).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
    await expect(page.locator('[data-tries] [data-try]')).toHaveCount(1)
    await fits(page)
    await expectAccessible(page)
    await context.close()
  })
}
