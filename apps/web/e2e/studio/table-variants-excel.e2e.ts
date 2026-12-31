/**
 * Variants out of a workbook (STP-2) on the local stack:
 *
 * - One sheet for each country: what is in the file is seen first, what is missing is said, and all of it is one step that can be undone.
 * - One column for each country, over variants that are there: a cell that nobody can read is named and repaired in the table.
 * - Files that are none, a table without a field to choose by, a phone (320 px), axe in both themes.
 * - 200 sheets with 200 rows.
 */
import type { Page } from '@playwright/test'
import { error, excelFile, type SheetParts, type Value } from '@nexgile/file-readers/testing/excel-file'
import { FILE, PATH, RULE } from '../../src/studio/tables/variants/__tests__/made-up.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { checked, tablesPath, tableWith } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setFlag('studio.gaps.flw', '--allow-org', org.slug)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFlag('studio.gaps.flw', '--remove-allow-org', org.slug)
  await closeStudio(page.request, org)
})

const REFUNDS: TextFile = { path: PATH, content: FILE }
/** The same table before anybody thought of a country. */
const PLAIN: TextFile = { path: PATH, content: FILE.replace(/ {2}variants:\n[\s\S]*?(?=state: approved\nsource)/, '') }
const HEAD = ['Amount', 'Broken', 'Result', 'Role']
const BASIS: Value[][] = [HEAD, ['<= 500', 'yes', 'pay', null], ['> 500', 'yes', 'ask', 'finance-head'], ['any', 'no', 'refuse', null]]
const sheet = (name: string, rows: Value[][]): SheetParts => ({ name, rows })
const dialog = (page: Page) => page.getByRole('dialog')
const found = (page: Page, name: string) => dialog(page).locator(`[data-found-variant="${name}"]`)
const choose = (page: Page, name: string, content: Uint8Array | string) =>
  dialog(page).locator('[data-variants-file-input]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
const open = async (page: Page): Promise<void> => {
  await page.locator('[data-take-in-variants]').click()
  await expect(dialog(page).locator('[data-choose-variants-file]')).toBeVisible()
}

test('ten countries in ten sheets become ten variants, and all of it is one step', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', [PLAIN])
  await page.goto(tablesPath(org, project, { rule: RULE }))
  await checked(page)
  await open(page)
  await choose(page, 'Countries 2027.xlsx', excelFile({ sheets: [
    sheet('Read me', [['Ask Maja before you change something']]), sheet('Basis', [HEAD, ['<= 450', 'yes', 'pay', null], ['> 450', 'yes', 'ask', 'finance-head'], BASIS[3]!]),
    // a number alone, a line more, a line less, and other people
    sheet('AT', [HEAD, [300, true, 'pay', null], [300, true, 'ask', 'head-of-austria'], [null, false, 'refuse', null]]),
    sheet('CH', [HEAD, ['<= 450', 'yes', 'pay', null], ['> 450', 'yes', 'ask', 'finance-head'], ['<= 50', 'no', 'pay', null], ['> 50', 'no', 'refuse', null]]),
    sheet('Italy', [[...HEAD, 'Checked by'], ['<= 450', 'yes', 'pay', null, 'Mia'], ['> 450', 'yes', 'ask', 'finance-head', 'Mia']]), { ...sheet('Old', BASIS), state: 'hidden' },
  ] }))
  // nobody has said which field chooses. Until then no variant can have its value
  await expect(dialog(page).locator('[data-found="3"]')).toContainText('The basis comes from the file too, with 3 rows.')
  await dialog(page).locator('[data-choose-by]').selectOption('customer.region')
  await expect(found(page, 'AT').locator('[data-found-value]')).toHaveValue('AT')
  await expect(dialog(page).locator('[data-file-choice="basis"]')).toHaveValue('Basis')
  await expect(dialog(page).locator('[data-left="no_head"]')).toContainText('Read me')
  await expect(dialog(page).locator('[data-left="columns"]')).toContainText('Checked by')
  await expect(found(page, 'AT').locator('[data-found-count]')).toHaveText('3 cells differ')
  await expect(found(page, 'CH').locator('[data-found-count]')).toHaveText('1 cell differs, 1 row more')
  await expect(found(page, 'Italy').locator('[data-found-count]')).toHaveText('1 row left out')
  await found(page, 'AT').getByText(en('studio.tables.variants.file.different')).click()
  await expect(found(page, 'AT')).toContainText('small, Amount: <= 300 (basis: <= 450)')
  await expect(found(page, 'Italy').locator('[data-found-value]')).toHaveValue('')
  await dialog(page).locator('[data-take-in]').click()
  await expect(found(page, 'Italy')).toContainText(en('studio.tables.variants.wrongValues.empty'))
  await found(page, 'Italy').locator('[data-found-value]').selectOption('AT')
  await expect(found(page, 'Italy')).toContainText('AT already holds for “AT”')
  await found(page, 'Italy').locator('[data-found-value]').selectOption('IT')
  await found(page, 'AT').locator('[data-found-title]').fill('Austria')
  await page.screenshot({ path: test.info().outputPath('take-in.png') })
  await dialog(page).locator('[data-take-in]').click()
  await expect(page).toHaveURL(/variant=austria/)
  await expect(page.locator('[data-variants="3"]')).toBeVisible()
  await expect(page.locator('[data-table-told]')).toContainText('3 variants are taken in from Countries 2027.xlsx.')
  await checked(page)
  await expect(page.locator('[data-part-checked="right"]')).toBeVisible()

  // one step back, and one forward
  await page.locator('[data-table-tool="undo"]').click()
  await expect(page.locator('[data-variants]')).toHaveCount(0)
  await expect(page.locator('[data-table-row="small"]')).toContainText('<= 500.00')
  await page.locator('[data-table-tool="redo"]').click()
  await expect(page.locator('[data-variants="3"]')).toBeVisible()
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved="2"]')).toBeVisible()
  const file = (await filesOf(page, org, project)).files.get(PATH)!
  expect(file).toMatch(/id: austria\s+title: Austria\s+values: \[AT\]/)
  expect(file).toMatch(/id: italy\s+title: Italy\s+values: \[IT\]\s+without: \[whole\]/)
  expect(file).toMatch(/small[\s\S]*at_most: "450(?:\.00)?"/)
  // what the file did not say is not in the table, and the names of its other columns are not either
  expect(file).not.toMatch(/Mia|Checked by|Maja before/)
})

