/**
 * RPL-2's specs that move data on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). Every number
 * and name is made up.
 *
 * - An Editor creates a spec from the **Data migration** template in the New spec dialog; its requirements document
 *   has the table of checks, and the page says that it names none yet. With two checks filled in, a rehearsal is
 *   entered by keyboard and mouse: what is typed wrong is said at its field, a sum 0.01 off does not hold, and the
 *   document's allowed difference of 0.01 makes the same rehearsal hold. axe on the form and on the table.
 * - Four rehearsals: the last three side by side with their duration, the first under Show older; a CSV fills the form
 *   and a file of records is refused without a request; Delete asks first; a save that fails says why in sight.
 * - The policy: Approval settings ask for a rehearsal, the last phase says why it cannot be approved, and is approved
 *   once a rehearsal held; its rehearsals can then not be deleted.
 * - A Viewer reads the rehearsals without a control to change them; the section works at 320 px; a usual spec has none.
 * - The kill switch off: the dialog has no template choice, and Enter a rehearsal is gone.
 */
import type { Page } from '@playwright/test'
import type { CreateRehearsalBody, Spec } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, openSpec, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'MIG'

const requirements = (allowed = '') =>
  [
    '# Requirements Document: Move the customers', '', '## Introduction', '', 'Twelve million records move.', '', '## Requirements', '',
    '### Requirement 1: Cleaning rules', '', '**User Story:** As a clerk, I want clean records, so that I can work.', '', '#### Acceptance Criteria', '',
    '1. WHEN a customer has no country THEN THE migration SHALL set the country of the invoice address, and list the record.',
    '2. IF a customer has no name THEN THE migration SHALL leave the record out and count it.', '',
    '## Checks that must hold', '',
    '| Check | Old count or sum | New count or sum | Allowed difference | Reason |', '| --- | --- | --- | --- | --- |',
    '| Customers | rows of old_customer | rows of customer | | |', `| Open invoices | sum of old_invoice.amount | sum of invoice.total | ${allowed} | rounding |`, '',
  ].join('\n')

const section = (page: Page) => page.locator('[data-rehearsals]')
const summary = (page: Page) => page.locator('[data-rehearsals-summary]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="rehearsal"]')
const value = (page: Page, check: string, side: 'old' | 'new') => dialog(page).locator(`[data-rehearsal-check="${check}"] [data-rehearsal-value="${side}"]`)
const columns = (page: Page) => page.locator('[data-rehearsals-table] thead [data-rehearsal]')
const documentIdOf = (spec: Spec, kind: string) => spec.documents.find(d => d.kind === kind)!.id
const today = new Date().toLocaleDateString('en-CA')
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

/** The requirements of a spec, with what the page has of its rehearsals. */
async function openRehearsals(page: Page, team: SpecsTeam, { slug }: Pick<Spec, 'slug'>): Promise<void> {
  await openSpec(page, team, KEY, slug, 'requirements')
  await showTab(page, 'history')
}

/** A project with the Editor and the Viewer, and a spec from the template with two checks. */
async function aMigration(team: SpecsTeam, options: { allowed?: string; members?: boolean } = {}): Promise<Spec> {
  const project = await createProject(team, { name: 'Replace the ERP system', key: KEY })
  if (options.members) {
    await addProjectMember(team, project.id, EDITOR, 'editor')
    await addProjectMember(team, project.id, VIEWER, 'viewer')
  }
  const spec = await clientOf(team).call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Move the customers', type: 'feature', template: 'data_migration' } })
  await seedDocument(team, documentIdOf(spec, 'requirements'), requirements(options.allowed))
  return spec
}

const HELD = [{ name: 'Customers', old: '12000000', new: '12000000' }, { name: 'Open invoices', old: '1048576.10', new: '1048576.10' }]
const enter = (team: SpecsTeam, spec: Spec, extra: Partial<CreateRehearsalBody> = {}) =>
  clientOf(team).call('specs.rehearsals.create', { params: { orgId: team.orgId, specId: spec.id }, body: { heldOn: today, records: 12_000_000, durationSeconds: 5400, checks: HELD, ...extra } })

