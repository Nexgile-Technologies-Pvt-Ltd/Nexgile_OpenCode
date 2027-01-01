/**
 * SGN-9, passing on what somebody looks after, in the web app on the local stack (a fresh organisation per test,
 * SPC-16's `specsTeam`).
 *
 * - Ann, who writes in two projects, is removed: the dialog shows her list first, with groups and counts and without her
 *   private chat. Everything goes to Ben, one group to Cora who may not have it, one to nobody. Ben has the work items
 *   and a notice; the automation stays paused until he takes it over; what stayed goes to somebody else in a second step;
 *   the home page of the project shows what has nobody, and its Owner passes that on there. axe and 320 px.
 * - Ann leaves by herself: the Owner hears of it and finds her work on the home page; a Viewer sees that it has nobody,
 *   without a button. Passing on in one project alone, before somebody leaves, leaves the other project as it is.
 * - Ann is taken off one project: the same list first, what is undecided waits on its home page and is hers no more; an
 *   approval that only she could give says so to the Owner; the history names her; with a list that cannot be read she is
 *   removed all the same. Back on it, what still names her is hers again.
 * - Kim deletes their account: the dialog says what then waits; the lists say so while they are still a member, their things
 *   wait at once, an Admin is told, and no list offers them any more.
 * - A connection is Ben's only once he says yes: No tells who asked, Yes makes it his.
 */
import type { Locator, Page } from '@playwright/test'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANN = 'editor@acme.test'
const BEN = 'admin@acme.test'
const CORA = 'viewer@acme.test'
const CHAT = 'What I earn'

