/** A run begins for each line of a table (#2215): the table, its columns, what does not fit, the list while it goes on, and the table that comes back. */
import { readFileSync } from 'node:fs'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const TRIGGERS = `- { id: desk, kind: manual, title: Taken back at the desk }
  - { id: from-shop, kind: api }`
/** With more than 900 pieces a run fails, and with more than 100 somebody is asked. */
const STEPS = `  - id: size
    title: How large it is
    kind: choose
    branches:
      - { id: too-large, title: Too large, when: "\${input.pieces} > 900", steps: [{ id: no, title: Too large, kind: end, result: failed, state: failed }] }
      - { id: large, title: Large, when: "\${input.pieces} > 100", steps: [{ id: ask, title: Ask, kind: ask, to: "role:operator", question: "Is there room for \${input.pieces} pieces?", form: [{ id: room, label: Room, kind: text, required: true, max_length: 40 }], deadline: 24h }] }
    otherwise: { title: Small, steps: [] }
`
const FIELDS = `    refund: { type: string, format: decimal, currency: EUR, minimum: "1.00", title: What the customer gets back }
    day: { type: string, format: date, title: Day }
    reason: { type: string, enum: [broken, late, wrong], title: Reason }
`
const FLOW = { triggers: TRIGGERS, more: FIELDS, steps: STEPS, needs: 'order, pieces', testInput: { order: 'A-1', pieces: 1 } }

