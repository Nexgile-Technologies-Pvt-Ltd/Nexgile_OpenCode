/** The schedules of an area in the Console with the real Runtime (FLW-1, #2062): changed and made without a release, started by hand, paused, looked at, and what is said when something does not fit. */
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits as hasRoom } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, id: string) => page.locator(`[data-schedule="${id}"]`)
const form = (page: Page, name: string | RegExp) => main(page).getByRole('region', { name })
const past = (page: Page, title: string) => main(page).getByRole('region', { name: `History of “${inItsPlace(title)}”` })
/** What comes next, one beside the other. */
const next = (page: Page) => main(page).getByRole('list', { name: 'The next five' }).getByRole('listitem')
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
/** The page does not scroll sideways, no field sticks out of its box, and no word of a button is broken in two. */
async function fits(page: Page): Promise<void> {
  await hasRoom(page)
  expect(await page.evaluate(() => [...document.querySelectorAll('main section :is(select, input:not([type=radio], [type=checkbox]), textarea, button)')].filter((one) => one.checkVisibility() && one.getBoundingClientRect().right > one.closest('section')!.getBoundingClientRect().right + 0.5).map((one) => one.getAttribute('aria-label') ?? one.outerHTML.slice(0, 80)))).toEqual([])
  expect(await page.evaluate(() => [...document.querySelectorAll('main table :is(button, a[aria-label])')].flatMap((one) => [...one.childNodes]).flatMap((text) => {
    if (!(text instanceof Text)) return []
    return [...text.data.matchAll(/\S+/g)].filter(({ 0: word, index }) => {
      const range = document.createRange()
      range.setStart(text, index)
      range.setEnd(text, index + word.length)
      return range.getClientRects().length > 1
    }).map(([word]) => word)
  }))).toEqual([])
}
const REASON = 'Reason, for the record'
const NIGHTLY = 'orders.returns.nightly'
/** Every night in the package, for all orders of the day. */
const TRIGGERS = `- { id: desk, kind: manual }
  - { id: nightly, kind: schedule, title: Every night, cron: "30 2 * * *", case_key: "\${run.id}", input: { order: "\${run.startedAt}", note: all } }`

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = '' } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/starts/clock${path}`)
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
const scheduleOf = async (api: Api, id: string): Promise<any> => (await api('GET', `schedules/${id}`)).body
/** One of the area, as another window would make it. */
async function make(api: Api, name: string, value: object, replaces: number | null = null): Promise<string> {
  const answer = await api('PUT', `settings/schedules.orders_returns__${name}`, { value: { title: 'Letters of a day', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', input: { order: { time: 'day' } }, ...value }, replaces, reason: 'For a test' })
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return `orders.returns._${name}`
}
async function keep(page: Page, reason = 'It fits better'): Promise<void> {
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
}
/** Presses a button of the list and says yes. */
async function press(page: Page, name: string, yes: string): Promise<void> {
  await main(page).getByRole('button', { name, exact: true }).click()
  await expect(dialog(page)).toBeVisible()
  await settled(page)
  await dialog(page).getByRole('button', { name: yes, exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator gives a schedule of a package other days and takes them back, with the keyboard and without a release', async ({ context, bench }) => {
  await release(bench, 'sundial')
  await bench.signInAs(context, 'Adam Admin', { sundial: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/sundial/starts`)
  await page.getByRole('navigation', { name: 'What starts something' }).getByRole('link', { name: 'By the clock' }).click()
  await expect(page).toHaveURL(/\/areas\/sundial\/starts\/clock$/)
  await expect(row(page, NIGHTLY)).toContainText(/Every nightTake back an order · Orders \d+\.\d+\.\d+/)
  await expect(row(page, NIGHTLY)).toContainText('Every day at 02:30, Berlin')
  await expect(row(page, NIGHTLY)).toContainText('Not yet')
  await expectAccessible(page)

  await row(page, NIGHTLY).getByRole('link', { name: 'Every night' }).press('Enter')
  const its = form(page, 'When “Every night” starts')
  await expect(its.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(next(page)).toHaveCount(5)
  await expect(main(page).getByRole('button', { name: 'Keep', exact: true })).toBeDisabled()
  await expect(past(page, 'Every night')).toContainText('Nothing was due yet')
  await expectAccessible(page)

  // only from Monday to Friday at two times, and on no holiday of Berlin
  await its.getByRole('combobox', { name: 'Every', exact: true }).selectOption('working day (Mo to Fr)')
  await its.locator('input[type="time"]').fill('07:00')
  await its.getByRole('button', { name: 'Another time' }).press('Enter')
  await expect(its.locator('input[type="time"]').nth(1)).toBeFocused()
  await its.locator('input[type="time"]').nth(1).fill('13:00')
  await its.getByRole('switch', { name: 'Not on public holidays of' }).press('Space')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(its.getByRole('combobox', { name: 'Country and region' })).toBeFocused()
  await expect(its).toContainText('Choose a place')
  await its.getByRole('combobox', { name: 'Country and region' }).selectOption('Germany, Berlin')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(dialog(page)).toContainText('Every working day at 07:00 and 13:00, Berlin, not on public holidays of Germany, Berlin')
  await expect(dialog(page).getByLabel(REASON)).toBeFocused()
  await expectAccessible(page)
  await page.keyboard.type('The office is closed at night')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'Kept. It holds from now on.')
  await expect(row(page, NIGHTLY)).toContainText('Every working day at 07:00 and 13:00, Berlinnot on public holidays of Germany, Berlin')
  await expect(row(page, NIGHTLY)).toContainText('07:00')

  // the area keeps who has changed it and why
  await page.goto(`${bench.address}/areas/sundial/changes`)
  await expect(main(page)).toContainText('The office is closed at night')
  await page.goBack()

  await main(page).getByRole('button', { name: 'As the package says' }).click()
  await dialog(page).getByLabel(REASON).fill('Nights are fine')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'As the package says' }).click()
  await expect(row(page, NIGHTLY)).toContainText('Every day at 02:30, Berlin')
  await expect(its.locator('input[type="time"]')).toHaveCount(1)
  await expect(main(page).getByRole('button', { name: 'As the package says' })).toHaveCount(0)
})

