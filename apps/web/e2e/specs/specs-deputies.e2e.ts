/**
 * SGN-8, a deputy with a start and an end date, in the web app on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`).
 *
 * - Mia sets Eddie as her deputy in her account: Victor, whose role is too low, is refused by name first. The Owner's
 *   request for a review names both and reaches both; Eddie reads for whom he approves, and the document, its history
 *   and Mia's own page say "Eddie for Mia". Mia ends it, and Eddie has no Approve on the next spec. axe and 320 px.
 * - The Owner sets a deputy for Mia on the Members page: Mia is told, it is on the project's Members settings too, and a
 *   day that is over leaves nothing behind. A role changed on that page says at once whose role is too low.
 */
import type { Locator, Page } from '@playwright/test'
import { DEFAULT_APPROVAL_POLICY, type NotificationItem } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { pressStep, stepAction, stepsOffered } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, documentCalled, expect, guardOf, openInbox, openShown, openSpec, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedDocument } from './support/spec-editor.ts'
import { waitsAtHome } from './support/waits.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const PAGE = '/account/deputies'

const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)
const phase = (page: Page) => page.locator('[data-workflow-phase="requirements"]')
const rows = (scope: Locator) => scope.locator('[data-deputy]')
/** The card of the test's organisation: the test people are in others too. */
const own = (page: Page, team: SpecsTeam) => page.locator(`[data-account-deputies-of="${team.orgSlug}"]`)

async function choosePerson(scope: Locator, label: string, typed: string, name: string): Promise<void> {
  const field = scope.getByLabel(label, { exact: true })
  await field.fill(typed)
  await expect(scope.getByRole('option', { name })).toBeVisible()
  await field.press('Enter')
  await expect(field).toHaveValue(name)
}

async function fits320(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

const notices = async (team: SpecsTeam, email: string, type: string): Promise<NotificationItem[]> =>
  (await clientOf(team, team.people[email]!).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n: NotificationItem) => n.type === type)

/** Billing, where Mia and Eddie write and Victor reads, with a spec whose approver is Mia alone. */
async function billing(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Billing', key: 'BIL' })
  for (const [email, role] of [[MIA, 'editor'], [EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, email, role)
  const spec = async (name: string) => {
    const made = await createSpec(team, project.id, { name, type: 'feature' })
    const requirements = made.documents.find((d) => d.kind === 'requirements')!.id
    await seedDocument(team, requirements, `# Requirements Document\n\n## Introduction\n\n${name} are paid within ten days.\n`)
    await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: made.id }, body: { ...DEFAULT_APPROVAL_POLICY, approverRoles: [], approvers: [userIdOf(team, MIA)] } })
    return made
  }
  return { project, spec }
}

const inboxItem = async (page: Page, team: SpecsTeam, title: string): Promise<Locator> => {
  const item = page.locator('[data-inbox-item]').filter({ hasText: title }).first()
  await openInbox(page, team)
  await expect(item).toBeVisible()
  return item
}

