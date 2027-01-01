/**
 * "Was that right?" below an answer out of a table (DAT-6, #2008, docs/agents/questions.md), in the chat under "Try it" of a project.
 *
 * - The whole way once with the real Runtime and a database: ask, say that it is not right, correct the meaning, ask again, say that it is right, approve it as
 *   another person, and the next question follows the example.
 * With a made-up Runtime:
 * - Right: the draft in the business map, the card with the examples, a later message whose question somebody writes anew, and taking it back.
 * - Not right: what was wrong, for whoever answers for the number, until that person says that it is done.
 * - Two presses, two tabs, a server that says no or is slow, a reload with half a form, the keyboard alone, a phone, axe in both themes, somebody who may only look.
 * - 1,000 examples; and nothing of all this while the switch is off.
 *
 * With RIGHT_PICTURES=<folder> it writes pictures of the page.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { startTablesRuntime } from './support/asked.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, triesPath, tryArea, TryRuntime, value, type ToldStep, type TryOrder } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
  await setGaps(page.request, org, 'dat', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'dat', false)
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

type Tool = NonNullable<ToldStep['tools']>[number]
const BY_REGION = "SELECT region, turnover FROM order WHERE during('last month') GROUP BY region ORDER BY turnover DESC"
const QUERY: NonNullable<Tool['query']> = {
  system: 'postgresql', sql: 'select "t0"."ctry_cd", sum("t0"."net_amt") from "trade"."orders" as "t0" group by 1', values: [], tables: ['order'], numbers: ['turnover'], today: '2027-01-04',
  most: { rows: 1000, bytes: 500_000_000 }, ms: 400, readBytes: 1_100_000, statedBytes: null,
}
const ROWS = { columns: [{ title: 'region', kind: 'text' }, { title: 'Turnover', kind: 'number', unit: 'EUR', number: 'turnover' }], rows: [['DE', '910000.00'], ['AT', '402500.10'], ['CH', '311000.00']], more: false }
const asked = (query = BY_REGION, more: Partial<Tool> = {}): Tool =>
  ({ key: 'answer/ask', kind: 'read', id: 'ask-figures', input: value({ query }), state: 'done', output: value(ROWS), problem: null, ms: 431, query: QUERY, ...more }) as Tool

const QUESTION = 'Which country brought us the most last month?'
const last = (page: Page) => page.locator('[data-chat-column=""] [data-answer]').last()
const below = (page: Page) => last(page).locator('[data-was-it-right="line"]')
const beside = (page: Page) => page.locator('[data-was-it-right="card"]')
const examples = (page: Page) => page.locator('[data-chat-part="examples"]')
const notRight = (page: Page) => page.locator('[data-entry-part="not-right"]')
const connect = (page: Page, org: StudioOrg) => TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
/** The entries of the example begin to hold next year. */
const FIGURES = example('figures').map((file) => ({ ...file, content: file.content.replace('from: 2027-01-01', 'from: 2026-01-01') }))
const figures = (page: Page, org: StudioOrg, more: TextFile[] = []) => makeProject(page.request, org, 'Questions about sales', [...FIGURES, ...more])
async function ask(page: Page, runtime: TryRuntime, question: string, text: string, tools: Tool[]): Promise<void> {
  await page.locator('[data-chat-text]').fill(question)
  await page.keyboard.press('Enter')
  const [order] = await runtime.take()
  await answers(runtime, order!, text, tools)
  await expect(last(page)).toContainText(text)
  // until it is over the table stands in the closed line of its read
  await expect(last(page)).toHaveAttribute('data-answer-state', 'done')
}
async function answers(runtime: TryRuntime, { id }: Pick<TryOrder, 'id'>, text: string, tools: Tool[]): Promise<void> {
  const step = { key: 'answer', kind: 'agent', state: 'done', endedAt: '2027-01-04T10:00:04.000Z', tools, talk: { text, by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0 } } as unknown as ToldStep
  await runtime.tell(id, { steps: [step], costUsd: '0.0121' })
  await runtime.end(id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2027-01-04T10:00:00.000Z', endedAt: '2027-01-04T10:00:04.000Z' } })
}
/** The page of somebody else in a browser of their own. */
async function asSomebody<T>(page: Page, email: string, path: string, does: (theirs: Page) => Promise<T>): Promise<T> {
  const context = await page.context().browser()!.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path)
    return await does(theirs)
  } finally {
    await context.close()
  }
}
const pathNow = (page: Page): string => new URL(page.url()).pathname + new URL(page.url()).search
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const picture = async (page: Page, name: string) => {
  if (process.env.RIGHT_PICTURES) await page.screenshot({ path: join(process.env.RIGHT_PICTURES, `${name}.png`) })
}

