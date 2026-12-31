/**
 * Two people have the same settings open (#1148, #1123): while one looks at the page, somebody else saves another change of them
 * (through the API here), and the one at the page saves. Nothing of the other person is lost:
 *
 * - a simple form (the writing standard, urgent fixes, the rules of a release) is saved with both changes in it, and shows both;
 * - the rules of approvals show both changes and say so, and are saved once the person pressed Save again.
 *
 * And one person alone: a dialog that is opened again right after its save shows what was saved, also while the page has not
 * read anew yet.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { pressTool, toolOrMenu } from './support/own-bar.ts'
import { editorSpec, seedDocument } from './support/spec-editor.ts'

const KEY = 'BOTH'
/** The one who saves meanwhile. */
const ADAM = 'adam@e2e-together.test'

test('settings that somebody else saved meanwhile keep both changes', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const { page, consoleGuard } = team.owner
  // the browser's own note about the answer that says somebody else saved
  consoleGuard.allow('the server responded with a status of 409')
  const other = clientOf(team, team.people[ADAM])
  const at = { orgId: team.orgId, projectId: project.id }

  // the writing standard: German from this person, the terms from the other one
  const standard = page.locator('[data-writing-standard]')
  await openShown(page, team, `${specsPaths.settings(team.orgSlug, KEY)}/templates?tab=change`, standard)
  await standard.locator('[data-writing-standard-language-choice="de"]').check()
  const before = await other.call('specs.writingStandard.get', { params: at })
  await other.call('specs.writingStandard.put', { params: at, body: { ...before, terminology: true } })
  await standard.locator('[data-writing-standard-save]').click()
  await expect(standard).toHaveAttribute('data-writing-standard-language', 'de')
  await expect(standard.locator('[data-writing-standard-section="terminology"]')).toBeChecked()
  expect(await other.call('specs.writingStandard.get', { params: at })).toEqual({ ...before, language: 'de', terminology: true })

  // urgent fixes: the form shows the other one's label once it is saved, and the next save starts from there
  const fixes = page.locator('[data-urgent-settings="edit"]')
  await openShown(page, team, specsPaths.settings(team.orgSlug, KEY, 'urgent-fixes'), fixes)
  await fixes.locator('[data-urgent-setting="workingDays"]').fill('5')
  await other.call('specs.urgentFixes.settings', { params: at, body: { label: 'hotfix', workingDays: 3, blockAt: null } })
  await fixes.locator('[data-urgent-settings-save]').click()
  await expect(page.getByText(en('specs.urgentFixes.settings.saved'))).toBeVisible()
  await expect(fixes.locator('[data-urgent-setting="label"]')).toHaveValue('hotfix')
  const fixSettings = async () => (await other.call('specs.urgentFixes.list', { params: at, query: {} })).settings
  expect(await fixSettings()).toEqual({ label: 'hotfix', workingDays: 5, blockAt: null })
  await fixes.locator('[data-urgent-setting="workingDays"]').fill('4')
  await fixes.locator('[data-urgent-settings-save]').click()
  await expect.poll(fixSettings).toEqual({ label: 'hotfix', workingDays: 4, blockAt: null })

  // the rules of a release, in a dialog
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/releases`, toolOrMenu(page, '[data-release-policy-open]'))
  await pressTool(page, '[data-release-policy-open]')
  await page.locator('[data-release-policy="openPoints"]').check()
  await other.call('specs.releases.setPolicy', { params: at, body: { pendingSuggestions: 'stop', openPoints: 'warn', unapprovedPhases: 'warn' } })
  await page.locator('[data-release-policy-save]').click()
  await expect(page.locator('[data-settings-dialog="release-policy"]')).toHaveCount(0)
  await pressTool(page, '[data-release-policy-open]')
  await expect(page.locator('[data-release-policy="pendingSuggestions"]')).toBeChecked()
  await expect(page.locator('[data-release-policy="openPoints"]')).toBeChecked()
  await page.keyboard.press('Escape')
})

test('the rules of approvals show what somebody else saved meanwhile before they are saved', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  await createProject(team, { name: 'Shop', key: KEY })
  const { page, consoleGuard } = team.owner
  // the browser's own note about the answer that says somebody else saved
  consoleGuard.allow('the server responded with a status of 409')
  const other = clientOf(team, team.people[ADAM])
  const { orgId } = team
  const made = await other.call('specs.approvalTemplates.create', {
    params: { orgId },
    body: { name: 'Bank', policy: { approverRoles: ['owner', 'admin'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false } },
  })
  const policyNow = async () => (await other.call('specs.approvalTemplates.list', { params: { orgId } })).items.find((x) => x.id === made.id)!.policy

  await openShown(page, team, specsPaths.settings(team.orgSlug, KEY, 'approvals'), page.locator(`[data-approval-template="${made.id}"]`))
  await page.locator(`[data-approval-template="${made.id}"] [data-approval-template-edit]`).click()
  const dialog = page.locator('[data-settings-dialog="approval-template"]')
  await dialog.locator('[data-policy-block="comments"]').check()
  await other.call('specs.approvalTemplates.update', { params: { orgId, templateId: made.id }, body: { policy: { ...made.policy, required: 2, allowSamePerson: true } } })
  await dialog.locator('[data-approval-template-save]').click()

  // both changes are in the form, and nothing is saved before the person has seen them
  await expect(dialog.getByText(en('web.settings.changedMeanwhile'))).toBeVisible()
  await expect(dialog.locator('[data-policy-required]')).toHaveValue('2')
  await expect(dialog.locator('[data-policy-block="comments"]')).toBeChecked()
  expect(await policyNow()).toMatchObject({ required: 2, blockOnOpenComments: false })
  await expectNoSeriousViolations(page)
  await dialog.locator('[data-approval-template-save]').click()
  await expect(dialog).toHaveCount(0)
  expect(await policyNow()).toMatchObject({ required: 2, blockOnOpenComments: true, allowSamePerson: true })
})

test('a dialog of settings that is opened again right after its save shows what was saved', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { spec, documents } = await editorSpec(team, {}, KEY)
  // the scope has its settings once there is something to sort
  await seedDocument(team, documents.requirements!, '# Requirements\n\n### Requirement 1: Keep the basket\n\n**User Story:** As a buyer, I want my basket back, so that I can go on.\n\n#### Acceptance Criteria\n\n1. WHEN a buyer comes back THEN the shop SHALL show the basket\n')
  const { page } = team.owner
  const base = specsPaths.project(team.orgSlug, KEY)

  /** Saves what `change` did in the dialog, and opens it again while no answer to `path` arrives: a slow line. */
  const again = async (at: { url: string; path: RegExp; ready: string; open(): Promise<void>; dialog: string; save: string; change(): Promise<void>; check(): Promise<void> }) => {
    await openShown(page, team, at.url, toolOrMenu(page, at.ready))
    await at.open()
    const dialog = page.locator(`[data-settings-dialog="${at.dialog}"]`)
    await expect(dialog).toBeVisible()
    let arrive = () => {}
    const slow = new Promise<void>((resolve) => { arrive = resolve })
    const isRead = (url: URL) => at.path.test(url.pathname)
    await page.route(isRead, async (route) => {
      if (route.request().method() === 'GET') await slow
      await route.fallback()
    })
    const asked = page.waitForRequest((request) => request.method() === 'GET' && isRead(new URL(request.url())))
    await at.change()
    await dialog.locator(at.save).click()
    await expect(dialog).toHaveCount(0)
    await asked
    await at.open()
    await at.check()
    const answered = page.waitForResponse((response) => response.request().method() === 'GET' && isRead(new URL(response.url())))
    arrive()
    await answered
    await at.check()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.unroute(isRead)
    // and the page as it comes from the server says the same
    await openShown(page, team, at.url, toolOrMenu(page, at.ready))
    await at.open()
    await at.check()
    await page.keyboard.press('Escape')
  }

  await test.step('what stops a freeze', () => again({
    url: `${base}/releases`, path: /\/spec-projects\/[^/]+\/releases$/, ready: '[data-release-policy-open]', dialog: 'release-policy', save: '[data-release-policy-save]',
    open: () => pressTool(page, '[data-release-policy-open]'),
    change: () => page.locator('[data-release-policy="openPoints"]').check(),
    check: () => expect(page.locator('[data-release-policy="openPoints"]')).toBeChecked(),
  }))
  await test.step('when a change needs a request', () => again({
    url: `${base}/changes`, path: /\/spec-projects\/[^/]+\/change-requests$/, ready: '[data-change-settings-open]', dialog: 'change-request-settings', save: '[data-change-settings-save]',
    open: () => pressTool(page, '[data-change-settings-open]'),
    change: () => page.locator('[data-change-required]').check(),
    check: () => expect(page.locator('[data-change-required]')).toBeChecked(),
  }))
  await test.step('the days of a scope', () => again({
    url: `${base}/scope?spec=${spec.id}`, path: /\/spec-projects\/[^/]+\/scope$/, ready: '[data-scope-settings]', dialog: 'scope-settings', save: '[data-scope-save="settings"]',
    open: () => pressTool(page, '[data-scope-settings]'),
    change: () => page.locator('[data-scope-setting="L"]').fill('34'),
    check: () => expect(page.locator('[data-scope-setting="L"]')).toHaveValue('34'),
  }))
  const { id: templateId } = await clientOf(team).call('specs.approvalTemplates.create', {
    params: { orgId: team.orgId },
    body: { name: 'Bank', policy: { approverRoles: ['owner', 'admin'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false } },
  })
  await test.step('a template of approvals', () => again({
    url: specsPaths.settings(team.orgSlug, KEY, 'approvals'), path: /\/approval-templates$/, ready: `[data-approval-template="${templateId}"]`, dialog: 'approval-template', save: '[data-approval-template-save]',
    open: () => page.locator(`[data-approval-template="${templateId}"] [data-approval-template-edit]`).click(),
    change: () => page.locator('[data-policy-block="comments"]').check(),
    check: () => expect(page.locator('[data-policy-block="comments"]')).toBeChecked(),
  }))
  await test.step('who approves a spec', () => again({
    url: specsPaths.spec(team.orgSlug, KEY, spec.slug, 'requirements'), path: new RegExp(`/specs/${spec.id}/approvals$`), ready: '[data-editor-ready="true"]', dialog: 'approval-policy', save: '[data-approval-policy-save]',
    open: async () => (await inDocumentMenu(page, '[data-approval-policy-open]')).click(),
    change: () => page.locator('[data-policy-block="comments"]').check(),
    check: () => expect(page.locator('[data-policy-block="comments"]')).toBeChecked(),
  }))
})
