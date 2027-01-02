/**
 * SGN-1's approval steps on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - An Owner sets up Legal, Security and Business with the keyboard alone, their order included; a step nobody could
 *   complete says so before it is saved. Three people approve in order: each learns once, and only when it is their
 *   turn; whoever comes later reads for whom they wait. Security sends the text back with a reason, the author changes
 *   it, and Legal approves again after seeing what changed. The last step locks the document.
 * - A policy that no longer counts an approval names it as it is saved.
 * - The project's Approvals settings: a template with steps, made, chosen, copied by a new spec, changed (the spec
 *   keeps its own), used again in Approval settings, and deleted; an Editor reads it and changes nothing.
 * - Five steps with long names fit 320 px, in the bar, in Approval settings and in the project's settings.
 * - Accessibility: none of these has a serious or critical axe issue.
 */
import type { Locator, Page } from '@playwright/test'
import { DEFAULT_APPROVAL_POLICY, type ApprovalStep, type NotificationItem, type SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { approvedNotice, focusInDocumentMenu, focusStep, inDocumentMenu, pressStep, stepAction, stepsOffered } from './support/document-actions.ts'
import { clientOf, createSpec, documentCalled, expect, guardOf, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { inPanel, openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const LEGAL = 'member@acme.test'
const ADMIN = 'admin@acme.test'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Customer records are kept for ten years.',
  '',
  '## Requirements',
  '',
  '### Requirement 1',
  '',
  '**User Story:** As a clerk, I want old records removed, so that we keep only what we may.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a record is older than ten years THEN the system SHALL delete it',
  '',
].join('\n')

const phase = (page: Page, kind: string) => page.locator(`[data-workflow-phase="${kind}"]`)
const groupStates = (page: Page, kind = 'requirements') => phase(page, kind).locator('[data-step-group]').evaluateAll((els) => els.map((e) => `${(e.textContent ?? '').replace(/[,\s]*$/, '')} [${e.getAttribute('data-group-state')}]`))
const settingsDialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const stepNamed = async (dialog: Locator, name: string): Promise<Locator> => {
  const at = await dialog.locator('[data-step-name]').evaluateAll((els, wanted) => els.findIndex((e) => (e as HTMLInputElement).value === wanted), name)
  expect(at, `a step named ${name}`).toBeGreaterThanOrEqual(0)
  return dialog.locator('[data-policy-step]').nth(at)
}
const stepNames = (dialog: Locator) => dialog.locator('[data-step-name]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))

/** Goes to `target` with Tab (or Shift+Tab) as a person without a mouse does. */
async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  await expect(target).toBeVisible()
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press(key)
  }
  throw new Error(`${String(target)} was not reached with ${key}`)
}

async function approvalsOf(team: SpecsTeam, specId: string): Promise<SpecApprovals> {
  return await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId } })
}

/** The person's own notifications of these types in the test's organisation. */
async function notices(team: SpecsTeam, email: string | null, ...types: string[]): Promise<NotificationItem[]> {
  const client = email ? clientOf(team, team.people[email]!) : clientOf(team)
  return (await client.call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n: NotificationItem) => types.includes(n.type))
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<EditorSpec> {
  const target = await editorSpec(team, roles)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** The page and everything named by `parts` stay within 320 px (polled: the first read after a resize may be the old layout). */
async function fits320(page: Page, ...parts: Locator[]): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  for (const part of parts) {
    await expect.poll(() => part.evaluateAll((els) => Math.max(0, ...els.map((e) => e.getBoundingClientRect().right))), { message: `${String(part)} ends within the screen` }).toBeLessThanOrEqual(320.5)
    expect(await part.count(), `${String(part)} is there`).toBeGreaterThan(0)
  }
}