test('SGN-8: Mia sets a deputy, who approves for her; both are asked and both are named; she ends it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const { spec } = await billing(team)
  const refunds = await spec('Refunds')
  const [owner, mia, eddie] = [team.owner.page, team.people[MIA]!.page, team.people[EDDIE]!.page]

  const [mine, eddies] = [own(mia, team), own(eddie, team)]

  // Victor is refused
  guardOf(team, mia)!.allow('422 (Unprocessable')
  // the form says what is missing, then names the project where Victor's role is too low
  await openShown(mia, team, PAGE, mine.locator('[data-deputy-set]'))
  await expect(mine.locator('[data-deputies-empty]')).toHaveText(en('specs.deputies.emptyMine'))
  await mine.locator('[data-deputy-set]').click()
  const form = dialog(mia, 'deputy')
  await form.locator('[data-deputy-save]').click()
  await expect(form.getByRole('alert')).toHaveText(en('specs.deputies.errors.deputy'))
  await choosePerson(form, en('specs.deputies.form.deputy'), 'victor', 'Victor Viewer')
  await form.locator('[data-deputy-where-choice="chosen"]').check()
  await form.locator('[data-deputy-project="BIL"]').check()
  await form.locator('[data-deputy-save]').click()
  await expect(form.locator('[data-deputy-missing-project="BIL"]')).toHaveText(en('specs.deputies.missing.has', { project: 'Billing', has: en('specs.members.role.viewer'), needs: en('specs.members.role.editor') }))
  await expectNoSeriousViolations(mia)
  await fits320(mia)
  // Eddie's is high enough; with Enter, in all projects
  await choosePerson(form, en('specs.deputies.form.deputy'), 'eddie', 'Eddie Editor')
  await expect(form.locator('[data-deputy-missing]')).toHaveCount(0)
  await form.locator('[data-deputy-where-choice="all"]').check()
  await form.locator('[data-deputy-day="until"]').press('Enter')
  await expect(form).toBeHidden()
  await expect(rows(mine)).toHaveCount(1)
  await expect(rows(mine).locator('[data-deputy-who]')).toHaveText(en('specs.deputies.row.forMe', { deputy: 'Eddie Editor', name: '' }))
  await expect(rows(mine)).toHaveAttribute('data-deputy-state', 'now')
  await fits320(mia)

  // Eddie is told, and finds it in his account
  await expect.poll(async () => (await notices(team, EDDIE, 'specs.deputy.changed')).length, { timeout: 15_000 }).toBe(1)
  const told = await inboxItem(eddie, team, en('web.notifications.types.specs.deputy.changed.title'))
  await expect(told.locator('[data-inbox-detail]')).toContainText('You stand in for Mia Member from ')
  await told.locator('[data-inbox-link]').click()
  await expect(rows(eddies).locator('[data-deputy-who]')).toHaveText(en('specs.deputies.row.iStandIn', { name: 'Mia Member' }))
  await expect(rows(eddies).locator('[data-deputy-change]')).toHaveCount(0)
  await expect(rows(eddies).locator('[data-deputy-end]')).toBeVisible()

  // the Owner asks Mia for a review: the form says that Eddie is asked too
  await openSpec(owner, team, 'BIL', refunds.slug, 'requirements')
  await pressStep(owner, 'requirements', 'requestReview')
  const review = dialog(owner, 'request-review')
  await expect(review.locator(`[data-review-deputy="${userIdOf(team, EDDIE)}"]`)).toContainText('Eddie Editor stands in until ')
  await review.locator(`[data-review-person="${userIdOf(team, MIA)}"]`).check()
  await expectNoSeriousViolations(owner)
  await review.locator('[data-request-review-confirm]').click()
  await expect(review).toBeHidden()
  for (const email of [MIA, EDDIE]) await expect.poll(async () => (await notices(team, email, 'specs.review.requested')).length, { timeout: 15_000, message: email }).toBe(1)
  const asked = await inboxItem(eddie, team, en('web.notifications.types.specs.review.requested.title'))
  await expect(asked.locator('[data-inbox-detail]')).toHaveText(en('web.notifications.inbox.standsInFor', { name: 'Mia Member' }))
  await openShown(eddie, team, specsPaths.project(team.orgSlug, 'BIL'), waitsAtHome(eddie, 'approval'))
  await expect(waitsAtHome(eddie, 'approval')).toContainText(en('specs.deputies.home.why', { name: 'Mia Member' }))

  // Eddie approves for her, and reads it before he does
  await openSpec(eddie, team, 'BIL', refunds.slug, 'requirements')
  await expect(phase(eddie).locator('[data-step-stands-in]')).toContainText('You stand in for Mia Member until ')
  const button = await stepAction(eddie, 'requirements', 'approve')
  await expect(button).toHaveText(en('specs.deputies.approve.action', { name: 'Mia Member' }))
  await expectNoSeriousViolations(eddie)
  await button.click()
  const approve = dialog(eddie, 'approve-phase')
  await expect(approve.locator('[data-approve-for]')).toContainText('You stand in for Mia Member until ')
  await expectNoSeriousViolations(eddie)
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toBeHidden()
  await expect(phase(eddie)).toHaveAttribute('data-state', 'approved')
  const both = en('specs.deputies.nameFor', { name: 'Eddie Editor', person: 'Mia Member' })
  await expect(phase(eddie).locator('[data-step-words]')).toContainText(both)

  // Mia, who was away, is told what was done in her name, and is a press away from it
  const done = await inboxItem(mia, team, en('web.notifications.types.specs.phase.done_for_you.title'))
  await expect(done.locator('[data-inbox-detail]')).toHaveText(en('web.notifications.inbox.doneForYou.approved', { actorName: 'Eddie Editor' }))
  await done.locator('[data-inbox-link]').click()
  await expect(mia).toHaveURL(new RegExp(`/s/${refunds.slug}/requirements`))

  // the history names both, on Mia's page too
  await openSpec(mia, team, 'BIL', refunds.slug, 'requirements')
  await expect(phase(mia).locator('[data-step-words]')).toContainText(both)
  await openPanel(mia, 'approvals')
  await expect(mia.locator('[data-history-kind="approved"]')).toContainText(both)
  await fits320(mia)

  // she is back early: the next spec has no Approve for Eddie, and what he approved stays
  const invoices = await spec('Invoices')
  await openSpec(eddie, team, 'BIL', invoices.slug, 'requirements')
  await expect.poll(() => stepsOffered(eddie, 'requirements')).toContain('approve')
  await openShown(mia, team, PAGE, rows(mine))
  await rows(mine).locator('[data-deputy-end]').click()
  await dialog(mia, 'end-deputy').getByRole('button', { name: en('specs.deputies.end.confirm') }).click()
  await expect(mine.locator('[data-deputies-notice]')).toHaveText(en('specs.deputies.ended', { deputy: 'Eddie Editor', name: 'Mia Member' }))
  await expect(rows(mine)).toHaveCount(0)
  await openSpec(eddie, team, 'BIL', invoices.slug, 'requirements')
  await showTab(eddie, 'history')
  await expect(phase(eddie)).toBeVisible()
  await expect.poll(() => stepsOffered(eddie, 'requirements')).not.toContain('approve')
  await openSpec(eddie, team, 'BIL', refunds.slug, 'requirements')
  await expect(phase(eddie).locator('[data-step-words]')).toContainText(both)
})

