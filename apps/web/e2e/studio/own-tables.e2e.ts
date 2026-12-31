/**
 * Tables from CSV, Excel and JSON in a project (DAT-6, #2008; KNW-6, #2160, docs/agents/questions.md, "Tables from files").
 *
 * - The whole way with a real Runtime: a file is added beside a conversation, and the next question is answered out of it, with the rows that the role may see.
 *   Then the same file with other rows.
 * - A workbook with twelve sheets, joined cells and formulas; numbers and days that can be meant in two ways; a column that says who somebody is.
 * - JSON with orders and their lines becomes two tables that belong together, and a question goes over both.
 * - Files that give no table: another kind, empty, damaged, with a password, broken in line 88,021. Nothing of them is added.
 * - A save that fails, and one that somebody else was faster than.
 * - The keyboard alone, a phone (390 and 320 px), axe in both themes, and a viewer. 200,000 rows, in the time that the plan allows.
 *
 * With TABLE_PICTURES=<folder> it writes pictures.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { excelFile, formatted, formula, inline, type Value } from '@nexgile/file-readers/testing/excel-file'
import { platformClient } from '../support/platform.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { startTablesRuntime } from './support/asked.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, triesPath, tryArea, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['cht', 'dat'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['cht', 'dat'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

interface Given { name: string; content: string | Uint8Array }
const card = (page: Page) => page.locator('[data-chat-part="tables"]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="add-tables"]')
const sheet = (page: Page, at: number) => dialog(page).locator(`[data-sheet="${at}"]`)
const add = (page: Page) => dialog(page).locator('[data-add-tables]')
const choose = (page: Page, { name, content }: Given) =>
  dialog(page).locator('[data-table-file-input]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
/** The entries of the example begin to hold next year. */
const figures = (page: Page, org: StudioOrg) =>
  makeProject(page.request, org, 'Figures', example('figures').map((file) => ({ ...file, content: file.content.replace('from: 2027-01-01', 'from: 2026-01-01') })))