test('one column for each country goes over the variants that are there, and a cell that nobody can read is repaired in the table', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', [REFUNDS])
  await page.goto(tablesPath(org, project, { rule: RULE }))
  await checked(page)
  await open(page)
  await choose(page, 'limits.xlsx', excelFile({ sheets: [sheet('Limits', [
    ['id', 'Austria', 'CH', 'DE'], ['small', 280, 'a lot', null], ['large', 280, 500, null], ['nobody', 1, 1, 1], ['small', 2, 2, 2], [null, null, null, error('#REF!')],
  ])] }))
  await expect(dialog(page).locator('[data-how="columns"]')).toBeVisible()
  await expect(dialog(page).locator('[data-file-choice="column"] option:checked')).toHaveText('Amount')
  await expect(dialog(page).locator('[data-left="rows"]')).toContainText('4 and 6')
  await expect(dialog(page).locator('[data-left="twice"]')).toContainText('line 5')
  await expect(found(page, 'Austria')).toContainText('takes the place of Austria')
  await expect(found(page, 'CH')).toContainText('takes the place of Switzerland')
  await expect(found(page, 'CH').locator('[data-unread="1"]')).toContainText('small, Amount: “a lot”')
  await found(page, 'DE').locator('[data-take-it]').uncheck()
  // the same file said in another way has nothing in it, and back again
  await dialog(page).locator('[data-how-is="sheets"]').check()
  await expect(dialog(page).locator('[data-found="0"]')).toBeVisible()
  await expect(dialog(page).locator('[data-take-in]')).toBeDisabled()
  await dialog(page).locator('[data-how-is="columns"]').check()
  await expect(found(page, 'DE').locator('[data-take-it]')).not.toBeChecked()
  await dialog(page).locator('[data-take-in]').click()
  await expect(page).toHaveURL(/variant=austria/)
  await expect(page.locator('[data-variants="3"]')).toBeVisible()
  // its owner and its values are as they were
  await expect(page.locator('[data-part-owner]')).toHaveAttribute('data-part-owner', 'role:head-of-austria')
  await expect(page.locator('[data-table-row="small"]')).toContainText('<= 280')
  await expect(page.locator('[data-wrong-elsewhere="1"]')).toContainText('Switzerland')
  await page.locator('[data-wrong-elsewhere] a').click()
  await page.locator('[data-table-row="small"] [data-cell$=":1"]').click()
  await page.keyboard.type('<= 800')
  await page.keyboard.press('Enter')
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved="2"]')).toBeVisible()
})

