/**
 * A run on the picture of its workflow, and two runs beside each other (OBS-2, #2048): how each step stands, the way through the run from its
 * start, the rounds of a loop, and what is different. An area without the part `runs` has the page of before: `runs.e2e.ts`.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const picture = (page: Page): Locator => main(page).locator('[data-run-picture]')
const both = (page: Page): Locator => main(page).locator('[data-both-pictures]')
const step = (page: Page, id: string): Locator => main(page).locator(`[data-step="${id}"]`)
const side = (page: Page, id: string): Locator => main(page).locator(`[data-step-side="${id}"]`)
const sides = (page: Page, id: string): Locator => main(page).locator(`[data-both-sides="${id}"]`)
const button = (page: Page, name: string): Locator => main(page).getByRole('button', { name, exact: true })
const query = (page: Page): Record<string, string> => Object.fromEntries(new URL(page.url()).searchParams)
/** The line of a table that begins with these words, as one text. */
const line = (within: Locator, name: RegExp | string): Locator => within.getByRole('row').filter({ has: within.page().getByRole('rowheader', { name }) })
const noSideways = async (page: Page): Promise<void> => {
  await fits(page)
}

type Refunds = Record<'slow' | 'quick' | 'broken', string>
const refunds = (bench: Bench, area = 'lounge'): Promise<Refunds> => bench.tell('refundsToCompare', { area })
async function open(bench: Bench, context: BrowserContext, path: string, roles: string[] = ['operator'], area = 'lounge'): Promise<Page> {
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}

test('from a slow run over its red step to a fast one beside it, where the retries are', async ({ bench, context }) => {
  await refunds(bench)
  const page = await open(bench, context, '')
  await main(page).getByRole('link', { name: 'letter-106' }).first().click()
  await main(page).getByRole('link', { name: 'Picture', exact: true }).click()
  // the red step is the one in which the time went by, and it says so without the color too
  await expect(step(page, 'invoice')).toContainText('11.2 s')
  await expect(step(page, 'invoice')).toContainText('3 tries')
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'done')
  await expect(step(page, 'book')).toHaveAttribute('data-state', 'waiting')
  await expect(step(page, 'book')).toContainText('Waits for “finance lead”')
  await expect(step(page, 'booked')).toHaveAttribute('data-state', 'not_reached')
  await step(page, 'invoice').click()
  await expect(side(page, 'invoice').getByRole('heading', { name: 'Look at the invoice' })).toBeVisible()
  await expect(side(page, 'invoice').getByRole('heading', { name: '3 tries' })).toBeVisible()
  await expect(side(page, 'invoice').getByRole('listitem').filter({ hasText: /^The answer took too long\.$/ })).toHaveCount(2)
  // and what happened says it in the same words, not in a code
  await expect(side(page, 'invoice').getByText('“Read an invoice” could not be read. The answer took too long.')).toHaveCount(2)
  await expect(side(page, 'invoice').getByText('inv-1012').first()).toBeVisible()
  expect(query(page)).toEqual({ step: 'invoice' })
  await expectAccessible(page)

  await button(page, 'Put another run beside it').click()
  const others = main(page).getByRole('region', { name: 'Runs to put beside this one' })
  await others.getByRole('searchbox').fill('letter-104')
  await page.keyboard.press('Enter')
  await expect(others.getByRole('link')).toHaveText(['letter-104'])
  await others.getByRole('link', { name: 'letter-104' }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: 'letter-106 beside letter-104' })).toBeVisible()
  await expect(main(page).getByText('Same workflow, two releases.')).toBeVisible()
  const table = main(page).getByRole('region', { name: 'What is different' })
  await expect(line(table, 'Took')).toHaveText(/14\.3\ss\s*3\ss\s*Look at the invoice: 11\.1\ss longer in letter-106/)
  await expect(line(table, 'Cost')).toHaveText(/USD\s0\.041\s*USD\s0\.029\s*1 more call of the models/)
  await expect(line(table, 'Way')).toContainText('A person is asked only in letter-106')
  await expect(line(table, 'Start: invoiceId')).toHaveText(/inv-1012\s*inv-1001/)
  await expect(main(page).locator('[data-first-difference]')).toHaveAttribute('data-first-difference', 'read-letter')
  await expect(step(page, 'invoice')).toHaveCount(2)
  await step(page, 'invoice').first().click()
  await expect(line(sides(page, 'invoice'), /^Tries/)).toHaveText(/3\s*1/)
  await expect(line(sides(page, 'invoice'), /^Took/)).toHaveText(/11\.2\ss\s*100\sms/)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  // back is the run, with its step
  await page.goBack()
  await expect(side(page, 'invoice')).toBeVisible()
})

