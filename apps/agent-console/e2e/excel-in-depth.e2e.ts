/** Excel in depth (#2135) on the page of Microsoft 365: a workbook is read, changed, put back, sorted, drawn and shared with the made-up account of the area. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^Try it: / })
const tries = (page: Page) => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const FILE = 'Budget 2027.xlsx'

async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { workbench: ['administrator'] })
  await page.goto(`${bench.address}/areas/workbench/connections/ready/microsoft-365/accounts`)
  const first = page.getByRole('link', { name: 'Connect an account: books' })
  await expect(first.or(page.getByRole('link', { name: 'Connect another account: books' }))).toBeVisible()
  if (await first.isVisible()) {
    await first.click()
    await page.getByRole('button').click()
    await page.getByRole('link', { name: 'Mia Member' }).click()
    await expect(main(page)).toContainText('member@acme.test')
  }
  await page.goto(`${bench.address}/areas/workbench/connections/ready/microsoft-365?connection=books&action=${action}`)
  await expect(form(page)).toBeVisible()
}
/** The fields, each by the beginning of its name. The nth one of the same name with `[nth, value]`. */
async function press(page: Page, fields: Record<string, string | string[]>): Promise<Locator> {
  await expect(form(page)).toBeVisible()
  await settled(page)
  // the fields that nobody needs, of the form and of each row in a list
  const shut = form(page).locator('button[aria-expanded="false"]', { hasText: /more fields? that/ })
  while ((await shut.count()) > 0) await shut.first().click()
  for (const [name, value] of Object.entries(fields)) for (const [nth, one] of [value].flat().entries()) {
    const box = form(page).getByLabel(new RegExp(`^${name}`)).nth(nth)
    if ((await box.evaluate(({ tagName }) => tagName, undefined, { timeout: 10_000 })) === 'SELECT') await box.selectOption(one)
    else await box.fill(one)
  }
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works')
  return tries(page).first()
}

/** The page takes no answer in the first 0.7 seconds of a question, because nobody has read it yet. */
async function says(one: Locator, answer: 'Yes, do it' | 'No'): Promise<void> {
  const button = one.getByRole('button', { name: answer, exact: true })
  await expect(button).toBeVisible()
  await one.page().waitForTimeout(800)
  await button.click()
}

const to = (page: Page, action: string) => main(page).getByRole('link', { name: action, exact: true }).first().click()
/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. */
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await page.setViewportSize(before)
}

test('three cells of a budget are changed, stand there with before and now, and go back with one more press', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await open(page, bench, context, 'change-cells')
  await form(page).getByRole('button', { name: 'Add one' }).click()
  await press(page, { Workbook: FILE, 'Name of the sheet': 'January', 'Its name': ['B2', 'B3', 'B4'], Number: ['4200', '3950', '610'], 'Day \\(': ['', ''], 'What stood': ['4000', '3900', '600'] })
  const made = tries(page).last()
  await expect(made).toHaveAttribute('data-state', 'done')
  await expect(made).toContainText('3 entries')
  const table = made.getByRole('table', { name: 'What stood there before and what stands there now' })
  await expect(table.getByRole('columnheader')).toHaveText(['Cell', 'Before', 'Now'])
  await expect(table.getByRole('row')).toHaveText(['CellBeforeNow', 'B240004200', 'B339003950', 'B4600610'])
  await expect(made).toContainText('The same in all:')
  await looksRight(page)

  // the cells were changed since they were read: nothing is written
  const late = await press(page, { Number: ['1', '2', '3'] })
  await expect(late).toHaveAttribute('data-state', 'failed')
  await expect(late).toContainText('B2')

  const undo = made.getByRole('link', { name: 'Put back what stood in cells' })
  await undo.focus()
  await undo.press('Enter')
  await expect(page.getByRole('heading', { name: 'Try it: Put back what stood in cells' })).toBeFocused()
  await expect(form(page).getByLabel(/^Workbook/)).toHaveValue(FILE)
  await expect(form(page).getByLabel(/^Before/)).toHaveCount(3)
  await expect(await press(page, {})).toHaveAttribute('data-state', 'done')
  // somebody types something else into one of them: then nothing goes back
  await to(page, 'Change cells of a workbook')
  await expect(await press(page, { Workbook: FILE, 'Name of the sheet': 'January', 'Its name': ['B2', 'C2'], Number: ['4100'], 'Day \\(': ['', ''], Text: ['', '=1+1'], 'What stood': ['4000', ''] })).toHaveAttribute('data-state', 'done')
  await undo.click()
  await expect(await press(page, {})).toContainText('Nothing was put back.')

  // the formula was a text, and stays one
  await to(page, 'Read cells of a workbook')
  await expect(await press(page, { Workbook: FILE, 'Sheet and range': 'January!C2' })).toContainText('=1+1')
  await made.getByRole('button', { name: 'Show the answer' }).click()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('In allen gleich:')
  await expect(main(page)).toContainText('Zum Zurücknehmen, solange es dort niemand geändert hat:')
  await looksRight(page)
})