const connect = (page: Page, org: StudioOrg) => TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
const filesOf = async (page: Page, org: StudioOrg, project: { id: string }) => {
  const client = platformClient(page.request)
  const { version } = await client.call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })
  const { files } = await client.call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version } })
  return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
}
const openBeside = async (page: Page, org: StudioOrg, project: { id: string }) => {
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await card(page).locator('[data-open-add-tables]').click()
  await expect(dialog(page)).toBeVisible()
}
const picture = async (page: Page, name: string) => {
  if (process.env.TABLE_PICTURES) await page.screenshot({ path: join(process.env.TABLE_PICTURES, `${name}.png`) })
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

const TARGETS = 'Land;Quartal;Ziel (EUR);Vereinbart am\nDE;2026-Q1;1.200.000,50;05.12.2025\nDE;2026-Q2;1.300.000,00;05.12.2025\nAT;2026-Q1;400.000,25;06.12.2025\nCH;2026-Q1;250.000,00;06.12.2025\n'

test('a file is added beside a conversation, and the next question is answered out of it by a real Runtime', async ({ page, org }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await figures(page, org)
  const runtime = await startTablesRuntime(page.request, org, 'Hamburg', 'questions-runtime-program.ts')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await expect(card(page).locator('[data-no-tables]')).toBeVisible()
    await card(page).locator('[data-open-add-tables]').click()
    await expect(add(page)).toBeDisabled()
    await choose(page, { name: 'Targets 2026.csv', content: TARGETS })

    await expect(sheet(page, 1).locator('[data-sheet-size]')).toHaveText('4 rows, 4 columns')
    const columns = sheet(page, 1).locator('[data-column]')
    await expect(columns).toHaveCount(4)
    expect(await columns.evaluateAll((all) => all.map((one) => [one.dataset.column, one.dataset.columnType, one.dataset.columnUse]))).toEqual([['land', 'text', 'asked'], ['quartal', 'text', 'asked'], ['ziel_eur', 'decimal', 'asked'], ['vereinbart_am', 'date', 'asked']])
    await expect(columns.nth(2)).toContainText('1200000.50')
    await expect(sheet(page, 1).locator('[data-sheet-key="2"]')).toHaveText('Its rows differ by "Land", "Quartal".')
    // the agent and the role of the page are chosen, and nobody else
    await expect(dialog(page).locator('[data-choices="agents"] input:checked')).toHaveCount(1)
    await expect(dialog(page).locator('[data-choices="roles"] input:checked')).toHaveCount(1)
    await expect(dialog(page).locator('[data-choice="role:finance-lead"]')).toBeChecked()
    await picture(page, 'dialog')
    const from = Date.now()
    await add(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(card(page).locator('[data-tables-added="1"]')).toBeVisible()
    await expect(card(page).locator('[data-file-of-tables="Targets 2026.csv"] [data-file-size]')).toHaveText('4 rows, columns read')

    const box = page.locator('[data-chat-text]')
    const last = page.locator('[data-chat-column=""] [data-answer]').last()
    const table = page.locator('[data-try-table="ask-tables"]')
    const ask = async (query: string) => {
      await box.fill(`Ask the files: ${query}`)
      await page.keyboard.press('Enter')
      await expect(last).toContainText('This is what the file says', { timeout: 30_000 })
    }
    await ask('SELECT land, sum(ziel_eur) AS target FROM targets_2026 GROUP BY land ORDER BY target DESC')
    expect(Date.now() - from).toBeLessThan(30_000)
    await expect(table).toHaveCount(1)
    await table.locator('[data-answer-as="table"]').click()
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(table.locator('tbody tr').first()).toContainText('DE')
    await expect(table.locator('tbody tr').first()).toContainText('2,500,000.50')
    await picture(page, 'answer')

    // somebody whose role sees no row gets none
    await page.locator('[data-chat-choice="role"]').selectOption('sales-at')
    await box.fill('Ask the files: SELECT land, ziel_eur FROM targets_2026')
    await page.keyboard.press('Enter')
    await expect(last).toContainText('This is what the file says', { timeout: 30_000 })
    await expect(page.locator('[data-chat-column=""]')).not.toContainText('400,000.25')

    // the same file with other rows
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await card(page).locator('[data-open-add-tables]').click()
    await choose(page, { name: 'Targets 2026.csv', content: TARGETS.replace('1.200.000,50', '1.500.000,50').replace(/CH.*\n/, '') })
    await expect(sheet(page, 1).locator('[data-becomes]')).toHaveValue('rows')
    await expect(sheet(page, 1).locator('[data-column-use="known"]')).toHaveCount(4)
    await add(page).click()
    await expect(card(page).locator('[data-file-size]')).toHaveText('3 rows, columns read')
    await ask('SELECT land, sum(ziel_eur) AS target FROM targets_2026 GROUP BY land ORDER BY target DESC')
    await table.locator('[data-answer-as="table"]').click()
    await expect(table.locator('tbody tr')).toHaveCount(2)
    await expect(table.locator('tbody tr').first()).toContainText('2,800,000.50')
    const { files } = await filesOf(page, org, project)
    expect([...files.keys()].filter((path) => path.startsWith('tables/'))).toEqual(['tables/targets-2026.csv'])
  } finally {
    await runtime.close()
  }
})

/** Twelve sheets: a table with joined cells and formulas, one with a sum below, one that is empty, a hidden one, and months. */
const BOOK = (): Uint8Array => excelFile({
  formats: ['dd.mm.yyyy', '#,##0.00 "€"', '0%'],
  sheets: [
    {
      name: 'Targets', merged: ['A2:A3'],
      rows: [['Country', 'Quarter', 'Target', 'Share', 'Agreed on'], ['DE', 'Q1', formatted(1200.5, 1), formatted(0.05, 2), formatted(46_000, 0)], [null, 'Q2', formula('C2*2', 2401), formatted(0.1, 2), formatted(46_001, 0)], ['AT', 'Q1', formatted(400, 1), formatted(0.2, 2), formatted(46_002, 0)], ['Total', null, formula('SUM(C2:C4)', 4001.5), null, null]],
    },
    { name: 'People', rows: [['Contact person', 'Email', 'Country', 'Remarks'], ['Mia Muster', 'mia@acme.test', 'DE', inline('=cmd|\' /C calc\'!A0')], ['Ada Acme', 'ada@acme.test', 'AT', 'prefers letters']] },
    { name: 'Empty', rows: [] },
    { name: 'Not calculated', rows: [['A', 'B'], [1, formula('A2+1')]] },
    ...Array.from({ length: 8 }, (_, at) => ({ name: `Month ${at + 1}`, rows: [['Day', 'Pieces'], [formatted(46_000 + at, 0), at + 1]] as Value[][] })),
  ],
})

test('a workbook with twelve sheets: joined cells, formulas, a sum, people, and what a person changes about it', async ({ page, org }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  await choose(page, { name: 'Targets 2026.xlsx', content: BOOK() })
  await expect(dialog(page).locator('[data-sheets="12"]')).toBeVisible()
  expect(await dialog(page).locator('[data-sheet]').evaluateAll((all) => all.slice(0, 5).map((one) => one.dataset.sheetIs))).toEqual(['ready', 'ready', 'empty', 'not_calculated', 'ready'])
  await expect(sheet(page, 4).locator('[data-sheet-problem]')).toContainText('The formula in line 2, column B, has no result')
  await expect(add(page)).toHaveText('Add 10 tables')
  // the sum is no row, and the joined cell counts for both of its lines
  await expect(sheet(page, 1).locator('[data-sheet-size]')).toHaveText('3 rows, 5 columns')
  await expect(sheet(page, 1).locator('[data-sheet-note="total_left_out"]')).toBeVisible()
  await sheet(page, 1).locator('[data-show-columns]').click()
  await expect(sheet(page, 1).locator('[data-column="country"]')).toContainText('DE · DE · AT')
  await expect(sheet(page, 1).locator('[data-column="target"]')).toContainText('1200.5 · 2401 · 400')
  await sheet(page, 2).locator('[data-show-columns]').click()
  await expect(sheet(page, 2).locator('[data-column="contact_person"]')).toHaveAttribute('data-column-use', 'person')
  await expect(sheet(page, 2).locator('[data-column="email"]')).toHaveAttribute('data-column-use', 'person')
  await expect(sheet(page, 2).locator('[data-column="remarks"]')).toHaveAttribute('data-column-use', 'closed')
  await picture(page, 'workbook')
  await expectAccessible(page)

  // only two of them, one with a column closed and another kind for a column
  for (const at of [5, 6, 7, 8, 9, 10, 11, 12]) await sheet(page, at).locator('[data-take-sheet]').uncheck()
  await sheet(page, 1).locator('[data-use-of="D"]').selectOption('closed')
  await sheet(page, 1).locator('[data-kind-of="B"]').selectOption('whole')
  await expect(sheet(page, 1).locator('[data-sheet-problem]')).toContainText('"Q1" in line 2, column B (Quarter)')
  await expect(add(page)).toHaveText('Add 1 table')
  await sheet(page, 1).locator('[data-kinds-back]').click()
  await expect(add(page)).toHaveText('Add 2 tables')
  await dialog(page).locator('[data-choice="role:care"]').check()
  await add(page).click()
  await expect(card(page).locator('[data-file-of-tables="Targets 2026.xlsx"] [data-file-size]')).toHaveText('2 sheets, 5 rows, columns read')

  const { files } = await filesOf(page, org, project)
  expect([...files.keys()].filter((path) => path.includes('targets-2026'))).toEqual(['ontology/objects/targets-2026-people.yaml', 'ontology/objects/targets-2026-targets.yaml', 'tables/targets-2026-people.csv', 'tables/targets-2026-targets.csv'])
  expect(files.get('tables/targets-2026-targets.csv')).toBe('country,quarter,target,share,agreed_on\nDE,Q1,1200.5,0.05,2025-12-09\nDE,Q2,2401,0.1,2025-12-10\nAT,Q1,400,0.2,2025-12-11\n')
  expect(files.get('ontology/objects/targets-2026-targets.yaml')).toMatch(/share:[^]*?agents_may: never/)
  // on the business map each is a draft that waits
  await page.goto(mapPath(org, project, { view: 'questions' }))
  await expect(page.locator('[data-asked-row="object/targets-2026-targets"]')).toContainText('Targets 2026: Targets')
})

const RETURNS = [
  { no: 'R-1', customer: { name: 'Muster GmbH', country: 'DE' }, total: 120.5, lines: [{ sku: 'S-1', pieces: 2 }, { sku: 'S-2', pieces: 1 }] },
  { no: 'R-2', customer: { name: 'Beispiel AG', country: 'AT' }, total: 80, lines: [{ sku: 'S-1', pieces: 5 }] },
  { no: 'R-3', customer: { name: 'Muster GmbH', country: 'DE' }, total: 0.25, lines: [] },
]

test('a file of JSON with orders and their lines becomes two tables that belong together, and a real Runtime answers a question over both', async ({ page, org }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const project = await figures(page, org)
  const runtime = await startTablesRuntime(page.request, org, 'Hamburg', 'questions-runtime-program.ts')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await card(page).locator('[data-open-add-tables]').click()
    await choose(page, { name: 'returns.json', content: JSON.stringify(RETURNS) })
    await expect(dialog(page).locator('[data-sheets="2"]')).toBeVisible()
    await expect(dialog(page).locator('[data-sheet] label').filter({ hasText: 'returns' })).toHaveText(['returns', 'returns, lines'])
    await expect(dialog(page).locator('[data-sheet-size]')).toHaveText(['3 rows, 4 columns', '3 rows, 3 columns'])
    await expect(sheet(page, 2).locator('[data-sheet-belongs="true"]')).toHaveText('Each row belongs to one of "returns", by "no". So a question can go over both.')
    // the person chooses what becomes a table, and sees what that means
    await sheet(page, 1).locator('[data-take-sheet]').uncheck()
    await expect(sheet(page, 2).locator('[data-sheet-belongs="false"]')).toContainText('Add that table too')
    await expect(add(page)).toHaveText('Add 1 table')
    await sheet(page, 1).locator('[data-take-sheet]').check()
    for (const at of [1, 2]) await sheet(page, at).locator('[data-show-columns]').click()
    await expect(sheet(page, 1).locator('[data-column="customer_name"]')).toContainText('customer.name')
    await picture(page, 'json')
    await expectAccessible(page)
    await add(page).click()
    await expect(card(page).locator('[data-tables-added="2"]')).toBeVisible()
    await expect(card(page).locator('[data-file-of-tables="returns.json"] [data-file-size]')).toHaveText('2 tables, 6 rows, columns read')

    const last = page.locator('[data-chat-column=""] [data-answer]').last()
    await page.locator('[data-chat-text]').fill('Ask the files: SELECT r.customer_country, sum(l.pieces) AS pieces FROM returns_lines l JOIN returns r ON l.no = r.no GROUP BY r.customer_country ORDER BY pieces DESC')
    await page.keyboard.press('Enter')
    await expect(last).toContainText('This is what the file says', { timeout: 30_000 })
    const table = page.locator('[data-try-table="ask-tables"]')
    await table.locator('[data-answer-as="table"]').click()
    await expect(table.locator('tbody tr')).toHaveText([/AT.*5/, /DE.*3/])
    await picture(page, 'json-answer')

    const { files } = await filesOf(page, org, project)
    expect(files.get('tables/returns-lines.csv')).toBe('no,sku,pieces\nR-1,S-1,2\nR-1,S-2,1\nR-2,S-1,5\n')
    expect(files.get('ontology/links/returns-lines-returns.yaml')).toMatch(/many: from/)
    await page.goto(mapPath(org, project, { view: 'questions' }))
    for (const id of ['returns', 'returns-lines']) await expect(page.locator(`[data-asked-row="object/${id}"]`)).toBeVisible()
  } finally {
    await runtime.close()
  }
})

