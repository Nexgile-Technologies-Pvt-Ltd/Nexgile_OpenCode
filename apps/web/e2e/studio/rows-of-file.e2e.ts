/**
 * The rows of a file in a step that reshapes data (FIL-3), on the local stack:
 *
 * - The normal way: a file of the input is chosen, an example from the computer proposes the sheet, the columns and their kinds, a person changes
 *   some of it, and the rows stand below as a run would take them. Another result adds them up. The file says what the package format says.
 * - The example never leaves the browser, a new one takes the place of the one before, stays when the phone is turned, and can be forgotten.
 * - The same with the keyboard alone, at 390 and 320 px, in both themes.
 * - A file with a password, a broken one, one of another kind, an empty one, a table in the encoding of an old program, headings that look like
 *   a page, 20,000 rows. A wrong number of a row, a name that is there twice, a letter that is none.
 * - Without the switch nothing of it is there, and a result that somebody wrote before opens by hand.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { orderFile } from '../../src/studio/reshape/__tests__/made-up-order.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
  await setGaps(page.request, org, 'fil', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'fil', false)
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const FLOW = 'workflows/take-order.yaml'
const bulk = example('bulk-order')
const whole = bulk.find(({ path }) => path === FLOW)!.content
const withFlow = (content: string): TextFile[] => bulk.map((file) => (file.path === FLOW ? { ...file, content } : file)).filter(({ path }) => !path.startsWith('tests/'))
/** The step has one result that uses no file, so the rows are what the person makes. */
const EMPTY = whole.replace(/ {4}results:\n[\s\S]*? {4}on_failure: stop\n/, '    results:\n      number: ${input.number}\n').replace(/\noutput:[\s\S]*$/, '\n')

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const order = { name: 'order.xlsx', mimeType: XLSX, buffer: Buffer.from(orderFile()) }
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text, 'latin1') })
const locked = { name: 'prices.xlsx', mimeType: XLSX, buffer: readFileSync(new URL('../../../../packages/file-readers/src/__tests__/fixtures/locked/pricing.xlsx', import.meta.url)) }