test('two runs say where they part, which steps only one release has, and the list says the same', async ({ bench, context }) => {
  const { slow, quick } = await refunds(bench)
  const page = await open(bench, context, `/compare/${slow}/${quick}`)
  // first: where they go different ways
  await expect(sides(page, 'book')).toBeVisible()
  await expect(main(page).getByText('Here they go different ways:')).toBeVisible()
  await expect(step(page, 'thanks')).toHaveCount(1)
  await expect(step(page, 'thanks')).toContainText('only here')
  // the branch that nobody took is left out until somebody wants to see it
  await expect(step(page, 'refused')).toHaveCount(0)
  const whole = button(page, 'Every step (2 steps to which neither run came)')
  await whole.click()
  await expect(step(page, 'refused')).toHaveCount(2)
  await whole.click()
  await expect(step(page, 'refused')).toHaveCount(0)
  await button(page, 'Read the letter').click()
  await expect(sides(page, 'read-letter')).toContainText('Other values: amount, invoiceId, and reason')
  await expect(line(sides(page, 'read-letter'), /^amount/)).toHaveText(/500\.01\s*480\.00/)
  expect(query(page)).toEqual({ step: 'read-letter' })

  await main(page).getByRole('link', { name: 'List', exact: true }).click()
  const list = main(page).getByRole('region', { name: 'The steps of both runs' })
  await expect(line(list, 'Look at the invoice')).toContainText('Tries: 3 and 1')
  await expect(line(list, 'Write a thank-you')).toHaveText(/Not in this release\s*Only in refund 1\.8\.0/)
  await expect(line(list, /Book the refund/)).toContainText('A person is asked only in letter-106')
  await expectAccessible(page)
  await page.reload()
  await expect(list.getByRole('button', { name: 'Read the letter' })).toHaveAttribute('aria-pressed', 'true')

  await button(page, 'More about both runs').click()
  await expect(line(main(page).getByRole('region', { name: 'What is different' }), 'Workflow')).toHaveText(/Refund a customer\s*Refund a customer/)
  // the same run twice: nothing
  await page.goto(`${bench.address}/areas/lounge/runs/compare/${quick}/${quick}`)
  await expect(main(page).getByText('Both runs went the same way, with the same values.')).toBeVisible()
})

test('a run is gone through from its start, forward and back, with the values as they were then', async ({ bench, context }) => {
  const { quick } = await refunds(bench)
  const page = await open(bench, context, `/${quick}/picture`)
  await expect(step(page, 'booked')).toHaveAttribute('data-state', 'done')
  await settled(page)
  await button(page, 'Play from the start').click()
  await expect(button(page, 'Pause')).toBeVisible()
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'open')
  await expect(step(page, 'invoice')).toHaveAttribute('data-state', 'not_reached')
  await button(page, 'Pause').click()
  await button(page, 'To the start').click()
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'not_reached')
  await expect(main(page).getByText(/^Event 1 of /)).toBeVisible()
  await step(page, 'read-letter').click()
  await expect(side(page, 'read-letter')).toContainText('The run has not come to this step yet.')
  await button(page, 'One step forward').click()
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'open')
  await expect(side(page, 'read-letter').getByRole('heading', { name: 'What came out' })).toHaveCount(0)
  await button(page, 'One step forward').click()
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'done')
  await expect(side(page, 'read-letter').getByRole('heading', { name: 'What came out' })).toBeVisible()
  await expect(side(page, 'read-letter')).toContainText('480.00')
  await button(page, 'One step back').click()
  await expect(side(page, 'read-letter')).not.toContainText('480.00')
  // the address holds the moment
  const { at } = query(page)
  expect(Number(at)).toBeGreaterThan(1)
  await page.reload()
  await expect(step(page, 'read-letter')).toHaveAttribute('data-state', 'open')
  await expectAccessible(page)
  const slider = main(page).getByRole('slider', { name: 'The moment that is shown' })
  await slider.focus()
  await page.keyboard.press('End')
  await expect(step(page, 'booked')).toHaveAttribute('data-state', 'done')
  await button(page, 'Show how it stands now').click()
  await expect(slider).toHaveCount(0)
  expect(query(page).at).toBeUndefined()
  // in time, sixteen times as fast, it comes to its end by itself
  await settled(page)
  await button(page, 'Play from the start').click()
  await main(page).getByRole('combobox', { name: 'Speed' }).selectOption('16')
  await expect(button(page, 'Play')).toBeVisible()
  await expect(step(page, 'booked')).toHaveAttribute('data-state', 'done')
})