test('files that are none, a table without a field to choose by, a phone, and both themes', async ({ page, org }) => {
  const amounts = tableWith('amounts', 'amount: { type: string, format: decimal }', ['amount'], 'by: { type: string }', ['{ id: all, when: { amount: any }, then: { by: team } }'])
  const project = await makeProject(page.request, org, 'Refunds', [PLAIN, amounts])
  await page.goto(tablesPath(org, project, { rule: 'amounts' }))
  await checked(page)
  await page.locator('[data-take-in-variants]').click()
  await expect(dialog(page).locator('[data-no-field-to-choose]')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto(tablesPath(org, project, { rule: RULE }))
  await checked(page)
  await open(page)
  const refused = async (name: string, content: Uint8Array | string, why: string): Promise<void> => {
    await choose(page, name, content)
    await expect(dialog(page).locator(`[data-file-refused="${why}"]`)).toBeVisible()
    await expect(dialog(page).locator('[data-take-in]')).toBeDisabled()
  }
  await refused('old.xls', 'x', 'kind')
  await refused('empty.csv', '', 'empty')
  await refused('locked.xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), 'password')
  await refused('torn.xlsx', excelFile({ sheets: [sheet('AT', BASIS)] }).slice(0, 700), 'damaged')
  await refused('nothing.xlsx', excelFile({ sheets: [sheet('AT', [])] }), 'nothing')
  // and then the right one, with a long name and one in Arabic
  await choose(page, 'countries.xlsx', excelFile({ sheets: [sheet('النمسا', [HEAD, ['about 3', 'yes', 'pay', null], ...BASIS.slice(2)]), sheet('A'.repeat(31), BASIS), sheet('FR', BASIS)] }))
  await expect(dialog(page).locator('[data-found="3"]')).toBeVisible()
  await expect(dialog(page).locator('[data-file-refused]')).toHaveCount(0)
  await found(page, 'النمسا').getByText(en('studio.tables.variants.file.different')).click()
  await dialog(page).locator('[data-take-in]').click()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await expectNoSidewaysScroll(page, 'the dialog')
  expect(await dialog(page).evaluate((element) => [element, ...element.querySelectorAll('*')].filter((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== 'visible' && !['SELECT', 'INPUT'].includes(one.tagName)).map((one) => one.className))).toEqual([])
  await page.screenshot({ path: test.info().outputPath('phone.png') })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-take-in-variants]')).toBeFocused()
})

test('two hundred sheets with two hundred rows', async ({ page, org }) => {
  test.setTimeout(180_000)
  const rows = Array.from({ length: 200 }, (_, at) => `{ id: r-${at}, when: { plan: any, seats: ${at} }, then: { price: "${at}.00" } }`)
  const table = tableWith('prices', 'plan: { type: string }, seats: { type: integer }', ['plan', 'seats'], 'price: { type: string, format: decimal, currency: EUR }', rows)
  const project = await makeProject(page.request, org, 'Prices', [table])
  await page.goto(tablesPath(org, project, { rule: 'prices' }))
  await checked(page)
  await open(page)
  await dialog(page).locator('[data-choose-by]').selectOption('plan')
  const file = excelFile({ sheets: Array.from({ length: 200 }, (_, plan) => sheet(`Plan ${plan}`, [['seats', 'price'], ...Array.from({ length: 200 }, (_, at): Value[] => [at, at % 20 === plan % 20 ? plan * 1000 + at : at])])) })
  const began = Date.now()
  await choose(page, 'plans.xlsx', file)
  await expect(dialog(page).locator('[data-found="200"]')).toBeVisible({ timeout: 60_000 })
  console.log(`200 sheets are read after ${Date.now() - began} ms`)
  await expect(dialog(page).locator('[data-found-variant]')).toHaveCount(40)
  await dialog(page).locator('[data-more-variants]').click()
  await expect(dialog(page).locator('[data-found-variant]')).toHaveCount(80)
  await dialog(page).locator('[data-take-in]').click()
  await expect(page.locator('[data-variants="200"]')).toBeVisible({ timeout: 20_000 })
  await checked(page)
  console.log(`and stand in the table after ${Date.now() - began} ms`)
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved="2"]')).toBeVisible({ timeout: 30_000 })
})