test('a right answer waits as an example, somebody else approves it, and the page says how often later answers followed it', async ({ page, org, addMember }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await expect(examples(page).locator('[data-no-examples]')).toBeVisible()
  await expect(beside(page)).toHaveCount(0)
  await ask(page, runtime, QUESTION, 'Germany brought the most.', [asked()])

  // below the answer and beside it: the same word
  await expect(below(page)).toHaveAttribute('data-mark', 'none')
  await expect(beside(page)).toContainText(en('studio.try.right.about'))
  await expectAccessible(page)
  await picture(page, 'before')
  await beside(page).locator('[data-say-right]').dblclick()
  await expect(beside(page)).toHaveAttribute('data-mark', 'right')
  await expect(below(page)).toHaveAttribute('data-mark', 'right')
  await expect(below(page).locator('[data-say-right]')).toHaveAttribute('aria-pressed', 'true')
  await expect(beside(page).locator('[data-example-state="draft"]')).toContainText(QUESTION)
  await expect(examples(page).locator('[data-examples-waiting="1"]')).toHaveText('1 waits')
  await expect(examples(page).locator('[data-example]')).toHaveCount(1)
  await expect(examples(page)).toContainText(en('studio.try.examples.waits'))
  await expectAccessible(page)

  // another person reads what it says and approves it
  await beside(page).locator('[data-open-entry]').click()
  await expect(page.locator('[data-map-entry^="example/"]')).toContainText(BY_REGION)
  const entry = pathNow(page)
  await asSomebody(page, 'admin@acme.test', entry, async (theirs) => {
    await expect(theirs.locator('[data-map-entry^="example/"]')).toContainText(QUESTION)
    await theirs.locator('[data-decide="approve"]').first().click()
    // it is no longer one of those that wait for a decision
    await expect(theirs.getByRole('option', { name: 'Approved (1)' })).toBeAttached()
  })
  await page.goBack()
  await expect(beside(page).locator('[data-example-state="approved"]')).toContainText(en('studio.try.right.example.approved'))
  await expect(examples(page).locator('[data-examples-waiting]')).toHaveCount(0)
  await expect(examples(page)).toContainText(en('studio.try.examples.notUsed'))

  // the next answers follow it
  const id = (await examples(page).locator('[data-example]').getAttribute('data-example'))!
  await ask(page, runtime, 'And in the last quarter?', 'Germany again.', [asked(BY_REGION.replace('month', 'quarter'), { query: { ...QUERY, example: id } })])
  await ask(page, runtime, 'And in the last year?', 'Germany once more.', [asked(BY_REGION.replace('month', 'year'), { query: { ...QUERY, example: id } })])
  await expect(examples(page).locator(`[data-example="${id}"]`)).toContainText('used 2 times', { timeout: 20_000 })
  // it follows one already, so there is nothing to write
  await below(page).locator('[data-say-right]').click()
  await expect(below(page).locator('[data-example-state="approved"]')).toContainText(QUESTION)
  await expect(examples(page).locator('[data-example]')).toHaveCount(1)
  await picture(page, 'after')
  await page.reload()
  await expect(below(page)).toHaveAttribute('data-mark', 'right')
})