test('an Editor creates a spec from the template and enters a rehearsal; a sum 0.01 off fails, and holds once 0.01 is allowed', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Replace the ERP system', key: KEY })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const page = team.people[EDITOR]!.page

  await openShown(page, team, specsPaths.project(team.orgSlug, KEY), page.getByRole('button', { name: en('specs.project.specs.newSpec') }))
  await page.getByRole('button', { name: en('specs.project.specs.newSpec') }).click()
  const create = page.locator('[data-settings-dialog="new-spec"]')
  await create.getByLabel(en('specs.project.newSpec.name'), { exact: true }).fill('Move the customers')
  // a bug spec has no choice of template
  await expect(create.locator('[data-spec-template="usual"]')).toBeChecked()
  await create.getByRole('radio', { name: en('specs.type.bugfix') }).click()
  await expect(create.locator('[data-new-spec-template]')).toHaveCount(0)
  await create.getByRole('radio', { name: en('specs.type.feature') }).first().click()
  await create.locator('[data-spec-template="data_migration"]').check()
  await expectNoSeriousViolations(page)
  await create.getByRole('button', { name: en('specs.project.newSpec.create') }).click()
  await expect(page.locator('[data-spec-page="move-the-customers"]')).toBeVisible()
  await showTab(page, 'history')
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'no_checks')
  await expect(page.locator('[data-rehearsal-enter]')).toHaveCount(0)

  const spec = (await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items[0]!
  const full = await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: spec.id } })
  expect(await storedMarkdown(team, documentIdOf(full, 'requirements'))).toContain('| Check | Old count or sum | New count or sum | Allowed difference | Reason |')
  expect(await storedMarkdown(team, documentIdOf(full, 'design'))).toContain('| Old table and field | New table and field | Type | Rule | Example | Wrong values |')


  // the person fills the table in as they would: the page hears of the two checks without a reload
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const cells = ['Customers', 'rows of old_customer', 'rows of customer', '0', 'none', 'Open invoices', 'sum of old_invoice.amount', 'sum of invoice.total', '', 'rounding']
  await selectText(page, '<number of customers>')
  for (const [i, cell] of cells.entries()) {
    if (i > 0) await page.keyboard.press('Tab')
    if (cell) await page.keyboard.type(cell)
  }
  await untilStored(team, documentIdOf(full, 'requirements'), md => md.includes('| Open invoices | sum of old_invoice.amount | sum of invoice.total |  | rounding |') && md.includes('| Customers | rows of old_customer | rows of customer | 0 | none |'), 'both checks')
  await expect(summary(page)).toHaveText(en('specs.migration.summary.none_other', { count: 2 }), { timeout: 20_000 })

  // nothing typed: each field says what it needs, and the focus goes to the first
  await page.locator('[data-rehearsal-enter]').click()
  await expect(dialog(page)).toBeVisible()
  await dialog(page).locator('[data-rehearsal-records]').press('Enter')
  await expect(dialog(page).locator('[data-rehearsal-faults]')).toHaveAttribute('data-rehearsal-faults', '2')
  await expect(dialog(page).locator('[data-rehearsal-records]')).toBeFocused()
  await dialog(page).locator('[data-rehearsal-records]').fill('12 million')
  await expect(dialog(page).getByText(en('specs.migration.form.recordsWrong'))).toBeVisible()
  await dialog(page).locator('[data-rehearsal-records]').fill('12000000')
  await dialog(page).locator('[data-rehearsal-duration="hours"]').fill('1')
  await dialog(page).locator('[data-rehearsal-duration="minutes"]').fill('30')
  await value(page, 'Customers', 'old').fill('12000000')
  await expect(dialog(page).getByText(en('specs.migration.form.valueMissing'))).toBeVisible()
  await value(page, 'Customers', 'new').fill('12000000')
  await value(page, 'Open invoices', 'old').fill('1048576.10')
  await value(page, 'Open invoices', 'new').fill('1048576.11')
  await expect(dialog(page).locator('[data-rehearsal-check="Open invoices"] [data-rehearsal-state]')).toHaveText(en('specs.migration.result.failed', { difference: '0.01' }))
  await expect(dialog(page).locator('[data-rehearsal-held]')).toHaveAttribute('data-rehearsal-held', '1')
  await dialog(page).locator('[data-rehearsal-rule]').selectOption('1.2')
  await dialog(page).locator('[data-rehearsal-add-rule]').click()
  await dialog(page).locator('[data-rehearsal-rejected="1.2"] input').fill('340')
  await expectNoSeriousViolations(page)
  // a double click enters one
  await dialog(page).locator('[data-rehearsal-save]').dblclick()
  await expect(dialog(page)).toBeHidden()
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'failed')
  await expect(section(page)).toHaveAttribute('data-rehearsals', '1')
  await expect(page.locator('[data-rehearsals-check="Open invoices"] td')).toContainText(en('specs.migration.result.failed', { difference: '0.01' }))
  await expect(page.locator('[data-rehearsals-check="Customers"] td')).toHaveAttribute('data-check-state', 'held')
  await expect(page.locator('[data-rehearsals-row="duration"] td')).toHaveText('1 h 30 min')
  await expect(page.locator('[data-rehearsals-rule="1.2"] td')).toHaveText('340')
  await expectNoSeriousViolations(page)

  // the document allows 0.01: the same rehearsal holds
  await selectText(page, 'rounding')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.type('0.01')
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'held', { timeout: 30_000 })
  await expect(page.locator('[data-rehearsals-check="Open invoices"] td')).toContainText(en('specs.migration.result.heldWithin', { difference: '0.01' }))
})