test('one object on each line, what stands beside the lists, a broken line, and a file that is far too large', async ({ page, org }) => {
  test.setTimeout(120_000)
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  await choose(page, { name: 'returns.jsonl', content: RETURNS.map((order) => JSON.stringify(order)).join('\n') })
  await expect(dialog(page).locator('[data-sheet-size]')).toHaveText(['3 rows, 4 columns', '3 rows, 3 columns'])

  // the day of an export is one row that hardly anybody means, so it is left out until somebody ticks it
  await choose(page, { name: 'export.json', content: JSON.stringify({ exported: '2027-03-01', orders: RETURNS }, null, 2) })
  await expect(dialog(page).locator('[data-sheets="3"]')).toBeVisible()
  await expect(sheet(page, 1).locator('[data-take-sheet]')).not.toBeChecked()
  await expect(add(page)).toHaveText('Add 2 tables')

  const lines = Array.from({ length: 50_000 }, (_, at) => JSON.stringify({ no: at, country: 'DE' }))
  lines[41_233] = '{"no": 41233, "country": "DE"'
  await choose(page, { name: 'events.jsonl', content: lines.join('\n') })
  await expect(sheet(page, 1).locator('[data-sheet-problem]')).toContainText('Line 41,234 is no complete JSON', { timeout: 30_000 })
  await expect(add(page)).toBeDisabled()
  await choose(page, { name: 'settings.json', content: '{}' })
  await expect(sheet(page, 1).locator('[data-sheet-problem]')).toContainText('It needs a list of objects, or one object on each line.')
  await expectNoSeriousViolations(page)

  // Playwright hands on at most 50 MB from its memory, so the page makes the 100 MB itself
  const from = Date.now()
  await dialog(page).locator('[data-table-file-input]').evaluate((input) => {
    const given = new DataTransfer()
    given.items.add(new File([new Uint8Array(100_000_000).fill(32)], 'huge.json'))
    ;(input as HTMLInputElement).files = given.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(dialog(page).locator('[data-file-refused="too_large"]')).toContainText('huge.json is larger than 20.0 MB')
  expect(Date.now() - from).toBeLessThan(10_000)

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await choose(page, { name: 'returns.json', content: JSON.stringify(RETURNS) })
    await sheet(page, 1).locator('[data-show-columns]').click()
    await expectNoSidewaysScroll(page, `the lists of a file at ${width}`)
    await expectNoSeriousViolations(page)
    await picture(page, `json-phone-${width}`)
  }
})

test('numbers and days that can be meant in two ways are read as the person says', async ({ page, org }) => {
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  await choose(page, { name: 'orders.csv', content: 'Day,Amount\n03/04/2026,"1,234"\n05/06/2026,"5,678"\n' })
  const values = (name: string) => sheet(page, 1).locator(`[data-column="${name}"] td`).first()
  await expect(sheet(page, 1).locator('[data-sheet-note="guessed_order"]')).toBeVisible()
  await sheet(page, 1).locator('[data-day-order]').selectOption('month_first')
  await expect(values('day')).toHaveText('2026-03-04 · 2026-05-06')
  await sheet(page, 1).getByLabel(en('studio.ownTables.order.label')).selectOption('day_first')
  await expect(values('day')).toHaveText('2026-04-03 · 2026-06-05')
  await sheet(page, 1).locator('[data-number-point]').selectOption(',')
  await expect(values('amount')).toHaveText('1.234 · 5.678')
  await sheet(page, 1).locator('[data-number-point]').selectOption('.')
  await expect(values('amount')).toHaveText('1234 · 5678')
  // whoever said it can take it back, and the keyboard stays where it was
  await expect(sheet(page, 1).locator('[data-number-point]')).toHaveValue('.')
  await sheet(page, 1).locator('[data-number-point]').focus()
  await sheet(page, 1).locator('[data-number-point]').selectOption('')
  await expect(sheet(page, 1).locator('[data-sheet-note="guessed_point"]')).toContainText('The file does not say')
  await expect(sheet(page, 1).locator('[data-number-point]')).toBeFocused()
})

test('a file that gives no table says why, and nothing of it is added', async ({ page, org }) => {
  test.setTimeout(120_000)
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  const { version } = await filesOf(page, org, project)
  const refused = async (given: Given, why: string, words: string | RegExp) => {
    await choose(page, given)
    await expect(dialog(page).locator(`[data-file-refused="${why}"]`)).toContainText(words, { timeout: 30_000 })
    await expect(add(page)).toBeDisabled()
  }
  await refused({ name: 'letter.pdf', content: '%PDF' }, 'kind', 'letter.pdf is no file with tables')
  await refused({ name: 'old.xls', content: 'x' }, 'kind', 'Save an older .xls file as .xlsx first')
  await refused({ name: 'nothing.csv', content: '' }, 'empty', 'nothing.csv is empty.')
  await refused({ name: 'locked.xlsx', content: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]) }, 'password', 'needs a password')
  await refused({ name: 'torn.xlsx', content: BOOK().slice(0, 900) }, 'damaged', 'cannot be read')

  // 100,000 lines, and in line 88,021 one value too much
  const lines = Array.from({ length: 100_000 }, (_, at) => `${at},DE,${at % 97}`)
  lines[88_019] = '88019,DE,1,2'
  await choose(page, { name: 'long.csv', content: `No,Country,Pieces\n${lines.join('\n')}\n` })
  await expect(sheet(page, 1).locator('[data-sheet-problem]')).toContainText('Line 88,021 has 4 values, and the table has 3 columns', { timeout: 30_000 })
  await expect(add(page)).toBeDisabled()
  // a value that is no number, and the person takes the column as texts
  await choose(page, { name: 'parts.csv', content: `Part,Pieces\n${Array.from({ length: 30 }, (_, at) => `P${at},${at === 7 ? 'soon' : at}`).join('\n')}\n` })
  await expect(sheet(page, 1).locator('[data-sheet-problem]')).toContainText('"soon" in line 9, column B (Pieces)')
  await sheet(page, 1).locator('[data-odd-as-text]').click()
  await expect(sheet(page, 1).locator('[data-column="pieces"]')).toHaveAttribute('data-column-type', 'text')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page).locator('[data-open-add-tables]')).toBeFocused()
  expect((await filesOf(page, org, project)).version).toBe(version)
})

