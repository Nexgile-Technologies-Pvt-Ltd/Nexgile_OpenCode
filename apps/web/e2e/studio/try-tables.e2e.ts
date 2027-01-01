/**
 * A question about the tables of a database, asked in the chat under "Try it" of a project (DAT-5, #2007, docs/agents/questions.md).
 *
 * - The whole way once with the real Runtime, a database and a scripted model: a question, the next one that builds on it, the rows of another role, a query that
 *   is refused and put right, and one that the tables cannot answer.
 * With a made-up Runtime that tells the lines as the real one does:
 * - Two years beside each other under the sentence, all lines, the file, and the query that ran with its time, its size and whose rows it read.
 * - One line, no line, a list with text from outside, a part only, a read that failed, a table that the agent read twice.
 * - An answer that is too long for Studio, and one that is no table: no card, and the call stands below the answer as always. A Runtime of before that tells no query.
 * - The keyboard alone, a phone (390 and 320 px), axe in both themes, reload, and a viewer.
 * - A test of such an answer (DAT-6): the rows that have to come back, out of made-up rows of the tables or as the database answered.
 *
 * With TABLE_PICTURES=<folder> it writes pictures of the card.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { startTablesRuntime } from './support/asked.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, triesPath, tryArea, TryRuntime, value, type ToldStep, type TryOrder } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

type Tool = NonNullable<ToldStep['tools']>[number]
const TURNOVER = { title: 'Net amount', kind: 'number', unit: 'EUR', number: 'net-amount', how: 'Net amount in EUR of all orders, without cancelled ones' }
const MONTHS = Array.from({ length: 12 }, (_, at) => String(at + 1).padStart(2, '0'))
const SQL = `select to_char("t1"."ordered_at" at time zone $1, 'YYYY-MM') as "month", sum("t1"."net_eur") as "net_amount"\nfrom "sales"."v_order_book" as "t1"\nwhere "t1"."storno" is not true and "t1"."country" in ($2, $3)\ngroup by 1 order by 1 limit 1001`
const QUERY: NonNullable<Tool['query']> = {
  system: 'postgresql', sql: SQL, values: ['Europe/Berlin', 'DE', 'CH'], tables: ['order'], numbers: ['net-amount'], today: '2027-01-04', most: { rows: 1000, bytes: 500_000_000 }, ms: 400, readBytes: 1_100_000, statedBytes: null,
}
const YEARS = {
  columns: [{ title: 'month', kind: 'month' }, TURNOVER],
  rows: ['2025', '2026'].flatMap((year, at) => MONTHS.map((month, of) => [`${year}-${month}`, String(410_000 + of * 11_000 + at * 52_000)])),
  more: false, facts: ['24 lines.', 'net_amount: the sum of all lines is 11676000.'],
}
const asked = (output: object | null, more: Partial<Tool> = {}): Tool =>
  ({ key: 'answer/ask', kind: 'read', id: 'ask-figures', input: value({ query: 'select month(ordered) …' }), state: 'done', output: output && value(output), problem: null, ms: 431, query: QUERY, ...more }) as Tool

const card = (page: Page) => page.locator('[data-try-table="ask-figures"]')
const lastAnswer = (page: Page) => page.locator('[data-chat-column=""] [data-answer]').last()
const connect = (page: Page, org: StudioOrg) => TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
const figures = (page: Page, org: StudioOrg) => makeProject(page.request, org, 'Figures', example('figures'))
const send = async (page: Page, text: string) => {
  await page.locator('[data-chat-text]').fill(text)
  await page.keyboard.press('Enter')
}
/** What the agent wrote, and the tables that it read before. */
async function answers(runtime: TryRuntime, { id }: Pick<TryOrder, 'id'>, text: string, tools: Tool[]): Promise<void> {
  const step = { key: 'answer', kind: 'agent', state: 'done', endedAt: '2027-01-04T10:00:04.000Z', tools, talk: { text, by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0 } } as unknown as ToldStep
  await runtime.tell(id, { steps: [step], costUsd: '0.0121' })
  await runtime.end(id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2027-01-04T10:00:00.000Z', endedAt: '2027-01-04T10:00:04.000Z' } })
}
async function ask(page: Page, runtime: TryRuntime, question: string, text: string, tools: Tool[]): Promise<void> {
  await send(page, question)
  const [order] = await runtime.take()
  await answers(runtime, order!, text, tools)
  await expect(lastAnswer(page)).toContainText(text)
  // until it is over the table stands in the closed line of its read
  await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done')
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const picture = async (page: Page, name: string) => {
  if (process.env.TABLE_PICTURES) await page.screenshot({ path: join(process.env.TABLE_PICTURES, `${name}.png`) })
}

test('two years beside each other under the sentence, all lines, the file, and the query that ran', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  const SAID = 'Turnover grew by 11%, most of all in autumn.'
  await ask(page, runtime, 'How did turnover change by month, compared with last year?', SAID, [asked(YEARS)])

  await expect(card(page)).toHaveCount(1)
  await expect(card(page)).toContainText(en('studio.try.table.checked'))
  await expect(card(page).locator('[data-table-answer="figure"]')).toBeVisible()
  await expect(card(page).getByRole('list').first().getByRole('listitem')).toHaveText(['2026', '2025'])
  await expect(card(page)).toContainText('Net amount in EUR')
  // the sentence comes first, the chart under it
  expect((await lastAnswer(page).getByText(SAID).boundingBox())!.y).toBeLessThan((await card(page).boundingBox())!.y)
  await expectAccessible(page)
  await picture(page, 'years')

  await card(page).locator('[data-answer-as="table"]').click()
  await expect(card(page).getByRole('columnheader')).toHaveText(['Month', 'Net amount (EUR)'])
  await expect(card(page).locator('tbody tr')).toHaveCount(24)
  await expectNoSeriousViolations(page)
  const file = page.waitForEvent('download')
  await card(page).locator('[data-answer-csv]').click()
  const saved = await file
  expect(saved.suggestedFilename()).toMatch(/\.csv$/)
  const lines = (await readFile(await savedAt(saved), 'utf8')).split('\r\n')
  expect(lines[1]).toBe('2025-01,410000')
  expect(lines.filter((line) => line !== '')).toHaveLength(25)

  const how = card(page).locator('[data-how-asked]')
  await expect(how.locator('[data-how-about]')).toHaveText(/400\sms · 24 lines · 1\.1\sMB read of at most 500\sMB/)
  await how.locator('summary').click()
  await expect(how.locator('pre')).toHaveText(SQL)
  await expect(how.locator('[data-how-values]')).toContainText('Europe/Berlin, DE, CH')
  await expect(how).toContainText('the sum of all lines is 11676000')
  await expectAccessible(page)
  await picture(page, 'how')

  // the next question, about other rows; the card of the first answer stays where it is
  await ask(page, runtime, 'And without Austria?', 'Without Austria it grew by 9%.', [asked({ ...YEARS, rows: YEARS.rows.slice(12) })])
  await expect(card(page)).toHaveCount(2)
  await page.reload()
  await expect(card(page)).toHaveCount(2)
  await expect(card(page).last().locator('[data-table-answer="figure"]')).toBeVisible()
})

test('an answer becomes a test: the made-up rows of the tables, and the rows that have to come back', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await setGaps(page.request, org, 'dat', true)
  try {
    const project = await figures(page, org)
    const runtime = await connect(page, org)
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await expect(page.locator('[data-row-tests="0"]')).toBeVisible()
    const query = value({ query: "SELECT region, sum(net_amount) FROM order WHERE region IN ('DE', 'AT') GROUP BY region ORDER BY 2 DESC" })
    const columns = [{ title: 'Region', kind: 'text' }, { title: 'Net amount', kind: 'number', unit: 'EUR' }]
    await ask(page, runtime, 'What did Germany and Austria order?', 'Germany ordered for 4,812.50 EUR.', [asked({ columns, rows: [['DE', '4812.50'], ['AT', '310']], more: false, facts: [] }, { input: query, query: { ...QUERY, numbers: [] } })])
    await page.locator('[data-make-test]').click()
    const dialog = page.locator('[data-settings-dialog="try-chat-test"]')
    const text = dialog.locator('[data-test-text]')
    const database = dialog.locator('[data-made-up="warehouse"]')
    // as it stands, the answer of the database is kept in the test
    await expect(database.getByRole('radio').first()).toBeChecked()
    await expect(text).toContainText('recorded:')
    await expect(dialog.locator('[data-rows-back]')).toHaveCount(0)
    await database.getByRole('radio').nth(1).check()
    const back = dialog.locator('[data-rows="back"]')
    await expect(back).toHaveValue('DE,4812.50\nAT,310')
    await expect(dialog.locator('[data-of-database]')).toBeVisible()
    await expect(text).not.toContainText('recorded:')

    // a row that nobody can read is said at its field, and nothing is saved
    const orders = dialog.locator('[data-rows="order"]')
    await orders.fill('order_no,region,net_amount,state\nO-1,DE,much,open')
    await expect(orders).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.locator('[data-save-test]')).toBeDisabled()
    await orders.fill('order_no,region,net_amount,state\nO-1,DE,300.50,open\nO-2,AT,60.25,open\nO-3,DE,20,shipped')
    await back.fill('DE,320.5\nAT,60.25')
    await expect(dialog.locator('[data-of-database]')).toHaveCount(0)
    await expect(text).toContainText('rows:')
    await expect(text).toContainText('[DE, "320.5"]')
    await dialog.locator('[data-wanted-lines="has"]').fill('')
    await expectAccessible(page)
    await picture(page, 'test-with-rows')
    await dialog.getByLabel(en('studio.try.test.name')).fill('What two countries ordered')
    await dialog.locator('[data-save-test]').click()
    await expect(page).toHaveURL(/\/code\?file=tests%2Fwhat-two-countries-ordered\.yaml$/)
    // the card beside the conversation counts it
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await expect(page.locator('[data-row-tests="1"]')).toBeVisible()
  } finally {
    await setGaps(page.request, org, 'dat', false)
  }
})