const membersUrl = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/members`
const memberRow = (page: Page, userId: string) => page.locator(`[data-settings-table="members"] tr[data-row-key="${userId}"]`)
const dialog = (page: Page, name: string): Locator => page.locator(`[data-settings-dialog="${name}"]`)
const group = (scope: Locator, kind: string) => scope.locator(`[data-handover-group="${kind}"]`)
const counts = async (scope: Locator) => Object.fromEntries(await scope.locator('[data-handover-group]').evaluateAll((rows) => rows.map((r) => [r.getAttribute('data-handover-group'), Number(r.getAttribute('data-handover-count'))])))
const leftPanel = (page: Page) => page.locator('[data-left-behind-panel]')

async function choosePerson(scope: Locator, label: string, typed: string, name: string): Promise<void> {
  const field = scope.getByLabel(label, { exact: true })
  await field.fill(typed)
  await expect(scope.getByRole('option', { name })).toBeVisible()
  await field.press('Enter')
  await expect(field).toHaveValue(name)
}

async function fits(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

const assigneeOf = async (team: SpecsTeam, key: string) => (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key } })).assigneeId
const notices = async (team: SpecsTeam, page: Page, type: string) =>
  (await clientOf(team, page).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n) => n.type === type)

/** Billing and Shipping, where `who` writes: three work items, a spec, an automation that runs as them, and a chat of their own. */
async function annsWork(team: SpecsTeam, who = ANN): Promise<{ billing: SpecProjectDetail; shipping: SpecProjectDetail; items: string[]; shippingItem: string; automationId: string }> {
  const billing = await createProject(team, { name: 'Billing', key: 'BIL' })
  const shipping = await createProject(team, { name: 'Shipping', key: 'SHP' })
  for (const project of [billing, shipping]) await addProjectMember(team, project.id, who, 'editor')
  const ann = clientOf(team, team.people[who]!)
  const assigneeId = userIdOf(team, who)
  const make = (projectId: string, title: string) => ann.call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title, assigneeId } })
  const items = [await make(billing.id, 'Send <b>the</b> invoice'), await make(billing.id, 'Take the payment'), await make(billing.id, 'Print a receipt')]
  const other = await make(shipping.id, 'Pack the box')
  await createSpec(team, billing.id, { name: 'Invoices', type: 'feature' }, { as: team.people[who]! })
  const { automation } = await ann.call('specs.automations.create', {
    params: { orgId: team.orgId, projectId: billing.id },
    body: { name: 'Morning refine', trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'UTC' }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Tighten the criteria' } },
  })
  const { chat } = await ann.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: billing.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  await ann.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: chat.id }, body: { title: CHAT } })
  return { billing, shipping, items: items.map((i) => i.key), shippingItem: other.key, automationId: automation.id }
}

test('SGN-9: a member is removed and what they looked after passed on in one step; the rest from the home page; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'admin' }, { email: CORA, orgRole: 'viewer' }])
  const work = await annsWork(team)
  await addProjectMember(team, work.billing.id, CORA, 'viewer')
  const owner = team.owner.page
  const ben = team.people[BEN]!.page
  const annId = userIdOf(team, ANN)

  await openShown(owner, team, membersUrl(team), memberRow(owner, annId))
  await memberRow(owner, annId).getByRole('button', { name: en('web.settings.members.removeOf', { name: 'Eddie Editor' }) }).click()
  const remove = dialog(owner, 'remove-member')
  await expect(remove.locator('[data-handover-total="6"]')).toBeVisible()
  await expect.poll(() => counts(remove)).toEqual({ spec: 1, work_item: 4, automation: 1 })
  await group(remove, 'work_item').locator('summary').click()
  await expect(group(remove, 'work_item').locator('[data-handover-thing]')).toHaveText([/BIL-1 Send <b>the<\/b> invoice/, /BIL-2 Take the payment/, /BIL-3 Print a receipt/, /SHP-1 Pack the box/])
  await expect(remove).not.toContainText(CHAT)
  await expect(remove).toContainText(en('specs.handover.privateChats'))
  await expectNoSeriousViolations(owner)

  // a person has to be chosen first; then Ben takes everything, Cora the specs, and the automation goes to nobody
  await remove.getByLabel(en('specs.handover.everything')).selectOption('person')
  await remove.locator('[data-pass-on-submit]').click()
  await expect(remove.getByRole('alert')).toHaveText(en('specs.handover.choosePerson'))
  await choosePerson(remove, en('specs.handover.newPerson'), 'adam', 'Adam Admin')
  await group(remove, 'spec').locator('[data-handover-to]').selectOption('person')
  await choosePerson(group(remove, 'spec'), en('specs.handover.newPersonFor', { what: en('specs.handover.kinds.spec_one', { count: 1 }) }), 'victor', 'Victor Viewer')
  await owner.setViewportSize({ width: 320, height: 800 })
  await fits(owner)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 1280, height: 800 })
  await team.people[ANN]!.page.goto('about:blank')
  await remove.locator('[data-pass-on-submit]').click()

  // what Cora may not have stayed, with the reason
  const result = dialog(owner, 'pass-on-result')
  await expect(result.getByRole('heading')).toHaveText(en('specs.handover.result.removed', { name: 'Eddie Editor' }))
  await expect(result).toContainText(en('specs.handover.result.passed_other', { count: 4 }))
  await expect(result).toContainText(en('specs.handover.result.asked_one', { count: 1 }))
  await expect(result.locator('[data-handover-stayed="spec"]')).toHaveAttribute('data-reason', 'role_too_low')
  await expectNoSeriousViolations(owner)
  // the rest, for somebody else: about someone who has left, no longer the question whether to remove them
  await result.getByRole('button', { name: en('specs.handover.result.rest') }).click()
  await expect(dialog(owner, 'pass-on').getByRole('heading')).toHaveText(en('specs.handover.titleLeft', { name: 'Eddie Editor' }))
  await dialog(owner, 'pass-on').getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(memberRow(owner, annId)).toHaveCount(0)
  for (const key of [...work.items, work.shippingItem]) expect(await assigneeOf(team, key)).toBe(userIdOf(team, BEN))
  expect((await notices(team, ben, 'handover.passed_on')).map((n) => n.payload)).toMatchObject([{ kind: 'passed', personName: 'Eddie Editor' }])

  // the automation waits for Ben's own yes
  await openShown(ben, team, `${specsPaths.project(team.orgSlug, 'BIL')}/automations/${work.automationId}`, ben.locator('[data-automation-take-over]'))
  const automation = async () => (await clientOf(team).call('specs.automations.get', { params: { orgId: team.orgId, automationId: work.automationId } })).automation
  expect((await automation()).pausedReason).toBe('run_as_left')
  await ben.locator('[data-automation-take-over]').click()
  await expect.poll(async () => (await automation()).runAs?.userId).toBe(userIdOf(team, BEN))

  // the spec is on the home page of Billing, and its Owner passes it on there
  await openShown(owner, team, specsPaths.project(team.orgSlug, 'BIL'), leftPanel(owner))
  await expect(leftPanel(owner)).toContainText(en('specs.handover.left.things_one', { count: 1, name: 'Eddie Editor' }))
  await expectNoSeriousViolations(owner)
  await leftPanel(owner).getByRole('button', { name: en('specs.handover.left.passOnOf', { name: 'Eddie Editor' }) }).click()
  const rest = dialog(owner, 'pass-on')
  await choosePerson(rest, en('specs.handover.newPerson'), 'olivia', 'Olivia Owner')
  await rest.locator('[data-pass-on-submit]').press('Enter')
  await expect(dialog(owner, 'pass-on-result')).toContainText(en('specs.handover.result.passed_one', { count: 1 }))
  await dialog(owner, 'pass-on-result').getByRole('button', { name: en('web.settings.members.done') }).click()
  await expect(leftPanel(owner)).toHaveCount(0)
  await expect(owner.locator('[data-activity-verb="specs.handover.passed_on"]').first()).toContainText(en('specs.project.activity.handoverPassedOnLeft', { actor: 'Olivia Owner' }))
})

test('SGN-9: passed on in one project alone; somebody leaves by themselves: its Owner is told, a Viewer only sees that it has nobody', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'admin' }, { email: CORA, orgRole: 'viewer' }])
  const work = await annsWork(team)
  await addProjectMember(team, work.billing.id, CORA, 'viewer')
  const owner = team.owner.page
  const [ann, cora] = [team.people[ANN]!.page, team.people[CORA]!.page]

  // in Billing's settings, one item stays with Ann: the others are Ben's, and Shipping is not touched
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, 'BIL')}/settings/members`, owner.locator('[data-members-settings]'))
  await owner.getByRole('button', { name: en('specs.handover.passOnOf', { name: 'Eddie Editor' }) }).click()
  const passOn = dialog(owner, 'pass-on')
  await expect(passOn).toContainText(en('specs.handover.onlyProject', { project: 'Billing' }))
  await expect.poll(() => counts(passOn)).toEqual({ spec: 1, work_item: 3, automation: 1 })
  await passOn.getByLabel(en('specs.handover.everything')).selectOption('later')
  await expect(passOn.locator('[data-pass-on-submit]')).toBeDisabled()
  await group(passOn, 'work_item').locator('[data-handover-to]').selectOption('person')
  await choosePerson(group(passOn, 'work_item'), en('specs.handover.newPersonFor', { what: en('specs.handover.kinds.workItem_other', { count: 3 }) }), 'adam', 'Adam Admin')
  await passOn.getByRole('button', { name: en('specs.handover.submit_other', { count: 3 }) }).dblclick()
  await expect(dialog(owner, 'pass-on-result')).toContainText(en('specs.handover.result.passed_other', { count: 3 }))
  await owner.keyboard.press('Escape')
  await expect(owner.getByRole('dialog')).toHaveCount(0)
  expect(await assigneeOf(team, work.items[1]!)).toBe(userIdOf(team, BEN))
  expect(await assigneeOf(team, work.shippingItem)).toBe(userIdOf(team, ANN))
  await expect(leftPanel(owner)).toHaveCount(0)

  // Ann leaves; the dialog says what happens to her work
  await openShown(ann, team, membersUrl(team), memberRow(ann, userIdOf(team, ANN)))
  await expect(ann.locator('[data-pass-on]')).toHaveCount(0)
  await ann.getByRole('button', { name: en('web.settings.members.leave') }).click()
  await expect(dialog(ann, 'leave')).toContainText(en('specs.handover.leaving'))
  await dialog(ann, 'leave').getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  // she is led to what is still hers, not back to the organisation that she left ("Page not found")
  await expect(ann).toHaveURL((url) => url.pathname.endsWith('/home') && !url.pathname.startsWith(`/o/${team.orgSlug}/`))

  // the Owner of both projects hears of it, once for each, and the notice leads to the project's home
  await expect.poll(async () => (await notices(team, owner, 'handover.left')).map((n) => n.payload?.projectKey).sort(), { timeout: 60_000 }).toEqual(['BIL', 'SHP'])
  await openShown(cora, team, specsPaths.project(team.orgSlug, 'BIL'), leftPanel(cora))
  await expect(leftPanel(cora)).toContainText(en('specs.handover.left.things_other', { count: 2, name: 'Eddie Editor' }))
  await expect(leftPanel(cora).getByRole('button')).toHaveCount(0)
  await cora.setViewportSize({ width: 320, height: 800 })
  await fits(cora)

  // on the Members page the organisation's owner sees all of it, and leaves the spec for later
  await openShown(owner, team, membersUrl(team), owner.locator('[data-left-behind-list]'))
  await expect(owner.locator('[data-left-behind]')).toHaveAttribute('data-left-count', '3')
  await owner.getByRole('button', { name: en('specs.handover.left.passOnOf', { name: 'Eddie Editor' }) }).click()
  const rest = dialog(owner, 'pass-on')
  await expect.poll(() => counts(rest)).toEqual({ spec: 1, work_item: 1, automation: 1 })
  await group(rest, 'spec').locator('[data-handover-to]').selectOption('later')
  await choosePerson(rest, en('specs.handover.newPerson'), 'olivia', 'Olivia Owner')
  await rest.locator('[data-pass-on-submit]').click()
  await dialog(owner, 'pass-on-result').getByRole('button', { name: en('web.settings.members.done') }).click()
  await expect(owner.locator('[data-left-behind]')).toHaveAttribute('data-left-count', '1')
  expect(await assigneeOf(team, work.shippingItem)).toBe(team.owner.userId)
})