test('the last three side by side with their duration, older ones on request; a CSV fills the form, a file of records is refused; Delete asks first', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const spec = await aMigration(team, { members: true })
  for (const [days, minutes] of [[9, 200], [6, 150], [3, 100], [1, 45]] as const) await enter(team, spec, { heldOn: daysAgo(days), durationSeconds: minutes * 60 })
  const page = team.owner.page
  await openRehearsals(page, team, spec)
  await expect(columns(page)).toHaveCount(3)
  await expect(page.locator('[data-rehearsals-row="duration"] td')).toHaveText(['45 min', '1 h 40 min', '2 h 30 min'])
  await expect(page.locator('[data-rehearsals-range]')).toHaveText(en('specs.migration.range', { from: 1, to: 3, total: 4 }))
  await page.locator('[data-rehearsals-older]').click()
  await expect(page.locator('[data-rehearsals-row="duration"] td')).toHaveText(['3 h 20 min'])
  await expect(page.locator('[data-rehearsals-older]')).toBeDisabled()
  await page.locator('[data-rehearsals-newer]').click()
  await expect(columns(page)).toHaveCount(3)

  // a file of records never leaves the browser
  const sent: string[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/rehearsals')) sent.push(request.postData() ?? '') })
  const file = (name: string, text: string) => dialog(page).locator('[data-rehearsal-file]').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })
  await page.locator('[data-rehearsal-enter]').click()
  await file('customers.csv', 'customer_id,name,city\n1,Test Person,Berlin\n')
  await expect(dialog(page).locator('[data-rehearsal-csv="error"]')).toHaveText(en('specs.migration.csv.header'))
  await file('more.csv', 'check,old,new,name\nCustomers,1,1,Test Person\n')
  await expect(dialog(page).locator('[data-rehearsal-csv="error"]')).toHaveText(en('specs.migration.csv.columns'))
  await file('checks.csv', 'check;old;new\r\nOpen invoices;1048576.10;1048576.10\r\ncustomers;12000000;11999998\r\n')
  await expect(dialog(page).locator('[data-rehearsal-csv="filled"]')).toHaveText(en('specs.migration.csv.filledChecks_other', { count: 2 }))
  await expect(value(page, 'Customers', 'new')).toHaveValue('11999998')
  await file('rules.csv', 'rule,rejected\n1.1,12\n')
  await expect(dialog(page).locator('[data-rehearsal-rejected="1.1"] input')).toHaveValue('12')
  await dialog(page).locator('[data-rehearsal-records]').fill('12000000')
  await dialog(page).locator('[data-rehearsal-duration="minutes"]').fill('40')
  await dialog(page).locator('[data-rehearsal-save]').click()
  await expect(dialog(page)).toBeHidden()
  await expect(section(page)).toHaveAttribute('data-rehearsals', '5')
  await expect(page.locator('[data-rehearsals-row="duration"] td')).toHaveText(['40 min', '45 min', '1 h 40 min'])
  await expect(page.locator('[data-rehearsals-check="Customers"] td').first()).toContainText(en('specs.migration.result.failed', { difference: '-2' }))
  expect(sent).toHaveLength(1)
  expect(sent[0]).not.toContain('Test Person')

  // Delete: Escape keeps it, the button deletes it
  await columns(page).first().locator('[data-rehearsal-delete]').click()
  const confirm = page.locator('[data-settings-dialog="delete-rehearsal"]')
  await expect(confirm).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(section(page)).toHaveAttribute('data-rehearsals', '5')
  await columns(page).first().locator('[data-rehearsal-delete]').click()
  await confirm.locator('[data-rehearsal-delete-confirm]').click()
  await expect(section(page)).toHaveAttribute('data-rehearsals', '4')
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'held')

  // folded by the person, and still folded after a reload
  await page.locator('[data-rehearsals-fold]').press('Enter')
  await expect(page.locator('[data-rehearsals-table]')).toHaveCount(0)
  await reloadShown(page, team, page.locator('[data-spec-page]'))
  await showTab(page, 'history')
  await expect(summary(page)).toBeVisible()
  await expect(page.locator('[data-rehearsals-table]')).toHaveCount(0)

  // a Viewer reads them and changes nothing; an Editor deletes no one else's
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 720 })
  await openRehearsals(viewer, team, spec)
  await expect(columns(viewer)).toHaveCount(3)
  await expect(viewer.locator('[data-rehearsal-enter], [data-rehearsal-delete]')).toHaveCount(0)
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling at 320 px').toBe(true)
  await expectNoSeriousViolations(viewer)
  const editor = team.people[EDITOR]!.page
  await editor.setViewportSize({ width: 320, height: 720 })
  await openRehearsals(editor, team, spec)
  await expect(editor.locator('[data-rehearsal-enter]')).toBeVisible()
  await expect(editor.locator('[data-rehearsal-delete]')).toHaveCount(0)
  await editor.locator('[data-rehearsal-enter]').click()
  await expect(value(editor, 'Customers', 'old')).toBeVisible()
  expect(await dialog(editor).evaluate(el => el.scrollWidth <= el.clientWidth), 'the form fits 320 px').toBe(true)
  await expectNoSeriousViolations(editor)
  // the connection is lost: why nothing was saved comes into sight, although the form is longer than the dialog
  team.people[EDITOR]!.consoleGuard.allow(/\/rehearsals$/)
  await editor.route('**/rehearsals', (route) => (route.request().method() === 'POST' ? route.abort('connectionreset') : route.continue()))
  await dialog(editor).locator('[data-rehearsal-duration="minutes"]').fill('5')
  await dialog(editor).locator('[data-rehearsal-records]').fill('5')
  await dialog(editor).locator('[data-rehearsal-records]').press('Enter')
  await expect(dialog(editor).getByRole('alert')).toBeInViewport({ timeout: 20_000 })
  await expect(dialog(editor).locator('[data-rehearsal-records]')).toHaveValue('5')
})

