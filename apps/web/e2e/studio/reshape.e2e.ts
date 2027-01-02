/**
 * A step that reshapes data (FLW-3) on the canvas, on the local stack, with the values of a try that a made-up Runtime told:
 *
 * - The normal way: lines and prices put together by part, a sum for each plant, days by the clock of Berlin. What comes out stands beside
 *   each choice, and the file says what the package format says.
 * - The same with the keyboard alone, and with nothing but a finger's width of screen (390 and 320 px), at twice the size, in both themes.
 * - No try yet, a slow answer, no answer, a value that was too long to be kept, a list of 1,000 entries, names that nobody would type.
 * - What is not put in yet is there again after a reload, after another page and after a session that ended. A second tab shows the same. A result that somebody else changed meanwhile is not overwritten in silence.
 * - Mistakes are said in the words of the check. By hand everything else can be written.
 * - A viewer changes nothing, another organisation finds nothing, and without the switch all is as before.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectFocusInSight, expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { TryRuntime, value } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const FLOW = 'workflows/price-order.yaml'
const orders = example('orders')
const whole = orders.find(({ path }) => path === FLOW)!.content
const withFlow = (content: string): TextFile[] => orders.map((file) => (file.path === FLOW ? { ...file, content } : file))
/** The example with its two reads and its end only: what is between them is what the person makes. */
const BEFORE = whole.replace(/ {2}- id: together[\s\S]*?(?= {2}- id: done)/, '').replace(/\noutput:[\s\S]*$/, '\n').replace('    read: list-prices\n    after: []\n', '    read: list-prices\n')

const DONE = { state: 'done', endedAt: '2026-12-25T10:00:02.500Z' } as const
const LINES = [
  { part: 'P-10', plant: 'Kiel', quantity: 4, delivery: '2027-01-05T07:30:00Z' }, { part: 'P-20', plant: 'Ulm', quantity: 1, delivery: '2027-07-05T07:30:00Z' }, { part: 'P-10', plant: 'Ulm', quantity: 6, delivery: '2027-01-05T07:30:00Z' }, { part: 'P-99', plant: 'Ulm', quantity: 2, delivery: '2027-01-05T07:30:00Z' },
]
const PRICES = [{ number: 'P-10', price: '12.50', currency: 'EUR' }, { number: 'P-20', price: '1000.00', currency: 'EUR' }]

/** A try of the workflow that is over, with what its two reads gave. */
async function triedBefore(page: Page, org: StudioOrg, project: { id: string }, { lines = LINES, prices = value(PRICES), input = {} }: { lines?: unknown[]; prices?: object; input?: object } = {}): Promise<void> {
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await platformClient(page.request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'price-order' }, models: [null], input: { orderId: 'A-1', ...input } },
  })
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [
    { key: 'order', kind: 'read', ...DONE, input: value({ orderId: 'A-1' }), output: value({ orderId: 'A-1', remarks: '{"gift": true}', lines }) }, { key: 'prices', kind: 'read', ...DONE, input: value({}), output: prices as ReturnType<typeof value> },
  ] })
  await runtime.end(order!.id, { result: { state: 'done', output: value({}), problem: null, costUsd: '0', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:03.000Z' } })
}

const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const results = (page: Page) => page.locator('[data-results]')
const recipe = (page: Page) => page.locator('[data-recipe]')
const card = (page: Page, name: string) => page.locator(`[data-result="${name}"]`)
const cells = (within: Locator) => within.locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent!.replaceAll('\u00a0', ' '))))
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const list = (page: Page, of: 'list' | 'other', name: string) => recipe(page).locator(`[data-choose-list="${of}"]`).selectOption({ label: name })

async function flowOf(page: Page, org: StudioOrg, project: { id: string }): Promise<string> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return files.find(({ path }) => path === FLOW)!.content
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** A project whose workflow has an empty step `together`, opened there. */
async function openEmpty(page: Page, org: StudioOrg, more: Parameters<typeof triedBefore>[3] | null = {}, content = BEFORE.replace('  - id: done\n', '  - id: together\n    title: Put lines and prices together\n    kind: data\n    after: [order, prices]\n    results: {}\n\n  - id: done\n')) {
  const project = await makeProject(page.request, org, 'Price orders', withFlow(content))
  if (more) await triedBefore(page, org, project, more)
  await page.goto(projectPath(org, project, { workflow: 'price-order', step: 'together' }))
  await expect(results(page)).toBeVisible()
  return project
}