test('SGN-9: somebody is taken off one project: its list first, what nobody took waits on its home page, no approval waits for them; back again; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANN, orgRole: 'editor' }, { email: BEN, orgRole: 'admin' }, { email: CORA, orgRole: 'viewer' }])
  const work = await annsWork(team)
  const annId = userIdOf(team, ANN)
  const [owner, ann, ben] = [team.owner.page, team.people[ANN]!.page, team.people[BEN]!.page]
  const spec = await createSpec(team, work.billing.id, { name: 'Refunds', type: 'feature' })
  const api = clientOf(team)
  await addProjectMember(team, work.billing.id, BEN, 'admin')
  await api.call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: spec.id }, body: { approverRoles: [], approvers: [annId] } })
  const members = specsPaths.settings(team.orgSlug, 'BIL', 'members')
  const row = owner.locator(`[data-settings-table="project-members"] tr[data-row-key="${annId}"]`)
  const remove = dialog(owner, 'remove-project-member')

  await openShown(owner, team, members, row)
  await row.getByRole('button', { name: en('specs.members.removeOf', { name: 'Eddie Editor' }) }).click()
  await expect(remove).toContainText(en('specs.members.removeTitleEmail', { name: 'Eddie Editor', email: ANN }))
  await expect(remove).toContainText(en('specs.members.removeDescription'))
  await expect(remove).toContainText(en('specs.handover.onlyProject', { project: 'Billing' }))
  await expect.poll(() => counts(remove)).toEqual({ spec: 1, approval_step: 1, work_item: 3, automation: 1 })
  await expect(remove).not.toContainText(CHAT)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 320, height: 800 })
  await fits(owner)
  await owner.setViewportSize({ width: 1280, height: 800 })
  // the items go to Ben, the rest is for the project's Owners to decide
  await group(remove, 'work_item').locator('[data-handover-to]').selectOption('person')
  await choosePerson(group(remove, 'work_item'), en('specs.handover.newPersonFor', { what: en('specs.handover.kinds.workItem_other', { count: 3 }) }), 'adam', 'Adam Admin')
  await remove.locator('[data-pass-on-submit]').dblclick()
  await expect(owner.getByRole('dialog')).toHaveCount(0)
  await expect(owner.locator('[data-members-settings]')).toContainText(en('specs.members.removed', { name: 'Eddie Editor' }))
  await expect(row).toHaveCount(0)
  await expect(leftPanel(owner)).toContainText(en('specs.handover.left.things_other', { count: 3, name: 'Eddie Editor' }))
  expect(await assigneeOf(team, work.items[0]!)).toBe(userIdOf(team, BEN))
  // the other project is as it was, and Ann still works in it
  expect(await assigneeOf(team, work.shippingItem)).toBe(annId)
  team.people[ANN]!.consoleGuard.allow(/status of 404/)
  await openShown(ann, team, specsPaths.project(team.orgSlug, 'BIL'), ann.getByRole('heading', { name: 'Page not found' }))
  await openShown(ann, team, `/o/${team.orgSlug}/specs`, ann.getByRole('link', { name: 'Shipping' }).first())
  await expect(ann.getByRole('link', { name: 'Billing' })).toHaveCount(0)

  // Ben, an Admin of the project, hears of it; the history says whom the Owner removed
  await expect.poll(async () => (await notices(team, ben, 'handover.left')).map((n) => [n.payload?.projectKey, n.payload?.count]), { timeout: 60_000 }).toEqual([['BIL', 3]])
  await openShown(owner, team, specsPaths.project(team.orgSlug, 'BIL'), leftPanel(owner))
  await expect(owner.getByText('removed Eddie Editor').first()).toBeVisible()
  // the spec that only Ann could approve says that nobody can
  await openShown(owner, team, specsPaths.spec(team.orgSlug, 'BIL', spec.slug), owner.getByText(en('specs.frame.alert.short.title')).first())
  await expect(owner.getByText('Approvals it needs: 1. People who can approve it: 0.').first()).toBeVisible()

  // on the project again: nothing of the spec's rules is Ann's until somebody says so, and what waits can go back to her
  await openShown(owner, team, members, leftPanel(owner))
  await addProjectMember(team, work.billing.id, ANN, 'editor')
  await leftPanel(owner).getByRole('button').click()
  const rest = dialog(owner, 'pass-on')
  await expect.poll(() => counts(rest)).toEqual({ spec: 1, approval_step: 1 })
  await choosePerson(rest, en('specs.handover.newPerson'), 'eddie', 'Eddie Editor')
  await rest.locator('[data-pass-on-submit]').click()
  await expect(dialog(owner, 'pass-on-result')).toContainText(en('specs.handover.result.passed_other', { count: 2 }))
  await dialog(owner, 'pass-on-result').getByRole('button', { name: en('web.settings.members.done') }).click()
  await expect(leftPanel(owner)).toHaveCount(0)
  expect((await api.call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })).policy.approvers).toEqual([annId])

  // the list cannot be read: taking the access away does not wait for it
  await openShown(owner, team, members, row)
  team.owner.consoleGuard.allow(/status of 503/)
  await owner.route(`**/handover/${annId}*`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
  await row.getByRole('button', { name: en('specs.members.removeOf', { name: 'Eddie Editor' }) }).click()
  await expect(remove.locator('[data-handover-failed]')).toContainText(en('specs.handover.removeAnyway'))
  await remove.locator('[data-pass-on-submit]').click()
  await expect(row).toHaveCount(0)
  await expect(leftPanel(owner)).toContainText('Eddie Editor')
})