test('of a later message somebody writes the question anew, half a form is there after a reload, and taking it back takes the draft away', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 500/)
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await ask(page, runtime, QUESTION, 'Germany brought the most.', [asked()])
  await ask(page, runtime, 'And the week before?', 'France.', [asked(BY_REGION.replace('month', 'week'))])
  await below(page).locator('[data-say-right]').click()
  const form = below(page).locator('[data-mark-form="right"]')
  await expect(form.locator('[data-mark-question]')).toBeFocused()
  await expect(form.locator('[data-mark-question]')).toHaveValue('And the week before?')
  await form.locator('[data-mark-question]').fill('   ')
  await form.locator('[data-mark-send]').click()
  await expect(form.locator('[data-mark-missing]')).toBeVisible()
  await expect(form.locator('[data-mark-question]')).toBeFocused()
  const WILD = 'Umsatz je Land – letzte Woche? <b>مرحبا</b> 👋'
  await form.locator('[data-mark-question]').fill(WILD)
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(below(page).locator('[data-say-right]')).toBeFocused()
  await page.reload()
  await below(page).locator('[data-say-right]').click()
  await expect(form.locator('[data-mark-question]')).toHaveValue(WILD)

  // the server says no, and then takes long
  await page.route('**/tries/*/mark', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong on our side.' } } }), { times: 1 })
  await form.locator('[data-mark-send]').click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(form.locator('[data-mark-question]')).toHaveValue(WILD)
  await page.route('**/tries/*/mark', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await route.continue()
  }, { times: 1 })
  await form.locator('[data-mark-send]').click()
  await expect(form.locator('[data-mark-send]')).toHaveAttribute('aria-busy', 'true')
  await form.locator('[data-mark-send]').click()
  await expect(below(page).locator('[data-example-state="draft"]')).toContainText(WILD)
  await expect(form).toHaveCount(0)
  await expect(examples(page).locator('[data-example]')).toHaveCount(1)
  await expect(page.locator('b', { hasText: 'مرحبا' })).toHaveCount(0)

  // another tab knows it, takes it back, and so does this one
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(below(other)).toHaveAttribute('data-mark', 'right')
  await below(other).locator('[data-take-back]').click()
  await expect(below(other)).toHaveAttribute('data-mark', 'none')
  await expect(below(other).locator('[data-say-right]')).toBeFocused()
  await expect(examples(other).locator('[data-no-examples]')).toBeVisible()
  await other.close()
  await expect(below(page)).toHaveAttribute('data-mark', 'none', { timeout: 20_000 })
  await expect(examples(page).locator('[data-no-examples]')).toBeVisible()
})