test('a new schedule: the form says what is missing, the clock starts it, and its history leads to the run', async ({ context, bench }) => {
  await release(bench, 'pendulum', { triggers: TRIGGERS.replace('note: all', 'kind: letter'), more: '    kind: { type: string, title: Kind, enum: [letter, parcel] }\n    day: { type: string, title: Day, maxLength: 20 }\n', needs: 'order, kind', testInput: { order: 'A-1', kind: 'letter' } })
  const { page, api } = await open(bench, context, 'pendulum')
  await main(page).getByRole('link', { name: 'New schedule' }).click()
  const its = form(page, 'New schedule')
  await expect(its.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(its).toContainText('Choose a workflow, and they stand here.')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its.getByRole('combobox', { name: 'What starts' })).toBeFocused()
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await expect(its.getByLabel('Title')).toHaveValue('Take back an order')
  await its.getByLabel('Title').fill('  ')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(its.getByLabel('Title')).toBeFocused()
  await its.getByLabel('Title').fill('<b>Letters</b> of a day 🗓️ مراجعة')

  // the clock gives one value, the form the other
  await its.locator('[data-field="input.order"]').getByRole('combobox').first().selectOption('a value that goes with the time')
  await its.getByRole('combobox', { name: 'Which one' }).selectOption('the day before')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(its).toContainText('This has to be filled in.')
  await expect(its.getByRole('radio', { name: 'letter' })).toBeFocused()
  await its.getByRole('radio', { name: 'parcel' }).check()
  await its.getByRole('combobox', { name: 'Every', exact: true }).selectOption('week')
  for (const day of ['Tuesday', 'Wednesday', 'Thursday', 'Friday']) await its.getByRole('checkbox', { name: day }).uncheck()
  await its.getByRole('combobox', { name: 'Time zone' }).selectOption('America/New_York')
  await expect(next(page)).toHaveCount(5)
  await expect(its).toContainText(/The first one begins with .*Kind: parcel/)
  await expectAccessible(page)
  await keep(page, 'Letters come on Mondays')
  await hears(page, 'The schedule is made. It starts at its next time.')
  await expect(page).toHaveURL(/open=orders\.returns\._[a-z0-9]{8}$/)
  const id = new URL(page.url()).searchParams.get('open')!
  // a title is only text
  await expect(row(page, id).getByRole('link').first()).toContainText('<b>Letters</b> of a day 🗓️ مراجعة')
  await expect(row(page, id)).toContainText('Every Monday at 07:00, New York')
  // whoever sits in Berlin sees when that is there
  await expect(row(page, id)).toContainText(/in Tokyo: /)
  await expectAccessible(page)

  await bench.tell('due', { area: 'pendulum', schedule: id })
  await expect(past(page, '<b>Letters</b> of a day 🗓️ مراجعة').getByRole('row')).toHaveCount(2, { timeout: 45_000 })
  await expect(row(page, id)).toContainText('Today, ')
  const { starts } = (await api('GET', `schedules/${id}/starts`)).body
  expect(starts).toMatchObject([{ outcome: 'started', by: null, run: { state: 'done' } }])
  await past(page, '<b>Letters</b> of a day 🗓️ مراجعة').getByRole('link', { name: /Run/ }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/pendulum/runs/${starts[0].run.id}`))
  await page.goBack()

  await main(page).getByRole('button', { name: 'Take it away' }).click()
  await dialog(page).getByLabel(REASON).fill('No letters any more')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await hears(page, 'The schedule is taken away.')
  await expect(row(page, id)).toHaveCount(0)
  await expect(page).toHaveURL(/\/areas\/pendulum\/starts\/clock$/)
})

test('an operator starts one now, pauses it, and lets it go on with the last start that was missed', async ({ context, bench }) => {
  await release(bench, 'hourglass')
  const { page, api } = await open(bench, context, 'hourglass', { roles: ['operator'], name: 'Olga' })
  const its = row(page, NIGHTLY)
  await expect(its).toContainText('Every night')
  // times are for administrators, buttons for operators
  await expect(main(page).getByRole('link', { name: 'New schedule' })).toHaveCount(0)
  await its.getByRole('link', { name: 'Every night' }).click()
  await expect(form(page, 'When “Every night” starts')).toContainText('An administrator changes this.')
  await expect(form(page, 'When “Every night” starts')).toContainText('After a breakThe last missed start is made up for')
  await expect(main(page).getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0)
  await expectAccessible(page)

  const before = (await scheduleOf(api, NIGHTLY)).schedule.nextAt
  await press(page, 'Start now: Every night', 'Start now')
  await hears(page, '“Every night” is started.')
  await expect(main(page).getByRole('button', { name: 'Start now: Every night' })).toBeFocused()
  await expect(its).toContainText('by Olga')
  await expect(past(page, 'Every night')).toContainText('started by Olga')
  // the time that was planned stays
  expect((await scheduleOf(api, NIGHTLY)).schedule).toMatchObject({ nextAt: before, last: { by: { name: 'Olga' }, run: {} } })

  await press(page, 'Pause: Every night', 'Pause')
  await hears(page, '“Every night” is paused.')
  await expect(its).toContainText('Paused by Olga')
  await expect(main(page).getByRole('button', { name: 'Go on: Every night' })).toBeFocused()
  await expectAccessible(page)
  // two nights pass, less than two days: it starts at 02:30, and from there to 03:30 two days and an hour would be a night more
  await bench.tell('due', { area: 'hourglass', schedule: NIGHTLY, at: new Date(Date.now() - 47 * 3_600_000).toISOString() })
  await bench.tell('pausedSince', { area: 'hourglass', schedule: NIGHTLY, hours: 47 })
  await page.reload()
  await main(page).getByRole('button', { name: 'Go on: Every night' }).click()
  await expect(dialog(page)).toContainText(/[23] starts were missed in the meantime, the last one: Yesterday, 02:30|[23] starts were missed in the meantime, the last one: Today, 02:30/)
  await expect(dialog(page).getByRole('radio', { name: 'Start again at the next planned time' })).toBeChecked()
  await expectAccessible(page)
  await dialog(page).getByRole('radio', { name: /^Also start one run now/ }).check()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Go on', exact: true }).click()
  // by the clock of the schedule, as its row says it, wherever the person sits
  await hears(page, /“Every night” goes on\. It starts next on \d+ \w+ \d{4} at 02:30, [^.]+\./)
  await hears(page, 'The last missed start is made up for.')
  await expect(its.getByText('On', { exact: true })).toBeVisible()
  expect((await api('GET', `schedules/${NIGHTLY}/starts`)).body.starts.filter(({ outcome }: { outcome: string }) => outcome === 'started')).toHaveLength(2)

  // a stop of the area holds it, and the page says so
  await bench.tell('stopArea', { area: 'hourglass', isOn: true })
  await page.reload()
  await expect(its).toContainText('Held by a stop')
  await main(page).getByRole('button', { name: 'Start now: Every night' }).click()
  await expect(dialog(page)).toContainText('A stop holds everything here: the run waits until somebody lifts it.')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await bench.tell('stopArea', { area: 'hourglass', isOn: false })
})

test('who sees what: an auditor reads, a builder too, somebody of a role of a package sees none, and nobody of another area hears that there is one', async ({ browser, bench }) => {
  await release(bench, 'stopwatch')
  const as = async (name: string, roles: Record<string, string[]>) => {
    const context = await browser.newContext()
    await bench.signInAs(context, name, roles)
    return { context, page: await context.newPage() }
  }
  for (const role of ['auditor', 'builder', 'approver']) {
    const { context, page } = await as(role, { stopwatch: [role] })
    await page.goto(`${bench.address}/areas/stopwatch/starts/clock?open=${NIGHTLY}`)
    await expect(row(page, NIGHTLY)).toContainText('Every day at 02:30, Berlin')
    await expect(form(page, 'When “Every night” starts')).toContainText('An administrator changes this.')
    await expect(main(page).getByRole('button', { name: /Start now|Pause|Keep/ })).toHaveCount(0)
    await expect(main(page).getByRole('link', { name: 'New schedule' })).toHaveCount(0)
    // the address of a new one opens nothing
    await page.goto(`${bench.address}/areas/stopwatch/starts/clock?new=yes`)
    await expect(row(page, NIGHTLY)).toBeVisible()
    await expect(form(page, 'New schedule')).toHaveCount(0)
    for (const [method, of] of [['POST', `schedules/${NIGHTLY}/pause`], ['POST', `schedules/${NIGHTLY}/start`], ['PUT', 'settings/schedules.orders_returns_nightly']] as const) {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/stopwatch/${of}`, { method, headers: { origin: new URL(bench.address).origin, 'idempotency-key': crypto.randomUUID() }, data: method === 'PUT' ? { value: { at: ['0 7 * * *'] }, replaces: null, reason: 'For a test' } : {} })
      expect(answer.status(), `${role} ${of}`).toBe(403)
    }
    await context.close()
  }
  const mia = await as('Mia', { stopwatch: ['shop'] })
  await mia.page.goto(`${bench.address}/areas/stopwatch/starts/clock`)
  await expect(mia.page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(mia.page.getByText('Every night')).toHaveCount(0)
  await expect(mia.page.getByRole('link', { name: 'By the clock' })).toHaveCount(0)
  const stranger = await as('Stranger', { sundial: ['administrator'] })
  expect((await stranger.page.request.get(`${bench.address}/api/v1/areas/stopwatch/schedules`)).status()).toBe(404)
  expect((await stranger.page.request.get(`${bench.address}/api/v1/areas/sundial/schedules/${encodeURIComponent('orders.returns._nobody00')}`)).status()).toBe(404)
  await Promise.all([mia.context.close(), stranger.context.close()])
})