test('SGN-9: somebody deletes their account: the dialog says what then waits, everything waits at once, its Admin is told, and nobody can choose them; axe', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  // an account of this test's own: it is deleted
  const kimEmail = `sgn9-kim-${crypto.randomUUID().slice(0, 8)}@example.test`
  const team = await specsTeam(browser, [{ email: kimEmail, orgRole: 'editor' }, { email: BEN, orgRole: 'admin' }])
  const kim = team.people[kimEmail]!
  await clientOf(team, kim).call('me.update', { body: { displayName: 'Kim Example' } })
  const work = await annsWork(team, kimEmail)
  const [owner, ben] = [team.owner.page, team.people[BEN]!.page]
  await addProjectMember(team, work.billing.id, BEN, 'admin')
  const spec = await createSpec(team, work.billing.id, { name: 'Refunds', type: 'feature' })
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: spec.id }, body: { approverRoles: [], approvers: [kim.userId] } })
  const gone = en('web.settings.members.accountDeleted', { days: 7 })

  // the bell's last requests can meet the ended session
  kim.consoleGuard.allow(/status of 401/)
  const open = kim.page.getByRole('button', { name: en('web.privacy.delete.action') })
  await openShown(kim.page, team, '/account/privacy', open)
  await open.click()
  const sure = dialog(kim.page, 'delete-account')
  await expect(sure.locator('[data-delete-account-leaving]')).toHaveText(en('web.privacy.delete.leaving'))
  await expectNoSeriousViolations(kim.page)
  await kim.page.setViewportSize({ width: 320, height: 800 })
  await fits(kim.page)
  await sure.getByRole('textbox').fill(kimEmail)
  await sure.getByRole('button', { name: en('web.privacy.delete.action') }).click()
  await expect(kim.page).toHaveURL(/\/sign-in/)

  // still a member, for the days in which support can bring the account back; what they looked after waits already
  await openShown(owner, team, membersUrl(team), memberRow(owner, kim.userId))
  await expect(memberRow(owner, kim.userId)).toContainText(gone)
  await expect(memberRow(owner, kim.userId).getByRole('combobox')).toHaveCount(0)
  await expect(owner.locator('[data-left-behind-list]')).toContainText(/7 things that were with Kim Example/)
  await expectNoSeriousViolations(owner)
  await openShown(owner, team, specsPaths.settings(team.orgSlug, 'BIL', 'members'), leftPanel(owner))
  const row = owner.locator(`[data-settings-table="project-members"] tr[data-row-key="${kim.userId}"]`)
  await expect(row).toContainText(gone)
  await expect(row.getByRole('combobox')).toHaveCount(0)
  await expect.poll(async () => (await notices(team, ben, 'handover.left')).map((n) => [n.payload?.projectKey, n.payload?.count]), { timeout: 60_000 }).toEqual([['BIL', 6]])

  // passed on to somebody who is here: Kim is not offered
  await leftPanel(owner).getByRole('button').click()
  const rest = dialog(owner, 'pass-on')
  await expect.poll(() => counts(rest)).toEqual({ spec: 1, approval_step: 1, work_item: 3, automation: 1 })
  await rest.getByLabel(en('specs.handover.newPerson'), { exact: true }).fill('kim')
  await expect(rest).toContainText(en('specs.members.noMatch'))
  await expect(rest.getByRole('option', { name: /Kim/ })).toHaveCount(0)
  await openShown(owner, team, specsPaths.spec(team.orgSlug, 'BIL', spec.slug), owner.getByText(en('specs.frame.alert.short.title')).first())
  await expect(owner.getByText('Approvals it needs: 1. People who can approve it: 0.').first()).toBeVisible()
  // in the other project too, on its home page
  await openShown(owner, team, specsPaths.project(team.orgSlug, 'SHP'), leftPanel(owner))
  await expect(leftPanel(owner)).toContainText(en('specs.handover.left.things_one', { count: 1, name: 'Kim Example' }))
})