test('200 steps and 500 rounds stand there within a second: one card for the loop, and a choice of the round', { tag: '@speed' }, async ({ bench, context }) => {
  test.slow()
  const { runId } = await bench.tell('runWithRounds', { area: 'rotunda', rounds: 500, steps: 197, fails: 333 })
  const page = await open(bench, context, `/${runId}/picture`, ['operator'], 'rotunda')
  await expect(step(page, 'each-line')).toHaveCount(1)
  await expect(step(page, 'each-line')).toContainText('500 rounds')
  await expect(main(page).locator('[data-step]')).toHaveCount(200)
  const took: number[] = []
  for (let time = 0; time < 5; time += 1) {
    await page.reload({ waitUntil: 'commit' })
    await expect(step(page, 'count-1')).toBeVisible()
    took.push(await page.evaluate(() => performance.now()))
  }
  test.info().annotations.push({ type: 'picture in ms', description: took.map(Math.round).join(', ') })
  expect(Math.min(...took)).toBeLessThan(1000)

  await step(page, 'look').click()
  const chosen = side(page, 'look')
  await expect(chosen).toContainText('Done: 500')
  const rounds = chosen.getByRole('combobox', { name: 'Round of “For each line”' })
  await expect(rounds.locator('option')).toHaveCount(501)
  await rounds.selectOption('3')
  await expect(chosen).toContainText('inv-3')
  await expect(step(page, 'each-line')).toContainText('Round 3 is shown')
  await chosen.getByRole('button', { name: 'The round before' }).click()
  await expect(chosen).toContainText('inv-2')
  expect(query(page)).toEqual({ step: 'look', round: 'each-line.2' })
  await rounds.selectOption('333')
  await expect(chosen.getByRole('heading', { name: '2 tries' })).toBeVisible()
  await rounds.selectOption({ label: 'All rounds (500)' })
  await chosen.getByRole('button', { name: /^The longest: round 500,/ }).click()
  await expect(rounds).toHaveValue('500')
  await expect(chosen.getByRole('button', { name: 'The next round' })).toBeDisabled()
  await expectAccessible(page)
  // each moment of the 2,900 events is drawn at once
  await button(page, 'Play from the start').click()
  await button(page, 'Pause').click()
  await main(page).getByRole('slider').focus()
  const began = Date.now()
  for (let press = 0; press < 5; press += 1) await page.keyboard.press('PageUp')
  await expect(main(page).getByText(/^Event 1,?\d{3} of /)).toBeVisible()
  expect(Date.now() - began).toBeLessThan(2_500)
})