test('a policy that asks for a rehearsal: the last phase says why it waits, and is approved once every check held', async ({ browser, consoleGuard, specsTeam }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/409 \(Conflict\)/) // the approval refused without a rehearsal
  const team = await specsTeam(browser, [])
  const spec = await aMigration(team)
  const page = team.owner.page
  await openRehearsals(page, team, spec)
  await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
  const settings = page.locator('[data-settings-dialog="approval-policy"]')
  await settings.locator('[data-policy-block="rehearsal"]').check()
  await expectNoSeriousViolations(page)
  await settings.locator('[data-approval-policy-save]').click()
  await expect(settings).toBeHidden()
  await expect(summary(page)).toContainText(en('specs.migration.summary.required'))

  const step = (phase: string) => page.locator(`[data-workflow-phase="${phase}"]`)
  const approve = page.locator('[data-settings-dialog="approve-phase"]')
  for (const phase of ['requirements', 'design']) {
    await pressStep(page, phase, 'approve')
    await expect(approve.locator('[data-approve-rehearsal]')).toHaveCount(0)
    await approve.locator('[data-approve-confirm]').click()
    await expect(step(phase)).toHaveAttribute('data-state', 'approved')
  }
  await pressStep(page, 'tasks', 'approve')
  await expect(approve.locator('[data-approve-rehearsal="none"]')).toHaveText(en('specs.migration.errors.rehearsalNone'))
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve.getByRole('alert')).toContainText(en('specs.migration.errors.rehearsalNone'))
  await page.keyboard.press('Escape')
  await expect(approve).toBeHidden()

  // a rehearsal someone else enters: the page hears of it
  await enter(team, spec, { heldOn: daysAgo(1), checks: [HELD[0]!, { ...HELD[1]!, new: '1048576.11' }] })
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'failed', { timeout: 10_000 })
  await pressStep(page, 'tasks', 'approve')
  await expect(approve.locator('[data-approve-rehearsal="failed"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await enter(team, spec)
  await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'held', { timeout: 10_000 })
  await expect(page.locator('[data-rehearsal-delete]')).toHaveCount(2)
  await pressStep(page, 'tasks', 'approve')
  await expect(approve.locator('[data-approve-rehearsal="held"]')).toBeVisible()
  await approve.locator('[data-approve-confirm]').click()
  await expect(step('tasks')).toHaveAttribute('data-state', 'approved')
  // what the approval rested on stays
  await expect(page.locator('[data-rehearsal-delete]')).toHaveCount(0)
})