test('the whole way with a real Runtime and a real database', async ({ page, org }) => {
  test.setTimeout(180_000)
  // the entries of the example begin to hold next year
  const project = await makeProject(page.request, org, 'Figures', example('figures').map((file) => ({ ...file, content: file.content.replace('from: 2027-01-01', 'from: 2026-01-01') })))
  const runtime = await startTablesRuntime(page.request, org, 'Hamburg', 'questions-runtime-program.ts')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    const says = async (question: string, words: string | RegExp) => {
      await send(page, question)
      await expect(lastAnswer(page)).toContainText(words, { timeout: 30_000 })
      // the words stand there before the answer is over, and until then the page sends no other question
      await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done', { timeout: 30_000 })
    }
    await says('How did turnover change by month in 2026, compared with 2025?', 'This is what the tables say')
    const last = card(page).last()
    await expect(last.getByRole('list').first().getByRole('listitem')).toHaveText(['2026', '2025'])
    await last.locator('[data-answer-as="table"]').click()
    await expect(last.locator('tbody tr')).toHaveCount(24)
    const january = await last.locator('tbody tr').first().innerText()
    // what a program wrote and what the database said, all the way from there
    await expect(last.locator('[data-how-about]')).toHaveText(/ms · 24 lines · [\d.,]+\s[kM]B read of at most 500\sMB/)
    await last.locator('[data-how-asked] summary').click()
    await expect(last.locator('[data-how-asked] pre')).toContainText('"trade"."orders"')
    await expect(last.locator('[data-how-values]')).toContainText('cancelled')
    await picture(page, 'real')

    await says('and without Austria?', 'Without Austria it looks like this')
    await expect(card(page)).toHaveCount(2)
    await last.locator('[data-answer-as="table"]').click()
    expect(await last.locator('tbody tr').first().innerText()).not.toBe(january)
    await expect(last.locator('[data-how-values]')).toContainText('AT')

    // refused by a program first, and put right by the model
    await says('Turnover by country. Get it wrong first', 'This is what the tables say')
    await expect(card(page)).toHaveCount(3)
    await expect(last.locator('[data-bar]')).toHaveCount(6)
    await says('What is the weather in Rome?', 'I cannot answer this from these tables.')
    await expect(card(page)).toHaveCount(3)

    // somebody of Germany sees the rows of Germany, and the page says which rows it asked for
    await page.locator('[data-chat-choice="role"]').selectOption('sales-de')
    await says('Turnover by country, please', 'This is what the tables say')
    await expect(last.locator('[data-bar]').or(last.locator('tbody tr'))).toHaveCount(1)
    await expect(last).toContainText('DE')
  } finally {
    await runtime.close()
  }
})