test('the whole way with the keyboard', async ({ bench, context }) => {
  const { slow, quick } = await refunds(bench)
  const page = await open(bench, context, `/${slow}/picture`)
  const focused = page.locator(':focus')
  // the run waits here, so it is the step that is shown first
  await expect(side(page, 'book')).toBeVisible()
  await step(page, 'book').focus()
  for (const [key, id] of [['ArrowUp', 'allowed'], ['ArrowUp', 'decide'], ['ArrowUp', 'invoice']] as const) {
    await page.keyboard.press(key)
    await expect(focused).toHaveAttribute('data-step', id)
  }
  await page.keyboard.press('Enter')
  await expect(side(page, 'invoice')).toBeVisible()
  const zoom = main(page).getByText(/^\d+ %$/)
  const before = await zoom.textContent()
  await page.keyboard.press('-')
  await expect(zoom).not.toHaveText(before!)
  await main(page).getByRole('searchbox', { name: 'Find a step' }).focus()
  await page.keyboard.type('refund')
  await page.keyboard.press('Enter')
  await expect(focused).toHaveAttribute('data-step', /./)
  // two pictures: from a step to the same one of the other run
  await page.goto(`${bench.address}/areas/lounge/runs/compare/${slow}/${quick}`)
  await step(page, 'invoice').first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(step(page, 'invoice').nth(1)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(step(page, 'decide').nth(1)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(step(page, 'decide').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sides(page, 'decide')).toBeVisible()
})

test('each role sees what it may: no values for a builder, and nothing at all for another area', async ({ bench, context, browser }) => {
  const { slow, quick } = await refunds(bench)
  const page = await open(bench, context, `/${slow}/picture`, ['builder'])
  await step(page, 'read-letter').click()
  await expect(side(page, 'read-letter').getByText('Your role does not see the values.').first()).toBeVisible()
  await expect(main(page)).not.toContainText('500.01')
  await expect(step(page, 'read-letter')).toContainText('Done')
  await page.goto(`${bench.address}/areas/lounge/runs/compare/${slow}/${quick}`)
  await expect(main(page).getByText('What you may not see is not compared.')).toBeVisible()
  // values that are hidden are no difference
  await expect(main(page).locator('[data-first-difference]')).toHaveAttribute('data-first-difference', 'invoice')
  await expect(main(page)).not.toContainText('500.01')
  await expect(main(page)).not.toContainText('inv-1012')
  await expectAccessible(page)
  for (const role of ['administrator', 'operator', 'auditor', 'approver']) {
    const own = await browser.newContext()
    await bench.signInAs(own, 'Pia', { lounge: [role] })
    const answers = await Promise.all(['picture', 'step-input?step=read-letter'].map((path) => own.request.get(`${bench.address}/api/v1/areas/lounge/runs/${slow}/${path}`)))
    expect(answers.map((answer) => answer.status())).toEqual([200, 200])
    expect((await answers[1]!.text()).includes('inv-1012')).toBe(role === 'operator' || role === 'auditor')
    await own.close()
  }
  // a role of the package sees its own runs, and somebody of another area hears that there is nothing
  for (const roles of [{ lounge: ['finance-lead'] }, { rotunda: ['administrator'] }] as Array<Record<string, string[]>>) {
    const own = await browser.newContext()
    await bench.signInAs(own, 'Pia', roles)
    for (const path of ['picture', 'step-input?step=read-letter']) {
      const answer = await own.request.get(`${bench.address}/api/v1/areas/lounge/runs/${slow}/${path}`)
      expect([403, 404]).toContain(answer.status())
      expect(await answer.text()).not.toMatch(/refund|letter-106|inv-/)
    }
    await own.close()
  }
})

test('what is not there is said: a deleted release, a gap in the record, a run of the open door, a run inside, no other run', async ({ bench, context }) => {
  const { broken, quick } = await refunds(bench)
  await bench.signInAs(context, 'Olga', { lounge: ['operator'] })
  const page = await context.newPage()
  const at = `${bench.address}/areas/lounge/runs/${broken}`
  const change = async (path: string, by: (answer: any) => object): Promise<void> => {
    await page.route((url) => url.pathname.endsWith(`/api/v1/areas/lounge/runs/${broken}${path}`), async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), ...by(await response.json()) } })
    })
  }
  await change('/picture', () => ({ workflow: null }))
  await page.goto(`${at}/picture`)
  await expect(main(page).getByText('The release of this run is not here any more')).toBeVisible()
  await expect(step(page, 'book')).toHaveAttribute('data-state', 'failed')
  await expect(main(page).locator('[data-step]')).toHaveCount(5)
  await expectAccessible(page)
  await page.unrouteAll()

  await change('/events', ({ events }) => ({ events: events.filter(({ event }: any) => event.type !== 'step.finished' || event.step !== 'decide') }))
  await change('/picture', ({ workflow }) => ({ workflow, inner: [{ step: 'read-letter', run: quick }] }))
  await page.goto(`${at}/picture`)
  await expect(step(page, 'allowed')).toContainText('Events are missing here')
  await step(page, 'allowed').click()
  await expect(side(page, 'allowed').getByText('What happened there is not known')).toBeVisible()
  await step(page, 'read-letter').click()
  await side(page, 'read-letter').getByRole('link', { name: 'Open the run that this step has started' }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: 'letter-104' })).toBeVisible()
  await expect(picture(page)).toBeVisible()
  await page.unrouteAll()

  await change('', () => ({ door: { agent: 'helper', namedCase: true } }))
  await page.goto(`${at}/picture`)
  await expect(main(page).getByText('It has no steps, so there is no picture of it.')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Picture', exact: true })).toHaveCount(0)
  await page.unrouteAll()

  const { runId } = await bench.tell('runWithRounds', { area: 'parlour', rounds: 2, isOpen: true })
  await bench.signInAs(context, 'Olga', { parlour: ['operator'] })
  await page.goto(`${bench.address}/areas/parlour/runs/${runId}/picture`)
  await expect(step(page, 'each-line')).toHaveAttribute('data-state', 'open')
  await expect(step(page, 'count-1')).toHaveAttribute('data-state', 'not_reached')
  await button(page, 'Put another run beside it').click()
  await expect(main(page).getByText('There is no other run of this workflow yet.')).toBeVisible()
  // an address with a step, a round and a moment that are not there shows the run
  await page.goto(`${bench.address}/areas/parlour/runs/${runId}/picture?step=nobody&round=each-line.99&at=100000`)
  await expect(step(page, 'each-line')).toBeVisible()
  await expectAccessible(page)
})

