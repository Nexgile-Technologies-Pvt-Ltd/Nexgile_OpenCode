/**
 * Decision tables and files of the DMN standard (#1768) on the local stack: a file is looked at before anything opens, a cell that was not
 * understood keeps the table from being saved, a table goes into a file and comes back as the same, and what is no DMN file is refused.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { makeProject } from './support/projects.ts'
import { ALL_ON, closeStudio, expectNoSidewaysScroll, openStudio, setGaps } from './support/studio.ts'
import { approvers, cells, checked, editor, ROWS, tablesPath, tableWith } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const dialog = (page: Page) => page.locator('[data-settings-dialog="dmn"]')
const give = (page: Page, text: string, name = 'rules.dmn') => dialog(page).locator('[data-dmn-file]').setInputFiles({ name, mimeType: 'application/xml', buffer: Buffer.from(text) })
const rule = (cells: string[]) => `<rule><inputEntry><text>${cells[0]}</text></inputEntry><inputEntry><text>${cells[1]}</text></inputEntry><outputEntry><text>${cells[2]}</text></outputEntry></rule>`
const FILE = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="Shop" namespace="urn:shop">
  <decision id="d1" name="Discount for a customer"><decisionTable hitPolicy="FIRST">
    <input label="Kind of customer"><inputExpression typeRef="string"><text>kind</text></inputExpression><inputValues><text>"new","gold"</text></inputValues></input>
    <input label="Amount"><inputExpression typeRef="number"><text>amount</text></inputExpression></input>
    <output label="Percent" name="percent" typeRef="number"><defaultOutputEntry><text>0</text></defaultOutputEntry></output>
    ${rule(['"gold"', '>= 1000', '10'])}${rule(['"gold"', '> limit(kind)', '5'])}
  </decisionTable></decision>
  <decision id="d2" name="Points"><decisionTable hitPolicy="COLLECT" aggregation="SUM"><output/></decisionTable></decision>
</definitions>`

test('a file of another program opens as a table that nobody has saved, and a cell that was not understood has to be written first', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Shop', [])
  await page.goto(tablesPath(org, project))
  await page.locator('[data-open-dmn]').click()
  await give(page, FILE)
  await expect(dialog(page).locator('[data-dmn-tables="1"]')).toBeVisible()
  await expect(dialog(page).locator('[data-dmn-table]')).toContainText('> limit(kind)')
  await expect(dialog(page).locator('[data-dmn-left="1"]')).toContainText(ALL_ON ? en('studio.tables.dmn.left.no_rows') : 'COLLECT SUM')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.screenshot({ path: test.info().outputPath('dmn-dialog.png') })
  await dialog(page).getByRole('button', { name: en('studio.tables.dmn.openOne', { title: 'Discount for a customer' }) }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(editor(page)).toHaveAttribute('data-table-editor', 'discount-for-a-customer')
  expect(await cells(page, 'row-1')).toEqual(['gold', '>= 1000', '10', ''])
  expect(await cells(page, 'row-2')).toEqual(['gold', 'empty', '5', 'DMN, Amount: > limit(kind)'])
  expect((await filesOf(page, org, project)).files.has('ontology/rules/discount-for-a-customer.yaml')).toBe(false)

  // the save names the empty cell and makes no version
  await page.locator('[data-table-row="row-2"] [role="gridcell"]').nth(1).click()
  await expect(page.locator('[data-findings-of="mistakes"]')).toBeVisible()
  await page.keyboard.type('>= 500')
  await page.keyboard.press('Enter')
  await checked(page)
  await expect(page.locator('[data-findings-of="mistakes"]')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('dmn-table.png') })
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved]')).toBeVisible()
  const text = (await filesOf(page, org, project)).files.get('ontology/rules/discount-for-a-customer.yaml')
  expect(text).toContain('ref: rules.dmn')
  expect(text).toContain('at_least: "500"')
})

test('a table goes into a DMN file and comes back as the same one, also with a formula', async ({ page, org }) => {
  const formula = tableWith('compare', 'a: { type: integer }, b: { type: integer }', ['a', 'b'], 'ok: { type: boolean }', ['{ id: over, when: { a: { expr: "${input.a} > ${input.b}" } }, then: { ok: true } }'])
  const project = await makeProject(page.request, org, 'Invoices', [approvers(ROWS), formula])
  const save = async (id: string): Promise<string> => {
    await page.goto(tablesPath(org, project, { rule: id }))
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-table-tool="save-dmn"]').click()])
    expect(file.suggestedFilename()).toBe(`${id}.dmn`)
    return readFile(await savedAt(file), 'utf8')
  }
  const text = await save('who-approves')
  await expect(page.getByText(en('studio.tables.dmn.told.saved'))).toBeVisible()
  const other = await save('compare')
  await expect(page.getByText(en('studio.tables.dmn.told.formulas_one'))).toBeVisible()
  for (const [file, id, row, wanted] of [[text, 'who-approves', 'middle', ['any', '>= 1000.00 and < 5000.00', 'any', 'finance', '3', '']], [other, 'compare', 'over', ['${input.a} > ${input.b}', 'any', 'yes', '']]] as const) {
    await page.goto(tablesPath(org, project))
    await page.locator('[data-open-dmn]').click()
    await give(page, file)
    await expect(dialog(page)).toContainText(en('studio.tables.dmn.whole'))
    await dialog(page).locator('[data-dmn-table] button').click()
    await expect(editor(page)).toHaveAttribute('data-table-editor', `${id}-2`)
    expect(await cells(page, row)).toEqual([...wanted])
  }
})

test('what is no DMN file, or a dangerous one, is refused with a sentence, and a phone has room for it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Shop', [])
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(tablesPath(org, project))
  await page.locator('[data-open-dmn]').click()
  for (const [text, why] of [['hello', 'not_xml'], ['<a/>', 'no_dmn'], [FILE.slice(0, 700), 'not_xml'], [FILE.replace('?>', '?><!DOCTYPE d [<!ENTITY e SYSTEM "file:///etc/passwd">]>'), 'doctype'], [FILE.replace('UTF-8', 'nothing'), 'letters']] as const) {
    await give(page, text)
    await expect(dialog(page).locator(`[data-dmn-refused="${why}"]`)).toBeVisible()
  }
  await give(page, FILE)
  await expect(dialog(page).locator('[data-dmn-table]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'a DMN file at 320 px')
  await page.screenshot({ path: test.info().outputPath('dmn-phone.png') })
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-open-dmn]')).toBeFocused()
})

test('with the switch, each hit policy of the standard opens as this way, and goes into a file with its words', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', true)
  try {
    const project = await makeProject(page.request, org, 'Shop', [])
    const values = '<outputValues><text>"high","low"</text></outputValues>'
    const file = (name: string, attributes: string, output: string, rows: string) => `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="Shop" namespace="urn:shop"><decision id="d1" name="${name}"><decisionTable ${attributes}>
  <input label="Days"><inputExpression typeRef="number"><text>days</text></inputExpression></input><output label="Answer" name="answer" ${output}</output>${rows}
</decisionTable></decision></definitions>`
    const row = (when: string, then: string) => `<rule><inputEntry><text>${when}</text></inputEntry><outputEntry><text>${then}</text></outputEntry></rule>`
    for (const [title, attributes, output, rows, fits, says] of [
      ['Points', 'hitPolicy="COLLECT" aggregation="SUM"', 'typeRef="number">', row('&gt;= 3', '10') + row('&gt;= 10', '30'), 'sum', '40'],
      ['Risk', 'hitPolicy="PRIORITY"', `typeRef="string">${values}`, row('&gt;= 3', '"low"') + row('&gt;= 10', '"high"'), 'priority', 'high'],
      ['Reasons', 'hitPolicy="RULE ORDER"', 'typeRef="string">', row('&gt;= 3', '"late"') + row('&gt;= 10', '"very late"'), 'list_by_row', 'late; very late'],
    ] as const) {
      await page.goto(tablesPath(org, project))
      await page.locator('[data-open-dmn]').click()
      await give(page, file(title, attributes, output, rows))
      await expect(dialog(page)).toContainText(en('studio.tables.dmn.whole'))
      await dialog(page).locator('[data-dmn-table] button').click()
      await checked(page)
      await expect(page.locator('[data-table-fits]')).toHaveValue(fits)
      await page.locator('[data-value-field="days"]').fill('12')
      await expect(page.locator('[data-try-decided], [data-try-together]'), title).toContainText(says)
      const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('[data-table-tool="save-dmn"]').click()])
      const text = await readFile(await savedAt(saved), 'utf8')
      for (const attribute of attributes.split(/ (?=aggregation)/)) expect(text).toContain(attribute)
      // nothing is saved here: the page asks before it is left
      await page.locator('[data-save-table]').click()
      await expect(page.locator('[data-table-saved]')).toBeVisible()
    }
  } finally {
    // The page still reads its list again after the last save, and would be refused once the switch is off
    await page.goto('about:blank').catch(() => {})
    await setGaps(page.request, org, 'flw', false)
  }
})