test('a save that fails is said, and the next press adds the tables once', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const project = await figures(page, org)
  await connect(page, org)
  const { version } = await filesOf(page, org, project)
  await openBeside(page, org, project)
  await choose(page, { name: 'months.xlsx', content: excelFile({ sheets: Array.from({ length: 12 }, (_, at) => ({ name: `Month ${at + 1}`, rows: [['Part', 'Price (EUR)'], ['A1', 1.5], ['A2', 2.5 + at]] as Value[][] })) }) })
  let failures = 1
  await page.route(/\/versions$/, async (route) => {
    if (route.request().method() !== 'POST' || failures-- <= 0) return route.fallback()
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r' } }) })
  })
  await add(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText(en('web.common.unexpected'))
  await expect(dialog(page).getByRole('alert')).toBeInViewport()
  // what was chosen is still there
  await expect(dialog(page).locator('[data-take-sheet]:checked')).toHaveCount(12)
  await add(page).click()
  await expect(card(page).locator('[data-file-of-tables="months.xlsx"] [data-file-size]')).toHaveText('12 sheets, 24 rows, columns read')
  expect((await filesOf(page, org, project)).version).toBe(version + 1)
})

test('that a table was added is said once the page has it, so that the next question can be about it', async ({ page, org }) => {
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  await choose(page, { name: 'Targets.csv', content: 'Country,Target (EUR)\nDE,1200\nAT,300\n' })
  let go = () => {}
  const held = new Promise<void>((resolve) => { go = resolve })
  await page.route(/\/versions\/\d+\/package$/, async (route) => {
    await held
    await route.fallback()
  })
  const reads = page.waitForRequest(/\/versions\/\d+\/package$/)
  await add(page).click()
  await reads
  await expect(add(page)).toBeDisabled()
  await expect(card(page).locator('[data-tables-added]')).toHaveCount(0)
  go()
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page).locator('[data-tables-added="1"]')).toBeVisible()
  await expect(card(page).locator('[data-file-of-tables="Targets.csv"]')).toBeVisible()
})