test('a slow Runtime says that it is loading, a failure can be tried again, and the list stands there all the same', async ({ bench, context }) => {
  const { broken, quick } = await refunds(bench)
  await bench.signInAs(context, 'Olga', { lounge: ['operator'] })
  const page = await context.newPage()
  let isAway = true
  await page.route('**/api/v1/**/picture', (route) => (isAway ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-1' } }) }) : route.continue()))
  await page.goto(`${bench.address}/areas/lounge/runs/${broken}/picture`)
  await expect(main(page).getByRole('alert').getByText('Something went wrong in the Runtime.')).toBeVisible()
  await expectAccessible(page)
  isAway = false
  await settled(page)
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(step(page, 'book')).toHaveAttribute('data-state', 'failed')

  isAway = true
  await page.goto(`${bench.address}/areas/lounge/runs/compare/${broken}/${quick}`)
  await expect(line(main(page).getByRole('region', { name: 'What is different' }), 'State')).toHaveText(/Failed\s*Done/)
  await expect(main(page).getByRole('alert')).toBeVisible()
  isAway = false
  await settled(page)
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(both(page)).toBeVisible()
  await page.unrouteAll()

  await page.route('**/api/v1/**/picture', async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.continue().catch(() => {})
  })
  await page.goto(`${bench.address}/areas/lounge/runs/${broken}/picture`)
  await expect(main(page).getByText('Loading…').first()).toBeVisible()
  await expect(picture(page)).toBeVisible({ timeout: 9_000 })
  await page.unrouteAll()

  // the line is gone: the picture stays, and what is not known yet says that it comes
  await page.route('**/api/v1/**', (route) => route.abort())
  await step(page, 'decide').click()
  await expect(side(page, 'decide')).toContainText('It comes when the Runtime answers again.')
  await expect(step(page, 'book')).toHaveAttribute('data-state', 'failed')
  await page.unrouteAll()
  await expect(side(page, 'decide')).toContainText('1999.99', { timeout: 15_000 })
})

test('a name with signs of every kind stands there as it was typed, and nothing is cut or on top of something else', async ({ bench, context }) => {
  const title = `<b>Fett</b> & "Größe" 🙂 שלום ${'sehr lang '.repeat(20)}`.slice(0, 199).trim()
  const { runId } = await bench.tell('runWithRounds', { area: 'rotunda', rounds: 2, steps: 1, caseKey: `Fall\u202e ${title}`, title })
  const typed = /<b>Fett<\/b> & "Größe" 🙂 שלום sehr lang/
  const page = await open(bench, context, `/${runId}/picture?step=each-line`, ['operator'], 'rotunda')
  await expect(step(page, 'each-line')).toContainText(typed)
  await expect(side(page, 'each-line').getByRole('heading').first()).toHaveText(typed)
  await expect(main(page).getByRole('heading', { level: 1 })).toContainText(typed)
  // a sign that would turn the text around is shown as a sign
  expect(await main(page).innerText()).not.toContain('\u202e')
  await expect(main(page).locator('b', { hasText: 'Fett' })).toHaveCount(0)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await noSideways(page)
    const boxes = await main(page).locator('[data-step="each-line"], [data-step="count-1"]').evaluateAll((all) => all.map((one) => { const { top, bottom } = one.getBoundingClientRect(); return { top, bottom, isCut: one.scrollWidth > one.clientWidth + 1 } }))
    expect(boxes).toHaveLength(2)
    expect(boxes.some(({ isCut }) => isCut)).toBe(false)
    expect(boxes[1]!.top).toBeGreaterThanOrEqual(boxes[0]!.bottom)
  }
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/rotunda/runs/compare/${runId}/${runId}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(new RegExp(`${typed.source}.* beside .*${typed.source}`))
  expect(await main(page).innerText()).not.toContain('\u202e')
  await noSideways(page)
})