test('SGN-1.2: Legal, Security and Business set up with the keyboard; each approves in turn, one sends back, and a changed text is approved again', async ({ browser, specsTeam }) => {
  // four people approve in turn, each on a page of their own: over two minutes in WebKit on GitHub's machine
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: LEGAL, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }])
  const target = await setUp(team, { [EDITOR]: 'editor', [LEGAL]: 'editor', [ADMIN]: 'admin' })
  const documentId = target.documents.requirements!
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const legal = team.people[LEGAL]!.page
  const admin = team.people[ADMIN]!.page
  const legalId = userIdOf(team, LEGAL)
  const adminId = userIdOf(team, ADMIN)

  // the Owner sets the steps up without a mouse
  await openDocument(owner, team, target, 'requirements')
  await focusInDocumentMenu(owner, '[data-approval-policy-open]')
  await owner.keyboard.press('Enter')
  const settings = settingsDialog(owner, 'approval-policy')
  await expect(settings).toBeVisible()
  await expect(settings.locator(`[data-policy-person="${legalId}"]`)).toBeVisible()
  await tabTo(owner, settings.locator('[data-policy-use-steps]'))
  await owner.keyboard.press('Enter')
  // the first step takes over the list's people, and its name waits for words
  await expect(settings.locator('[data-step-name]')).toBeFocused()
  await owner.keyboard.type('Business')
  const business = await stepNamed(settings, 'Business')
  await tabTo(owner, business.locator('[data-policy-role="admin"]'))
  await owner.keyboard.press('Space')
  await expect(business.locator('[data-policy-role="admin"]')).not.toBeChecked()

  const addStep = async (name: string, userId: string) => {
    await tabTo(owner, settings.locator('[data-policy-add-step]'))
    await owner.keyboard.press('Enter')
    await expect(settings.locator('[data-step-name]').last()).toBeFocused()
    await owner.keyboard.type(name)
    const step = settings.locator('[data-policy-step]').last()
    // nobody chosen yet: it cannot be saved
    await expect(step.locator('[data-step-fault="nobody"]')).toBeVisible()
    await expect(settings.locator('[data-approval-policy-save]')).toBeDisabled()
    await tabTo(owner, step.locator('[data-step-people] summary'))
    await owner.keyboard.press('Enter')
    await tabTo(owner, step.locator(`[data-policy-person="${userId}"]`))
    await owner.keyboard.press('Space')
    await expect(step.locator('[data-step-fault="nobody"]')).toHaveCount(0)
  }
  await addStep('Legal', legalId)
  await addStep('Security', adminId)
  expect(await stepNames(settings)).toEqual(['Business', 'Legal', 'Security'])
  // the order, with the buttons: Legal first, Security second
  const legalStep = await stepNamed(settings, 'Legal')
  await tabTo(owner, legalStep.locator('[data-step-move="-1"]'), 'Shift+Tab')
  await owner.keyboard.press('Enter')
  expect(await stepNames(settings)).toEqual(['Legal', 'Business', 'Security'])
  await expect(settings.locator('[data-policy-said]')).toHaveText(en('specs.approvals.policy.steps.moved', { step: 'Legal', turn: 1, turns: 3 }))
  // it is the first now: the focus goes to its other button, not to the top of the page
  await expect((await stepNamed(settings, 'Legal')).locator('[data-step-move="1"]')).toBeFocused()
  const securityStep = await stepNamed(settings, 'Security')
  await tabTo(owner, securityStep.locator('[data-step-move="-1"]'))
  await owner.keyboard.press('Space')
  expect(await stepNames(settings)).toEqual(['Legal', 'Security', 'Business'])

  // two approvals by one person: the page says so before anything is saved
  const security = await stepNamed(settings, 'Security')
  await tabTo(owner, security.locator('[data-policy-required]'))
  await owner.keyboard.press('ArrowUp')
  await expect(security.locator('[data-policy-required]')).toHaveValue('2')
  await expect(settings.locator('[data-policy-short]')).toContainText(en('specs.approvals.policy.short.step', { step: 'Security', required: 2, people: 1 }))
  await expect(settings.locator('[data-approval-policy-save]')).toBeDisabled()
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('ArrowDown')
  await expect(settings.locator('[data-policy-short]')).toHaveAttribute('data-policy-short', '0')
  expect((await approvalsOf(team, target.spec.id)).policy.steps, 'nothing was saved yet').toBeUndefined()
  await tabTo(owner, settings.locator('[data-approval-policy-save]'))
  await owner.keyboard.press('Enter')
  await expect(settings).toBeHidden()
  await expect.poll(() => groupStates(owner)).toEqual(['Legal: 0 of 1 [open]', 'Security: waiting [waiting]', 'Business: waiting [waiting]'])
  await expect(phase(owner, 'requirements').locator('[data-step-waits]')).toHaveText(en('specs.approvals.step.yourTurnLater', { steps: 'Legal, Security' }))
  await expect.poll(() => stepsOffered(owner, 'requirements')).not.toContain('approve')
  await expectNoSeriousViolations(owner)

  // the author asks: only Legal can be asked, and only Legal is told
  await openDocument(editor, team, target, 'requirements')
  await pressStep(editor, 'requirements', 'requestReview')
  const review = settingsDialog(editor, 'request-review')
  await expect(review.locator('[data-review-person]')).toHaveCount(1)
  await review.locator(`[data-review-person="${legalId}"]`).check()
  await review.locator('[data-request-review-confirm]').click()
  await expect(review).toBeHidden()
  await expect.poll(async () => (await notices(team, LEGAL, 'specs.review.requested')).length, { timeout: 15_000 }).toBe(1)

  // Security's page says whom it waits for, and is told nothing yet
  await openDocument(admin, team, target, 'requirements')
  await expect(phase(admin, 'requirements').locator('[data-step-waits]')).toHaveText(en('specs.approvals.step.yourTurnLater', { steps: 'Legal' }))
  await expect.poll(() => stepsOffered(admin, 'requirements')).not.toContain('approve')
  expect(await notices(team, ADMIN, 'specs.phase.step_opened', 'specs.review.requested')).toEqual([])

  // Legal approves in their step, with the keyboard
  await openDocument(legal, team, target, 'requirements')
  await expect(phase(legal, 'requirements').locator('[data-step-waits]')).toHaveCount(0)
  await focusStep(legal, 'requirements', 'approve')
  await legal.keyboard.press('Enter')
  const approve = settingsDialog(legal, 'approve-phase')
  await expect(approve.locator('[data-approve-step]')).toHaveText(en('specs.approvals.approve.inStep', { step: 'Legal', done: 0, required: 1 }))
  await expect(approve.locator('[data-approve-choice]')).toHaveCount(0)
  await expectNoSeriousViolations(legal)
  await tabTo(legal, approve.locator('[data-approve-confirm]'))
  await legal.keyboard.press('Enter')
  await expect(approve).toBeHidden()
  await expect.poll(() => groupStates(legal)).toEqual([expect.stringMatching(/^Legal ✓.*\[done\]$/), 'Security: 0 of 1 [open]', 'Business: waiting [waiting]'])

  // now it is Security's turn: told once; the Owner of the last step still is not
  await expect.poll(async () => (await notices(team, ADMIN, 'specs.phase.step_opened')).length, { timeout: 15_000 }).toBe(1)
  expect(await notices(team, null, 'specs.phase.step_opened')).toEqual([])
  await expect.poll(() => stepsOffered(admin, 'requirements'), { timeout: 10_000 }).toContain('sendBack')

  // Security sends it back: a reason is needed, and becomes a comment on the document
  await pressStep(admin, 'requirements', 'sendBack')
  const back = settingsDialog(admin, 'send-back-phase')
  await back.locator('[data-send-back-confirm]').click()
  await expect(back.locator('[data-send-back-reason]')).toHaveAttribute('aria-invalid', 'true')
  const reason = 'Ten years is too long for customers who left. <b>Say five.</b>'
  await back.locator('[data-send-back-reason]').fill(reason)
  await expectNoSeriousViolations(admin)
  await back.locator('[data-send-back-confirm]').click()
  await expect(back).toBeHidden()
  await expect.poll(async () => (await notices(team, EDITOR, 'specs.phase.sent_back')).length, { timeout: 15_000 }).toBe(1)
  await expect.poll(async () => (await notices(team, LEGAL, 'specs.phase.sent_back')).length, { timeout: 15_000 }).toBe(1)
  await openPanel(editor, 'comments')
  await expect(editor.getByText(reason)).toBeVisible({ timeout: 10_000 })
  await openPanel(editor, 'approvals')
  await expect(editor.locator('[data-history-kind="sentBack"]')).toHaveCount(1)

  // the author changes the text: Legal's approval was of the earlier one
  await caretAtEndOf(editor, 'Customer records are kept for ten years.')
  await editor.keyboard.type(' Records of customers who left are kept for five.')
  await untilStored(team, documentId, (md) => md.includes('who left are kept for five.'), 'the changed text')
  await expect.poll(async () => (await notices(team, LEGAL, 'specs.phase.approval_outdated')).length, { timeout: 30_000 }).toBe(1)
  await expect.poll(() => groupStates(legal), { timeout: 15_000 }).toEqual(['Legal: 0 of 1 [open]', 'Security: waiting [waiting]', 'Business: waiting [waiting]'])
  await showTab(legal, 'history')
  await expect(phase(legal, 'requirements').locator('[data-step-outdated]')).toBeVisible()
  const again = await stepAction(legal, 'requirements', 'approve')
  await expect(again).toContainText(en('specs.approvals.actions.approveAgain'))
  await again.click()
  await expect(approve).toBeVisible()
  await expect(approve.locator('[data-changes-since-approval="ready"]')).toContainText('Records of customers who left are kept for five.')
  await expectNoSeriousViolations(legal)
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toBeHidden()

  // Security, then Business: the phase is approved and the document locks for the author
  await expect.poll(() => stepsOffered(admin, 'requirements'), { timeout: 10_000 }).toContain('approve')
  await pressStep(admin, 'requirements', 'approve')
  await settingsDialog(admin, 'approve-phase').locator('[data-approve-confirm]').click()
  await expect(settingsDialog(admin, 'approve-phase')).toBeHidden()
  await expect.poll(async () => (await notices(team, null, 'specs.phase.step_opened')).length, { timeout: 15_000 }).toBe(1)
  await expect(approvedNotice(editor)).toHaveCount(0)
  await expect.poll(() => stepsOffered(owner, 'requirements'), { timeout: 10_000 }).toContain('approve')
  await pressStep(owner, 'requirements', 'approve')
  await settingsDialog(owner, 'approve-phase').locator('[data-approve-confirm]').click()
  await expect(phase(owner, 'requirements')).toHaveAttribute('data-state', 'approved')
  await expect(approvedNotice(editor)).toBeVisible({ timeout: 5_000 })
  // who was writing goes on in the text, now with suggestions
  await expect(editor.locator('[data-spec-editor]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(editorContent(editor)).toBeFocused()
  expect((await approvalsOf(team, target.spec.id)).phases[0]!.approvals.map((a) => a.step?.name).sort()).toEqual(['Business', 'Legal', 'Security'])
  // Security's turn came twice (the text changed in between), and each time they were told once
  await expect.poll(async () => (await notices(team, ADMIN, 'specs.phase.step_opened')).length, { timeout: 15_000 }).toBe(2)
  // the design has the same steps, and its first one is open
  await expect.poll(() => groupStates(owner, 'design')).toEqual(['Legal: 0 of 1 [open]', 'Security: waiting [waiting]', 'Business: waiting [waiting]'])
})