test('one figure, no line, a list with text from outside, a part only, and a read that failed', async ({ page, org }) => {
  test.slow()
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  const last = card(page).last()

  await ask(page, runtime, 'What is the turnover of last month?', 'It is 280,857.76 euros.', [asked({ columns: [TURNOVER], rows: [['280857.76']], more: false })])
  await expect(last.locator('[data-answer-one]')).toContainText('280,857.76')
  await expect(last.locator('[data-answer-as]')).toHaveCount(0)

  await ask(page, runtime, 'And in the year 2040?', 'There is none yet.', [asked({ columns: [{ title: 'month', kind: 'month' }, TURNOVER], rows: [], more: false }, { query: { ...QUERY, ms: null, readBytes: null } })])
  await expect(last).toContainText(en('studio.try.table.noLine'))
  await expect(last.locator('[data-answer-csv]')).toHaveCount(0)

  // what stands in a table is somebody else's text: it is shown as it is, and no program runs it
  const WILD = '=1+1 <img src=x onerror=alert(1)> \u202eGmbH مرحبا 👋'
  await ask(page, runtime, 'Who are our customers?', 'These are the first ones.', [asked({ columns: [{ title: 'company', kind: 'text' }, { title: 'since', kind: 'date' }], rows: [[WILD, '2024-02-29'], ['Müller & Söhne', null]], more: true })])
  await expect(last.locator('tbody tr')).toHaveCount(2)
  await expect(last.locator('tbody')).toContainText('=1+1 <img src=x onerror=alert(1)>')
  await expect(last.locator('tbody')).not.toContainText('\u202e')
  await expect(last.locator('img')).toHaveCount(0)
  await expect(last).toContainText('only the first 2 lines were read')
  const file = page.waitForEvent('download')
  await last.locator('[data-answer-csv]').click()
  // a program for tables would run a cell that begins with "="
  expect(await readFile(await savedAt(await file), 'utf8')).toContain("'=1+1")
  await expectAccessible(page)

  // the agent asked twice, and the second time it failed: the table of the first one stands there
  await ask(page, runtime, 'Which ten bought the most?', 'I could only read one of the two.', [
    asked({ columns: [{ title: 'company', kind: 'text' }, TURNOVER], rows: [['Alder', '12.50'], ['Birke', '7.25']], more: false }),
    asked(null, { key: 'answer/ask-2', state: 'failed', problem: { code: 'question_too_slow', message: 'The database ended the query after 20 seconds.' } as Tool['problem'], query: { ...QUERY, ms: null } }),
  ])
  await expect(lastAnswer(page).locator('[data-try-table]')).toHaveCount(1)
  await expect(lastAnswer(page).locator('[data-bar]')).toHaveCount(2)
})