test('one that is not right goes to whoever answers for the number, with the keyboard alone', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await ask(page, runtime, QUESTION, 'Germany brought the most.', [asked()])
  await below(page).locator('[data-say-right]').focus()
  await page.keyboard.press('Tab')
  await expect(below(page).locator('[data-say-wrong]')).toBeFocused()
  await page.keyboard.press('Enter')
  const form = below(page).locator('[data-mark-form="wrong"]')
  await expect(form.locator('[data-mark-what="number"]')).toBeFocused()
  await expect(form).toContainText('Turnover')
  // nothing is chosen for the person
  await form.locator('[data-mark-send]').focus()
  await page.keyboard.press('Enter')
  await expect(form.locator('[data-mark-missing]')).toBeVisible()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await expect(form.locator('[data-mark-what="time"]')).toBeChecked()
  await page.keyboard.press('Tab')
  await page.keyboard.type('It is January, and I asked for December. <img src=x onerror=alert(1)>')
  await expectAccessible(page)
  await picture(page, 'not-right')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(below(page)).toHaveAttribute('data-mark', 'wrong')
  await expect(below(page).locator('[data-say-wrong]')).toBeFocused()
  await expect(below(page).locator('[data-goes-to]')).toBeVisible()
  await expect(below(page)).toContainText('onerror=alert(1)')
  await expect(page.locator('img[src="x"]')).toHaveCount(0)
  const chat = pathNow(page)

  // a viewer reads it, says nothing and ends nothing
  await asSomebody(page, 'viewer@acme.test', chat, async (theirs) => {
    await expect(below(theirs).locator('[data-said="time"]')).toContainText('It is January')
    await expect(theirs.locator('[data-say-right], [data-say-wrong], [data-take-back]')).toHaveCount(0)
    await theirs.goto(mapPath(org, project, { entry: { kind: 'number', id: 'turnover' } }))
    await expect(notRight(theirs).locator('[data-answer-not-right]')).toHaveCount(1)
    await expect(notRight(theirs).locator('[data-answer-done]')).toHaveCount(0)
  })
  // the notice leads to the number, and there stands what was asked and how
  await asSomebody(page, 'admin@acme.test', mapPath(org, project, { entry: { kind: 'number', id: 'turnover' } }), async (theirs) => {
    const { items: notifications } = await platformClient(theirs.request).call('me.notifications.list', { query: { orgId: org.id } })
    expect(notifications.map(({ type }) => type)).toContain('studio.answer.not_right')
    expect(JSON.stringify(notifications)).not.toContain('January')
    await expect(notRight(theirs)).toContainText(QUESTION)
    await expect(notRight(theirs)).toContainText('It is January')
    await notRight(theirs).locator('[data-asked-so] summary').click()
    await expect(notRight(theirs).locator('pre')).toHaveText(BY_REGION)
    await expectAccessible(theirs)
    await picture(theirs, 'entry')
    await notRight(theirs).locator('[data-answer-done]').click()
    await expect(notRight(theirs).locator('[data-none-left]')).toBeVisible()
    await expect(notRight(theirs).locator('[data-not-right]')).toBeFocused()
    await theirs.reload()
    await expect(theirs.locator('[data-map-entry="number/turnover"]')).toBeVisible()
    await expect(notRight(theirs)).toHaveCount(0)
  })
  await page.reload()
  await expect(below(page).locator('[data-mark-done]')).toBeVisible()
})

test('ask, not right, correct the meaning, ask again, right, approved by another person: the whole way with a real Runtime and a real database', async ({ page, org, addMember }) => {
  test.setTimeout(240_000)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await figures(page, org)
  const runtime = await startTablesRuntime(page.request, org, 'Hamburg', 'questions-runtime-program.ts')
  const says = async (question: string) => {
    await page.locator('[data-chat-text]').fill(question)
    await page.keyboard.press('Enter')
    await expect(last(page)).toContainText('This is what the tables say', { timeout: 30_000 })
  }
  const germany = () => last(page).locator('[data-try-table]').innerText()
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await says('Turnover by country, please')
    const before = await germany()
    await below(page).locator('[data-say-wrong]').click()
    await below(page).locator('[data-mark-what="number"]').check()
    await below(page).locator('[data-mark-words]').fill('Orders that are still open are no turnover either.')
    await below(page).locator('[data-mark-send]').click()
    await expect(below(page)).toHaveAttribute('data-mark', 'wrong')

    // whoever may change the package corrects what the number means
    const client = platformClient(page.request)
    client.setCsrfToken((await client.call('me.get', {})).csrfToken)
    const params = { orgId: org.id, projectId: project.id }
    const file = FIGURES.find(({ path }) => path === 'ontology/numbers/turnover.yaml')!
    const { version } = await client.call('studio.projects.get', { params })
    expect(file.content).toContain('where: state != "cancelled"')
    await client.call('studio.versions.save', { params, body: { base: version, files: [{ path: file.path, content: file.content.replace('where: state != "cancelled"', 'where: state == "shipped"') }], deleted: [] } })

    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await says('Turnover by country, please')
    expect(await germany()).not.toBe(before)
    await below(page).locator('[data-say-right]').click()
    await expect(below(page).locator('[data-example-state="draft"]')).toBeVisible()
    await below(page).locator('[data-open-entry]').click()
    await expect(page.locator('[data-map-entry^="example/"]')).toBeVisible()
    await asSomebody(page, 'admin@acme.test', pathNow(page), async (theirs) => {
      await theirs.locator('[data-decide="approve"]').first().click()
      // it is no longer one of those that wait for a decision
      await expect(theirs.getByRole('option', { name: 'Approved (1)' })).toBeAttached()
    })

    // a new conversation goes to the version with the approved example, and its answer follows it
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await says('Show me the turnover by country of that year')
    await last(page).locator('[data-how-asked] summary').click()
    await expect(last(page).locator('[data-how-asked]')).toContainText('Turnover by country, please')
    await expect(examples(page).locator('[data-example]')).toContainText('used once', { timeout: 20_000 })
    await picture(page, 'real')
  } finally {
    await runtime.close()
  }
})