test('SGN-1.2: steps for one phase alone, a template to start from, and an approval the new settings no longer count', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: LEGAL, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }])
  const target = await setUp(team, { [LEGAL]: 'editor', [ADMIN]: 'admin' })
  const owner = team.owner.page
  const legalId = userIdOf(team, LEGAL)
  const client = clientOf(team)
  const params = { orgId: team.orgId, specId: target.spec.id }
  await client.call('specs.approvalTemplates.create', {
    params: { orgId: team.orgId },
    body: { name: 'With Legal 法務', policy: { ...DEFAULT_APPROVAL_POLICY, steps: [step('legal', 1, { approvers: [legalId], approverRoles: [] }), step('business', 2)] } },
  })
  // an approval by the one list of today
  await client.call('specs.approvals.updatePolicy', { params, body: { required: 2 } })
  const before = (await approvalsOf(team, target.spec.id)).phases[0]!
  await clientOf(team, team.people[ADMIN]!).call('specs.phases.approve', { params: { ...params, phase: 'requirements' }, body: { revision: before.revision! } })

  await openDocument(owner, team, target, 'requirements')
  await (await inDocumentMenu(owner, '[data-approval-policy-open]')).click()
  const settings = settingsDialog(owner, 'approval-policy')
  await settings.locator('[data-policy-template]').selectOption({ label: 'With Legal 法務' })
  await expect.poll(() => stepNames(settings)).toEqual(['Legal', 'Business'])
  // Business alone is not enough for the design: its own approvers, of one list
  await settings.locator('[data-policy-scope]').selectOption('design')
  await expect(settings.locator('[data-policy-scope-note]')).toHaveText(en('specs.approvals.policy.scopeSame', { file: documentCalled('design') }))
  await settings.locator('[data-policy-own="on"]').click()
  await settings.locator('[data-policy-use-list]').click()
  await settings.locator('[data-policy-required]').fill('2')
  await expect(settings.locator('[data-policy-short]')).toHaveAttribute('data-policy-short', '0')
  await expectNoSeriousViolations(owner)
  await settings.locator('[data-approval-policy-save]').click()

  // the Admin's approval fits no open step any more: it is named, and withdrawn
  const dropped = settingsDialog(owner, 'approval-policy-dropped')
  await expect(dropped).toBeVisible()
  const adminName = (await approvalsOf(team, target.spec.id)).history.approvals[0]!.displayName!
  await expect(dropped).toContainText(adminName)
  await expect(dropped).toContainText(documentCalled('requirements'))
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')
  await expect(dropped).toBeHidden()
  const { policy } = await approvalsOf(team, target.spec.id)
  expect(policy.steps?.map((s) => s.name)).toEqual(['Legal', 'Business'])
  expect(policy.phases?.design).toMatchObject({ required: 2 })
  expect(policy.phases?.design?.steps).toBeUndefined()
  await expect.poll(() => groupStates(owner)).toEqual(['Legal: 0 of 1 [open]', 'Business: waiting [waiting]'])

  // back to one list, by the page alone
  await (await inDocumentMenu(owner, '[data-approval-policy-open]')).click()
  await settings.locator('[data-policy-template]').selectOption('standard')
  await expect(settings.locator('[data-policy-list]')).toBeVisible()
  await settings.locator('[data-approval-policy-save]').click()
  await expect(settings).toBeHidden()
  await expect(phase(owner, 'requirements').locator('[data-step-groups]')).toHaveCount(0)
  expect((await approvalsOf(team, target.spec.id)).policy).toEqual(DEFAULT_APPROVAL_POLICY)
})