test('where two people have to agree, a new schedule and other times wait until a second administrator has said yes', async ({ context, browser, bench }) => {
  await release(bench, 'belltower')
  const { page, api } = await open(bench, context, 'belltower', { path: '?new=yes' })
  const its = form(page, 'New schedule')
  await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
  await its.getByRole('textbox', { name: 'Title' }).fill('Monthly report')
  await its.getByRole('combobox', { name: 'Every', exact: true }).selectOption('month')
  await its.locator('[data-field="input.order"]').getByRole('combobox').first().selectOption('a value that goes with the time')
  await main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree before it holds.')
  await dialog(page).getByLabel(REASON).fill('Finance wants it')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await hears(page, 'Kept. It holds as soon as a second administrator agrees.')
  await expect(main(page)).toContainText('One new schedule waits for a second administrator.')
  expect((await api('GET', 'schedules')).body.schedules).toHaveLength(1)

  // the same for one that is there: the form says that something waits
  await row(page, NIGHTLY).getByRole('link', { name: 'Every night' }).click()
  await form(page, 'When “Every night” starts').locator('input[type="time"]').fill('05:15')
  await keep(page)
  await hears(page, 'Kept. It holds as soon as a second administrator agrees.')
  await expect(row(page, NIGHTLY)).toContainText('Every day at 02:30')
  await expect(main(page).getByRole('button', { name: 'Keep', exact: true })).toBeDisabled()
  await expectAccessible(page)

  const other = await browser.newContext()
  const second = await open(bench, other, 'belltower', { name: 'Beate Binder' })
  await second.page.goto(`${bench.address}/areas/belltower/changes`)
  const waits = main(second.page).getByRole('region', { name: 'Waits for another administrator' })
  await expect(waits).toContainText('Finance wants it')
  // whoever has to agree reads it in words
  await expect(waits).toContainText('Monthly report: First day of the month at 07:00, Tokyo')
  await expectAccessible(second.page)
  for (const { id, digest } of (await second.api('GET', 'settings/proposals')).body.proposals) expect((await second.api('POST', `settings/proposals/${id}/approve`, { digest })).status).toBe(200)
  await other.close()
  await page.reload()
  await expect(row(page, NIGHTLY)).toContainText('Every day at 05:15')
  await expect(main(page).locator('[data-schedule]').filter({ hasText: 'Monthly report' })).toContainText('First day of the month at 07:00, Tokyo')
  await expect(main(page)).not.toContainText('waits for a second administrator')
})