test('rows that were added go out again with one press, and a second press takes nothing else', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  const LIST = 'Payments 2027.xlsx'
  await open(page, bench, context, 'add-rows')
  await expect(main(page).getByRole('region', { name: 'Add rows to a table in Excel', exact: true })).toContainText('“Take added rows out of a table again” takes it back.')
  // the form begins with the row of the example. A second one gets a cell of its own
  await form(page).getByRole('button', { name: 'Add one to “Rows”' }).click()
  const second = form(page).getByRole('group', { name: 'Rows 2', exact: true })
  if ((await second.getByLabel(/^Column/).count()) === 0) await second.getByRole('button', { name: 'Add one to “Cells”' }).click()
  const added = await press(page, { Workbook: LIST, Column: ['Invoice', 'Amount', 'Paid on', 'Invoice'], 'Text \\(': ['4711', '', '', '4712'] })
  await expect(added).toHaveAttribute('data-state', 'done')
  await added.getByRole('link', { name: 'Take added rows out of a table again' }).click()
  await expect(form(page).getByLabel(/^Workbook/)).toHaveValue(LIST)
  const away = await press(page, {})
  await expect(away).toHaveAttribute('data-state', 'done')
  await looksRight(page)
  // they are gone by now, so there is nothing to take out a second time
  const late = await press(page, {})
  await expect(late).toHaveAttribute('data-state', 'failed')
  await expect(late).toContainText('or has taken them out: rows 3, 4. So all of them stay.')
})

test('a sheet for the next month is made, sorted, drawn, shared and deleted again, and before it goes a person sees what is on it', async ({ page, context, bench }) => {
  test.setTimeout(120_000)
  await open(page, bench, context, 'read-cells')
  const does = async (action: string, fields: Record<string, string | string[]>): Promise<Locator> => {
    await to(page, action)
    await expect(page.getByRole('heading', { name: `Try it: ${action}` })).toBeFocused()
    return press(page, { [action === 'Share a file with somebody' ? 'File' : 'Workbook']: FILE, ...fields })
  }
  await expect(await does('Read cells of a workbook', { 'Sheet and range': 'January!A1:B5' })).toContainText('5 entries')
  const made = await does('Make a sheet', { 'Name of the sheet': 'February', 'Sheet whose content': 'January' })
  // as far as C where the first test has written into C2 before
  await expect(made).toContainText(/A1:[BC]5/)
  const used = /A1:[BC]5/.exec(await made.innerText())![0]
  const sorted = await does('Sort cells of a workbook', { 'Sheet and range': 'February!A1:B4' })
  await expect(sorted.getByRole('table').getByRole('row')).toHaveCount(5)
  await expect(sorted.getByRole('row', { name: /^A2/ })).toHaveText(/^A2Rent/)
  await expect(await does('Make a chart', { 'The cells that it shows': 'February!A1:B4', 'What stands above it': 'Budget of February', 'Its name': 'Budget' })).toContainText('Budget')
  await expect(await does('Get a chart as a picture', { 'Name of the sheet': 'February', 'Name of the chart': 'Budget' })).toContainText('Budget.png')
  await expect(await does('Share a file with somebody', { 'Mail address': 'someone@elsewhere.test' })).toHaveAttribute('data-state', 'failed')
  const shares = await press(page, { 'Mail address': 'editor@acme.test' })
  await expect(shares).toContainText(/Waits for your yes|editor@acme\.test/)
  if ((await shares.getAttribute('data-state')) === 'waits') await says(shares, 'Yes, do it')
  await expect(shares).toHaveAttribute('data-state', 'done')

  const first = tries(page).filter({ has: page.getByRole('link', { name: 'Delete a sheet' }) }).last()
  await first.getByRole('link', { name: 'Delete a sheet' }).click()
  // since it was made, its rows were sorted: whoever looked at it then has not seen this
  await expect(await press(page, {})).toContainText('Somebody has written into "February" in the meantime, so it stays.')
  const waits = await press(page, { 'The check number': '' })
  await expect(waits).toContainText('Waits for your yes')
  await expect(waits).toContainText('Rent')
  await looksRight(page)
  await says(waits, 'No')
  await expect(waits).toHaveAttribute('data-state', 'failed')
  await expect(await does('Read cells of a workbook', { 'Sheet and range': 'February!A1:B5' })).toContainText('5 entries')
  const again = await does('Delete a sheet', { 'Name of the sheet': 'February', 'Which cells': used })
  await says(again, 'Yes, do it')
  await expect(again).toHaveAttribute('data-state', 'done')
  await expect(await does('Read cells of a workbook', { 'Sheet and range': 'February!A1:B5' })).toContainText('February')
  await expect(tries(page).first()).toHaveAttribute('data-state', 'failed')
})