async function open(bench: Bench, context: BrowserContext, area: string, flow: object = FLOW): Promise<Page> {
  await bench.tell('starts', { area, ...flow })
  await bench.signInAs(context, 'Olga', { [area]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/starts`)
  await page.getByRole('link', { name: 'Start “Taken back at the desk”' }).click()
  await page.getByRole('link', { name: 'For each line of a table' }).click()
  await expect(page.getByRole('heading', { name: 'For each line of a table: Take back an order' })).toBeFocused()
  return page
}
/** As a spreadsheet in Germany saves it. */
const GERMAN = ['Order;Pieces;What the customer gets back;Day;Reason;Seen by', 'A-1;3;1.234,50;31.12.2026;late;Mia', 'A-2;two;10,00;30.12.2026;late;Mia', 'A-3;950;10,00;30.12.2026;broken;', 'A-4;150;20,00;29.12.2026;wrong;Otto', 'A-1;3;1.234,50;31.12.2026;late;Mia', ';1;1,00;28.12.2026;late;'].join('\r\n')
const give = (page: Page, name: string, text: string | Buffer) => page.getByLabel('A file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })

test('a table of a spreadsheet becomes runs: what does not fit is seen and put right before anything begins, and the table comes back', async ({ context, bench }) => {
  const page = await open(bench, context, 'seedbed')
  await expectAccessible(page)
  await give(page, 'Orders of May.csv', GERMAN)
  await expect(page.locator('[data-table]')).toContainText('Lines: 6, columns: 6.')
  const main = page.getByRole('main')
  // the headings are those of the form, so nobody has to say which is which
  await expect(page.getByLabel('pieces comes from')).toHaveValue('1')
  await expect(page.getByLabel('note comes from')).toHaveValue('-')
  await expect(page.getByLabel('Numbers are written')).toHaveValue(',')
  await expect(page.getByLabel('Days are written')).toHaveValue('dmy')
  await expect(main).toContainText('This column fills no field: “Seen by”.')
  await expect(main).toContainText('3 runs would begin')
  await expect(main).toContainText('2 lines do not fit')
  await expect(main).toContainText('Lines 2 and 6')
  await expect(page.locator('[data-wrong="3:pieces"]')).toContainText('This has to be a whole number.')
  await expect(page.locator('[data-wrong="7:order"]')).toContainText('This has to be filled in.')
  // a day whose month nobody can take for its day, and the cents where they belong
  await expect(page.locator('[data-first] tbody tr').first()).toContainText(/2\s*A-1\s*3\s*1,234\.50 EUR\s*December 31, 2026\s*late|2\s*A-1\s*3\s*1,234\.50 EUR\s*31 December 2026\s*late/)
  await expectAccessible(page)

  // one line is put right, and the other one is left out
  const begin = page.getByRole('button', { name: /^Start \d+ runs?$/ })
  await expect(begin).toBeDisabled()
  await page.getByLabel('pieces, line 3').fill('2')
  await page.getByLabel('pieces, line 3').press('Enter')
  await expect(page.locator('[data-wrong]')).toHaveCount(1)
  await expect(begin).toHaveText('Start 4 runs')
  await expect(begin).toBeDisabled()
  await page.getByLabel('Leave out the line that does not fit').check()
  await expect(page.getByLabel('Name of the list')).toHaveValue('Orders of May')
  await begin.click()

  await expect(page.getByRole('heading', { name: 'Orders of May', level: 1 })).toBeFocused()
  await expect(page).toHaveURL(/\/starts\/lists\/[0-9a-f-]{36}$/)
  const number = (state: string) => page.locator(`[data-number="${state}"] strong`)
  await expect(number('waits')).toHaveText('1', { timeout: 30_000 })
  await expect(number('failed')).toHaveText('1')
  await expect(number('done')).toHaveText('3')
  await expect(number('refused')).toHaveText('1')
  await expect(main).toContainText('5 of 6 lines are through')
  const line = (of: number) => page.locator(`[data-line="${of}"]`)
  await expect(line(6)).toContainText('Its case had this run already.')
  await expect(line(7)).toContainText('No run began')
  await expect(line(7)).toContainText('Order: This has to be filled in.')
  await expectAccessible(page)

  // only those that wait, and from there to the run, which knows its line
  await page.locator('[data-number="waits"]').getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'Lines: Waiting, such as for a person' })).toBeVisible()
  await expect(page.locator('[data-line]')).toHaveCount(1)
  await line(5).getByRole('link').click()
  await expect(main).toContainText('This run began for line 5 of a start list: Orders of May')
  await main.getByRole('link', { name: 'Orders of May' }).click()

  // the table comes back with what came of each line
  await page.getByText('The table with what came of it').click()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'As CSV' }).click()])
  const back = readFileSync((await download.path())!, 'utf8').trim().split('\r\n')
  expect(back).toHaveLength(7)
  expect(back[0]).toMatch(/^\ufeff?Line[,;]Order[,;]Pieces[,;]/)
  expect(back[1]).toContain('A-1')
  await page.getByRole('link', { name: 'Start lists' }).click()
  await expect(page.getByRole('heading', { name: 'Start lists' })).toBeFocused()
  await expect(main.getByRole('link', { name: 'Orders of May' })).toBeVisible()
  await expectAccessible(page)
})

test('on a phone and in German, cells are pasted, a few lines begin first, and the others once somebody has looked', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'de-DE' })
  await bench.tell('starts', { area: 'rockery', ...FLOW })
  await bench.signInAs(context, 'Olga', { rockery: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/rockery/starts`)
  await page.getByRole('link', { name: '„Taken back at the desk“ starten' }).click()
  await page.getByRole('link', { name: 'Für jede Zeile einer Tabelle' }).click()
  const main = page.getByRole('main')
  // as a spreadsheet gives it: tabs between the cells, and other words above the columns
  const cells = ['Nummer der Bestellung\tStück\tTag', ...Array.from({ length: 14 }, (_, n) => `B-${n + 1}\t${n + 1}\t0${(n % 9) + 1}.02.2027`)].join('\n')
  await page.getByLabel('Oder kopierte Zellen einfügen').fill(cells)
  await page.getByRole('button', { name: 'Diese Zellen nehmen' }).click()
  await expect(page.locator('[data-table]')).toContainText('Zeilen: 14, Spalten: 3.')
  await expect(page.getByText('Dieses Feld muss ausgefüllt sein. Wählen Sie eine Spalte.')).toHaveCount(2)
  // what would begin is nothing that anybody has to read before the columns are right
  await expect(page.getByRole('heading', { name: 'Was beginnen würde' })).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)
  await page.getByLabel('order kommt aus').selectOption('Nummer der Bestellung')
  await page.getByLabel('pieces kommt aus').selectOption('Stück')
  await page.getByLabel('Day kommt aus').selectOption('Tag')
  // the same for every line
  await page.getByLabel('Reason kommt aus').selectOption('Für jede Zeile dasselbe')
  await main.getByRole('radio', { name: 'late' }).check()
  // all of these days are in the first half of a month, and with points between the numbers the day comes first
  await expect(page.getByLabel('Tage sind geschrieben')).toHaveValue('dmy')
  await expect(main).not.toContainText('Diese Tabelle lässt sich auf zwei Arten lesen')
  await expect(main).toContainText('14 Läufe würden beginnen')
  await expect(page.locator('[data-first] tbody tr').first()).toContainText('1. Februar 2027')
  await expect(page.locator('[data-first] tbody tr').first()).toContainText('late')
  await fits(page)
  // the page proposes to begin with a few
  await expect(page.getByLabel('So viele Zeilen zuerst')).toHaveValue('5')
  const start = page.getByRole('button', { name: '14 Läufe starten' })
  await expect(start).toBeDisabled()
  await page.getByLabel('Name der Liste').fill('Rückgaben im Februar')
  await page.getByLabel('So viele Zeilen zuerst').fill('0')
  await expect(page.getByText('Schreiben Sie eine ganze Zahl von 1 bis 2.000.')).toBeVisible()
  await expect(start).toBeDisabled()
  await page.getByLabel('So viele Zeilen zuerst').fill('3')
  await start.click()

  await expect(page.getByRole('heading', { name: 'Rückgaben im Februar' })).toBeFocused()
  await expect(page.locator('[data-why="first"]')).toContainText('Die ersten 3 Zeilen haben begonnen', { timeout: 30_000 })
  await expect(page.locator('[data-why="first"]')).toContainText('11 weitere Zeilen beginnen')
  await expect(page.locator('[data-number="not_begun"]')).toContainText('11')
  await expectAccessible(page)
  await fits(page)
  await page.getByRole('button', { name: 'Weiter' }).click()
  await expect(page.locator('[data-number="done"]')).toContainText('14', { timeout: 30_000 })
  await expect(main).toContainText('14 von 14 Zeilen sind erledigt')
  await expect(page.locator('[data-why]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Startlisten' }).click()
  await expect(main.getByRole('link', { name: 'Rückgaben im Februar' })).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  await context.close()
})