test('somebody else saves a version in the same moment: both changes are kept, and two at the same place are said', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  const { version, files: before } = await filesOf(page, org, project)
  /** What the other person saves while the tables of this one are on their way. */
  let others: Array<{ path: string; content: string }> = []
  await page.route(/\/versions$/, async (route) => {
    if (route.request().method() === 'POST' && others.length > 0) {
      const { base } = route.request().postDataJSON() as { base: number }
      await platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, message: 'Of somebody else', files: others.splice(0), deleted: [] } })
    }
    await route.fallback()
  })

  // at the same place: the connection for tables from files, with another title
  const prices = { name: 'prices.csv', content: 'Part,Price (EUR)\nA1,1.50\nA2,2.50\n' }
  others = [{ path: 'connections.yaml', content: `${before.get('connections.yaml')!.trimEnd()}\n  files: { kind: tables, title: Files of the sales team, access: itself }\n` }]
  await choose(page, prices)
  await add(page).click()
  await expect(dialog(page).getByRole('alert')).toBeInViewport()
  await expect(dialog(page).getByRole('alert')).toContainText(en('studio.ownTables.meanwhile'))
  expect((await filesOf(page, org, project)).files.has('tables/prices.csv')).toBe(false)

  // somewhere else: both are there. The dialog kept what was chosen, and the next press adds the tables on top of the newest version
  others = [{ path: 'documents/notes.md', content: '---\nname: notes\ndescription: What was agreed.\n---\n\nNone.\n' }]
  await expect(sheet(page, 1).locator('[data-column]')).toHaveCount(2)
  await add(page).click()
  await expect(card(page).locator('[data-file-of-tables="prices.csv"]')).toBeVisible()
  const now = await filesOf(page, org, project)
  expect([now.version, now.files.has('documents/notes.md'), now.files.has('tables/prices.csv')]).toEqual([version + 3, true, true])
  expect(now.files.get('connections.yaml')).toContain('Files of the sales team')
  expect(now.files.get('connections.yaml')!.match(/kind: tables/g)).toHaveLength(1)
})