test('SGN-9: a connection is somebody\'s only once they say yes; a no tells who asked', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: BEN, orgRole: 'admin' }])
  const owner = team.owner.page
  const ben = team.people[BEN]!.page
  await clientOf(team).call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'models', name: 'Company models', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.acme.test/v1', models: ['m1'], defaultModel: 'm1', apiKey: 'e2e-not-a-key', workspaceScope: 'all' },
  })
  const row = memberRow(owner, team.owner.userId)
  const ask = async () => {
    await openShown(owner, team, membersUrl(team), row)
    await row.locator('[data-pass-on]').click()
    const passOn = dialog(owner, 'pass-on')
    await choosePerson(passOn, en('specs.handover.newPerson'), 'adam', 'Adam Admin')
    await passOn.locator('[data-pass-on-submit]').click()
    await expect(dialog(owner, 'pass-on-result')).toContainText(en('specs.handover.result.asked_one', { count: 1 }))
    await dialog(owner, 'pass-on-result').getByRole('button', { name: en('web.settings.members.done') }).click()
  }
  const question = ben.locator('[data-handover-request]')

  await ask()
  await openShown(ben, team, membersUrl(team), question)
  await expect(question).toContainText('Company models')
  await expectNoSeriousViolations(ben)
  await question.getByRole('button', { name: en('specs.handover.requests.declineOf', { title: 'Company models' }) }).click()
  await expect(ben.getByText(en('specs.handover.requests.declined'))).toBeVisible()
  await expect(question).toHaveCount(0)
  await expect.poll(async () => (await notices(team, owner, 'handover.passed_on')).map((n) => n.payload?.kind)).toEqual(['declined'])

  await ask()
  await openShown(ben, team, membersUrl(team), question)
  await question.getByRole('button', { name: en('specs.handover.requests.acceptOf', { title: 'Company models' }) }).click()
  await expect(ben.getByText(en('specs.handover.requests.accepted', { title: 'Company models' }))).toBeVisible()
  await memberRow(ben, userIdOf(team, BEN)).locator('[data-pass-on]').click()
  await expect(group(dialog(ben, 'pass-on'), 'connection')).toHaveAttribute('data-handover-count', '1')
})