test('on a phone, with a name of 200 letters, for three models, and nothing of it while the switch is off', async ({ page, org }) => {
  test.slow()
  const LONG = `Umsatz ${'Donaudampfschifffahrt'.repeat(8)} مرحبا <b>x</b>`.slice(0, 200)
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await ask(page, runtime, LONG, 'Germany brought the most.', [asked(), asked(BY_REGION.replace('month', 'week'), { key: 'answer/ask-2' })])
  // two tables were asked, so the question of one of them is not the whole message
  await below(page).last().locator('[data-say-right]').click()
  await expect(below(page).last().locator('[data-mark-form="right"]')).toBeVisible()
  await below(page).last().locator('[data-mark-send]').click()
  await expect(below(page).last().locator('[data-example-state="draft"]')).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `an answer that is right at ${width} px`)
    for (const button of await below(page).last().locator('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(24)
    await examples(page).scrollIntoViewIfNeeded()
    await expectAccessible(page)
    await picture(page, `phone-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await setGaps(page.request, org, 'dat', false)
  await page.reload()
  await expect(last(page).locator('[data-try-table]').first()).toBeVisible()
  await expect(page.locator('[data-was-it-right], [data-chat-part="examples"], [data-chat-part="right"]')).toHaveCount(0)
})

test('@speed with 1,000 examples the page is there within a second, and all of them can be searched', async ({ page, org }) => {
  test.slow()
  const content = (at: number) => `id: e-${at}\ntitle: Turnover of the last ${at + 1} days\nquestion: How much did we sell in the last ${at + 1} days?\nquery: SELECT turnover FROM order WHERE during('last ${at + 1} days')\nstate: draft\nsource: { kind: person, ref: Eddie Editor }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n`
  const project = await figures(page, org, Array.from({ length: 1_000 }, (_, at) => ({ path: `ontology/examples/e-${at}.yaml`, content: content(at) })))
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await expect(examples(page).locator('[data-example]')).toHaveCount(5)
  await expect(examples(page).locator('[data-examples-waiting="1000"]')).toHaveText('1,000 wait')
  await ask(page, runtime, QUESTION, 'Germany brought the most.', [asked()])
  // from another page of the project, with both presses that lead there
  const took: number[] = []
  for (let round = 0; round < 20; round++) {
    await page.goto(projectPath(org, project))
    const tryIt = page.getByRole('link', { name: 'Try it' }).first()
    await tryIt.waitFor()
    const began = Date.now()
    await tryIt.click()
    await page.locator('[data-try-way="chat"]').click()
    await expect(examples(page).locator('[data-example]')).toHaveCount(5)
    took.push(Date.now() - began)
  }
  const p95 = percentile(took, 0.95)
  console.log(`the page with 1,000 examples: p95 ${p95} ms, ${took.join(' ')}`)
  test.info().annotations.push({ type: 'measured', description: `open with 1,000 examples p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await examples(page).locator('[data-all-examples]').click()
  await page.locator('[data-map-search], input[type="search"]').first().fill('last 512 days')
  await expect(page.getByText('Turnover of the last 512 days').first()).toBeVisible()
})