const results = (page: Page) => page.locator('[data-results]')
const recipe = (page: Page) => page.locator('[data-recipe="rows"]')
const card = (page: Page, name: string) => page.locator(`[data-result="${name}"]`)
const column = (page: Page, index: number) => recipe(page).locator(`[data-column="${index}"]`)
const words = (page: Page) => recipe(page).locator('[data-column-words]').allTextContents()
const cells = (page: Page) => recipe(page).locator('[data-recipe-outcome] tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent!.replaceAll('\u00a0', ' '))))
const choose = (page: Page, file: { name: string; mimeType: string; buffer: Buffer }) => recipe(page).locator('[data-example-file]').setInputFiles(file)
const says = (page: Page) => recipe(page).locator('[data-example-says]')
const shot = (page: Page, name: string) => recipe(page).screenshot({ path: test.info().outputPath(`${name}.png`) })

async function open(page: Page, org: StudioOrg, content = EMPTY): Promise<{ id: string }> {
  const project = await makeProject(page.request, org, 'Bulk orders', withFlow(content))
  await page.goto(projectPath(org, project, { workflow: 'take-order', step: 'order' }))
  await expect(results(page)).toHaveAttribute('data-values', 'none')
  return project
}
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

test('an example proposes the sheet, the columns and their kinds, and its rows stand there as a run would take them', async ({ page, org }) => {
  test.slow()
  const project = await open(page, org)
  // The file never leaves the browser: nothing that is sent has a word of it
  const sent: string[] = []
  page.on('request', (request) => sent.push(request.postData() ?? ''))

  await results(page).locator('[data-new-recipe="rows"]').click()
  await expect(recipe(page).locator('[data-result-name]')).toBeFocused()
  await expect(recipe(page).getByText(en('studio.form.isMissing'), { exact: true })).toHaveCount(3)
  await expectAccessible(page)
  await recipe(page).locator('[data-result-name]').fill('lines')
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  await choose(page, order)
  await expect(says(page)).toContainText('order.xlsx — 2 sheets, 3 rows')
  expect(await words(page)).toEqual([
    'partNumber is the column “Part number”, a text', 'pieces is the column “Pieces”, a whole number', 'neededBy is the column “Needed by”, a day, and may be empty', 'remark is the column “Remark”, a text, and may be empty',
  ])
  await expect(recipe(page)).toContainText('In order.xlsx it is row 4.')
  await expect.poll(() => cells(page)).toEqual([['00471', '1,200', expect.any(String), 'urgent'], ['00472', '5', 'none', 'none'], ['00999', '1', expect.any(String), 'none']])
  await shot(page, 'proposed')
  await expectAccessible(page)

  // Another name and another kind, a column less, and that one back again
  await column(page, 0).locator('[data-column-words]').click()
  await column(page, 0).locator('[data-column-field]').fill('part')
  await column(page, 1).locator('[data-column-words]').click()
  await column(page, 1).locator('[data-column-type]').selectOption('decimal')
  await expect(says(page)).not.toContainText(en('studio.reshape.rows.proposed'))
  await column(page, 3).locator('[data-take-column]').click()
  await expect(column(page, 2).locator('[data-column-words]')).toBeFocused()
  await expect(recipe(page).locator('[data-add-proposed]')).toHaveAttribute('data-add-proposed', '1')
  await recipe(page).locator('[data-add-proposed]').selectOption('0')
  await expect(recipe(page).locator('[data-column]')).toHaveCount(4)
  await expect.poll(async () => (await cells(page))[0]).toEqual(['00471', '1,200', expect.any(String), 'urgent'])
  await recipe(page).locator('[data-put-in]').click()
  await expect(card(page, 'lines').locator('[data-change-result]')).toBeFocused()
  await expect(card(page, 'lines').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '3')
  await expect(results(page).locator('[data-with-example]')).toContainText('order.xlsx')

  // The second sheet by its name: its first column has no heading, so its letter names it
  await results(page).locator('[data-new-recipe="rows"]').click()
  await recipe(page).locator('[data-result-name]').fill('prices')
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  await expect(says(page)).toContainText('2 sheets')
  await recipe(page).locator('[data-choose-sheet]').selectOption({ label: 'Prices' })
  await expect.poll(() => words(page)).toEqual(['columnA is column A, a text', 'priceNet is the column “Price, net”, a number', 'priceGross is the column “Price, gross”, a number'])
  await expect.poll(() => cells(page)).toEqual([['00471', '0.05', '0.06'], ['00472', '12.5', '14.88']])
  // Only the prices of the parts of this order. A condition goes along with its column, and away with it
  await recipe(page).locator('[data-add-where]').click()
  await expect(recipe(page).locator('[data-where-field]')).toBeFocused()
  await recipe(page).locator('[data-where-field]').selectOption('columnA')
  await recipe(page).locator('[data-where-value]').selectOption('pick(${steps.order.output.lines}, "part")')
  await expect.poll(() => cells(page)).toEqual([['00471', '0.05', '0.06'], ['00472', '12.5', '14.88']])
  await column(page, 0).locator('[data-column-words]').click()
  await column(page, 0).locator('[data-column-field]').fill('number')
  await expect(recipe(page).locator('[data-where-field]')).toHaveValue('number')
  await column(page, 0).locator('[data-column-field]').fill('columnA')
  await expectAccessible(page)
  await recipe(page).locator('[data-parts="where"]').screenshot({ path: test.info().outputPath('only-some.png') })
  await recipe(page).locator('[data-put-in]').click()
  await expect(card(page, 'prices').locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '2')

  // What is made of the rows shows with the example too, though nobody has tried the workflow
  await results(page).locator('[data-new-recipe="merge"]').click()
  const merge = page.locator('[data-recipe="merge"]')
  await merge.locator('[data-result-name]').fill('priced')
  await merge.locator('[data-choose-list="list"]').selectOption({ label: 'lines' })
  await merge.locator('[data-choose-list="other"]').selectOption({ label: 'prices' })
  await merge.locator('[data-key-pair="0"] select').nth(0).selectOption('part')
  await merge.locator('[data-key-pair="0"] select').nth(1).selectOption('columnA')
  await merge.getByLabel(en('studio.reshape.merge.keeps.both')).check()
  await expect(merge.locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '2')
  await merge.locator('[data-put-in]').click()

  await expect.poll(() => flowOf(page, org, project)).toContain('merge(')
  const flow = await flowOf(page, org, project)
  for (const line of [/rows_of: "?\$\{input\.file\}/, 'heading: Part number', 'type: decimal', 'optional: true', 'sheet: Prices', 'column: A']) expect(flow).toMatch(line)
  expect(flow).not.toContain('order.xlsx')
  expect(sent.filter((body) => body.includes('00471') || body.includes('order.xlsx') || body.includes('Dock 4'))).toEqual([])
})

test('an example can be changed for another one and forgotten, and what the person has written stays', async ({ page, org }) => {
  await open(page, org)
  await results(page).locator('[data-new-recipe="rows"]').click()
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  // written as in German, and in the encoding of an old program
  await choose(page, csv('teile.csv', 'Teil;Gr\u00f6\u00dfe;Preis\r\n00471;gro\u00df;1.200,50\r\n00472;klein;3,00\r\n'))
  await expect(says(page)).toContainText('teile.csv — 2 rows')
  await expect(recipe(page).locator('[data-choose-language]')).toHaveValue('de')
  await expect.poll(() => cells(page)).toEqual([['00471', 'groß', '1,200.50'], ['00472', 'klein', '3.00']])
  // Nothing was changed yet, so the next example is taken as it is
  await choose(page, order)
  await expect(recipe(page).locator('[data-column]')).toHaveCount(4)
  await expect(recipe(page).locator('[data-choose-language]')).toHaveValue('')
  // On a phone that is turned the picture becomes a list and the form is drawn anew: the example is still there, and is again one that can go
  const size = page.viewportSize()!
  for (const [form, turned] of [['list', { width: 640, height: 900 }], ['picture', size]] as const) {
    await page.setViewportSize(turned)
    await expect(page.locator(`[data-canvas-form="${form}"]`)).toBeVisible()
    await expect(says(page)).toContainText('order.xlsx — 2 sheets, 3 rows')
    await expect.poll(async () => (await cells(page))[1]).toEqual(['00472', '5', 'none', 'none'])
  }
  // Now something was: it stays with this example and with each further one, also after the form was drawn anew
  await column(page, 0).locator('[data-column-words]').click()
  await column(page, 0).locator('[data-column-field]').fill('mine')
  await choose(page, csv('mehr.csv', 'Teil;Menge\r\n00471;5\r\n00472;6\r\n'))
  await expect(says(page)).toContainText('mehr.csv — 2 rows')
  await expect(recipe(page).locator('[data-outcome="failed"]')).toContainText('Part number')
  await expect(column(page, 0).locator('[data-column-field]')).toHaveValue('mine')
  for (const [form, turned] of [['list', { width: 640, height: 900 }], ['picture', size]] as const) {
    await page.setViewportSize(turned)
    await expect(page.locator(`[data-canvas-form="${form}"]`)).toBeVisible()
    await expect(says(page)).toContainText('mehr.csv — 2 rows')
  }
  await expect(recipe(page).locator('[data-outcome="failed"]')).toContainText('Part number')
  await choose(page, csv('teile.csv', 'Teil;Stueck\r\n00471;5\r\n'))
  await expect(says(page)).toContainText('teile.csv — 1 row')
  await expect(column(page, 0).locator('[data-column-words]')).toContainText('mine')
  await expect(recipe(page).locator('[data-outcome="failed"]')).toContainText('Part number')
  await recipe(page).locator('[data-take-proposed]').click()
  expect(await words(page)).toEqual(['teil is the column “Teil”, a text', 'stueck is the column “Stueck”, a whole number'])
  await recipe(page).locator('[data-drop-example]').click()
  await expect(recipe(page).locator('[data-choose-example]')).toBeFocused()
  await expect(says(page)).toBeEmpty()
  await expect(recipe(page).locator('[data-column]')).toHaveCount(2)
  await expect(recipe(page).locator('[data-outcome="unknown"]')).toHaveText(en('studio.reshape.rows.unknown'))
  // What is not put in is there after a reload, and the example is not: it was never kept anywhere
  await page.reload()
  await expect(recipe(page).locator('[data-column]')).toHaveCount(2)
  await expect(says(page)).toBeEmpty()
})

test('a file that is no example says why, and headings from outside stay a text', async ({ page, org }) => {
  await open(page, org)
  await results(page).locator('[data-new-recipe="rows"]').click()
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  await choose(page, { name: 'letter.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') })
  await expect(recipe(page).locator('[data-example-refused]')).toHaveText(en('studio.reshape.rows.why.kind', { name: 'letter.docx' }))
  await choose(page, csv('empty.csv', ''))
  await expect(recipe(page).locator('[data-example-refused]')).toHaveText(en('studio.reshape.rows.why.empty', { name: 'empty.csv' }))
  await choose(page, locked)
  await expect(says(page)).toHaveText(en('studio.reshape.rows.why.password', { name: 'prices.xlsx' }))
  await expect(recipe(page).locator('[data-example-refused]')).toBeEmpty()
  await choose(page, { name: 'order.xlsx', mimeType: XLSX, buffer: Buffer.from(orderFile().slice(0, 900)) })
  await expect(says(page)).toHaveText(en('studio.reshape.rows.why.damaged', { name: 'order.xlsx' }))
  await shot(page, 'damaged')
  await expectAccessible(page)
  await choose(page, csv('<img src=x onerror=alert(1)>.csv', '<b onclick=alert(1)>Part</b>;=1+1;${input.number}\r\n<i>P</i>;2;3\r\n'))
  await expect(says(page)).toContainText('<img src=x onerror=alert(1)>.csv — 1 row')
  await expect.poll(() => cells(page)).toEqual([['<i>P</i>', '2', '3']])
  await expect(recipe(page).locator('img, b[onclick], i')).toHaveCount(0)
})

test('what is wrong in a column, a row or a sheet is said at its place', async ({ page, org }) => {
  await open(page, org)
  await results(page).locator('[data-new-recipe="rows"]').click()
  await recipe(page).locator('[data-result-name]').fill('lines')
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  // Without an example, all of it is written by hand
  await recipe(page).locator('[data-add-column]').dblclick()
  await expect(recipe(page).locator('[data-column]')).toHaveCount(1)
  await expect(column(page, 0).locator('[data-column-field]')).toBeFocused()
  await page.keyboard.type('part number')
  await expect(column(page, 0)).toContainText(en('studio.form.nameForm.field_name'))
  await recipe(page).locator('[data-put-in]').click()
  await expect(recipe(page).locator('[data-recipe-says]')).toHaveText(en('studio.reshape.stillOpen'))
  await expect(column(page, 0).locator('[data-column-field]')).toBeFocused()
  await column(page, 0).locator('[data-column-field]').fill('part')
  await column(page, 0).locator('[data-column-from]').fill('Part number')
  await recipe(page).locator('[data-add-column]').click()
  await column(page, 1).locator('[data-column-field]').fill('part')
  await expect(column(page, 1)).toContainText(en('studio.form.nameTaken', { name: 'part' }))
  await column(page, 1).locator('[data-column-field]').fill('pieces')
  await column(page, 1).locator('[data-column-by]').selectOption('column')
  await column(page, 1).locator('[data-column-from]').fill('7')
  await expect(column(page, 1)).toContainText(en('studio.reshape.rows.letterWrong'))
  await column(page, 1).locator('[data-column-from]').fill('b')
  await recipe(page).locator('[data-header-row]').fill('four')
  await expect(recipe(page)).toContainText(en('studio.reshape.rows.headerWrong'))
  await recipe(page).locator('[data-header-row]').fill('')
  await recipe(page).locator('[data-choose-sheet]').selectOption('number')
  await recipe(page).locator('[data-sheet-is]').fill('9')
  await choose(page, order)
  await expect(recipe(page)).toContainText(en('studio.reshape.rows.why.sheet', { name: 'order.xlsx' }))
  await expect(recipe(page).locator('[data-outcome="failed"]')).toHaveText('The file has no sheet number 9. It shows 2 sheets.')
  await shot(page, 'wrong-sheet')
  await recipe(page).locator('[data-sheet-is]').fill('1')
  await expect.poll(() => cells(page)).toEqual([['00471', '1200'], ['00472', '5'], ['00999', '1']])
})

test('with the keyboard alone, on a phone', async ({ page, org }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  // the browser has to know of it before the key is pressed
  const chooser = page.waitForEvent('filechooser', { timeout: 60_000 })
  const project = await open(page, org)
  await results(page).locator('[data-new-recipe="rows"]').focus()
  await page.keyboard.press('Enter')
  await expect(recipe(page).locator('[data-result-name]')).toBeFocused()
  await page.keyboard.type('lines')
  await page.keyboard.press('Tab')
  await page.keyboard.type('file')
  await expect(page.locator(':focus')).toHaveValue('${input.file}')
  await page.keyboard.press('Tab')
  await expect(page.locator(':focus')).toHaveAttribute('data-choose-example', '')
  await page.keyboard.press('Enter')
  await (await chooser).setFiles(order)
  await expect(recipe(page).locator('[data-column]')).toHaveCount(4)
  for (let i = 0; i < 12 && (await page.locator(':focus').getAttribute('data-column-words')) === null; i++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(column(page, 0).locator('[data-column-fields]')).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the form at ${width} px`)
    for (const button of await recipe(page).getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(32)
    await recipe(page).locator('[data-parts="columns"]').scrollIntoViewIfNeeded()
    await expectAccessible(page)
    await shot(page, `phone-${width}`)
  }
  for (let i = 0; i < 40 && (await page.locator(':focus').getAttribute('data-put-in')) === null; i++) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(card(page, 'lines').locator('[data-change-result]')).toBeFocused()
  await expect.poll(() => flowOf(page, org, project)).toMatch(/rows_of: "?\$\{input\.file\}/)
})

test('20,000 rows: the page answers meanwhile, and says that it shows the first ones @speed', async ({ page, org }) => {
  await open(page, org)
  await results(page).locator('[data-new-recipe="rows"]').click()
  await recipe(page).locator('[data-choose-list="file"]').selectOption('${input.file}')
  const before = Date.now()
  await choose(page, csv('many.csv', `Part;Pieces;Price\r\n${Array.from({ length: 20_000 }, (_, index) => `P-${index};${index};${index}.50\r\n`).join('')}`))
  await recipe(page).locator('[data-result-name]').fill('while it is read')
  await expect(recipe(page).locator('[data-outcome-count]')).toHaveAttribute('data-outcome-count', '5000')
  test.info().annotations.push({ type: 'ms until 20,000 rows stand there', description: String(Date.now() - before) })
  await expect(says(page)).toContainText('many.csv — 20,000 rows')
  await expect(says(page).locator('[data-only-first]')).toBeVisible()
})

test('without the switch nothing of it is offered, and a result of before opens by hand', async ({ page, org }) => {
  await setGaps(page.request, org, 'fil', false)
  await open(page, org, whole)
  await expect(results(page).locator('[data-new-recipe="merge"]')).toBeVisible()
  await expect(results(page).locator('[data-new-recipe="rows"]')).toHaveCount(0)
  await card(page, 'lines').locator('[data-change-result]').click()
  await expect(card(page, 'lines').locator('[data-by-hand]')).toBeVisible()
  await expect(recipe(page)).toHaveCount(0)
  await setGaps(page.request, org, 'fil', true)
  await page.reload()
  await card(page, 'lines').locator('[data-change-result]').click()
  await expect(recipe(page).locator('[data-column]')).toHaveCount(4)
  await expect(recipe(page).locator('[data-choose-sheet]')).toHaveValue('name')
})