test('two lists are put together, summed up and written with the days of Berlin, each with what comes out', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Price orders', withFlow(BEFORE))
  await triedBefore(page, org, project)
  await page.goto(projectPath(org, project, { workflow: 'price-order' }))

  // The kind "Data" stands among the others
  await page.locator('[data-insert="after:prices"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.data'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Put lines and prices together')
  await fresh.locator('[data-add-step]').click()
  await expect(results(page)).toHaveAttribute('data-values', 'there')
  await expect(results(page).locator('[data-no-results]')).toBeVisible()
  await expectAccessible(page)

  // Two lists. Nothing is chosen for the person, and what is missing is said
  await results(page).locator('[data-new-recipe="merge"]').click()
  await expect(recipe(page).locator('[data-result-name]')).toBeFocused()
  await expect(recipe(page).getByText(en('studio.form.isMissing'), { exact: true })).toHaveCount(5)
  await recipe(page).locator('[data-put-in]').click()
  await expect(recipe(page).locator('[data-recipe-says]')).toHaveText(en('studio.reshape.stillOpen'))
  await expect(recipe(page).locator('[data-result-name]')).toBeFocused()
  await recipe(page).locator('[data-result-name]').fill('Lines with prices')
  await expect(recipe(page)).toContainText('linesWithPrices')
  await list(page, 'list', 'lines')
  await list(page, 'other', en('studio.form.value.whole'))
  const pair = recipe(page).locator('[data-key-pair="0"] select')
  await pair.nth(0).selectOption('part')
  // The other list has no field "part", so the person says which one it is
  await expect(pair.nth(1)).toHaveValue('')
  await pair.nth(1).selectOption('number')
  await recipe(page).getByLabel(en('studio.reshape.merge.keeps.both')).check()
  await expect(recipe(page).locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '3')
  await expectAccessible(page)
  await shot(page, 'merge')
  await recipe(page).locator('[data-put-in]').dblclick()
  await expect(card(page, 'linesWithPrices').locator('[data-change-result]')).toBeFocused()
  await expect(recipe(page)).toHaveCount(0)
  expect(await cells(card(page, 'linesWithPrices'))).toEqual([
    ['P-10', 'Kiel', '4', expect.any(String), 'EUR 12.50', 'EUR'], ['P-20', 'Ulm', '1', expect.any(String), 'EUR 1,000.00', 'EUR'], ['P-10', 'Ulm', '6', expect.any(String), 'EUR 12.50', 'EUR'],
  ])

  // A sum for each plant, of the result before it
  await results(page).locator('[data-new-recipe="sums"]').click()
  await recipe(page).locator('[data-result-name]').fill('plants')
  await list(page, 'list', 'linesWithPrices')
  await recipe(page).locator('[data-parts="by"]').getByRole('checkbox', { name: 'plant' }).check()
  await recipe(page).locator('[data-parts="sums"]').getByRole('checkbox', { name: 'price' }).check()
  // An amount without its currency is no sum: the check says which field is missing
  await expect(recipe(page).locator('[data-recipe-error]')).toContainText('currency')
  await recipe(page).locator('[data-parts="by"]').getByRole('checkbox', { name: 'currency' }).check()
  await recipe(page).locator('[data-parts="sums"]').getByRole('checkbox', { name: 'quantity' }).check()
  await expect(recipe(page).locator('[data-recipe-error]')).toHaveCount(0)
  await recipe(page).locator('[data-put-in]').click()
  expect(await cells(card(page, 'plants'))).toEqual([['Kiel', 'EUR', 'EUR 12.50', '4'], ['Ulm', 'EUR', 'EUR 1,012.50', '7']])

  // Days by the clock of Berlin, in winter and in summer
  await results(page).locator('[data-new-recipe="days"]').click()
  await recipe(page).locator('[data-result-name]').fill('forSupplier')
  await list(page, 'list', 'linesWithPrices')
  await recipe(page).getByLabel(en('studio.reshape.days.field')).selectOption('delivery')
  await recipe(page).locator('[data-choose-pattern]').selectOption('dd.MM.yyyy HH:mm')
  await recipe(page).locator('[data-choose-zone]').selectOption('Europe/Berlin')
  await recipe(page).locator('[data-put-in]').click()
  expect((await cells(card(page, 'forSupplier'))).map((row) => row[3])).toEqual(['05.01.2027 08:30', '05.07.2027 09:30', '05.01.2027 08:30'])
  await expectAccessible(page)
  await shot(page, 'three-results')

  await isSaved(page)
  await expect.poll(() => flowOf(page, org, project)).toContain('format_date(')
  const flow = await flowOf(page, org, project)
  expect(flow).toContain('merge(${steps.order.output.lines}, ${steps.prices.output}, "part = number", "both")')
  expect(flow).toContain('group_sum(${steps.put-lines-and-prices-together.output.linesWithPrices}, "plant, currency", "price, quantity")')
  expect(flow).toContain('format_date(${item.delivery}, "dd.MM.yyyy HH:mm", "Europe/Berlin")')
  // The card says it in short
  await expect(step(page, 'put-lines-and-prices-together')).toContainText('merge by “part” · group by plant and currency · dates in Berlin time')

  // The form opens with the same choices. Each change is one step for undo
  await card(page, 'linesWithPrices').locator('[data-change-result]').click()
  await expect(recipe(page).locator('[data-choose-list="list"]')).toBeFocused()
  await expect(recipe(page).getByLabel(en('studio.reshape.merge.keeps.both'))).toBeChecked()
  await recipe(page).getByLabel(en('studio.reshape.merge.keeps.left')).check()
  await expect(recipe(page).locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '4')
  await recipe(page).locator('[data-put-in]').click()
  await expect(card(page, 'linesWithPrices').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '4')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(card(page, 'linesWithPrices').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '3')
  await card(page, 'forSupplier').locator('[data-take-result]').click()
  await expect(card(page, 'forSupplier')).toHaveCount(0)
  await expect(card(page, 'plants').locator('[data-change-result]')).toBeFocused()
})

