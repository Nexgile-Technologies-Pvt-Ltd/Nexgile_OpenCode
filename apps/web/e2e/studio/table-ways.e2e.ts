/**
 * What a decision table does when several of its rows fit (FLW-4, #2065, docs/agents/decision-tables.md) on the local stack, with the made-up
 * package `delays`:
 *
 * - The points of a delay are added up, as in the target picture: every row that counts is named with what it gives, and leads to its row.
 * - Each way of the standard can be chosen, says what comes out for the same case, and is saved in the file.
 * - The most important answer: its order is made and changed with the keyboard alone, and a value that nobody placed is a mistake.
 * - A list and a count have a name of their own. The workflow and the tests that use it follow with the same save.
 * - Amounts in two currencies are not added up.
 * - Without the switch the page is as before, and a table with another way still opens, decides and keeps it.
 * - A viewer, a phone (320 px), axe in both themes.
 *
 * With WAYS_PICTURES=<folder> it writes pictures of the page.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { active, cells, checked, tablesPath, tableWith } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const ways = (page: Page) => page.locator('[data-table-fits]')
const found = (page: Page, what: 'mistakes' | 'gaps' | 'overlaps' | 'never') => page.locator(`[data-findings-of="${what}"]`)
const together = (page: Page) => page.locator('[data-try-together]')
const saved = (page: Page, version: number) => expect(page.locator(`[data-table-saved="${version}"]`)).toBeVisible()
const ruleOf = async (page: Page, org: TestOrg, project: { id: string }, rule: string) => (await filesOf(page, org, project)).files.get(`ontology/rules/${rule}.yaml`)!
async function open(page: Page, org: TestOrg, project: { id: string }, rule: string): Promise<void> {
  await page.goto(tablesPath(org, project, { rule }))
  await checked(page)
}
async function tryCase(page: Page, values: { days_late: number; orders: number; key_account: boolean }): Promise<void> {
  for (const name of ['days_late', 'orders'] as const) await page.locator(`[data-value-field="${name}"]`).fill(String(values[name]))
  await page.locator('[data-value-field="key_account"]').selectOption(String(values.key_account))
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function picture(page: Page, name: string): Promise<void> {
  const folder = process.env.WAYS_PICTURES
  await page.screenshot({ path: folder ? join(folder, `${name}.png`) : test.info().outputPath(`${name}.png`) })
}
const BAD = { days_late: 12, orders: 6, key_account: true }
const FINE = { days_late: 0, orders: 0, key_account: false }

test('the points of a delay are added up, and each row that counts leads to its place', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await open(page, org, project, 'delay-points')
  await expect(ways(page).locator('option')).toHaveCount(11)
  await expect(ways(page).locator('option:checked')).toHaveText(en('studio.tables.ways.option', { words: en('studio.tables.ways.sum'), policy: 'COLLECT, sum' }))
  await expect(page.locator('[data-table-ways] [data-is-this]')).toHaveAttribute('data-way', 'collect')
  // Rows that overlap are what this table is for, and a case without a row gives 0
  await expect(found(page, 'overlaps')).toHaveCount(0)
  await expect(page.locator('[data-table-together]')).toHaveText(en('studio.tables.findings.mayOverlap'))
  await expect(page.locator('[data-empty-gives]')).toHaveText(en('studio.tables.findings.thenNumber', { value: '0' }))
  await expect(page.locator('[data-table-right]')).toBeVisible()

  // The button leads to the first value
  await page.locator('[data-to-try]').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-value-field="days_late"]')).toBeFocused()
  await tryCase(page, BAD)
  await expect(together(page)).toHaveAttribute('data-try-together', '4')
  await expect(page.locator('[data-try-rows] [data-try-row]')).toHaveText(['Row 1: 10', 'Row 2: 30', 'Row 3: 20', 'Row 4: 25'])
  await expect(page.locator('[data-try-result]')).toHaveText(/85\s*Points$/)
  await expect(page.locator('[data-table-row][data-decides]')).toHaveCount(4)
  await expectAccessible(page)
  await picture(page, 'sum')
  await page.locator('[data-try-row="many-orders"]').click()
  await expect(active(page)).toHaveAttribute('data-active-cell', '2:0')

  // Each edge of a condition, and nothing at all
  for (const [days, rows, sum] of [[2, 2, 45], [3, 3, 55], [9, 3, 55], [10, 4, 85]] as const) {
    await tryCase(page, { ...BAD, days_late: days })
    await expect(page.locator('[data-try-result]'), `${days} days`).toHaveText(new RegExp(`${sum}\\s*Points$`))
    await expect(together(page)).toHaveAttribute('data-try-together', String(rows))
  }
  await tryCase(page, FINE)
  await expect(together(page)).toHaveAttribute('data-try-together', '0')
  await expect(together(page)).toContainText('No row fits. The result is then Points: 0.')
  await expect(page.locator('[data-table-row][data-decides]')).toHaveCount(0)

  // What stands on the page counts before it is saved
  await page.locator('[data-cell="0:3"]').click()
  await page.keyboard.type('11')
  await page.keyboard.press('Enter')
  await tryCase(page, BAD)
  await expect(page.locator('[data-try-result]')).toHaveText(/86\s*Points$/)
})

test('each way of the standard says what comes out for the same case, and stands in the file', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await open(page, org, project, 'delay-points')
  await tryCase(page, BAD)
  await expect(page.locator('[data-try-result]')).toHaveText(/85\s*Points$/)
  const words = async (way: string) => {
    await ways(page).selectOption(way)
    await checked(page)
    await tryCase(page, BAD)
  }
  await words('largest')
  await expect(page.locator('[data-try-result]')).toHaveText(/30\s*Points$/)
  await words('smallest')
  await expect(page.locator('[data-try-result]')).toHaveText(/10\s*Points$/)
  await expect(page.locator('[data-empty-gives]')).toHaveCount(0)
  await words('one')
  await expect(page.locator('[data-try-refused="several_rows"]')).toContainText('More than one row fits: Row 1 (late), Row 2 (very-late)')
  await expect(found(page, 'overlaps')).toBeVisible()
  await words('any')
  await expect(page.locator('[data-try-refused="several_rows"]')).toContainText('do not give the same')
  await words('first')
  await expect(page.locator('[data-try-decided="late"]')).toContainText('Row 1 (late) decides: Points: 10')
  await expect(found(page, 'never').locator('[data-never="very-late"]')).toBeVisible()
  await words('list_by_row')
  await expect(together(page)).toContainText('10; 30; 20; 25')
  await words('list')
  await expect(together(page)).toHaveAttribute('data-try-together', '4')
  // Nobody has said yet what is more important: at first it is what stands higher in the table
  await words('priority')
  await expect(page.locator('[data-order-of="points"] [data-order-value]')).toHaveCount(4)
  await expect(page.locator('[data-try-decided="late"]')).toContainText('Row 1 (late) decides: Points: 10')
  await page.locator('[data-save-table]').click()
  await saved(page, 2)
  const important = await ruleOf(page, org, project, 'delay-points')
  expect(important).toContain('fits: priority')
  expect(important).toMatch(/order:\s*\{?\s*points: \[\s*10, 30, 20, 25\s*\]/)

  // A count takes the results away, and undo brings them back
  await ways(page).selectOption('count')
  await checked(page)
  await tryCase(page, BAD)
  await expect(page.locator('[data-try-result]')).toContainText('4')
  expect(await cells(page, 'late')).toEqual(['>= 3', 'any', 'any', ''])
  await page.locator('[data-table-tool="undo"]').click()
  await expect(ways(page)).toHaveValue('priority')
  expect(await cells(page, 'late')).toEqual(['>= 3', 'any', 'any', '10', ''])
  // Whoever goes through the list, as with the arrow keys, comes past the count and has the results again behind it
  await ways(page).selectOption('sum')
  await ways(page).selectOption('count')
  await expect(page.locator('[data-table-told]')).toContainText('their columns are gone')
  await ways(page).selectOption('smallest')
  expect(await cells(page, 'late')).toEqual(['>= 3', 'any', 'any', '10', ''])
  await expect(page.locator('[data-table-told]')).toHaveCount(0)
  await ways(page).selectOption('largest')
  await checked(page)
  await page.locator('[data-save-table]').click()
  await saved(page, 3)
  const file = await ruleOf(page, org, project, 'delay-points')
  expect(file).toContain('fits: largest')
  expect(file).toContain('then: { points: 30 }')
  await page.reload()
  await checked(page)
  await expect(ways(page)).toHaveValue('largest')
})

test('what is more important is said and changed with the keyboard alone', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await open(page, org, project, 'delay-level')
  const order = page.locator('[data-order-of="level"] [data-order-value]')
  const values = () => order.evaluateAll((all) => all.map((one) => one.getAttribute('data-order-value')))
  expect(await values()).toEqual(['now', 'today', 'later'])
  await page.locator('[data-value-field="points"]').fill('20')
  await page.locator('[data-value-field="key_account"]').selectOption('true')
  await expect(page.locator('[data-try-decided]')).toHaveAttribute('data-try-decided', 'key-account')
  await expect(page.locator('[data-try-decided]')).toContainText('Row 3 (some-points) and Row 4 (everything-else) fit too.')

  // "later" becomes the most important one: it decides now, and the row with it takes every case from the others
  await page.locator('[data-order-value="later"] [data-order-up]').focus()
  await page.keyboard.press('Enter')
  expect(await values()).toEqual(['now', 'later', 'today'])
  await expect(page.locator('[data-order-value="later"] [data-order-up]')).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await values()).toEqual(['later', 'now', 'today'])
  await expect(page.locator('[data-table-order] :focus, [data-table-order]:focus')).toHaveCount(1)
  await expect(page.locator('[data-try-decided]')).toHaveAttribute('data-try-decided', 'everything-else')
  await expect(found(page, 'never').locator('[data-never]')).toHaveCount(3)
  await expectAccessible(page)
  await picture(page, 'order')

  // A value that nobody placed is a mistake, and one press places it
  await page.locator('[data-order-value="now"] [data-order-out]').click()
  await expect(page.locator('[data-order-missing="1"]')).toBeVisible()
  await expect(page.locator('[data-try-broken]')).toBeVisible()
  await page.locator('[data-order-add="now"]').click()
  expect(await values()).toEqual(['later', 'today', 'now'])
  await checked(page)
  // nothing has the focus: Safari gives it to no button that a mouse pressed
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Control+s')
  await saved(page, 2)
  expect(await ruleOf(page, org, project, 'delay-level')).toMatch(/order: \{ level: \[ ?later, today, now ?\] \}/)
})

test('a count has a name of its own and a list the name of its column, and what uses them follows', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await open(page, org, project, 'delay-signs')
  const line = page.locator('[data-table-whole="signs"]')
  await expect(line).toBeVisible()
  await line.getByRole('button').click()
  await expect(page.locator('[data-settings-dialog="whole"]')).toBeVisible()
  await page.locator('[data-whole-name]').fill('two words')
  await expect(page.locator('[data-whole-say]')).toBeDisabled()
  await page.locator('[data-whole-name]').fill('found')
  await expectAccessible(page)
  await picture(page, 'name')
  await page.locator('[data-whole-say]').click()
  await expect(page.locator('[data-table-whole="found"]')).toBeVisible()
  await checked(page)
  await page.locator('[data-save-table]').click()
  await saved(page, 2)
  await open(page, org, project, 'delay-people')
  await expect(page.locator('[data-table-whole]')).toHaveCount(0)
  await page.locator('[data-cell="0:3"]').click()
  await page.locator('[data-table-tool="change-column"]').click()
  await page.locator('[data-column-name]').fill('told')
  await page.locator('[data-column-say]').click()
  await checked(page)
  await page.locator('[data-save-table]').click()
  await saved(page, 3)
  const { files } = await filesOf(page, org, project)
  expect(files.get('ontology/rules/delay-signs.yaml')).toContain('found:')
  expect(files.get('ontology/rules/delay-people.yaml')).toContain('then: { told: The dispatch }')
  const workflow = files.get('workflows/late-delivery.yaml')
  expect(workflow).toContain('${steps.signs.output.found}')
  expect(workflow).toContain('${steps.people.output.told}')
  expect([...files].filter(([, text]) => /steps\.(people\.output\.people|signs\.output\.signs)/.test(text)).map(([path]) => path)).toEqual([])
})

test('amounts in two currencies are never added up', async ({ page, org }) => {
  const credit = tableWith(
    'credit', 'days: { type: integer, minimum: 0 }, export: { type: boolean }', ['days', 'export'], 'amount: { type: string, format: decimal, currency_field: currency }, currency: { type: string, enum: [EUR, CHF] }',
    ['{ id: late, when: { days: { at_least: 3 } }, then: { amount: "20.00", currency: EUR } }', '{ id: later, when: { days: { at_least: 7 } }, then: { amount: "0.10", currency: EUR } }', '{ id: abroad, when: { export: true }, then: { amount: "15.00", currency: CHF } }'],
  )
  const project = await makeProject(page.request, org, 'Credits', [{ ...credit, content: credit.content.replace('fits: one', 'fits: sum') }])
  await open(page, org, project, 'credit')
  await expect(found(page, 'overlaps')).toContainText('Row 3 (abroad)')
  await page.locator('[data-value-field="days"]').fill('8')
  await page.locator('[data-value-field="export"]').selectOption('false')
  await expect(page.locator('[data-try-result]')).toContainText('20.10')
  await page.locator('[data-value-field="export"]').selectOption('true')
  await expect(page.locator('[data-try-refused]')).toContainText('the amounts of "late" and "abroad" are in different currencies')
  await expect(page.locator('[data-try-result]')).toHaveCount(0)
})

test('without the switch the page is as before, and keeps the way of a table', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', false)
  const project = await makeProject(page.request, org, 'Deliveries', [...example('delays'), tableWith('plain', 'a: { type: integer }', ['a'], 'b: { type: integer }', ['{ id: over, when: { a: { more: 1 } }, then: { b: 1 } }'])])
  await open(page, org, project, 'plain')
  await expect(ways(page).locator('option')).toHaveText([en('studio.tables.fits.one'), en('studio.tables.fits.first')])
  await expect(page.locator('[data-table-ways], [data-to-try], [data-table-order]')).toHaveCount(0)
  await open(page, org, project, 'delay-points')
  await expect(ways(page).locator('option')).toHaveCount(3)
  await expect(ways(page)).toHaveValue('sum')
  await tryCase(page, BAD)
  await expect(page.locator('[data-try-result]')).toHaveText(/85\s*Points$/)
  await page.locator('[data-cell="0:3"]').click()
  await page.keyboard.type('12')
  await page.keyboard.press('Control+s')
  await saved(page, 2)
  expect(await ruleOf(page, org, project, 'delay-points')).toContain('fits: sum')
})

test('a viewer reads and tries it, and a phone has room for it', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Deliveries', example('delays'))
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await open(page, org, project, 'delay-level')
  await expect(ways(page)).toBeDisabled()
  await expect(page.locator('[data-table-order] [data-order-value]')).toHaveCount(3)
  await expect(page.locator('[data-table-order] button')).toHaveCount(0)
  await open(page, org, project, 'delay-signs')
  await expect(page.locator('[data-table-whole="signs"]')).toBeVisible()
  await expect(page.locator('[data-table-whole="signs"] button')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 700 })
  for (const rule of ['delay-level', 'delay-points']) {
    await open(page, org, project, rule)
    await expectNoSidewaysScroll(page, `${rule} at 320 px`)
  }
  await page.locator('[data-to-try]').click()
  await tryCase(page, BAD)
  await expect(page.locator('[data-try-result]')).toHaveText(/85\s*Points$/)
  await expectNoSidewaysScroll(page, 'the rows that count at 320 px')
  await expectAccessible(page)
  await picture(page, 'phone')
})