test('what does not fit is said at its field, by the Runtime too, and nothing that somebody wrote gets lost', async ({ context, bench }) => {
  await release(bench, 'clepsydra')
  const { page, api } = await open(bench, context, 'clepsydra', { path: `?open=${NIGHTLY}` })
  const its = form(page, 'When “Every night” starts')
  const lines = its.getByRole('textbox', { name: 'Lines of five fields' })
  const save = () => main(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await its.getByText('As text, for experts').click()
  await expect(lines).toHaveValue('30 2 * * *')
  await lines.fill('0 7 30 2 *')
  await expect(main(page).locator('[data-next]')).toContainText('No day has this time.')
  await save()
  await expect(its).toContainText('No day has this time.')
  await expect(lines).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  // no calendar has these lines, and the Runtime says which one is wrong
  await lines.fill('0 7 * * *\n61 7 * * *')
  await expect(main(page).locator('[data-next]')).toHaveAttribute('aria-busy', 'false')
  await save()
  await expect(lines).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog(page)).toHaveCount(0)
  await expectAccessible(page)
  // whoever is faster than the answer hears it a moment later
  await lines.fill('0 25 * * *')
  await save()
  await dialog(page).getByLabel(REASON).fill('Very late')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page).getByRole('alert').last()).toContainText('The Runtime cannot use this')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(lines).toHaveAttribute('aria-invalid', 'true')
  // a text that the fields can say too goes back into them
  await lines.fill('0 9,12 * * MON,WED')
  await lines.press('Tab')
  await expect(its.getByRole('combobox', { name: 'Every', exact: true })).toHaveValue('week')
  await expect(its.getByRole('checkbox', { name: 'Monday' })).toBeChecked()
  await expect(its.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked()
  await expect(its.locator('input[type="time"]')).toHaveCount(2)

  // each day with this time is a day of its own
  await its.getByRole('combobox', { name: 'Every', exact: true }).selectOption('as the text below says')
  await lines.fill('0 7 24 12 *')
  await its.getByRole('switch', { name: 'Not on days of its own' }).click()
  await save()
  await expect(its).toContainText('Add a day, or switch this off.')
  const year = new Date().getUTCFullYear() + 1
  for (const day of [`${year}-12-24`, `${year}-05-02`]) {
    await its.getByLabel('A day on which it does not start').fill(day)
    await its.getByRole('button', { name: 'Add this day' }).click()
    await expect(its.getByLabel('A day on which it does not start')).toBeFocused()
  }
  await expect(its.getByRole('list', { name: 'Not on days of its own' }).getByRole('listitem')).toHaveCount(2)
  await expect(main(page).locator('[data-next]')).toContainText(`24 Dec ${year} left out: a day of its own`)
  // every missed start one after the other, and none beside another: that leaves all of them out but the first
  await its.getByRole('combobox', { name: 'Which missed starts' }).selectOption('all missed starts')
  await its.getByRole('textbox', { name: 'at most' }).fill('1000')
  await its.getByRole('switch', { name: 'Start also when the last one still runs' }).click()
  await expect(its.getByRole('combobox', { name: 'What happens then' })).toHaveValue('wait')
  await its.getByRole('combobox', { name: 'What happens then' }).selectOption('leave this start out')
  await save()
  await expect(its).toContainText('Write a number from 1 to 100.')
  await expect(its).toContainText('each would find the one before still at work and be left out')
  await its.getByRole('textbox', { name: 'at most' }).fill('5')
  await its.getByRole('combobox', { name: 'What happens then' }).selectOption('wait until it is over')
  await expectAccessible(page)

  // somebody else was faster: the page says who and why, and both ways are open
  expect((await api('PUT', 'settings/schedules.orders_returns_nightly', { value: { at: ['15 4 * * *'] }, replaces: null, reason: 'The night is <b>short</b>' })).status).toBe(200)
  await save()
  await dialog(page).getByLabel(REASON).fill('Once a year is enough')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toContainText('Adam Admin has changed this schedule on')
  await expect(dialog(page)).toContainText('The night is <b>short</b>')
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('Once a year is enough')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await hears(page, 'Kept. It holds from now on.')
  expect((await scheduleOf(api, NIGHTLY)).setting.value).toMatchObject({ at: ['0 7 24 12 *'], leaveOut: { days: [`${year}-05-02`, `${year}-12-24`] }, catchUp: { all: 5 }, whileRunning: 'wait' })

  // what nobody has kept is there after another page, and goes away only by its button
  await its.getByRole('textbox', { name: 'Title' }).fill('Once a year')
  await expect(its).toContainText('Your changes are not kept yet.')
  await page.getByRole('navigation', { name: 'What starts something' }).getByRole('link', { name: 'By hand' }).click()
  await page.goBack()
  await expect(its.getByRole('textbox', { name: 'Title' })).toHaveValue('Once a year')
  await its.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(its.getByRole('textbox', { name: 'Title' })).toHaveValue('Every night')

  // whoever pressed it too soon has their words back with Ctrl+Z, and the form knows that nobody has kept them
  const title = its.getByRole('textbox', { name: 'Title' })
  await title.fill('Once a year, at night')
  await its.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(title).toHaveValue('Every night')
  await expect(its).not.toContainText('Your changes are not kept yet.')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(title).toHaveValue('Once a year, at night')
  await expect(title).toBeFocused()
  await expect(its).toContainText('Your changes are not kept yet.')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(title).toHaveValue('Every night')
  await expect(its).not.toContainText('Your changes are not kept yet.')

  // one that somebody takes away while it is open: the page says so, and does not make it again
  const gone = await make(api, 'gonesoon', { title: 'Soon gone' })
  await page.goto(`${bench.address}/areas/clepsydra/starts/clock?open=${gone}`)
  const soonGone = form(page, 'When “Soon gone” starts')
  await soonGone.getByRole('textbox', { name: 'Title' }).fill('Still here')
  const { setting } = await scheduleOf(api, gone)
  expect((await api('POST', `settings/${setting.name}/back`, { to: 0, replaces: setting.change.number, reason: 'Nobody reads it' })).status).toBe(200)
  await keep(page, 'It is read')
  await hears(page, 'This schedule is not there any more.')
  await expect(dialog(page)).toHaveCount(0)
  await expect(soonGone).toHaveCount(0)
  await expect(row(page, gone)).toHaveCount(0)
  expect((await api('GET', `schedules/${gone}`)).status).toBe(404)
})