test('two tabs show the same, reload and back keep the place, and after a session that ended the page is there again', async ({ bench, context }) => {
  const { slow } = await refunds(bench)
  const page = await open(bench, context, `/${slow}`)
  await main(page).getByRole('link', { name: 'Picture', exact: true }).click()
  await step(page, 'invoice').click()
  await step(page, 'decide').click()
  // each step that somebody looked at is no page of its own
  await page.goBack()
  await expect(picture(page)).toHaveCount(0)
  await page.goForward()
  await expect(side(page, 'decide')).toBeVisible()
  await page.reload()
  await expect(side(page, 'decide')).toBeVisible()
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(side(other, 'decide')).toBeVisible()
  for (const tab of [page, other]) await expect(side(tab, 'decide')).toContainText('500.01')
  expect(await side(other, 'decide').innerText()).toBe(await side(page, 'decide').innerText())
  const cookies = await context.cookies()
  await context.clearCookies()
  // a question of the page itself can hear of it a moment before the press, and then its dialog lies over the step
  await step(page, 'read-letter').dispatchEvent('click')
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await context.addCookies(cookies)
  await page.reload()
  await expect(side(page, 'read-letter')).toBeVisible()
})

test('light and dark, wide and on a phone, in both languages, with less movement', async ({ bench, context }) => {
  const { slow, quick, broken } = await refunds(bench)
  const page = await open(bench, context, `/${broken}/picture`)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  for (const path of [`${broken}/picture`, `compare/${slow}/${quick}`, `compare/${slow}/${quick}?step=read-letter`, `compare/${slow}/${quick}?show=list`]) {
    await page.goto(`${bench.address}/areas/lounge/runs/${path}`)
    await expect(main(page).locator('[data-step-side], [data-both-sides]')).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    // 640: as a window of 1280 at a zoom of 200 %
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await noSideways(page)
    }
    await expectAccessible(page)
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  await page.goto(`${bench.address}/areas/lounge/runs/${broken}/picture`)
  await expect(step(page, 'invoice')).toContainText('27,9 s')
  await expect(step(page, 'book')).toContainText('Das System hat mit einem eigenen Fehler geantwortet.')
  await expect(step(page, 'booked')).toContainText('Nicht erreicht')
})

test('an area without the part has the page of before, and none of the new addresses', async ({ bench, context }) => {
  await bench.asWritten('finance')
  const { id } = await bench.tell('run', { isOfRefund: true, caseKey: 'letter-plain' })
  const page = await open(bench, context, `/${id}`, ['operator'], 'finance')
  await expect(main(page).getByRole('link', { name: 'Steps', exact: true })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Picture', exact: true })).toHaveCount(0)
  for (const path of ['picture', 'step-input?step=read-letter']) expect((await context.request.get(`${bench.address}/api/v1/areas/finance/runs/${id}/${path}`)).status()).toBe(404)
  await page.goto(`${bench.address}/areas/finance/runs/${id}/picture`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(picture(page)).toHaveCount(0)
})