test('200,000 rows can be asked by a real Runtime within 30 seconds after they were added', async ({ page, org }) => {
  test.setTimeout(240_000)
  const project = await figures(page, org)
  const runtime = await startTablesRuntime(page.request, org, 'Hamburg', 'questions-runtime-program.ts')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await page.locator('[data-chat-choice="role"]').selectOption('finance-lead')
    await card(page).locator('[data-open-add-tables]').click()
    const rows = Array.from({ length: 200_000 }, (_, at) => `S-${String(at).padStart(6, '0')},${['DE', 'AT', 'CH'][at % 3]},${at % 100}.25,2026-0${(at % 9) + 1}-15`)
    await choose(page, { name: 'sales.csv', content: `Number,Country,Amount (EUR),Day\n${rows.join('\n')}\n` })
    await expect(sheet(page, 1).locator('[data-sheet-size]')).toHaveText('200,000 rows, 4 columns', { timeout: 30_000 })
    const from = Date.now()
    await add(page).click()
    await expect(card(page).locator('[data-file-size]')).toHaveText('200,000 rows, columns read', { timeout: 30_000 })
    const added = Date.now()
    await page.locator('[data-chat-text]').fill('Ask the files: SELECT country, sum(amount_eur) AS total FROM sales GROUP BY country ORDER BY country')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-chat-column=""] [data-answer]').last()).toContainText('This is what the file says', { timeout: 60_000 })
    const told = Date.now()
    test.info().annotations.push({ type: 'measured', description: `saved after ${added - from} ms, answered after ${told - from} ms` })
    if (process.env.TABLE_PICTURES) console.log(`saved after ${added - from} ms, answered after ${told - from} ms`)
    expect(told - from).toBeLessThan(30_000)
    const table = page.locator('[data-try-table="ask-tables"]')
    await table.locator('[data-answer-as="table"]').click()
    await expect(table.locator('tbody tr')).toHaveCount(3)
    // the sum of all is 200,000 times 0.25 and 2,000 times the numbers from 0 to 99
    const sums = (await table.locator('tbody tr td:last-child').allTextContents()).map((one) => Number(one.replace(/[^\d.]/g, '')))
    expect(sums.reduce((sum, one) => sum + one, 0)).toBe(9_950_000)
  } finally {
    await runtime.close()
  }
})