test('a release without the workflow: the schedule of the area says so, starts nothing, and can be taken away', async ({ context, bench }) => {
  await release(bench, 'carillon')
  const { page, api } = await open(bench, context, 'carillon')
  const id = await make(api, 'carill0n', { title: 'Letters of a day' })
  await release(bench, 'carillon', { id: 'others', triggers: '- { id: desk, kind: manual }' })
  await page.goto(`${bench.address}/areas/carillon/starts/clock?open=${id}`)
  await expect(row(page, id)).toContainText('Its workflow is gone')
  // one of the package goes with it: nobody here has said anything about it
  await expect(row(page, NIGHTLY)).toHaveCount(0)
  await expect(form(page, 'When “Letters of a day” starts')).toContainText('No active release has its workflow any more')
  await expect(main(page).getByRole('button', { name: /^Start now|^Pause/ })).toHaveCount(0)
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Take it away' }).click()
  await dialog(page).getByLabel(REASON).fill('Nobody needs it')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(row(page, id)).toHaveCount(0)
})

test('where the settings file has the last word, the page shows it and changes nothing', async ({ context, bench }) => {
  await release(bench, 'meridian')
  const { page } = await open(bench, context, 'meridian', { path: '?open=orders.returns._ofthefil' })
  await expect(row(page, 'orders.returns._ofthefil')).toContainText('Of the file')
  await expect(main(page).getByRole('link', { name: 'New schedule' })).toHaveCount(0)
  await expect(form(page, 'When “Of the file” starts')).toContainText('This installation does not let a page change it')
  await expect(main(page).getByRole('button', { name: 'Keep', exact: true })).toHaveCount(0)
  // an operator still acts
  await expect(main(page).getByRole('button', { name: 'Pause: Of the file' })).toBeVisible()
  await expectAccessible(page)
})

