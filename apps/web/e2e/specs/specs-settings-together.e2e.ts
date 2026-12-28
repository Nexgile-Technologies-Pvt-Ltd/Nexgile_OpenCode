/**
 * Two people have the same settings open (#1148, #1123): while one looks at the page, somebody else saves another change of them
 * (through the API here), and the one at the page saves. Nothing of the other person is lost:
 *
 * - a simple form (the writing standard, urgent fixes, the rules of a release) is saved with both changes in it, and shows both;
 * - the rules of approvals show both changes and say so, and are saved once the person pressed Save again.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { pressTool, toolOrMenu } from './support/own-bar.ts'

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
  await openShown(page, team, `${specsPaths.settings(team.orgSlug, KEY)}/templates`, standard)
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