test('the same file without a column says which one is gone, and can become another table', async ({ page, org }) => {
  const project = await figures(page, org)
  await connect(page, org)
  await openBeside(page, org, project)
  await choose(page, { name: 'prices.csv', content: 'Part,Price,Country\nA1,1.50,DE\nA2,2.50,AT\n' })
  await add(page).click()
  await expect(card(page).locator('[data-tables-added]')).toBeVisible()
  await card(page).locator('[data-open-add-tables]').click()
  await choose(page, { name: 'prices.csv', content: 'Part,Price\nA1,1.50\nA1,2.50\n' })
  await expect(sheet(page, 1).locator('[data-sheet-blocked]')).toContainText('The file has no column for "Country", which "prices" has')
  await expect(add(page)).toBeDisabled()
  await choose(page, { name: 'prices.csv', content: 'Part,Price,Country\nA1,1.50,DE\nA1,2.50,AT\n' })
  await expect(sheet(page, 1).locator('[data-sheet-blocked]')).toContainText('Lines 2 and 3 say the same in "Part"')
  await sheet(page, 1).locator('[data-becomes]').selectOption('new')
  await expect(sheet(page, 1).locator('[data-sheet-blocked]')).toHaveCount(0)
  await add(page).click()
  await expect(card(page).locator('[data-file-size]')).toHaveText('4 rows, columns read')
})