test('an area in which the clock starts nothing says what to do first', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'cuckoo')
  await expect(main(page)).toContainText('The clock starts nothing here yet. “New schedule” says when one of your workflows starts or when an address is called, without a new release.')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'New schedule' }).click()
  await expect(form(page, 'New schedule')).toContainText('No active release has a workflow that the clock can start.')
  await expectAccessible(page)
})

test('a thousand schedules: each page is there within a second, and one is found by its title and by its state', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  await release(bench, 'almucantar')
  const { page, api } = await open(bench, context, 'almucantar')
  const rows = main(page).locator('[data-schedule]')
  await expect.poll(async () => (await api('GET', 'schedules?limit=1')).body.count, { timeout: 40_000 }).toBe(1001)
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/almucantar/starts/clock`)
    await expect(rows.first()).toBeVisible()
    took.push(Date.now() - from)
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`1,000 schedules: p50 ${took[10]} ms, p95 ${p95} ms`)
  expect(p95).toBeLessThan(1000)
  await expectAccessible(page)
  const shown = await rows.count()
  await main(page).getByRole('navigation', { name: 'More schedules' }).getByRole('button', { name: 'The next ones' }).click()
  await expect(page).toHaveURL(/after=/)
  await expect(rows).toHaveCount(shown)
  await page.getByRole('searchbox').fill('NUMBER 777')
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Counter number 777')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await press(page, 'Pause: Counter number 777', 'Pause')
  await page.goto(`${bench.address}/areas/almucantar/starts/clock?state=paused`)
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Counter number 777')
  await page.getByRole('searchbox').fill('no such <b>')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No schedule fits.')
})

for (const { width, scheme } of [{ width: 390, scheme: 'light' }, { width: 320, scheme: 'dark' }] as const) {
  test(`on a phone of ${width} pixels, in German and ${scheme}: the list, the form and the history fit, with long names`, async ({ browser, bench }) => {
    const long = `Donaudampfschifffahrtsgesellschaft ${'x'.repeat(100)} 🗓️ مراجعة`
    await bench.tell('starts', { area: 'sundial', triggers: TRIGGERS.replace('Every night', `"${long}"`) })
    const context = await browser.newContext({ locale: 'de-DE', colorScheme: scheme, viewport: { width, height: 760 }, hasTouch: true })
    const { page } = await open(bench, context, 'sundial', { path: `?open=${NIGHTLY}` })
    await bench.tell('pastTimes', { area: 'sundial', schedule: NIGHTLY, count: 25 })
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Auslöser' })).toBeVisible()
    await expect(row(page, NIGHTLY)).toContainText('Jeden Tag um 02:30, Berlin')
    const its = main(page).getByRole('region', { name: /^Wann „\u2068?Donau/ })
    await its.getByRole('switch', { name: 'Nicht an Feiertagen von' }).click()
    await its.getByRole('combobox', { name: 'Land und Region' }).selectOption('Deutschland, Berlin')
    await its.getByRole('switch', { name: /^Nicht an eigenen Tagen/ }).click()
    await its.getByRole('combobox', { name: 'Wie oft', exact: true }).selectOption('jede Woche')
    await fits(page)
    await expectAccessible(page)
    const history = main(page).getByRole('region', { name: /^Verlauf von „\u2068?Donau/ })
    await expect(history).toContainText('3 Starts')
    await history.getByRole('button', { name: 'Ältere' }).click()
    await expect(history.getByRole('button', { name: 'Zurück zu den neuesten' })).toBeVisible()
    // the history is narrow beside the form too
    for (const wide of [1440, 1280, 1024, 768, 640, width]) {
      await page.setViewportSize({ width: wide, height: 760 })
      await fits(page)
    }
    await main(page).getByRole('link', { name: 'Neuer Zeitplan' }).click()
    await main(page).getByRole('combobox', { name: 'Was startet' }).selectOption({ index: 1 })
    await fits(page)
    await expectAccessible(page)
    await main(page).getByRole('button', { name: /^Anhalten: / }).first().click()
    await expect(dialog(page)).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await context.close()
  })
}