test('SGN-8: an Owner sets a deputy for somebody who is ill: she is told, and each page that lists it says who set it', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const { spec } = await billing(team)
  const refunds = await spec('Refunds')
  const [owner, mia, eddie] = [team.owner.page, team.people[MIA]!.page, team.people[EDDIE]!.page]

  const card = owner.locator('[data-deputies="org"]')
  await openShown(owner, team, `/o/${team.orgSlug}/settings/members`, card.locator('[data-deputy-set]'))
  await card.locator('[data-deputy-set]').click()
  const form = dialog(owner, 'deputy')
  await choosePerson(form, en('specs.deputies.form.person'), 'mia', 'Mia Member')
  // nobody stands in for herself: one press on Save says what is missing, and why stays under the field
  await form.getByLabel(en('specs.deputies.form.deputy'), { exact: true }).fill('mia')
  await expect(form.getByText(en('specs.members.notHere', { name: 'Mia Member' }))).toBeVisible()
  await form.locator('[data-deputy-save]').click()
  await expect(form.getByRole('alert')).toHaveText(en('specs.deputies.errors.deputy'))
  await expect(form.getByText(en('specs.members.notHere', { name: 'Mia Member' }))).toBeVisible()
  await choosePerson(form, en('specs.deputies.form.deputy'), 'eddie', 'Eddie Editor')
  // a last day before the first is caught here
  const until = await form.locator('[data-deputy-day="until"]').inputValue()
  await form.locator('[data-deputy-day="until"]').fill('2020-01-01')
  await form.locator('[data-deputy-save]').click()
  await expect(form.getByRole('alert')).toHaveText(en('specs.deputies.errors.beforeFirst'))
  await expectNoSeriousViolations(owner)
  await form.locator('[data-deputy-day="until"]').fill(until)
  await form.locator('[data-deputy-save]').click()
  await expect(form).toBeHidden()
  await expect(rows(card).locator('[data-deputy-who]')).toHaveText(en('specs.deputies.row.others', { deputy: 'Eddie Editor', name: 'Mia Member' }))
  await expect(rows(card).locator('[data-deputy-set-by]')).toHaveText(en('specs.deputies.row.setBy', { name: 'Olivia Owner' }))
  await fits320(owner)

  // Mia is told, and sees who did it
  await expect.poll(async () => (await notices(team, MIA, 'specs.deputy.changed')).map((n) => n.payload), { timeout: 15_000 }).toMatchObject([{ kind: 'set', you: 'person', actorName: 'Olivia Owner' }])
  await openShown(mia, team, PAGE, rows(own(mia, team)))
  await expect(rows(own(mia, team)).locator('[data-deputy-set-by]')).toHaveText(en('specs.deputies.row.setBy', { name: 'Olivia Owner' }))
  // Victor has nothing to do with it, and no list on the Members page
  const victor = team.people[VICTOR]!.page
  await openShown(victor, team, PAGE, own(victor, team).locator('[data-deputies-empty]'))
  await openShown(victor, team, `/o/${team.orgSlug}/settings/members`, victor.locator('[data-settings-table="members"]'))
  await expect(victor.locator('[data-deputies="org"]')).toHaveCount(0)

  // in the project's settings, where another one is set for this project alone
  const section = owner.locator('[data-project-deputies]')
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, 'BIL')}/settings/members`, rows(section))
  await section.locator('[data-deputy-set]').click()
  await expect(form.locator('[data-deputy-only-here]')).toHaveText(en('specs.deputies.form.onlyHere', { project: 'Billing' }))
  await choosePerson(form, en('specs.deputies.form.person'), 'mia', 'Mia Member')
  await choosePerson(form, en('specs.deputies.form.deputy'), 'olivia', 'Olivia Owner')
  await form.locator('[data-deputy-save]').click()
  await expect(form).toBeHidden()
  await expect(rows(section)).toHaveCount(2)
  await expect(rows(section).filter({ hasText: en('specs.deputies.row.projects', { projects: 'Billing' }) })).toHaveCount(1)
  // whose role is too low is said again as soon as a role changes on the page, without a reload
  const tooLow = section.locator('[data-deputy-missing-project="BIL"]')
  const role = owner.getByRole('combobox', { name: en('specs.members.roleOf', { name: 'Eddie Editor' }) })
  await expect(tooLow).toHaveCount(0)
  await role.selectOption('viewer')
  await expect(tooLow).toHaveText(en('specs.deputies.missing.has', { project: 'Billing', has: en('specs.members.role.viewer'), needs: en('specs.members.role.editor') }))
  await role.selectOption('editor')
  await expect(tooLow).toHaveCount(0)
  await expectNoSeriousViolations(owner)
  await fits320(owner)

  // Eddie approves; Mia takes that approval back
  await openSpec(eddie, team, 'BIL', refunds.slug, 'requirements')
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: refunds.id }, body: { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner'], approvers: [userIdOf(team, MIA)], required: 2 } })
  await pressStep(eddie, 'requirements', 'approve')
  await dialog(eddie, 'approve-phase').locator('[data-approve-confirm]').click()
  await expect(phase(eddie)).toHaveAttribute('data-count', '1')
  await openSpec(mia, team, 'BIL', refunds.slug, 'requirements')
  await expect(phase(mia).locator('[data-step-for-me]')).toHaveText(en('specs.deputies.approve.forMe', { name: 'Eddie Editor' }))
  await expect.poll(() => stepsOffered(mia, 'requirements')).not.toContain('approve')
  await pressStep(mia, 'requirements', 'withdraw')
  await expect(dialog(mia, 'withdraw-approval').getByRole('heading')).toHaveText(en('specs.deputies.approve.withdrawTitle', { file: documentCalled('requirements'), name: 'Eddie Editor' }))
  await dialog(mia, 'withdraw-approval').locator('[data-phase-confirm]').click()
  await expect(phase(mia)).toHaveAttribute('data-count', '0')
  await expect.poll(() => stepsOffered(mia, 'requirements')).toContain('approve')
  await openPanel(mia, 'approvals')
  await expect(mia.locator('[data-history-kind="withdrewForThem"]')).toContainText(en('specs.deputies.approve.withdrewForThem', { actor: 'Mia Member', file: documentCalled('requirements'), names: 'Eddie Editor' }))
})
