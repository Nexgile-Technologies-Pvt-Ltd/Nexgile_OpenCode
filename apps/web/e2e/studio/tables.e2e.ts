/**
 * The decision tables of a project (STU-9) on the local stack:
 *
 * - With the keyboard alone, as in a spreadsheet: a table is filled, corrected, saved and tried, and Escape and Tab leave the grid.
 * - A spreadsheet: German amounts, American days, a formula, a country in two spellings, an empty cell; and the same table out again.
 * - Holes, overlaps and rows that never decide, each with a way to it; two results, one of them a list; no rows.
 * - Try it: typed values and the settled cases of a test set. The row that decides is marked.
 * - Columns are added, renamed and taken out, rows get other names, and a new table is made (#1475): what uses them is named and follows.
 * - Two people, a closed tab, a save that fails, a project that is deleted meanwhile; and the changes name the row.
 * - A viewer, an editor and another organisation; a phone (320 px), axe in both themes, Arabic, Chinese and emoji.
 * - 500 rows with 8 conditions are checked at once and scroll smoothly.
 */
import type { Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { copyElsewhere, pasteElsewhere, pasteIntoSheet } from '../support/clipboard.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { deletedBeforePress, example, makeProject, projectPath } from './support/projects.ts'
import { approveAll } from './support/releases.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { active, approvers, APPROVERS, cells, checked, editor, grid, ROWS, tablesPath, tableWith } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const RULE = { rule: 'who-approves' }
const found = (page: Page, what: 'mistakes' | 'gaps' | 'overlaps' | 'never' | 'spellings') => page.locator(`[data-findings-of="${what}"]`)
const saveBar = (page: Page) => page.locator('[data-save-table]')
const saved = (page: Page, version: number) => expect(page.locator(`[data-table-saved="${version}"]`)).toBeVisible()
/** Presses keys one after the other; a text that is no key is typed. */
async function press(page: Page, ...keys: string[]): Promise<void> {
  for (const key of keys) await (/^(?:(?:Control|Shift|Alt)\+)*(?:Arrow(?:Up|Down|Left|Right)|Enter|Tab|Escape|Delete|Home|End|Page(?:Up|Down)|F2)$|^(?:Control|Shift|Alt)\+./.test(key) ? page.keyboard.press(key) : page.keyboard.type(key))
}
async function tabTo(page: Page, selector: string, most = 60): Promise<void> {
  await expect(page.locator(selector).first()).toBeVisible()
  for (let pressed = 0; pressed < most; pressed++) {
    if (await page.evaluate((one) => document.activeElement?.matches(one) ?? false, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${most} presses of Tab did not reach ${selector}`)
}
/** Puts a text into the clipboard as a spreadsheet does, and pastes it. */
async function paste(page: Page, text: string): Promise<void> {
  await copyElsewhere(page, text)
  await page.keyboard.press('Control+v')
}
async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function ruleOf(page: Page, org: TestOrg, project: { id: string }): Promise<string> {
  return (await filesOf(page, org, project)).files.get(APPROVERS)!
}

test('a table is filled, corrected, saved and tried with the keyboard alone', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS.slice(0, 1))])
  await page.goto(projectPath(org, project))
  await tabTo(page, '[data-project-view="tables"]')
  await press(page, 'Enter')
  await tabTo(page, '[data-table] a')
  await press(page, 'Enter')
  await checked(page)
  await tabTo(page, '[data-table-tool="delete-rows"]')
  await press(page, 'Enter')
  await expect(editor(page)).toContainText(en('studio.tables.problem.no_rows'))
  await expect(active(page)).toBeFocused()

  // One row after the other: Tab to the right, Enter back to the first cell of the next row
  await press(page, 'any', 'Tab', '< 1000', 'Tab', 'any', 'Tab', 't', 'Tab')
  // "t" is enough for "team"
  await expect.poll(() => cells(page, 'row-1')).toEqual(['any', '< 1000', 'any', 'team', '', ''])
  await press(page, 'Enter', 'any', 'Tab', '>= 1000 and < 5000', 'Tab', 'any', 'Tab', 'finance', 'Tab', '3', 'Enter')
  await press(page, 'any', 'Tab', '> 5000', 'Tab', 'new, known', 'Tab', 'board', 'Enter')
  await checked(page)
  expect(await cells(page, 'row-2')).toEqual(['any', '>= 1000 and < 5000', 'any', 'finance', '3', ''])
  // 5000 itself, and what a partner orders, are in no row
  await expect(found(page, 'gaps').locator('[data-gap]')).toHaveCount(2)
  await expect(found(page, 'gaps')).toContainText('amount 5000.00')

  // F2 opens the text; Home is the beginning of it then, and not the first cell of the row
  await press(page, 'ArrowUp', 'Tab', 'F2', 'Home', 'Delete', '>=', 'Enter')
  await expect.poll(() => cells(page, 'row-3')).toEqual(['any', '>= 5000', 'new, known', 'board', '', ''])
  // Escape takes back what was typed; Delete empties; undo and redo
  await press(page, 'ArrowUp', 'ArrowRight', 'ArrowRight', 'nonsense', 'Escape')
  await expect.poll(() => cells(page, 'row-3')).toEqual(['any', '>= 5000', 'new, known', 'board', '', ''])
  await press(page, 'Delete')
  await expect(page.locator('[data-table-row="row-3"] [data-cell="2:2"]')).toHaveAttribute('data-cell-mark', 'error')
  await press(page, 'Control+z')
  await expect.poll(() => cells(page, 'row-3')).toEqual(['any', '>= 5000', 'new, known', 'board', '', ''])
  await press(page, 'Control+y', 'any', 'Enter')
  await expect.poll(() => cells(page, 'row-3')).toEqual(['any', '>= 5000', 'any', 'board', '', ''])
  await checked(page)
  await expect(page.locator('[data-table-right]')).toBeVisible()

  // Three cells in one press: chosen with Shift, filled from the first
  await press(page, 'Control+Home', 'DE', 'Enter', 'ArrowUp', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Control+d')
  for (const row of ['row-1', 'row-2', 'row-3']) expect((await cells(page, row))[0]).toBe('DE')
  await press(page, 'Control+z')
  // The second row above the first, and back
  await press(page, 'Control+Home', 'ArrowDown', 'Alt+ArrowUp')
  await expect(page.locator('[data-table-row]').first()).toHaveAttribute('data-table-row', 'row-2')
  await press(page, 'Alt+ArrowDown')
  await expect(page.locator('[data-table-row]').first()).toHaveAttribute('data-table-row', 'row-1')

  await press(page, 'Control+s')
  await saved(page, 2)
  // the person stays in the table
  await expect(active(page)).toBeFocused()
  const file = await ruleOf(page, org, project)
  expect(file).toContain('row-2')
  expect(file).toContain('title: Who approves an invoice')

  // Escape and Tab leave the grid, and the values are typed beside it
  await press(page, 'Escape', 'Tab')
  await expect(active(page)).not.toBeFocused()
  await tabTo(page, '[data-value-field="country"]')
  await press(page, 'DE', 'Tab', '5000', 'Tab', 'known')
  await expect(page.locator('[data-try-decided="row-3"]')).toBeVisible()
  await expect(page.locator('[data-table-row="row-3"]')).toHaveAttribute('data-decides', '')
  await tabTo(page, '[data-show-row="row-3"]')
  await press(page, 'Enter')
  await expect(active(page)).toBeFocused()
  await expect(active(page)).toHaveAttribute('data-active-cell', '2:0')
})

test('a table comes from a spreadsheet and goes back into one', async ({ page, org, context, browserName }) => {
  // For "Copy the table". A test has no such permission in the other two, and they do not ask for one after a click
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-write'])
  const imports = tableWith(
    'duty', 'country: { type: string }, amount: { type: string, format: decimal, currency: EUR }, shipped: { type: string, format: date }', ['country', 'amount', 'shipped'],
    'by: { type: string }', ['{ id: only, when: {}, then: { by: "-" } }'],
  )
  const project = await makeProject(page.request, org, 'Imports', [imports, approvers(ROWS)])
  await page.goto(tablesPath(org, project, { rule: 'duty' }))
  await checked(page)
  await active(page).focus()

  // As a German spreadsheet with American days gives it: a comma in the amounts, 12/31/2027, a formula, two spellings, and an empty cell
  await paste(page, [
    'Germany\t< 1.234,50\t> 12/31/2027\t=1+1',
    'DE\t>= 1.234,50\t12/31/2027\tteam',
    'Austria\t\tany\t"=HYPERLINK(""http://example.test"")"',
  ].join('\r\n'))
  await expect(page.locator('[data-table-told]')).toBeVisible()
  await checked(page)
  await expect(grid(page)).toHaveAttribute('data-table-grid', '3')
  expect(await cells(page, 'only')).toEqual(['Germany', '< 1234.50', '> 2027-12-31', '=1+1', ''])
  expect((await cells(page, 'row-1')).slice(0, 4)).toEqual(['DE', '>= 1234.50', '2027-12-31', 'team'])
  // a formula is a text like any other, and nothing calculates it
  expect((await cells(page, 'row-2'))[3]).toBe('=HYPERLINK("http://example.test")')
  await expect(found(page, 'spellings')).toContainText('“Germany” and “DE”')

  // The empty cell is a mistake until the person says "any". Saving leads to it
  await expect(page.locator('[data-table-row="row-2"] [data-cell="2:1"]')).toHaveAttribute('data-cell-mark', 'error')
  await expect(editor(page)).toHaveAttribute('data-table-errors', '1')
  await saveBar(page).click()
  await expect(page.locator('[data-save-words]')).toHaveText(en('studio.tables.save.notRight_one'))
  expect((await filesOf(page, org, project)).version).toBe(1)
  await page.locator('[data-any-everywhere]').click()
  await checked(page)
  await expect(editor(page)).toHaveAttribute('data-table-errors', '0')
  expect((await cells(page, 'row-2'))[1]).toBe('any')
  await saveBar(page).click()
  await saved(page, 2)
  const file = (await filesOf(page, org, project)).files.get('ontology/rules/duty.yaml')!
  expect(file).toContain('=1+1')
  expect(file).toContain('1234.50')
  expect(file).toContain('2027-12-31')

  // The same out again: with the names of the columns, and as a spreadsheet takes it
  await page.locator('[data-table-tool="copy-all"]').click()
  await expect(page.locator('[data-table-told]')).toHaveText(en('studio.tables.told.copied'))
  const copied = await pasteIntoSheet(page)
  expect(copied.text.trimEnd().split(/\r?\n/)).toHaveLength(4)
  // A spreadsheet takes the table before the text. It says which cells are numbers, so that no other cell becomes a day or a formula
  const isMarked = { amount: /<td[^>]*x:str[^>]*>&gt;= 1234\.50</, formula: /<td[^>]*x:str[^>]*>'=1\+1</ }
  for (const mark of Object.values(isMarked)) expect(copied.html).toMatch(mark)
  // Pasted over an empty table, it is the same table; the line with the names is no row
  const before = await Promise.all(['only', 'row-1', 'row-2'].map((row) => cells(page, row)))
  await page.locator('[data-cell="0:0"]').click()
  await page.keyboard.press('Control+v')
  await expect(page.locator('[data-table-told]')).toContainText('3')
  expect(await Promise.all(['only', 'row-1', 'row-2'].map((row) => cells(page, row)))).toEqual(before)
  await expect(saveBar(page)).toHaveCount(0)

  // The same for a part that is copied with the keys: the number is one in every country, and 3/4 stays a text
  await page.locator('[data-cell="0:0"]').click()
  await paste(page, '3/4\t4,5')
  await checked(page)
  await page.locator('[data-cell="0:0"]').click()
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Control+c')
  const part = await pasteIntoSheet(page)
  expect(part.text).toBe('3/4\t4.5')
  expect(part.html).toMatch(/<td[^>]*x:str[^>]*>3\/4</)
  expect(part.html).toMatch(/<td[^>]*x:num="4\.5"[^>]*>4\.5</)
  await page.keyboard.press('Control+z')
  await expect(saveBar(page)).toHaveCount(0)

  // 1.234 can be two amounts, and 3/4/2027 two days: the page asks once for all of them
  await page.goto(tablesPath(org, project, { rule: 'duty' }))
  await checked(page)
  await active(page).focus()
  await paste(page, 'CH\t> 1.234\t3/4/2027\tteam\nCH\t<= 1.234\tany\tteam')
  await checked(page)
  expect(await cells(page, 'only')).toEqual(['CH', '> 1.234', '3/4/2027', 'team', ''])
  await expect(page.locator('[data-written-how]')).toHaveCount(2)
  await page.locator('[data-written="1.234,56"]').click()
  await expect.poll(async () => (await cells(page, 'only'))[1]).toBe('> 1234')
  await expect.poll(async () => (await cells(page, 'row-1'))[1]).toBe('<= 1234')
  await page.locator('[data-written="12/31/2027"]').click()
  await expect.poll(async () => (await cells(page, 'only'))[2]).toBe('2027-03-04')
  await expect(page.locator('[data-written-how]')).toHaveCount(0)
})

test('a table from Word means what a person sees, and a file with a sign that nobody sees has a finding', async ({ page, org }) => {
  const imports = tableWith(
    'duty', 'country: { type: string }, amount: { type: string, format: decimal, currency: EUR }, shipped: { type: string, format: date }', ['country', 'amount', 'shipped'],
    'by: { type: string }', ['{ id: only, when: { country: "DE\\u200b" }, then: { by: team } }'],
  )
  const project = await makeProject(page.request, org, 'From Word', [imports, approvers(ROWS)])
  await page.goto(tablesPath(org, project, { rule: 'duty' }))
  await checked(page)
  // what came in a file stays as it is until somebody writes there, and in quotation marks it is seen that it is no plain text
  expect((await cells(page, 'only'))[0]).toBe('"DE\u200b"')
  await active(page).focus()
  await paste(page, ['DE\u200b\t<\u00a01\u2009234,50\u00a0€\t> 31.\u00a012.\u00a02026\tte\u00adam', '„Trinidad, Tobago“, «\u00a0New\u00a0York\u00a0»\tany\t31\u201112\u20112026\tteam\u200b'].join('\r\n'))
  await checked(page)
  expect((await cells(page, 'only')).slice(0, 4)).toEqual(['DE', '< 1234.50', '> 2026-12-31', 'team'])
  expect((await cells(page, 'row-1')).slice(0, 4)).toEqual(['"Trinidad, Tobago", New York', 'any', '2026-12-31', 'team'])
  await expect(editor(page)).toHaveAttribute('data-table-errors', '0')
  await saveBar(page).click()
  await saved(page, 2)
  const file = (await filesOf(page, org, project)).files.get('ontology/rules/duty.yaml')!
  expect(file).toMatch(/^[\x20-\x7e\n]*$/)
  expect(file).not.toContain('\\u')
})

test('holes, overlaps and rows that never decide have a way to them; a list and a second result', async ({ page, org }) => {
  const overlapping = [
    '{ id: small, when: { amount: { less: "1000.00" } }, then: { by: team } }',
    '{ id: partner, when: { group: partner, amount: { less: "5000.00" } }, then: { by: finance } }',
    '{ id: again, when: { amount: { less: "200.00" }, country: DE }, then: { by: board } }',
  ]
  const reviewers = tableWith('reviewers', 'urgent: { type: boolean }', ['urgent'], 'names: { type: array, items: { type: string } }, days: { type: integer }', ['{ id: fast, when: { urgent: true }, then: { names: [maja, tomas], days: 1 } }'])
  const project = await makeProject(page.request, org, 'Invoices', [approvers(overlapping), reviewers])
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  await expect(found(page, 'overlaps').locator('[data-overlap]')).toHaveCount(3)
  await expect(found(page, 'overlaps').locator('[data-overlap="small partner"]')).toContainText('group is partner')
  await expect(page.locator('[data-table-row="partner"] [data-row-mark]')).toBeVisible()
  await expect(found(page, 'gaps')).toBeVisible()
  await shot(page, 'findings')

  // Read from the top, the third row never has its turn
  await page.locator('[data-table-fits]').selectOption('first')
  await expect(found(page, 'never').locator('[data-never="again"]')).toBeVisible()
  await expect(found(page, 'overlaps')).toHaveCount(0)
  await found(page, 'never').getByRole('button').first().click()
  await expect(active(page)).toBeFocused()

  // A hole becomes a row, with the focus where its result belongs, until none is left
  for (let row = 1; await page.locator('[data-add-row-for]').count() > 0; row++) {
    await page.locator('[data-add-row-for]').first().click()
    await expect(active(page)).toHaveAttribute('data-active-cell', `${2 + row}:3`)
    await expect(active(page)).toBeFocused()
    await press(page, 'board', 'Enter')
    await checked(page)
    expect(row).toBeLessThan(5)
  }
  await expect(found(page, 'gaps')).toHaveCount(0)
  await expect(editor(page)).toHaveAttribute('data-table-errors', '0')

  // Another table, by the list. Leaving asks first
  await page.locator('[data-tables-back]').click()
  await expect(page.locator('[data-settings-dialog]')).toBeVisible()
  await page.locator('[data-settings-dialog]').getByRole('button', { name: en('studio.code.leave.go') }).click()
  await page.locator('[data-table="reviewers"] a').first().click()
  await checked(page)
  expect(await cells(page, 'fast')).toEqual(['yes', 'maja, tomas', '1', ''])
  await expect(found(page, 'gaps')).toContainText('urgent')
  await page.locator('[data-add-row-for]').click()
  await press(page, 'ann, "Lee, Jo"', 'Tab', '3', 'Enter')
  await checked(page)
  await expect(page.locator('[data-table-right]')).toBeVisible()
  await press(page, 'Control+s')
  await saved(page, 2)
  const file = (await filesOf(page, org, project)).files.get('ontology/rules/reviewers.yaml')!
  expect(file).toMatch(/names: \[\s*ann, "?Lee, Jo"?/)
  // The row that somebody is led to by the address, as from the changes of a version
  await page.goto(tablesPath(org, project, { rule: 'reviewers', row: 'row-1' }))
  await expect(active(page)).toHaveAttribute('data-active-cell', '1:0')
})

const WORKFLOW = 'workflows/pay.yaml'
const TEST = 'tests/small-invoice.yaml'
/** A workflow that asks the rule and uses its results, and a test that names a row. */
const USES = [
  {
    path: WORKFLOW,
    content: `id: pay
title: Pay an invoice
time_zone: UTC
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { total: { type: string, format: decimal } }, required: [total] }
steps:
  # finance looks at it
  - { id: who, title: Who approves?, kind: rule, rule: who-approves, with: { country: DE, amount: "\${input.total}", group: new } }
  - { id: ask, title: Ask them, kind: ask, to: "role:finance-head", question: "\${steps.who.output.by} has \${steps.who.output.days} days" }
`,
  },
  {
    path: TEST,
    content: `id: small-invoice
title: A small invoice
description: The row "small" decides.
rule: who-approves
input: { country: DE, amount: "10.00", group: new }
expect: { output: ["\${output.by} == 'team'"] }
`,
  },
]
const dialog = (page: Page) => page.locator('[data-settings-dialog]')
const tool = (page: Page, name: string) => page.locator(`[data-table-tool="${name}"]`)
/** The address of the test sets of a project. */
const SETS = /\/studio\/projects\/[^/]+\/tests$/

test('columns are added, renamed and taken out, and rows get other names: what uses them is named and follows', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS), ...USES])
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  const before = (await filesOf(page, org, project)).files

  // A new condition: "any" in each row, so nothing else is decided
  await page.locator('[data-cell="0:1"]').click()
  await tool(page, 'add-column').click()
  await expect(dialog(page).locator('[data-column-kind="input"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText(en('studio.tables.columns.missing.title'))
  // what is missing has the focus, also after the other button
  const title = dialog(page).locator('[data-column-title]')
  await expect(title).toBeFocused()
  await dialog(page).locator('[data-column-say-more]').press('Enter')
  await expect(title).toBeFocused()
  await press(page, 'Amount')
  await expect(dialog(page).locator('[data-column-name]')).toHaveValue('amount2')
  await dialog(page).locator('[data-column-name]').fill('amount')
  await expect(dialog(page)).toContainText('Another column has the name amount')
  await dialog(page).locator('[data-column-title]').fill('Has a contract')
  await dialog(page).locator('[data-column-name]').fill('hasContract')
  await dialog(page).locator('[data-column-type]').selectOption('yesNo')
  await shot(page, 'column-dialog')
  await expectAccessible(page)
  await dialog(page).locator('[data-column-say]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(active(page)).toBeFocused()
  await expect(active(page)).toHaveAttribute('data-active-cell', '0:2')
  await expect.poll(() => cells(page, 'small')).toEqual(['any', '< 1000.00', 'any', 'any', 'team', '', ''])
  await checked(page)
  await expect(page.locator('[data-table-right]')).toBeVisible()
  // and back in one step, and again
  await press(page, 'Control+z')
  await expect.poll(() => cells(page, 'small')).toEqual(['any', '< 1000.00', 'any', 'team', '', ''])
  await press(page, 'Control+y', 'yes', 'Enter')
  await expect.poll(() => cells(page, 'small')).toEqual(['any', '< 1000.00', 'yes', 'any', 'team', '', ''])
  // the values to try it have the new field at once
  await expect(page.locator('[data-value-field="hasContract"]')).toBeVisible()

  // Another name for a result, by a double click on its head: the dialog names the step and the test that follow
  await page.locator('[data-column="by"]').dblclick()
  await expect(dialog(page).locator('[data-column-name]')).toHaveValue('by')
  await expect(dialog(page).locator('[data-used-by]')).toHaveAttribute('data-used-by', '2')
  await dialog(page).locator('[data-column-name]').fill('approver')
  await expect(dialog(page)).toContainText('2 places get the new name too')
  await expect(dialog(page)).toContainText('Ask them')
  await expect(dialog(page)).toContainText(TEST)
  await shot(page, 'column-renamed')
  await dialog(page).locator('[data-column-say]').click()
  await expect(page.locator('[data-column="approver"]')).toBeVisible()

  // A row
  await page.locator('[data-table-row="small"] [data-row-head]').dblclick()
  await dialog(page).locator('[data-row-name]').fill('middle')
  await expect(dialog(page)).toContainText('Row 2 has the name middle already.')
  await expect(dialog(page).locator('[data-row-name-say]')).toBeDisabled()
  await dialog(page).locator('[data-row-name]').fill('below-1000')
  await expect(dialog(page).locator('[data-used-by="1"]')).toContainText(TEST)
  await expectAccessible(page)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-table-row="below-1000"]')).toBeVisible()
  await expect(active(page)).toBeFocused()

  // All of it is one version, and only the words that changed are others
  await checked(page)
  await press(page, 'Control+s')
  await saved(page, 2)
  const { files } = await filesOf(page, org, project)
  expect(files.get(WORKFLOW)).toBe(before.get(WORKFLOW)!.replace('steps.who.output.by', 'steps.who.output.approver'))
  expect(files.get(TEST)).toBe(before.get(TEST)!.replace('row "small"', 'row "below-1000"').replace('output.by', 'output.approver'))
  expect(files.get(APPROVERS)).toContain('id: below-1000')
  expect(files.get(APPROVERS)).toContain('hasContract')
  expect(files.get(APPROVERS)).not.toMatch(/\bby\b/)

  // The project has the test, and it is right with the new names. The new condition is missing in the step and in the test, and the check says so
  await expect(page.locator('[data-table-row="below-1000"]')).toBeVisible()

  // Out with a column: the places that use it are named first, and "no" keeps it
  await page.locator('[data-cell="1:5"]').click()
  // While nobody knows which settled cases have it, it does not go, and the dialog says what could not be read
  await page.route(SETS, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await tool(page, 'change-column').click()
  const missing = dialog(page).locator('[data-field-missing]')
  await expect(missing).toContainText(en('studio.tests.sets.title'))
  await expect(dialog(page).locator('[data-column-remove]')).toBeDisabled()
  await page.unroute(SETS)
  await missing.getByRole('button', { name: en('common.retry') }).click()
  await expect(missing).toHaveCount(0)
  await expect(dialog(page).locator('[data-column-remove]')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await tool(page, 'change-column').click()
  await dialog(page).locator('[data-column-remove]').click()
  await expect(dialog(page)).toContainText('One place of this project uses this column')
  await expect(dialog(page)).toContainText(WORKFLOW)
  await shot(page, 'column-goes')
  await dialog(page).getByRole('button', { name: en('studio.edit.remove.keep') }).click()
  await expect(dialog(page).locator('[data-column-name]')).toHaveValue('days')
  await dialog(page).locator('[data-column-remove]').click()
  await dialog(page).locator('[data-remove-anyway]').click()
  await expect(page.locator('[data-column="days"]')).toHaveCount(0)
  await expect(active(page)).toBeFocused()
  // one that nobody uses goes at once
  await page.locator('[data-cell="0:2"]').click()
  await tool(page, 'change-column').click()
  await dialog(page).locator('[data-column-remove]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-column="hasContract"]')).toHaveCount(0)

  // Meanwhile somebody else writes a row with the old columns: it is there after the save, with the names of now
  const theirs = files.get(APPROVERS)!.replace('days: 3', 'days: 4')
  await colleagueSaves(page, org, project, 2, [{ path: APPROVERS, content: theirs }])
  await saveBar(page).click()
  await saved(page, 4)
  const last = await ruleOf(page, org, project)
  expect(last).not.toMatch(/days|hasContract/)
  expect(await cells(page, 'below-1000')).toEqual(['any', '< 1000.00', 'any', 'team', ''])
})

test('a new table is made, filled, saved and offered again after a closed tab, with the keyboard alone', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS)])
  await page.goto(tablesPath(org, project))
  await tabTo(page, '[data-new-table]')
  await press(page, 'Enter')
  await expect(dialog(page).locator('[data-new-thing-title]')).toBeFocused()
  await press(page, 'Who approves an invoice')
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue(/^who-approves-an-invoice/)
  await press(page, 'Enter')
  await expect(dialog(page)).toContainText(en('studio.tables.new.noSaidBy'))
  // what is missing has the focus (#1655)
  await expect(dialog(page).locator('[data-new-table-said-by]')).toBeFocused()
  await expectAccessible(page)
  // an id that is there is refused
  await press(page, 'Shift+Tab', 'Control+a', 'who-approves', 'Tab', 'Maja Lindqvist', 'Enter')
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog(page).locator('[data-new-thing-id]')).toBeFocused()
  await press(page, 'Control+a', 'who-pays', 'Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-first-column]')).toBeFocused()
  await expect(page.locator('[data-new-table-words]')).toBeVisible()
  await expect(saveBar(page)).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'new-table')

  // Three columns, one after the other
  await press(page, 'Enter')
  await expect(dialog(page).locator('[data-column-kind="input"]')).toBeFocused()
  await press(page, 'Tab', 'Country')
  await tabTo(page, '[data-column-say-more]')
  await press(page, 'Enter')
  await expect(page.locator('[data-column="country"]')).toHaveCount(1)
  await expect(dialog(page).locator('[data-column-kind="input"]')).toBeFocused()
  await expect(dialog(page).locator('[data-column-title]')).toHaveValue('')
  await press(page, 'Tab', 'Amount of the invoice', 'Tab', 'Tab', 'An amount')
  await expect(dialog(page).locator('[data-column-type]')).toHaveValue('amount')
  await press(page, 'Tab', 'eur')
  await tabTo(page, '[data-column-say-more]')
  await press(page, 'Enter')
  await expect(page.locator('[data-column="amountOfTheInvoice"]')).toHaveCount(1)
  await expect(dialog(page).locator('[data-column-kind="input"]')).toBeFocused()
  await press(page, 'ArrowDown')
  await expect(dialog(page).locator('[data-column-kind="output"]')).toBeChecked()
  await press(page, 'Tab', 'Paid by', 'Tab', 'Tab', 'One of')
  await press(page, 'Tab', 'we', 'Enter', 'they')
  await tabTo(page, '[data-column-say]')
  await press(page, 'Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(active(page)).toBeFocused()
  await expect(active(page)).toHaveAttribute('data-active-cell', '0:2')

  // Two rows
  await press(page, 'Home', 'any', 'Tab', '< 1000', 'Tab', 'we', 'Enter', 'any', 'Tab', '>= 1000', 'Tab', 't', 'Enter')
  await checked(page)
  await expect.poll(() => cells(page, 'row-2')).toEqual(['any', '>= 1000', 'they', ''])
  await expect(page.locator('[data-table-right]')).toBeVisible()
  expect((await filesOf(page, org, project)).version).toBe(1)

  // The tab closes. The list offers the table again, and nobody else sees it
  page.once('dialog', (asked) => void asked.accept())
  await page.reload()
  await expect(page.locator('[data-table-missing]')).toBeVisible()
  await expect(page.locator('[data-kept-table="who-pays"]')).toContainText('Who approves an invoice')
  await expectAccessible(page)
  await shot(page, 'kept-table')
  await tabTo(page, '[data-kept-table="who-pays"] button')
  await press(page, 'Enter')
  await checked(page)
  await expect.poll(() => cells(page, 'row-1')).toEqual(['any', '< 1000', 'we', ''])

  await tabTo(page, '[data-active-cell]')
  await press(page, 'Control+s')
  await saved(page, 2)
  await expect(page.locator('[data-new-table-words]')).toHaveCount(0)
  await expect(page.locator('[data-to-map]')).toBeVisible()
  const file = (await filesOf(page, org, project)).files.get('ontology/rules/who-pays.yaml')!
  expect(file).toContain('title: Who approves an invoice')
  expect(file).toContain('Maja Lindqvist')
  expect(file).toContain('state: draft')
  expect(file).toContain('currency: EUR')
  await page.reload()
  await checked(page)
  expect(await cells(page, 'row-1')).toEqual(['any', '< 1000', 'we', ''])
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-tables="2"]')).toBeVisible()
  await expect(page.locator('[data-kept-tables]')).toHaveCount(0)

  // Who only reads is not offered one
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-tables="2"]')).toBeVisible()
  await expect(page.locator('[data-new-table]')).toHaveCount(0)
})

test('a table that came with a package is approved when somebody of this project has approved it, and not because its file says so', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, 'Delays', example('delays'))
  const rule = 'delay-points'
  expect((await filesOf(page, org, project)).files.get(`ontology/rules/${rule}.yaml`)).toContain('\nstate: approved\n')
  const inList = page.locator(`[data-table="${rule}"] [data-table-state]`)
  const chip = page.locator('[data-to-map]')
  await page.goto(tablesPath(org, project))
  await expect(inList).toHaveText(en('studio.map.state.draft'))
  await page.locator(`[data-table="${rule}"] a`).click()
  await expect(chip).toHaveText(en('studio.tables.state.draft'))

  await approveAll(org, project, [page.request])
  await page.reload()
  await expect(chip).toHaveText(en('studio.tables.state.approved'))
  await page.goto(tablesPath(org, project))
  await expect(inList).toHaveText(en('studio.map.state.approved'))

  // A map that does not answer: nothing is claimed, and the way to the map is still there
  consoleGuard.allow(/500/)
  await page.route(/\/map\?/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up', requestId: 'made-up' } } }))
  await page.reload()
  await expect(page.locator(`[data-table="${rule}"]`)).toBeVisible()
  await expect(inList).toHaveCount(0)
  await page.locator(`[data-table="${rule}"] a`).click()
  await expect(chip).toHaveText(en('studio.edit.thing.toMap'))
})

test('two people make a table with the same id: both are kept, and a phone has room for the dialogs', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource/)
  const project = await makeProject(page.request, org, 'Invoices', [])
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-no-tables]')).toBeVisible()
  await page.locator('[data-new-table]').click()
  await dialog(page).locator('[data-new-thing-title]').fill('Who approves')
  await dialog(page).locator('[data-new-table-said-by]').fill('Finance')
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('who-approves')
  await expectNoSidewaysScroll(page, 'a new table at 320 px')
  await shot(page, 'phone-new-table')
  await page.keyboard.press('Enter')
  await page.locator('[data-first-column]').click()
  await dialog(page).locator('[data-column-kind="output"]').check()
  await dialog(page).locator('[data-column-title]').fill('By')
  await dialog(page).locator('[data-column-type]').selectOption('choice')
  await dialog(page).locator('[data-column-values]').fill('team\nboard')
  await expectNoSidewaysScroll(page, 'a column at 320 px')
  await expectAccessible(page)
  await shot(page, 'phone-column')
  await dialog(page).locator('[data-column-say]').click()
  await press(page, 'board', 'Enter')
  await expect.poll(() => cells(page, 'row-1')).toEqual(['board', ''])
  await page.setViewportSize({ width: 1280, height: 800 })
  await colleagueSaves(page, org, project, 1, [approvers(ROWS)])
  await saveBar(page).click()
  await expect(page.locator('[data-table-taken]')).toContainText('who-approves')
  expect(await ruleOf(page, org, project)).toBe(approvers(ROWS).content)
  await shot(page, 'taken')
  await page.locator('[data-table-taken] button').click()
  await expect(editor(page)).toHaveAttribute('data-table-editor', 'who-approves-2')
  await expect(page).toHaveURL(/rule=who-approves-2/)
  await expect.poll(() => cells(page, 'row-1')).toEqual(['board', ''])
  await saveBar(page).click()
  await saved(page, 3)
  const { files } = await filesOf(page, org, project)
  expect(files.get(APPROVERS)).toBe(approvers(ROWS).content)
  expect(files.get('ontology/rules/who-approves-2.yaml')).toContain('by: board')
})

test('typed values and the settled cases of a test set say what the table on the page decides', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS)])
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const set = await client.call('studio.tests.createSet', { params, body: { title: 'Invoices of 2027', tests: { kind: 'rule', id: 'who-approves' } } })
  const body = {
    content: Buffer.from('country,amount,group,by\nDE,10.00,new,team\nDE,1000.00,new,finance\nCH,4999.99,known,finance\nCH,5000.00,known,board\nDE,5000.00,known,team\n').toString('base64'),
    reading: { input: { country: { column: 'country' }, amount: { column: 'amount' }, group: { column: 'group' } }, decision: { by: { column: 'by' } }, writing: { decimal: '.' as const, days: 'ymd' as const }, personal: {} },
  }
  const { read } = await client.call('studio.tests.lookPast', { params: { ...params, setId: set.id }, body })
  await client.call('studio.tests.keepPast', { params: { ...params, setId: set.id }, body: { ...body, seen: read!.seen } })

  // Settled cases that cannot be read are not left out without a word: one press brings the choice
  await page.route(SETS, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  const missing = page.locator('[data-field-missing]')
  await expect(missing).toContainText(en('studio.tables.try.from'))
  await page.unroute(SETS)
  await missing.getByRole('button', { name: en('common.retry') }).click()
  await expect(page.locator('[data-try-from]')).toBeVisible()
  await expect(missing).toHaveCount(0)
  // Before anything is typed, nothing is said. A half of the values is no answer either way
  await expect(page.locator('[data-try-decided], [data-try-refused]')).toHaveCount(0)
  await page.locator('[data-value-field="country"]').fill('DE')
  await page.locator('[data-value-field="group"]').selectOption('new')
  for (const [amount, row] of [['999.99', 'small'], ['1000', 'middle'], ['4999.99', 'middle'], ['5000', 'large'], ['5000.00', 'large']] as const) {
    await page.locator('[data-value-field="amount"]').fill(amount)
    await expect(page.locator('[data-try-decided]'), amount).toHaveAttribute('data-try-decided', row)
    await expect(page.locator('[data-decides]')).toHaveCount(1)
    await expect(page.locator(`[data-table-row="${row}"]`)).toHaveAttribute('data-decides', '')
  }
  // What is no amount is said at its field, and no row is marked
  await page.locator('[data-value-field="amount"]').fill('much')
  await expect(page.locator('[data-value-field="amount"]')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('[data-decides]')).toHaveCount(0)

  // The settled cases. The one in which people decided something else is a question first. A change of the table counts before it is saved
  await page.locator('[data-try-from]').selectOption({ label: 'Invoices of 2027' })
  await expect(page.locator('[data-tried-case]')).toHaveCount(4)
  await expect(page.locator('[data-try-differ="0"]')).toBeVisible()
  await expect(page.locator('[data-try-open="1"] a')).toHaveAttribute('href', new RegExp(`set=${set.id}&cases=open$`))
  await page.locator('[data-tried-row="large"]').click()
  await expect(page.locator('[data-table-row="large"]')).toHaveAttribute('data-decides', '')
  await expect(active(page)).toHaveAttribute('data-active-cell', '2:0')
  await press(page, 'Tab', 'Tab', 'Tab', 'finance', 'Enter')
  await expect(page.locator('[data-try-differ="1"]')).toBeVisible()
  await expect(page.locator('[data-tried-right="false"]')).toContainText('People decided: by: board')
  await shot(page, 'settled')
  await press(page, 'Control+z')
  await expect(page.locator('[data-try-differ="0"]')).toBeVisible()
  // While a cell is not right, no case is judged
  await page.locator('[data-cell="0:1"]').click()
  await press(page, 'about 5', 'Enter')
  await expect(page.locator('[data-try-broken]')).toBeVisible()
  await expect(page.locator('[data-tried-case]')).toHaveCount(0)
  await shot(page, 'broken')
})

test('two people, a closed tab, a save that fails, and a project that is deleted meanwhile', async ({ page, org, consoleGuard }) => {
  // Two versions of one file: the service answers 409, and the page puts both together
  consoleGuard.allow(/Failed to load resource/)
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS)])
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  // Mine in one row, theirs in another: both are in the next version
  await page.locator('[data-cell="1:4"]').click()
  await press(page, '5', 'Enter')
  await colleagueSaves(page, org, project, 1, [approvers([ROWS[0]!.replace('by: team', 'by: finance'), ...ROWS.slice(1)])])
  await page.getByLabel(en('studio.code.message')).fill('More days for finance')
  await saveBar(page).dblclick()
  await saved(page, 3)
  await expect(page.locator('[data-table-saved]')).toBeFocused()
  // whoever goes on to the tests now would see them fail, so it says why
  await expect(page.locator('[data-until-approved]')).toHaveText(en('studio.tables.untilApproved'))
  expect(await cells(page, 'small')).toEqual(['any', '< 1000.00', 'any', 'finance', '', ''])
  expect(await cells(page, 'middle')).toEqual(['any', '>= 1000.00 and < 5000.00', 'any', 'finance', '5', ''])

  // The same cell: the page asks, and says what the other one wrote
  await page.locator('[data-cell="1:4"]').click()
  await press(page, '7', 'Enter')
  const theirs = (await ruleOf(page, org, project)).replace(/days: 5/, 'days: 9')
  await colleagueSaves(page, org, project, 3, [{ path: APPROVERS, content: theirs }])
  await press(page, 'Control+s')
  await expect(page.locator('[data-both]')).toHaveCount(1)
  await expect(page.locator('[data-both]')).toContainText('you wrote “7”, and somebody else wrote “9”')
  expect((await filesOf(page, org, project)).version).toBe(4)
  await page.locator('[data-take-theirs]').click()
  expect((await cells(page, 'middle'))[4]).toBe('9')
  await press(page, 'Control+z')
  await expect.poll(async () => (await cells(page, 'middle'))[4]).toBe('7')
  await saveBar(page).click()
  await saved(page, 5)
  expect(await ruleOf(page, org, project)).toContain('days: 7')

  // The changes of a version name the row, and the business map leads to the table
  await page.goto(`${projectPath(org, project)}/versions?from=4&to=5`)
  await expect(page.locator('[data-sentence]')).toHaveText(/ 7\. It was 9\.$/)
  await expect(page.getByText('Row middle › Field days')).toBeVisible()
  await page.goto(`${projectPath(org, project)}/map?entry=${encodeURIComponent('rule/who-approves')}`)
  await page.locator('[data-entry-table]').click()
  await checked(page)

  // The tab closes: the browser asks, and the table is offered again
  await page.locator('[data-cell="2:4"]').click()
  await press(page, '1')
  let asked: string | null = null
  page.once('dialog', (dialog) => { asked = dialog.type(); void dialog.accept() })
  await page.reload()
  expect(asked).toBe('beforeunload')
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect.poll(async () => (await cells(page, 'large'))[4]).toBe('1')

  // A save that fails keeps the table, and the next one works
  await page.route('**/versions', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()))
  await saveBar(page).click()
  await expect(page.locator('[data-table-editor] [data-studio-problem]')).toBeVisible()
  expect((await cells(page, 'large'))[4]).toBe('1')
  await page.unroute('**/versions')
  await saveBar(page).click()
  await saved(page, 6)
  await expect(page.locator('[data-table-editor] [data-studio-problem]')).toHaveCount(0)

  // Deleted meanwhile
  await page.locator('[data-cell="2:4"]').click()
  await press(page, '2', 'Enter')
  await deletedBeforePress(saveBar(page), org, project)
  await expect(page.locator('[data-project-deleted]')).toBeVisible()
  await page.locator('[data-project-deleted]').getByRole('button').click()
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect.poll(async () => (await cells(page, 'large'))[4]).toBe('2')
})

test('each role, another organisation, a phone, both themes, and long, Arabic, Chinese and emoji texts', async ({ page, org, addMember, consoleGuard }) => {
  const long = 'https://example.test/' + 'a-very-long-address/'.repeat(30)
  const texts = tableWith('texts', 'country: { type: string }', ['country'], 'by: { type: string }', [
    `{ id: long, when: { country: "${long}" }, then: { by: "${'word '.repeat(150).trim()}" } }`,
    '{ id: arabic, when: { country: "ألمانيا" }, then: { by: "فريق المالية" }, note: "德国 😀" }',
  ])
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS), texts])
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-tables="2"]')).toBeVisible()
  await expectAccessible(page)
  await page.locator('[data-table="texts"] a').first().click()
  await checked(page)
  expect(await cells(page, 'arabic')).toEqual(['ألمانيا', 'فريق المالية', '德国 😀'])
  await expectAccessible(page)
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  await page.locator('[data-cell="0:1"]').click()
  await press(page, 'about 5', 'Enter', 'ArrowUp')
  await checked(page)
  await expectAccessible(page)
  await shot(page, 'mistake')

  // A phone: the page does not scroll sideways, the table does
  await page.setViewportSize({ width: 320, height: 700 })
  await expectNoSidewaysScroll(page, 'the table at 320 px')
  await page.locator('[data-table-findings]').scrollIntoViewIfNeeded()
  await shot(page, 'phone')
  await grid(page).scrollIntoViewIfNeeded()
  await page.locator('[data-cell="0:1"]').click()
  // below the table stands the whole text of the cell, also after a long name of its column
  await expect(page.locator('[data-cell-text]')).toHaveText('about 5')
  expect(await page.locator('[data-cell-bar] > p').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent)), 'cut off').toEqual([])
  await shot(page, 'phone-table')
  await press(page, '< 1000', 'Enter')
  await expect(editor(page)).toHaveAttribute('data-table-errors', '0')
  await saveBar(page).click()
  await saved(page, 2)
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-tables="2"]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the list at 320 px')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(tablesPath(org, project, { rule: 'nothing' }))
  await expect(page.locator('[data-table-missing]')).toBeVisible()

  // An editor changes it. A viewer reads, copies and tries it, and types into nothing
  await signInAs(page, 'editor@acme.test', '/unsubscribe')
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  await page.locator('[data-cell="1:4"]').click()
  await press(page, '4', 'Control+s')
  await saved(page, 3)
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(tablesPath(org, project, RULE))
  await checked(page)
  await expect(page.locator('[data-only-read]')).toBeVisible()
  await expect(page.locator('[data-table-tool="add-row"], [data-table-tool="undo"]')).toHaveCount(0)
  await page.locator('[data-cell="1:4"]').click()
  await press(page, '8', 'Delete', 'Enter')
  expect((await cells(page, 'middle'))[4]).toBe('4')
  await expect(saveBar(page)).toHaveCount(0)
  await page.locator('[data-value-field="country"]').fill('DE')
  await page.locator('[data-value-field="amount"]').fill('12')
  await page.locator('[data-value-field="group"]').selectOption('new')
  await expect(page.locator('[data-try-decided="small"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  consoleGuard.allow(/Failed to load resource/)
  await signInAs(page, 'owner@globex.test', '/unsubscribe')
  await page.goto(tablesPath(org, project, RULE))
  await expect(editor(page)).toHaveCount(0)
  await expect(page.getByText('Who approves an invoice')).toHaveCount(0)
})

test('500 rows with 8 conditions are checked at once and scroll smoothly', async ({ page, org }) => {
  const names = Array.from({ length: 8 }, (_, index) => `f${index}`)
  const input = names.map((name, index) => `${name}: ${index === 0 ? '{ type: string, format: decimal }' : index < 4 ? '{ type: string }' : '{ type: boolean }'}`).join(', ')
  const rows = Array.from({ length: 500 }, (_, index) => `{ id: r${index}, when: { f0: { at_least: "${index * 10}.00", less: "${index * 10 + 10}.00" }, f1: [DE, AT, CH], f5: ${index % 2 === 0} }, then: { by: "group ${index % 7}" } }`)
  const project = await makeProject(page.request, org, 'Invoices', [tableWith('big', input, names, 'by: { type: string }', rows)])
  await page.goto(tablesPath(org, project, { rule: 'big' }))
  await checked(page)
  await expect(grid(page)).toHaveAttribute('data-table-grid', '500')
  expect(await page.locator('[data-table-row]').count()).toBeLessThan(60)

  // How long each picture took while the wheel turned through the whole table, down and up
  // With the machine to itself (support/alone.ts): another worker's test takes from the pictures too
  const { value: times } = await alone(async () => {
    const box = (await grid(page).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.evaluate(() => {
      const times: number[] = []
      let last = performance.now()
      const next = (now: number) => {
        times.push(now - last)
        last = now
        requestAnimationFrame(next)
      }
      requestAnimationFrame(next)
      ;(window as unknown as { frames: number[] }).frames = times
    })
    for (const by of [400, -400]) for (let turned = 0; turned < 50; turned++) await page.mouse.wheel(0, by)
    await expect(page.locator('[data-table-row="r0"]')).toBeVisible()
    return page.evaluate(() => (window as unknown as { frames: number[] }).frames)
  })
  const frames = times.sort((a, b) => a - b)
  const share = (of: number) => Math.round(frames[Math.min(frames.length - 1, Math.floor(frames.length * of))]!)
  console.log(`scrolling: ${frames.length} pictures, half of them within ${share(0.5)} ms, 95 of 100 within ${share(0.95)} ms, the slowest ${share(1)} ms`)
  expect(share(0.5)).toBeLessThan(40)
  expect(share(0.95)).toBeLessThan(100)

  // The last cell and back with two presses, and a letter shows at once
  await active(page).focus()
  await press(page, 'Control+End')
  await expect(page.locator('[data-table-row="otherwise"]')).toBeVisible()
  await press(page, 'ArrowUp', 'ArrowUp', 'Control+ArrowLeft', '7')
  await expect(active(page)).toHaveAttribute('data-active-cell', '499:0')
  await expect(active(page)).toHaveValue('7')
  const began = Date.now()
  await press(page, 'Enter')
  await checked(page)
  await expect(found(page, 'overlaps').or(found(page, 'gaps')).first()).toBeVisible()
  console.log(`from Enter to what the check found: ${Date.now() - began} ms`)
})