test('the keyboard alone, a phone, and somebody who may only look', async ({ page, org, addMember, browser }) => {
  test.setTimeout(120_000)
  const project = await figures(page, org)
  await connect(page, org)
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await card(page).locator('[data-open-add-tables]').focus()
  await page.keyboard.press('Enter')
  const chooser = page.waitForEvent('filechooser')
  await dialog(page).locator('[data-choose-table-file]').focus()
  await page.keyboard.press('Space')
  await (await chooser).setFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from('Part,Price,Supplier contact\nA1,1.50,Mia\nA2,2.50,Ada\n') })
  await expect(sheet(page, 1).locator('[data-column]')).toHaveCount(3)
  await add(page).focus()
  await page.keyboard.press('Enter')
  await expect(card(page).locator('[data-tables-added]')).toBeVisible()
  await expect(card(page).locator('[data-open-add-tables]')).toBeFocused()

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await card(page).locator('[data-open-add-tables]').click()
    await choose(page, { name: 'Targets 2026.xlsx', content: BOOK() })
    await sheet(page, 1).locator('[data-show-columns]').click()
    await expectNoSidewaysScroll(page, `the dialog at ${width}`)
    await expectNoSeriousViolations(page)
    await picture(page, `phone-${width}`)
  }

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', triesPath(org, project, { chat: 'new' }))
    await expect(theirs.locator('[data-try-view="chat"]')).toBeVisible()
    await expect(theirs.locator('[data-open-add-tables]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})