test('with the keyboard alone, on a phone and at twice the size', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  const project = await openEmpty(page, org)
  await expect(results(page)).toHaveAttribute('data-values', 'there')
  await results(page).locator('[data-new-recipe="merge"]').focus()
  await page.keyboard.press('Enter')
  await expect(recipe(page).locator('[data-result-name]')).toBeFocused()
  await page.keyboard.type('all')
  /** Goes on to the next control, which has to be seen, and takes the choice that begins with these letters. */
  const next = async () => {
    await page.keyboard.press('Tab')
    await expectFocusInSight(page)
  }
  for (const [letters, chosen] of [['lines', '${steps.order.output.lines}'], [en('studio.form.value.whole').slice(0, 6), '${steps.prices.output}'], ['part', 'part'], ['number', 'number']] as const) {
    await next()
    await page.keyboard.type(letters)
    await expect(page.locator(':focus')).toHaveValue(chosen)
  }
  await next()
  await expect(page.locator(':focus')).toHaveAttribute('data-add-key', '')
  await next()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator(':focus')).toHaveAttribute('value', 'left')
  // What comes out can be scrolled with the keyboard too
  await next()
  await expect(page.locator(':focus')).toHaveAttribute('role', 'group')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the form at ${width} px`)
    for (const button of await recipe(page).getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(32)
    await expectAccessible(page)
    await shot(page, `phone-${width}`)
  }
  await next()
  await page.keyboard.press('Enter')
  await expect(card(page, 'all').locator('[data-change-result]')).toBeFocused()
  await expect.poll(() => flowOf(page, org, project)).toContain('merge(${steps.order.output.lines}, ${steps.prices.output}, "part = number", "left")')

  // Escape closes what was opened last, and the focus goes back to what opened it
  await page.keyboard.press('Enter')
  await expect(recipe(page).locator('[data-choose-list="list"]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(recipe(page)).toHaveCount(0)
  await expect(card(page, 'all').locator('[data-change-result]')).toBeFocused()
  await expect(results(page)).toBeVisible()

  // 200 % of 1280 px are 640
  await page.setViewportSize({ width: 640, height: 450 })
  await expectNoSidewaysScroll(page, 'twice the size')
})

test('without a try it says so, and an answer that is slow, wrong or cut takes nothing away', async ({ page, org, consoleGuard }) => {
  test.slow()
  await openEmpty(page, org, null, whole)
  await expect(results(page)).toHaveAttribute('data-values', 'none')
  await expect(results(page).locator('[data-to-try]')).toHaveAttribute('href', /\/try$/)
  await expect(card(page, 'plants').locator('[data-outcome]')).toHaveCount(0)
  await card(page, 'all').locator('[data-change-result]').click()
  await expect(recipe(page).locator('[data-outcome="unknown"]')).toHaveText(en('studio.reshape.outcome.unknown'))
  await page.keyboard.press('Escape')

  // Five seconds without an answer: it says that it reads, and the form can be used
  let isSlow = true
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/tries?*', async (route) => { if (isSlow) await held; await route.fallback() })
  await page.route('**/tries', async (route) => { if (isSlow) await held; await route.fallback() })
  await page.reload()
  await expect(results(page)).toHaveAttribute('data-values', 'reading')
  await expect(results(page)).toContainText(en('studio.reshape.reading'))
  await expect(card(page, 'plants').locator('[data-change-result]')).toBeEnabled()
  isSlow = false
  release()
  await expect(results(page)).toHaveAttribute('data-values', 'none')
  await page.unrouteAll()

  // No answer: one sentence and "Try again", and what was chosen is still there
  consoleGuard.allow(/500/)
  await page.route(/\/tries(\?.*)?$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal_error', message: 'x', requestId: 'req_1' } }) }))
  await page.reload()
  await results(page).locator('[data-new-recipe="sums"]').click()
  await recipe(page).locator('[data-result-name]').fill('mine')
  await expect(results(page)).toHaveAttribute('data-values', 'failed', { timeout: 30_000 })
  await expect(recipe(page).locator('[data-result-name]')).toHaveValue('mine')
  await page.unrouteAll()
  await results(page).getByRole('button', { name: en('common.retry') }).click()
  await expect(results(page)).toHaveAttribute('data-values', 'none')
  await expect(recipe(page).locator('[data-result-name]')).toHaveValue('mine')
})

test('a value that was too long to be kept, and names and texts that nobody expects', async ({ page, org }) => {
  await openEmpty(page, org, { lines: [{ part: '<b>P</b> "10"', plant: 'Köln 🏭 مصنع', quantity: 1, delivery: 'no day' }], prices: { cut: '[{"number":', bytes: 200_000 } }, whole.replace('title: Read the price book', `title: "${'Ä'.repeat(190)} <b>"`))
  await expect(results(page).locator('[data-cut-step="prices"]')).toBeVisible()
  await expect(card(page, 'all').locator('[data-outcome="failed"]')).toBeVisible()
  await expect(card(page, 'remarks').locator('[data-outcome="group"]')).toContainText('gift')
  await expectNoSidewaysScroll(page, 'a long title')
  await results(page).locator('[data-new-recipe="days"]').click()
  await recipe(page).locator('[data-result-name]').fill('كل الأسطر 🏭')
  await recipe(page).locator('[data-choose-list="list"]').selectOption('${steps.order.output.lines}')
  await recipe(page).getByLabel(en('studio.reshape.days.field')).selectOption('delivery')
  await recipe(page).locator('[data-choose-pattern]').selectOption('dd.MM.yyyy')
  // A day that is none is said with its place, and never another day
  await expect(recipe(page).locator('[data-outcome="failed"]')).toContainText('At item 1 of 1')
  await recipe(page).locator('[data-choose-pattern]').selectOption({ label: en('studio.reshape.days.own') })
  await recipe(page).locator('[data-own-pattern]').fill('DD.MM.YYYY')
  await expect(recipe(page).locator('[data-recipe-error]')).toContainText('dd')
  await shot(page, 'mistakes')
  await expectAccessible(page)
})

test('an amount is shared out over the lines, and no cent is missing', async ({ page, org }) => {
  const EMPTY = BEFORE.replace('  - id: done\n', '  - id: together\n    title: Freight for each line\n    kind: data\n    after: [order, prices]\n    results: {}\n\n  - id: done\n')
  const withFreight = EMPTY.replace('  required: [orderId]', '    freight: { type: string, format: decimal, currency: EUR }\n    pallets: { type: integer }\n  required: [orderId, freight, pallets]')
  const project = await openEmpty(page, org, { input: { freight: '100.00', pallets: 7 }, lines: LINES.slice(0, 3) }, withFreight)
  await results(page).locator('[data-new-recipe="share"]').click()
  await expect(recipe(page).getByText(en('studio.form.isMissing'), { exact: true })).toHaveCount(4)
  await recipe(page).locator('[data-result-name]').fill('freight')
  await recipe(page).locator('[data-choose-list="amount"]').selectOption('${input.freight}')
  await list(page, 'list', 'lines')
  // A name that the lines have already would take their value away
  await recipe(page).locator('[data-part-name]').fill('quantity')
  await expect(recipe(page).getByText(en('studio.form.nameTaken', { name: 'quantity' }))).toBeVisible()
  await recipe(page).locator('[data-part-name]').fill('freight')
  // What it is about stands first, and not out of sight behind the fields that were there before
  const parts = async () => (await cells(recipe(page))).map((row) => row[0])
  await expect.poll(parts).toEqual(['EUR 33.34', 'EUR 33.33', 'EUR 33.33'])
  // By the quantity: 4, 1 and 6 of 11
  await recipe(page).getByLabel(en('studio.reshape.share.share')).selectOption('quantity')
  await expect.poll(parts).toEqual(['EUR 36.36', 'EUR 9.09', 'EUR 54.55'])
  await expect(recipe(page)).toContainText(en('studio.reshape.share.shareAbout'))
  await expectAccessible(page)
  await shot(page, 'share')
  await recipe(page).locator('[data-put-in]').click()
  await expect(card(page, 'freight').locator('[data-change-result]')).toBeFocused()
  await expect(card(page, 'freight')).toContainText('each with its part of “freight” from the start by “quantity” as “freight”')

  // Pallets cannot be cut. The same form opens again, with the keyboard alone
  await card(page, 'freight').locator('[data-change-result]').press('Enter')
  await expect(recipe(page).locator('[data-choose-list="amount"]')).toHaveValue('${input.freight}')
  await recipe(page).locator('[data-choose-list="amount"]').selectOption('${input.pallets}')
  await expect.poll(parts).toEqual(['2.54', '0.64', '3.82'])
  await recipe(page).locator('[data-choose-digits]').selectOption({ label: en('studio.reshape.share.digitsNone') })
  await expect.poll(parts).toEqual(['2', '1', '4'])
  await recipe(page).locator('[data-put-in]').press('Enter')
  await expect(recipe(page)).toHaveCount(0)
  await isSaved(page)
  await expect.poll(() => flowOf(page, org, project)).toContain('share_out(${steps.order.output.lines}, ${input.pallets}, "freight", "quantity", 0)')
  await expect(step(page, 'together')).toContainText('shares out an amount')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `${width} px`)
  }
})

test('1,000 entries are there at once, and are counted @speed', async ({ page, org }) => {
  const lines = Array.from({ length: 1_000 }, (_, index) => ({ part: `P-${index % 40}`, plant: `Plant ${index % 7}`, quantity: 1, delivery: '2027-01-05T07:30:00Z' }))
  const project = await openEmpty(page, org, { lines: lines.map(({ part, plant, quantity, delivery }) => ({ part, plant, quantity, delivery })), prices: value(Array.from({ length: 40 }, (_, index) => ({ number: `P-${index}`, price: '1.00', currency: 'EUR' }))) }, whole)
  await expect(card(page, 'all').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '1000')
  await expect(card(page, 'all').locator('tbody tr')).toHaveCount(5)
  await expect(card(page, 'plants').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '7')
  const times: number[] = []
  for (let round = 0; round < 5; round++) {
    await page.goto(projectPath(org, project, { workflow: 'price-order' }))
    await expect(step(page, 'together')).toBeVisible()
    const before = Date.now()
    await step(page, 'together').click()
    await expect(card(page, 'all').locator('[data-outcome-count]')).toBeVisible()
    times.push(Date.now() - before)
  }
  test.info().annotations.push({ type: 'ms from the press to the values', description: times.join(', ') })
  if (await budgetCounts(page)) expect(Math.max(...times)).toBeLessThan(1_000)
})

test('what is not put in is there after a reload, and what a colleague changed is not overwritten in silence', async ({ page, org }) => {
  test.slow()
  const project = await openEmpty(page, org, {}, whole)
  await card(page, 'all').locator('[data-change-result]').click()
  await recipe(page).getByLabel(en('studio.reshape.merge.keeps.both')).check()
  await page.reload()
  await expect(recipe(page).getByLabel(en('studio.reshape.merge.keeps.both'))).toBeChecked()
  await expect(recipe(page).locator('[data-changed-meanwhile]')).toHaveCount(0)
  await colleagueSaves(page, org, project, 1, [{ path: FLOW, content: whole.replace('"part = number", "left"', '"part = number", "all"') }])
  await expect(recipe(page).locator('[data-changed-meanwhile]')).toHaveText(en('studio.reshape.changedMeanwhile'), { timeout: 30_000 })
  await expect(recipe(page).getByLabel(en('studio.reshape.merge.keeps.both'))).toBeChecked()
  await recipe(page).locator('[data-close-recipe]').click()
  await expect(card(page, 'all')).toContainText('4')
  await page.reload()
  await expect(card(page, 'all')).toBeVisible()
  await expect(recipe(page)).toHaveCount(0)
  expect(await flowOf(page, org, project)).toContain('"part = number", "all"')
})

test('a session that ends, Back and Forward, and a second tab take nothing away', async ({ page: ofTheRun, org, browser }) => {
  test.slow()
  const project = await makeProject(ofTheRun.request, org, 'Price orders', withFlow(whole))
  await triedBefore(ofTheRun, org, project)
  const here = projectPath(org, project, { workflow: 'price-order', step: 'together' })
  const both = (page: Page) => recipe(page).getByLabel(en('studio.reshape.merge.keeps.both'))
  // a browser of its own: this test ends a session, and other tests act as the same person with the one that is kept for all of them
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, 'owner@acme.test', here, { fresh: true })
    await card(page, 'all').locator('[data-change-result]').click()
    await both(page).check()

    // Another page and back
    await page.goto(projectPath(org, project))
    await page.goBack()
    await expect(both(page)).toBeChecked()
    await page.goForward()
    await page.goBack()
    await expect(both(page)).toBeChecked()

    // The session ends while the form is open, and the same person signs in again
    await context.clearCookies()
    await page.reload()
    await page.waitForURL(/sign-in/)
    await signInAs(page, 'owner@acme.test', here, { fresh: true })
    await expect(both(page)).toBeChecked()
    await recipe(page).locator('[data-put-in]').click()
    await expect(recipe(page)).toHaveCount(0)
    await expect.poll(() => flowOf(page, org, project)).toContain('"part = number", "both"')

    // The same page in a second tab shows the same, also after a change in the first one
    const second = await context.newPage()
    await second.goto(here)
    await expect(card(second, 'all').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '3')
    await card(page, 'all').locator('[data-change-result]').click()
    await recipe(page).getByLabel(en('studio.reshape.merge.keeps.left')).check()
    await recipe(page).locator('[data-put-in]').click()
    await expect(card(second, 'all').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '4', { timeout: 30_000 })
    expect((await flowOf(page, org, project)).match(/"part = number", "left"/g)).toHaveLength(1)
  } finally {
    await context.close()
  }
})

test('what no form can say is written by hand, and a result gets another name there', async ({ page, org }) => {
  const project = await openEmpty(page, org, {}, whole)
  await card(page, 'without_price').locator('[data-change-result]').click()
  const byHand = card(page, 'without_price').locator('[data-by-hand]')
  await byHand.getByRole('textbox').fill('len(${steps.together.output.all}) + 1')
  await byHand.getByRole('textbox').press('Control+Enter')
  await expect(card(page, 'without_price').locator('[data-outcome="value"]')).toHaveText('5')
  await card(page, 'without_price').locator('[data-close-by-hand]').click()
  await expect(card(page, 'without_price').locator('[data-change-result]')).toBeFocused()
  await results(page).locator('[data-results-by-hand] > summary').click()
  await results(page).locator('[data-results-by-hand] [data-open-entry]', { hasText: 'without_price' }).click()
  await expect.poll(() => flowOf(page, org, project)).toContain('len(${steps.together.output.all}) + 1')
  await expectAccessible(page)
})

test('a viewer changes nothing, another organisation finds nothing, and without the switch all is as before', async ({ page, org, addMember, browser, signInAs }) => {
  test.slow()
  const project = await openEmpty(page, org, {}, whole)
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'price-order', step: 'together' }))
    await expect(theirs.locator('[data-step-details="together"]')).toContainText('group')
    await expect(theirs.locator('[data-results], [data-change-result], [data-new-recipe]')).toHaveCount(0)
  } finally {
    await context.close()
  }
  const { request: grace } = await signedInRequestContext('owner@globex.test')
  for (const path of ['', '/tries', '/versions/1/package']) {
    const answer = await grace.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}${path}`)
    expect([path, answer.status()]).toEqual([path, 404])
    expect(await answer.text()).not.toContain('Price')
  }
  await grace.dispose()

  await setGaps(page.request, org, 'flw', false)
  await page.reload()
  const details = page.locator('[data-step-details="together"]')
  await expect(details.locator('[data-field="results"]')).toBeVisible()
  await expect(results(page)).toHaveCount(0)
  await page.locator('[data-insert="after:prices"]').click()
  await expect(page.locator('[data-new-step]').getByText(en('studio.canvas.kind.data'), { exact: true })).toHaveCount(0)
})