test('a usual spec has no rehearsals; with the switch off the template is not offered and nothing can be entered', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const spec = await aMigration(team)
  await enter(team, spec)
  const project = (await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: KEY } })).id
  const usual = await createSpec(team, project, { name: 'Dark mode', type: 'feature' })
  const page = team.owner.page
  const read = page.waitForResponse(r => r.url().includes(`/specs/${usual.id}/rehearsals`))
  await openRehearsals(page, team, usual)
  await read
  await expect(page.locator('[data-workflow-phase="requirements"]')).toBeVisible()
  await expect(section(page)).toHaveCount(0)
  await (await inDocumentMenu(page, '[data-approval-policy-open]')).click()
  await expect(page.locator('[data-policy-block="comments"]')).toBeVisible()
  await expect(page.locator('[data-policy-block="rehearsal"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await setFlag('specs.data_migration', '--deny-org', team.orgSlug)
  try {
    // platform-api reads its flags again within 30 s
    await expect.poll(async () => (await clientOf(team).call('specs.rehearsals.list', { params: { orgId: team.orgId, specId: spec.id }, query: {} })).mayAdd, { timeout: 45_000 }).toBe(false)
    await openRehearsals(page, team, spec)
    await expect(summary(page)).toHaveAttribute('data-rehearsals-summary', 'held')
    await expect(page.locator('[data-rehearsal-enter], [data-rehearsal-delete]')).toHaveCount(0)
    await openShown(page, team, specsPaths.project(team.orgSlug, KEY), page.getByRole('button', { name: en('specs.project.specs.newSpec') }))
    await page.getByRole('button', { name: en('specs.project.specs.newSpec') }).click()
    await expect(page.locator('[data-settings-dialog="new-spec"]')).toBeVisible()
    // the other templates have switches of their own and stay
    await expect(page.locator('[data-spec-template="ai_feature"]')).toBeVisible()
    await expect(page.locator('[data-spec-template="data_migration"]')).toHaveCount(0)
  } finally {
    await setFlag('specs.data_migration', '--remove-deny-org', team.orgSlug)
  }
})
