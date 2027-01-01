/**
 * DBR-2 (#1009) in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): the small tables of
 * a customer's database that hold limits, as evidence for a rule.
 *
 * - An Editor imports the made-up shop's `T_LIMITS` from the Design page, by keyboard: a table of 5,001 rows and files that
 *   are no table are refused with the reason, an email column and a column of keys are left out before anything is stored,
 *   what is missing is said under its field, and a double click makes one table. A workbook with two sheets; a name that is
 *   taken; 240 rows, 100 at a time, and a search in them.
 * - Two rules rest on two rows. A second export changes one limit: that rule alone is under Sources to check, with both
 *   values and their days, for a Viewer without a button; **Still right** takes the new value over. A row that is gone, two
 *   people who import at once, a table that is removed, and the kill switch.
 * - Without a role on the project there is no page, and a table of another project is not found.
 *
 * The last one starts the project's agent for real (runner containers, `NEXGILE_DEV_RUNNERS=provider`,
 * docs/cloud/local-stack.md) and reads its code graph: `T_LIMITS` looks like settings, `ORDERS` does not.
 */
import type { Page } from '@playwright/test'
import { csv, LIMITS, limitsWith, xlsx } from '../../../platform-api/src/specs/config-tables/__tests__/made-up-tables.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { allowClipboard, pasteElsewhere } from '../support/clipboard.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { caretAtEndOf, editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'SHO'

const c = (key: string, values?: Record<string, string | number>) => en(`specs.configTables.${key}`, values)
const tables = (team: SpecsTeam, id = '') => `${specsPaths.project(team.orgSlug, KEY)}/config-tables${id && `/${id}`}`
const toCheck = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/sources-to-check`
const dialog = (page: Page, name = 'import-config-table') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const problem = (page: Page) => dialog(page).locator('[data-config-import-problem]')
const column = (page: Page, name: string) => dialog(page).locator(`[data-config-column="${name}"]`)
const field = (page: Page, name: string) => dialog(page, 'add-source').locator(`[data-add-field="${name}"]`)
const cellOf = (page: Page) => page.locator('[data-sources-panel] [data-source-kind="config_row"]')
const file = (rows: Parameters<typeof csv>[0], name = 'T_LIMITS_2027-01-04.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(csv(rows)) })
const choose = (page: Page, chosen: { name: string; mimeType: string; buffer: Buffer }) => dialog(page).locator('[data-config-file]').setInputFiles(chosen)
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)

async function expectFits320(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** The shop's limits with the people who changed them, a key of an interface, and a phone number in a note. */
const WITH_PEOPLE = LIMITS.map((row, i) => (i === 0 ? [...row, 'EMAIL', 'API_KEY'] : [...row.slice(0, 3), i === 1 ? 'ask +49 30 901820' : row[3], `clerk${i}@shop.test`, i === 2 ? 'sk_live_51HmadeUp0madeUp0madeUp' : ''])) // gitleaks:allow: a test value, not a secret (OPS-05)

test('an Editor imports a table by keyboard: refusals, personal data left out, a workbook, many rows; a Viewer reads it, nobody else', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the refusals below, and pages that are not there
  consoleGuard.allow(/status of (404|409|422)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (404|409|422)/)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page
  const outsider = team.people[OUTSIDER]!.page
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }

  await test.step('from Design, by keyboard; a Viewer has no button, somebody without a role no page', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, page.locator('[data-design-config-tables]'))
    await page.locator('[data-design-config-tables]').getByRole('link', { name: c('link.open') }).press('Enter')
    await expect(page.locator('[data-config-none]')).toHaveText(c('list.none'))
    await expect(page.locator('[data-config-no-repository]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await openShown(reader, team, tables(team), reader.locator('[data-config-none]'))
    await expect(reader.locator('[data-config-none]')).toHaveText(c('list.noneReader'))
    await expect(reader.locator('[data-config-import]')).toHaveCount(0)
    await outsider.goto(tables(team))
    await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  })

  await test.step('files that are no table of settings, each with its reason', async () => {
    await page.locator('[data-config-import]').press('Enter')
    await expect(dialog(page).locator('[data-config-import-submit]')).toBeDisabled()
    await expectNoSeriousViolations(page)
    const large = [['CODE', 'VALUE'], ...Array.from({ length: 5001 }, (_, i) => [`C${i}`, i])]
    await choose(page, file(large, 'orders.csv'))
    await expect(problem(page)).toContainText(c('refused.tooManyRows', { count: '5,001', max: '5,000' }))
    await choose(page, { name: 'picture.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex') })
    await expect(problem(page)).toContainText(c('refused.unreadable'))
    await choose(page, file([['CODE', 'VALUE']]))
    await expect(problem(page)).toContainText(c('refused.noRows'))
    await choose(page, { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 'a') })
    await expect(problem(page)).toContainText(c('refused.tooLarge', { megabytes: '5' }))
    // as a spreadsheet saves 400000012345678901: another number than the database has
    await choose(page, file([['CODE', 'ACCOUNT'], ['A', '4.00000012345679E+17'], ['B', '42']], 'accounts.csv'))
    await expect(dialog(page).locator('[data-config-rounded]')).toHaveText(c('import.rounded', { columns: 'ACCOUNT' }))
    expect((await client.call('specs.configTables.list', { params })).items).toEqual([])
  })

  await test.step('its columns: the emails and the key of an interface are left out, a phone number in a note is hidden', async () => {
    await choose(page, file(WITH_PEOPLE))
    await expect(dialog(page).locator('[data-config-chosen]')).toHaveText(c('import.holds_other', { file: 'T_LIMITS_2027-01-04.csv', rows: 4, columns: 6 }))
    await expect(dialog(page).locator('[data-config-name]')).toHaveValue('T_LIMITS')
    await expect(dialog(page).locator('[data-config-rounded]')).toHaveCount(0)
    await expect(column(page, 'EMAIL')).toHaveAttribute('data-config-found', 'email')
    await expect(column(page, 'EMAIL').locator('[data-config-store]')).not.toBeChecked()
    await expect(column(page, 'API_KEY').locator('[data-config-store]')).toBeDisabled()
    await expect(column(page, 'NOTE').locator('[data-config-sample]')).not.toContainText('901820')
    await expect(dialog(page)).toContainText(c('import.hidden_one', { values: 1 }))
    await expect(dialog(page)).not.toContainText('clerk1')
    for (const name of ['CUSTOMER_TYPE', 'COUNTRY']) await expect(column(page, name).locator('[data-config-key]')).toBeChecked()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('import.png') })
    await expectFits320(page)
    await page.setViewportSize({ width: 320, height: 720 })
    expect(await dialog(page).evaluate((d) => [...d.querySelectorAll('input, select, button')].filter((el) => el.getBoundingClientRect().right > d.getBoundingClientRect().right).length)).toBe(0)
    await page.screenshot({ path: test.info().outputPath('import-320.png') })
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('what is missing is said, and the first of it has the focus', async () => {
    const submit = dialog(page).locator('[data-config-import-submit]')
    await dialog(page).locator('[data-config-name]').fill('')
    await submit.press('Enter')
    await expect(dialog(page).locator('[data-config-name]')).toBeFocused()
    await expect(dialog(page)).toContainText(c('import.nameMissing'))
    await page.keyboard.type('T_LIMITS')
    // a kept column needs its reason
    await column(page, 'EMAIL').locator('[data-config-store]').press('Space')
    await submit.press('Enter')
    await expect(dialog(page).locator('[data-config-reason]')).toBeFocused()
    await column(page, 'EMAIL').locator('[data-config-store]').press('Space')
    await expect(dialog(page).locator('[data-config-reason]')).toHaveCount(0)
    // without the country two rows are the same: the platform says which
    await column(page, 'COUNTRY').locator('[data-config-key]').press('Space')
    await submit.press('Enter')
    await expect(problem(page)).toContainText(c('refused.keyNotUnique', { rows: '2, 3, 4, 5' }))
    await expect(problem(page)).toBeInViewport({ ratio: 1 })
    await column(page, 'COUNTRY').locator('[data-config-key]').press('Space')
    await dialog(page).locator('[data-config-system]').fill('ERP, production')
    await dialog(page).locator('[data-config-day]').fill(day(20))
  })

  await test.step('a double click makes one table, and nothing that was left out is anywhere', async () => {
    await dialog(page).locator('[data-config-import-submit]').dblclick()
    await expect(page.locator('[data-config-about="1"]')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('T_LIMITS')
    const { items } = await client.call('specs.configTables.list', { params })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'T_LIMITS', system: 'ERP, production', takenOn: day(20), key: ['CUSTOMER_TYPE', 'COUNTRY'], leftOut: ['EMAIL', 'API_KEY'], rows: 4 })
    await expect(page.locator('[data-config-row]')).toHaveCount(4)
    await expect(page.locator('[data-config-row="NEW · DE"]')).toContainText('5000')
    const all = JSON.stringify(await client.call('specs.configTables.get', { params: { ...params, tableId: items[0]!.id } }))
    expect(all).not.toMatch(/clerk\d|sk_live|901820/)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('table.png'), fullPage: true })
    await expectFits320(page)
    // a Viewer reads the same page without its buttons
    await openShown(reader, team, tables(team, items[0]!.id), reader.locator('[data-config-row]').first())
    await expect(reader.locator('[data-config-again], [data-config-remove]')).toHaveCount(0)
    await reader.goto(tables(team, '0190a000-0000-7000-8000-000000000001'))
    await expect(reader.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  })

  await test.step('the name is taken: the way to the table that is here', async () => {
    await openShown(page, team, tables(team), page.locator('[data-config-table="T_LIMITS"]'))
    await page.locator('[data-config-import]').click()
    await choose(page, file(LIMITS, 't_limits.csv'))
    await dialog(page).locator('[data-config-system]').fill('erp, Production')
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(problem(page)).toContainText(c('errors.nameTaken'))
    await dialog(page).locator('[data-config-taken]').click()
    await expect(page.locator('[data-config-about="1"]')).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
  })

  await test.step('a sheet of a workbook with 240 rows: 100 at a time, and a search in them', async () => {
    await page.goBack()
    await page.locator('[data-config-import]').click()
    const rates = [['ZONE', 'FEE'], ...Array.from({ length: 240 }, (_, i) => [`Z${String(i).padStart(3, '0')}`, i === 239 ? '<b>49</b>' : i])]
    await choose(page, { name: 'settings.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(xlsx({ Limits: LIMITS, Rates: rates })) })
    await expect(dialog(page).locator('[data-config-sheet]')).toHaveValue('Limits')
    await dialog(page).locator('[data-config-sheet]').selectOption('Rates')
    await expect(column(page, 'FEE')).toBeVisible()
    await dialog(page).locator('[data-config-name]').fill('T_RATES')
    await dialog(page).locator('[data-config-name]').press('Enter')
    await expect(page.locator('[data-config-rows="100"]')).toBeVisible()
    await page.locator('[data-config-more]').press('Enter')
    await expect(page.locator('[data-config-rows="200"]')).toBeVisible()
    await page.locator('[data-config-more]').press('Enter')
    await expect(page.locator('[data-config-shown]')).toHaveText(c('rowsOf.shown_other', { shown: 240, total: 240 }))
    await expect(page.locator('[data-config-shown]')).toBeFocused()
    await expect(page.locator('[data-config-row="Z239"]')).toContainText('<b>49</b>')
    await page.locator('[data-config-search]').fill('z12')
    await page.locator('[data-config-search]').press('Enter')
    await expect(page.locator('[data-config-rows="10"]')).toBeVisible()
    // the same rows after a reload
    await reloadShown(page, team, page.locator('[data-config-rows="10"]'))
    await expect(page.locator('[data-config-search]')).toHaveValue('z12')
    await page.locator('[data-config-search]').fill('nothing 🧾')
    await page.locator('[data-config-search]').press('Enter')
    await expect(page.locator('[data-config-shown]')).toHaveText(c('rowsOf.none', { words: 'nothing 🧾' }))
  })
})

const REQUIREMENTS = [
  '# Requirements Document', '', '## Introduction', '', 'Orders in the shop.', '',
  '### Requirement 1: Limits', '', '**User Story:** As a clerk, I want to see large orders, so that I can check them.', '', '#### Acceptance Criteria', '',
  '1. WHEN a new customer in Germany orders for more than 5,000 euros THE SYSTEM SHALL hold the order.',
  '2. WHEN a gold customer in Germany orders for more than 20,000 euros THE SYSTEM SHALL hold the order.', '',
].join('\n')

test('a rule rests on a row: another limit makes that rule alone one to check; still right, a row that is gone, two at once, removed, the switch off', async ({ browser, page: owner, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404|409)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404|409)/)
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, KEY)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const client = clientOf(team)
  const body = (rows: Parameters<typeof csv>[0], back: number) => ({ file: { name: 'T_LIMITS.csv', content: file(rows).buffer.toString('base64') }, takenOn: day(back) })
  const { table } = await client.call('specs.configTables.create', { params, body: { ...body(LIMITS, 30), name: 'T_LIMITS', system: 'ERP', key: ['CUSTOMER_TYPE', 'COUNTRY'] } })
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page

  await test.step('add the row as a source, by keyboard', async () => {
    await openDocument(page, team, target, 'requirements')
    await caretAtEndOf(page, '5,000 euros THE SYSTEM SHALL hold the order.')
    await openPanel(page, 'sources')
    await page.locator('[data-source-add]').click()
    const add = dialog(page, 'add-source')
    await add.locator('[data-add-kind="config_row"]').check()
    await add.locator(`[data-choice="${table.id}"]`).press('Enter')
    await expect(field(page, 'row')).toBeFocused()
    await page.keyboard.type('new')
    await expect(add.locator('[data-choices="row"] [data-choices-list="2"]')).toBeVisible()
    await add.locator(`[data-choice='["NEW","DE"]']`).check()
    await expect(field(page, 'column').locator('option')).toHaveText([en('specs.sources.add.columnChoose'), 'MAX_AMOUNT: 5000', 'NOTE: first order'])
    await add.getByRole('button', { name: en('specs.sources.add.submit') }).click()
    await expect(add).toContainText(en('specs.sources.add.columnMissing'))
    await field(page, 'column').selectOption('MAX_AMOUNT')
    await expectNoSeriousViolations(page)
    await add.getByRole('button', { name: en('specs.sources.add.submit') }).press('Enter')
    await expect(add).toHaveCount(0)
    await expect(cellOf(page)).toContainText('CUSTOMER_TYPE = NEW, COUNTRY = DE')
    await expect(cellOf(page).locator('[data-cell-value="was"]')).toContainText('5000')
    await expect(cellOf(page).locator('[data-cell-open]')).toHaveAttribute('href', tables(team, table.id))
    await expectNoSeriousViolations(page)
    await expectFits320(page)
  })
  const other = await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: '1.2', target: { kind: 'config_row', tableId: table.id, key: ['GOLD', 'DE'], column: 'MAX_AMOUNT' } } })

  await test.step('the second import, with another limit and other rows', async () => {
    await openShown(owner, team, tables(team, table.id), owner.locator('[data-config-again]'))
    await owner.locator('[data-config-again]').click()
    await choose(owner, file(limitsWith({ 'NEW DE': '7500' })))
    await expect(dialog(owner).locator('[data-config-name], [data-config-key]')).toHaveCount(0)
    // not a day before the last one
    await dialog(owner).locator('[data-config-day]').fill(day(31))
    await dialog(owner).locator('[data-config-import-submit]').click()
    await expect(dialog(owner).locator('[data-config-day]')).toBeFocused()
    await expect(dialog(owner)).toContainText('The last import is of')
    await dialog(owner).locator('[data-config-day]').fill(day(10))
    await dialog(owner).locator('[data-config-import-submit]').click()
    await expect(dialog(owner)).toHaveCount(0)
    await expect(owner.locator('[data-config-said="2"]')).toContainText(c('sourcesChanged_one', { sources: 1 }))
    await expect(owner.locator('[data-config-about="2"]')).toContainText(c('about.toCheck_one', { sources: 1 }))
    await owner.locator('[data-config-import-entry="2"] summary').press('Enter')
    await expect(owner.locator('[data-config-import-entry="2"] [data-config-change="changed"]')).toContainText('was “5000”, is now “7500”')
    await expectNoSeriousViolations(owner)
    await owner.screenshot({ path: test.info().outputPath('second-import.png'), fullPage: true })
  })

  await test.step('that rule alone is to be checked; a Viewer reads why and has no button', async () => {
    for (const person of [reader, page]) {
      await openShown(person, team, toCheck(team), person.locator('[data-check-source]').first())
      await expect(person.locator('[data-check-source]')).toHaveCount(1)
      const row = person.locator('[data-check-source]')
      await expect(row.locator('[data-check-place]')).toContainText('1.1')
      await expect(row.locator('[data-cell-value="was"]')).toContainText('5000')
      await expect(row.locator('[data-cell-value="now"]')).toContainText('7500')
      await expect(row.locator('[data-check-action="confirm"]')).toHaveCount(person === page ? 1 : 0)
    }
    await expectNoSeriousViolations(page)
    await expectFits320(page)
    await page.screenshot({ path: test.info().outputPath('to-check.png') })
    await page.locator('[data-check-action="confirm"]').press('Enter')
    await dialog(page, 'source-still-right').locator('[data-check-confirm]').press('Enter')
    await expect(page.locator('[data-check-source]')).toHaveCount(0)
    const { items } = await client.call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: {} })
    expect(items.map((s) => [s.anchor, s.configRow!.state, s.configRow!.seen.value]).sort()).toEqual([['1.1', 'same', '7500'], ['1.2', 'same', '20000']])
  })

  await test.step('two people import at once: the second one is told, and nothing is lost', async () => {
    await openShown(page, team, tables(team, table.id), page.locator('[data-config-again]'))
    await page.locator('[data-config-again]').click()
    await choose(page, file(limitsWith({ 'NEW DE': '1' })))
    await expect(column(page, 'MAX_AMOUNT')).toBeVisible()
    // meanwhile: the row of the other rule is gone
    await client.call('specs.configTables.import', { params: { ...params, tableId: table.id }, body: { ...body(limitsWith({ 'NEW DE': '7500' }, ['GOLD DE']), 5), version: 2 } })
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(problem(page)).toContainText(c('errors.changedMeanwhile'))
    await expect(page.locator('[data-config-about="3"]')).toBeAttached()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-config-row="NEW · DE"]')).toContainText('7500')
    await openShown(page, team, toCheck(team), page.locator('[data-check-source]').first())
    await expect(page.locator(`[data-check-source="${other.id}"] [data-cell-state="gone"]`)).toContainText('20000')
    await expect(page.locator('[data-check-action="confirm"]')).toHaveCount(0)
    await expect(page.locator('[data-check-action="remove"]')).toHaveCount(1)
  })

  await test.step('the switch off: the page says so, the sources keep their values, and the kind is gone', async () => {
    await setFlag('specs.config_tables', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await reloadShown(page, team, page.locator('h1'))
        await page.goto(tables(team))
        await expect(page.locator('[data-config-off]')).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000 })
      await page.goto(tables(team, table.id))
      await expect(page.locator('[data-config-off]')).toBeVisible()
      await openDocument(page, team, target, 'requirements')
      await openPanel(page, 'sources')
      await expect(cellOf(page)).toHaveCount(2)
      await expect(page.locator('[data-sources-panel] [data-cell-open], [data-sources-panel] [data-source-still-right]')).toHaveCount(0)
      await page.locator('[data-source-add]').click()
      await expect(dialog(page, 'add-source').locator('[data-add-kind="web"]')).toBeVisible()
      await expect(dialog(page, 'add-source').locator('[data-add-kind="config_row"]')).toHaveCount(0)
    } finally {
      await setFlag('specs.config_tables', '--remove-deny-org', team.orgSlug)
    }
  })

  await test.step('removed: the rules keep their values, and the page is gone', async () => {
    await expect(async () => {
      await openShown(owner, team, tables(team, table.id), owner.locator('h1'))
      await expect(owner.locator('[data-config-remove]')).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 60_000 })
    await owner.locator('[data-config-remove]').press('Enter')
    await expect(dialog(owner, 'remove-config-table')).toContainText(c('removal.kept_other', { sources: 2 }))
    await expectNoSeriousViolations(owner)
    await dialog(owner, 'remove-config-table').getByRole('button', { name: c('remove') }).click()
    await expect(owner.locator('[data-config-none]')).toBeVisible()
    await owner.goto(tables(team, table.id))
    await expect(owner.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
    await openDocument(owner, team, target, 'requirements')
    await openPanel(owner, 'sources')
    await expect(cellOf(owner).locator('[data-cell-said="removed"]')).toHaveCount(2)
    await expect(cellOf(owner).first()).toContainText('7500')
  })
})

test.describe('with the agent\'s machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the tables that the code reads like settings, each with the query that exports it, and the import from there', async ({ browser, specsTeam, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    consoleGuard.allow(/status of 404/)
    const { orgId } = team
    const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
    await fakeGithub.pushCommit(repositories[0]!.fullName, {
      'shop/tables.sql': 'create table T_LIMITS (CUSTOMER_TYPE varchar2(10), COUNTRY varchar2(2), LIMIT_VALUE number, CHANGED_BY_EMAIL varchar2(200));\ncreate table ORDERS (ORDER_ID number, CUSTOMER_ID number, AMOUNT number);\n',
      'shop/check_order.sql': [
        'create or replace procedure CHECK_ORDER(p_order number) is', '  v_limit number;', 'begin',
        '  select LIMIT_VALUE into v_limit from T_LIMITS where CUSTOMER_TYPE = \'NEW\' and COUNTRY = \'DE\';',
        '  update ORDERS set AMOUNT = AMOUNT where ORDER_ID = p_order and AMOUNT > v_limit;', 'end;', '/', '',
      ].join('\n'),
    }, 'Hold large orders')
    const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
    await addProjectMember(team, project.id, EDITOR, 'editor')
    await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
    const { page } = team.people[EDITOR]!
    const candidate = page.locator('[data-config-candidate="T_LIMITS"]')
    try {
      await openShown(page, team, tables(team), page.locator('[data-config-candidates] [data-uses-start]'))
      await expect(page.locator('[data-uses-state="asleep"]')).toContainText(c('candidates.machine.asleep'))
      await page.locator('[data-config-candidates] [data-uses-start]').click()
      await expect(candidate).toBeVisible({ timeout: 420_000 })
      await expect(candidate.locator('[data-config-why="never_written"]')).toBeVisible()
      await expect(page.locator('[data-config-candidate="ORDERS"]')).toHaveCount(0)
      await expect(candidate).toContainText('shop/check_order.sql')
      await expect(candidate.locator('[data-config-query]')).toContainText('LIMIT_VALUE')
      await expect(candidate.locator('[data-config-query]')).not.toContainText('CHANGED_BY_EMAIL')
      await expect(candidate.locator('[data-config-without]')).toContainText('CHANGED_BY_EMAIL')
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath('candidates-real.png'), fullPage: true })
      await expectFits320(page)

      await allowClipboard(page)
      await candidate.locator('[data-config-copy]').press('Enter')
      await expect(candidate.locator('[data-config-copied="yes"]')).toHaveText(c('candidates.copied'))
      expect(await pasteElsewhere(page)).toBe(await candidate.locator('[data-config-query]').textContent())

      await candidate.locator('[data-config-import-candidate]').press('Enter')
      await choose(page, file([['CUSTOMER_TYPE', 'COUNTRY', 'LIMIT_VALUE'], ['NEW', 'DE', 5000], ['GOLD', 'DE', 20000]], 'export (3).csv'))
      await expect(dialog(page).locator('[data-config-name]')).toHaveValue('T_LIMITS')
      await expect(column(page, 'LIMIT_VALUE')).toBeVisible()
      await dialog(page).locator('[data-config-import-submit]').press('Enter')
      await expect(page.locator('[data-config-about="1"]')).toBeVisible()
      await openShown(page, team, tables(team), candidate.locator('[data-config-imported]'))
      await expect(candidate.locator('[data-config-import-candidate]')).toHaveCount(0)
    } finally {
      const { items } = await clientOf(team).call('workspaces.list', { params: { orgId }, query: { kind: 'specs_agent' } })
      for (const ws of items) await clientOf(team).call('workspaces.delete', { params: { orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => undefined)
    }
  })
})