test('a list is held and stopped: what has not begun never does, and its words say who did it', async ({ context, bench }) => {
  const page = await open(bench, context, 'hedgerow')
  const main = page.getByRole('main')
  await give(page, 'Parts.csv', ['order,pieces', ...Array.from({ length: 12 }, (_, n) => `C-${n + 1},1`)].join('\n'))
  await page.getByLabel('So many lines first').fill('2')
  await page.getByRole('button', { name: 'Start 12 runs' }).click()
  await expect(page.locator('[data-why="first"]')).toContainText('The first 2 lines have begun', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Stop it' }).click()
  const question = page.getByRole('dialog')
  await expect(question).toContainText('10 lines have not begun and never will. What stands in them is deleted.')
  await expect(question).toContainText('The runs that are there go on.')
  await expectAccessible(page)
  await question.getByRole('button', { name: 'Stop the list' }).click()
  await expect(page.locator('[data-why="stopped"]')).toContainText('Olga stopped it')
  await expect(page.locator('[data-number="left_out"] strong')).toHaveText('10')
  await expect(page.getByRole('button', { name: 'Stop it' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Go on' })).toHaveCount(0)
  await page.locator('[data-number="left_out"]').getByRole('link').click()
  await expect(page.locator('[data-line]')).toHaveCount(10)
  await expect(page.locator('[data-line]').first()).toContainText('Left out')

  // the same table again: two cases have their run, and nothing begins for them
  await page.getByRole('link', { name: 'Start one run' }).click()
  await page.getByRole('link', { name: 'For each line of a table' }).click()
  await give(page, 'Parts.csv', ['order,pieces', ...Array.from({ length: 12 }, (_, n) => `C-${n + 1},1`)].join('\n'))
  await expect(main).toContainText('10 runs would begin')
  await expect(main).toContainText('2 lines belong to cases that have their run already. Nothing begins for them. Lines 2 and 3.')
})

test('somebody asks for their data while their line still waits: it is found, and once it is deleted it never begins', async ({ context, bench }) => {
  const page = await open(bench, context, 'espalier')
  const main = page.getByRole('main')
  await give(page, 'Parts.csv', ['order,pieces', ...Array.from({ length: 11 }, (_, n) => `F-${n + 1},1`), 'Rosa Beispiel 12,1'].join('\n'))
  await page.getByLabel('So many lines first').fill('1')
  await page.getByRole('button', { name: 'Start 12 runs' }).click()
  await expect(page.locator('[data-why="first"]')).toContainText('The first line has begun', { timeout: 30_000 })
  const list = page.url()

  await page.goto(`${bench.address}/areas/espalier/requests/new`)
  await page.getByLabel('Name of the person').fill('Rosa Beispiel')
  await main.getByRole('radio', { name: 'Delete their data' }).check()
  await page.waitForTimeout(800)
  await main.getByRole('button', { name: 'Note the request' }).click()
  await main.getByRole('radio', { name: /answered from an address or a number/ }).check()
  await page.waitForTimeout(800)
  await main.getByRole('button', { name: 'It is this person' }).click()
  const lines = main.getByRole('region', { name: 'Start lists', exact: true })
  await expect(lines).toContainText('1 thing found', { timeout: 30_000 })
  await lines.getByRole('link', { name: 'Line 13 of the start list Parts' }).click()
  await expect(page.locator('[data-line]').first()).toHaveAttribute('data-line', '13')
  await page.goBack()
  await lines.getByRole('button', { name: 'Delete: Line 13 of the start list Parts' }).click()
  await page.waitForTimeout(800)
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(lines).toContainText('Deleted: 1', { timeout: 30_000 })
  await expectAccessible(page)

  await page.goto(list)
  await expect(page.locator('[data-number="left_out"] strong')).toHaveText('1')
  await page.getByRole('button', { name: 'Go on' }).click()
  await expect(page.locator('[data-number="done"] strong')).toHaveText('11', { timeout: 30_000 })
  await expect(page.locator('[data-number="left_out"] strong')).toHaveText('1')
})

test('a file that is no table, one that is too large and one that needs a password say what to do, and a page that gets no answer asks again', async ({ context, bench }) => {
  const page = await open(bench, context, 'compost')
  const problem = page.getByRole('main').getByRole('alert')
  await give(page, 'Empty.csv', 'order,pieces\n')
  await expect(problem).toContainText('No line stands in this file under its headings.')
  await give(page, 'Orders.xlsx', 'PK\u0003\u0004 this is no workbook')
  await expect(problem).toContainText('This file is damaged, or it is no table.')
  await page.getByLabel('A file').setInputFiles({ name: 'Large.csv', mimeType: 'text/csv', buffer: Buffer.alloc(25 * 1024 * 1024 + 1, 'a') })
  await expect(problem).toContainText('This table is too large to be read here.')

  await page.route('**/start-lists/read**', (route) => route.abort())
  await give(page, 'Orders.csv', 'order,pieces\nD-1,1\nD-2,1')
  await expect(problem).toContainText('No answer came, so the table was not read.')
  await page.unroute('**/start-lists/read**')
  await page.route('**/start-lists/check', (route) => route.abort())
  await problem.getByRole('button', { name: 'Try again' }).click()
  await expect(problem).toContainText('No answer came, so nobody knows yet whether the lines fit.')
  await page.unroute('**/start-lists/check')
  await problem.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('main')).toContainText('2 runs would begin')

  // the answer to the button gets lost after the list has begun: whoever presses again has one list and not two
  await page.route('**/areas/compost/start-lists', async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  const start = page.getByRole('button', { name: 'Start 2 runs' })
  // a press in the moment in which the button comes is not one of a person who has read it
  await page.waitForTimeout(800)
  await start.click()
  await expect(problem).toContainText('No answer came, so nobody knows whether the list has begun.')
  await start.click()
  await expect(page.getByRole('heading', { name: 'Orders', level: 1 })).toBeFocused()
  await page.getByRole('link', { name: 'Start lists' }).click()
  await expect(page.getByRole('main').getByRole('link', { name: 'Orders' })).toHaveCount(1)
})

test('a workbook with two sheets and lines that a filter hides, and who only looks begins nothing', async ({ context, browser, bench }) => {
  const page = await open(bench, context, 'windbreak')
  const main = page.getByRole('main')
  const sheet = (name: string, rows: Array<Array<string | number>>, hiddenRows: number[] = []) => ({ name, rows, hiddenRows })
  const { base64 } = await bench.tell('workbook', { sheets: [sheet('Draft', [['Order', 'Pieces'], ['X-1', 1]]), sheet('May', [['Order', 'Pieces'], ['E-1', 1], ['E-2', 2], ['E-3', 3], ['E-4', 4]], [3, 4])] })
  await page.getByLabel('A file').setInputFiles({ name: 'Orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(base64, 'base64') })
  await expect(main).toContainText('1 run would begin')
  await page.getByLabel('Sheet').selectOption('May (4 lines)')
  await expect(main).toContainText('2 lines of this table are hidden in its file')
  await expect(main).toContainText('2 runs would begin')
  await page.getByLabel('Take the hidden lines too').check()
  await expect(main).toContainText('4 runs would begin')
  await expectAccessible(page)
  await page.getByLabel('Take the hidden lines too').uncheck()
  await page.getByRole('button', { name: 'Start 2 runs' }).click()
  await expect(page.locator('[data-number="done"] strong')).toHaveText('2', { timeout: 30_000 })
  const address = page.url()

  const other = await browser.newContext()
  await bench.signInAs(other, 'Vera', { windbreak: ['auditor'] })
  const hers = await other.newPage()
  await hers.goto(address)
  await expect(hers.locator('[data-line]')).toHaveCount(2)
  await expect(hers.getByRole('button', { name: /^(Hold it|Go on|Stop it)$/ })).toHaveCount(0)
  await hers.goto(`${bench.address}/areas/windbreak/starts/orders.returns.desk/table`)
  await expect(hers.getByRole('main')).not.toContainText('The table')
  await other.close()
})