/** A step with the default's people (owners and admins, one approval) unless said otherwise. */
function step(id: string, order: number, more: Partial<ApprovalStep> = {}): ApprovalStep {
  return { id, name: id.charAt(0).toUpperCase() + id.slice(1), order, approverRoles: ['owner', 'admin'], approvers: [], required: 1, ...more }
}

test('SGN-1.2: a project chooses a template for its new specs; changing or deleting it leaves the specs as they are', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await setUp(team, { [EDITOR]: 'editor' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const url = specsPaths.settings(team.orgSlug, target.project.key, 'approvals')
  const tab = (page: Page) => page.locator('[data-approvals-settings]')
  const choice = (page: Page) => page.locator('[data-approval-default-choice]')

  await openShown(owner, team, url, choice(owner))
  await expect(choice(owner)).toHaveValue('standard')
  await expect(tab(owner).locator('[data-approval-templates-empty]')).toBeVisible()
  await owner.locator('[data-approval-template-new]').click()
  const dialog = settingsDialog(owner, 'approval-template')
  await expect(dialog.locator('[data-approval-template-name]')).toBeFocused()
  await owner.keyboard.type('With Legal')
  await dialog.locator('[data-policy-use-steps]').click()
  await owner.keyboard.type('Legal')
  await dialog.locator('[data-policy-add-step]').click()
  await owner.keyboard.type('Business')
  await dialog.locator('[data-policy-step]').nth(1).locator('[data-policy-role="owner"]').check()
  // one list after all, and back: the steps are there with their names
  await dialog.locator('[data-policy-use-list]').click()
  await expect(dialog.locator('[data-policy-step]')).toHaveCount(0)
  await dialog.locator('[data-policy-use-steps]').click()
  await expect.poll(() => stepNames(dialog)).toEqual(['Legal', 'Business'])
  await expect(dialog.locator('[data-policy-step]').nth(1).locator('[data-policy-role="owner"]')).toBeChecked()
  await expectNoSeriousViolations(owner)
  // twice in a row makes one template
  await dialog.locator('[data-approval-template-save]').dblclick()
  await expect(dialog).toBeHidden()
  const row = tab(owner).locator('[data-approval-template]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('With Legal')

  // the name is taken, letter case aside
  guardOf(team, owner)!.allow('409 (Conflict)')
  await owner.locator('[data-approval-template-new]').click()
  await owner.keyboard.type('WITH legal')
  await dialog.locator('[data-approval-template-save]').click()
  await expect(dialog).toContainText(en('specs.approvals.templates.errors.nameTaken'))
  await owner.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // chosen for the project, and copied by its next spec; the one that exists stays as it was
  await choice(owner).selectOption({ label: 'With Legal' })
  await expect(tab(owner)).toContainText(en('specs.approvals.templates.chosen'))
  await expectNoSeriousViolations(owner)
  const spec = await createSpec(team, target.project.id, { name: 'Remove old records', type: 'feature' })
  const names = async (specId: string) => (await approvalsOf(team, specId)).policy.steps?.map((s) => s.name)
  expect(await names(spec.id)).toEqual(['Legal', 'Business'])
  expect(await names(target.spec.id)).toBeUndefined()

  // an Editor reads what applies and changes nothing
  await openShown(editor, team, url, choice(editor))
  await expect(choice(editor)).toBeDisabled()
  await expect(tab(editor)).toContainText(en('specs.approvals.templates.defaultReadOnly'))
  await expect(tab(editor).locator('[data-approval-template-new], [data-approval-template-edit], [data-approval-template-delete]')).toHaveCount(0)
  await expect(tab(editor).locator('[data-approval-template]')).toHaveCount(1)
  await expectNoSeriousViolations(editor)

  // a changed template: the next spec has its new steps, the last one keeps its own
  await row.locator('[data-approval-template-edit]').click()
  await dialog.locator('[data-policy-step]').nth(1).locator('[data-step-remove]').click()
  await expect(dialog.locator('[data-policy-step]').first().locator('[data-step-name]')).toBeFocused()
  await dialog.locator('[data-approval-template-save]').click()
  await expect(dialog).toBeHidden()
  const later = await createSpec(team, target.project.id, { name: 'Later', type: 'feature' })
  expect(await names(later.id)).toEqual(['Legal'])
  expect(await names(spec.id)).toEqual(['Legal', 'Business'])

  // deleted: the project starts with Standard again, the specs keep their steps
  await row.locator('[data-approval-template-delete]').click()
  const remove = settingsDialog(owner, 'approval-template-delete')
  await expect(remove).toContainText(en('specs.approvals.templates.deleteTextUsed_one', { count: 1 }))
  await expectNoSeriousViolations(owner)
  await remove.locator('button[type="submit"]').click()
  await expect(remove).toBeHidden()
  await expect(row).toHaveCount(0)
  await expect(choice(owner)).toHaveValue('standard')
  expect(await names(spec.id)).toEqual(['Legal', 'Business'])
  expect(await names((await createSpec(team, target.project.id, { name: 'Last', type: 'feature' })).id)).toBeUndefined()
})

test('SGN-1.2: five steps with long names fit 320 px, in the bar, in Approval settings and in the project’s settings', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await setUp(team, {})
  const owner = team.owner.page
  const steps = [
    step('legal', 1, { name: 'Legal and data protection of the group' }),
    step('security', 2, { name: 'Informationssicherheitsbeauftragteneinheit' }),
    step('risk', 2, { name: '法務・コンプライアンス 🛡️' }),
    step('works', 3, { name: 'Works council' }),
    step('business', 4, { name: 'Business owner of the product' }),
  ]
  const policy = { ...DEFAULT_APPROVAL_POLICY, allowSamePerson: true, steps }
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: target.spec.id }, body: { steps, allowSamePerson: true } })
  await clientOf(team).call('specs.approvalTemplates.create', { params: { orgId: team.orgId }, body: { name: 'Every group that looks at a change of customer data in order', policy } })

  await owner.setViewportSize({ width: 320, height: 720 })
  await openDocument(owner, team, target, 'requirements')
  const bar = owner.locator('[data-workflow-bar]')
  await expect(phase(owner, 'requirements').locator('[data-step-group]')).toHaveCount(5)
  await inPanel(owner, 'history', async () => {
    await fits320(owner, bar, phase(owner, 'requirements').locator('[data-step-group]'))
    // every name is there in full, none cut off
    for (const s of steps) await expect(phase(owner, 'requirements').locator(`[data-step-group="${s.id}"]`)).toContainText(s.name)
    expect(await phase(owner, 'requirements').locator('[data-step-group]').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length), 'no name is cut').toBe(0)
    await expectNoSeriousViolations(owner)
  })
  await fits320(owner, await inDocumentMenu(owner, '[data-step-action]'))

  await (await inDocumentMenu(owner, '[data-approval-policy-open]')).click()
  const settings = settingsDialog(owner, 'approval-policy')
  await expect(settings.locator('[data-policy-step]')).toHaveCount(5)
  await fits320(owner, settings.locator('[data-policy-step]'), settings.locator('[data-step-name]'), settings.locator('[data-step-move]'), settings.locator('[data-approval-policy-save]'))
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  await openShown(owner, team, specsPaths.settings(team.orgSlug, target.project.key, 'approvals'), owner.locator('[data-approval-template]'))
  await fits320(owner, owner.locator('[data-approval-default-choice]'), owner.locator('[data-approval-template]'), owner.locator('[data-approval-template-delete]'))
  await expectNoSeriousViolations(owner)
})