test('an answer that is too long for Studio has no card, and one of an older Runtime has no query: the page stands', async ({ page, org }) => {
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await ask(page, runtime, 'What is the turnover?', 'It is 12 euros.', [asked(null, { output: { cut: '{"columns":[{"title":"net_amount"', bytes: 900_000 } })])
  await expect(card(page)).toHaveCount(0)
  // before this change a Runtime told the lines without the query
  await ask(page, runtime, 'And last year?', 'It was 11 euros.', [asked({ columns: [TURNOVER], rows: [['11']], more: false }, { query: undefined })])
  await expect(card(page)).toHaveCount(1)
  await expect(card(page).locator('[data-how-asked]')).toHaveCount(0)
  // something else than a table in its place
  await ask(page, runtime, 'And the year before?', 'I do not know.', [asked({ columns: 'none', rows: 7 })])
  await expect(lastAnswer(page).locator('[data-try-table]')).toHaveCount(0)
})

test('with the keyboard alone, on a phone, and for somebody who may only look', async ({ page, org, browser, addMember }) => {
  test.slow()
  const project = await figures(page, org)
  const runtime = await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await ask(page, runtime, 'How did turnover change by month?', 'It grew.', [asked(YEARS)])
  const as = card(page).locator('[data-answer-as]')
  await as.focus()
  await page.keyboard.press('Enter')
  await expect(as).toHaveAttribute('data-answer-as', 'figure')
  await expect(as).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card(page).locator('[data-answer-csv]')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(card(page).locator('[data-how-asked]')).toHaveAttribute('open', '')

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await card(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `an answer with a table at ${width} px`)
    await expect(card(page).locator('[data-answer-csv]')).toBeInViewport()
    await expectAccessible(page)
    await picture(page, `phone-${width}`)
  }

  await addMember(org, 'viewer@acme.test', 'viewer')
  const url = page.url()
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', new URL(url).pathname + new URL(url).search)
    await expect(card(theirs).locator('[data-table-answer="figure"]')).toBeVisible()
  } finally {
    await context.close()
  }
})
