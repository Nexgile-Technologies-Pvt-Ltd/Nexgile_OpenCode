/**
 * SCP-3: changes to a frozen version, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - The whole way: the Owner asks for requests, an Admin's reopen is stopped with a way to the form, the form's effect
 *   names both specs, the five work items and the clause of the contract, the Owner accepts, the Admin reopens for the
 *   request, and it is done once the phase is approved again. By keyboard where it is short, without a serious axe issue,
 *   and within 320 px.
 * - A suggestion on an approved document leads to the form with that suggestion in it; the refused request changes no
 *   document, cannot be changed any more, and a copy asks again.
 * - Somebody from outside decides: they read the cost and the documents they were given, of the others only how many
 *   there are, and give their name first. Another guest, and they after their access ended, find nothing.
 * - While the person who decides is away their deputy is told for whom the request waits, decides it, and both names stay.
 * - An urgent fix reopens a phase without a request and is listed beside the requests; a Viewer only reads; people of
 *   another organisation and the switch turned off find no page.
 *
 * The rights in full, the states and what may not change are tested in platform-api (`change-requests.integration.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import { ChangeRequestDetail, DEFAULT_APPROVAL_POLICY, type SpecPhase } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack, waitForMail } from '../support/notifications.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { closeGuests, letIn, sharedPath } from './support/specs-guests.ts'
import { expectOpenTab, projectTabs } from './support/project-tabs.ts'
import { addProjectMember, clientOf, createProject, createSpec, documentCalled, expect, guardOf, openInbox, openShown, openSpec, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'
import { switchOffSystem } from './support/switched-off.ts'
import { hasTool, pressTool } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const ADMIN = 'admin@acme.test'
const KEY = 'CHG'

const requirement = (n: number, title: string, ...criteria: string[]) => [`### Requirement ${n}: ${title}`, '', '**User Story:** As a buyer, I want this, so that I get my money.', '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`), ''].join('\n')
const requirements = (...parts: string[]) => ['# Requirements Document', '', '## Introduction', '', 'What we agreed.', '', '## Requirements', '', ...parts].join('\n')
const REFUND = 'WHEN a buyer sends goods back THEN the system SHALL pay within five days'
const CHECKOUT = 'WHEN a buyer pays by invoice THEN the system SHALL wait fourteen days'

const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const changes = (team: SpecsTeam, rest = '') => `${specsPaths.project(team.orgSlug, KEY)}/changes${rest}`
const requestPage = (page: Page, key: string, state?: string) => page.locator(`[data-change-request="${key}"]${state ? `[data-change-request-state="${state}"]` : ''}`)
const field = (page: Page, name: string) => page.locator(`[data-change-fields] [data-change-field="${name}"]`)
const step = (page: Page, phase: SpecPhase) => page.locator(`[data-workflow-phase="${phase}"]`)
const fits = async (page: Page) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll at 320 px' }).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are this test's own. */
const systemSql = (statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])

interface Part {
  id: string
  slug: string
  documentId: string
}
interface Shop {
  projectId: string
  refunds: Part
  checkout: Part
}

const approvalsOf = (team: SpecsTeam, spec: Part) => clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: spec.id } })
async function approve(team: SpecsTeam, spec: Part, phase: SpecPhase = 'requirements'): Promise<void> {
  const revision = (await approvalsOf(team, spec)).phases.find((p) => p.phase === phase)!.revision!
  await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: spec.id, phase }, body: { revision } })
}
const stateOf = async (team: SpecsTeam, spec: Part) => (await approvalsOf(team, spec)).phases[0]!.state

/** Two specs with approved requirements in a frozen version. */
async function shop(team: SpecsTeam, options: { required?: boolean } = {}): Promise<Shop> {
  const client = clientOf(team)
  const { orgId } = team
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  for (const [email, role] of [[ADMIN, 'admin'], [EDITOR, 'editor'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const at = { orgId, projectId: project.id }
  const part = async (name: string, ...criteria: string[]): Promise<Part> => {
    const { id, slug } = await createSpec(team, project.id, { name, type: 'feature' })
    const documentId = (await client.call('specs.specs.get', { params: { orgId, specId: id } })).documents.find((d) => d.kind === 'requirements')!.id
    await seedDocument(team, documentId, requirements(requirement(1, name, ...criteria)))
    const made = { id, slug, documentId }
    await approve(team, made)
    return made
  }
  const refunds = await part('Refunds', `${REFUND}.`, 'THE SYSTEM SHALL say when the money comes.')
  const checkout = await part('Checkout', `${CHECKOUT}.`)
  await client.call('specs.releases.create', { params: at, body: { name: 'Offer 1.0', kind: 'baseline', freeze: true } }, { idempotencyKey: randomUUID() })
  if (options.required ?? true) await client.call('specs.changeRequests.settings', { params: at, body: { required: true, templateId: null } })
  return { projectId: project.id, refunds, checkout }
}

/** What hangs on the two requirements: five work items and a clause of the contract. */
async function hangOn(team: SpecsTeam, { projectId, refunds, checkout }: Shop): Promise<void> {
  const client = clientOf(team)
  for (const [spec, title] of [[refunds, 'Pay the money back'], [refunds, 'Show the day'], [refunds, 'Nightly job'], [checkout, 'Remind the buyer'], [checkout, 'Print the date']] as const)
    await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId }, body: { title, specId: spec.id, requirementIds: ['1.1'] } })
  const [listId, demandId] = [randomUUID(), randomUUID()]
  await systemSql([
    `insert into demand_lists (id, org_id, project_id, name, kind) values ('${listId}', '${team.orgId}', '${projectId}', 'Main contract', 'contract')`,
    `insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, status, source)
     values ('${demandId}', '${team.orgId}', '${listId}', 1, 0, '7.2', '7.2', 'Refunds take five days.', encode(sha256(convert_to('${demandId}', 'UTF8')), 'hex'), 'must', '{Service}', 'listed', 'person')`,
    `insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, source, decided_at, created_at)
     values ('${randomUUID()}', '${team.orgId}', '${projectId}', '${demandId}', '${refunds.documentId}', '1.1', 'x', 'accepted', 'person', now(), now())`,
  ])
}

/** A draft with everything it needs, made through the API. */
async function draft(team: SpecsTeam, { projectId, refunds, checkout }: Shop, title: string): Promise<ChangeRequestDetail> {
  const place = (documentId: string) => ({ documentId, anchor: '1.1', change: 'changed' as const })
  return clientOf(team, team.people[EDITOR]).call(
    'specs.changeRequests.create',
    { params: { orgId: team.orgId, projectId }, body: { title, askedBy: 'The customer', why: 'Their law changed.', what: 'Pay back within two days.', places: [place(refunds.documentId), place(checkout.documentId)], effortDays: 4.5, cost: { amount: 3600, currency: 'EUR' }, dateStays: true } },
    { idempotencyKey: randomUUID() },
  )
}

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.use({ actionTimeout: 30_000 })
test.afterEach(closeGuests)

/** A day so many days from today: a request takes no new date that is over. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

test('the whole way: a reopen is stopped, the request says what it touches, it is accepted, the phase opens for it, and it is done once that is approved again', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  const owner = team.owner.page
  const admin = team.people[ADMIN]!.page
  const made = await shop(team, { required: false })
  await hangOn(team, made)

  // ---- the Owner asks for requests ----
  await openShown(owner, team, changes(team), owner.locator('[data-changes-empty="none"]'))
  await expectOpenTab(owner, 'changes')
  await expect(owner.locator('[data-change-required-on]')).toHaveCount(0)
  await pressTool(owner, '[data-change-settings-open]')
  const settings = dialogOf(owner, 'change-request-settings')
  await expect(settings.locator('[data-change-required]')).toBeFocused()
  await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="change-request-settings"]' })
  await owner.keyboard.press('Space')
  await settings.locator('[data-change-settings-save]').click()
  await expect(settings).toHaveCount(0)
  await expect(owner.locator('[data-change-required-on]')).toHaveText(en('specs.changes.requiredOn'))

  // ---- an Admin wants to reopen: stopped, with the way to the form ----
  await openSpec(admin, team, KEY, made.refunds.slug, 'requirements')
  await pressStep(admin, 'requirements', 'reopen')
  const reopen = dialogOf(admin, 'reopen-phase')
  await expect(reopen.locator('[data-reopen-required="none"]')).toContainText('Offer 1.0')
  await expect(reopen.locator('[data-reopen-confirm]')).toHaveCount(0)
  await expectNoSeriousViolations(admin, { include: '[data-settings-dialog="reopen-phase"]' })
  await reopen.locator('[data-reopen-new-request]').click()
  await expect(admin).toHaveURL(/\/changes\/new\?spec=[0-9a-f-]+&phase=requirements$/)

  // ---- the form: it starts with the document, a requirement of it takes that place, one of the other spec comes to it ----
  await expect(admin.locator('[data-change-places="1"]')).toBeVisible()
  await expect(admin.locator('[data-change-place=""]')).toContainText('Refunds')
  await admin.locator('[data-change-save]').click()
  await expect(field(admin, 'title')).toBeFocused()
  await expect(admin.getByText(en('specs.changes.form.titleMissing'))).toBeVisible()
  await expectNoSeriousViolations(admin, { include: '[data-change-new]' })
  await admin.keyboard.type('Refunds in two days 🚀')
  const search = admin.locator('[data-choices="place"] input')
  const found = (words: string) => admin.locator('[data-choices="place"] [data-choice^="place:"]').filter({ hasText: words })
  await search.fill('sends goods back')
  await found('sends goods back').click()
  await expect(admin.locator('[data-change-place="1.1"]')).toHaveCount(1)
  await expect(admin.locator('[data-change-place=""]')).toHaveCount(0)
  await search.fill('pays by invoice')
  await found('pays by invoice').click()
  await expect(admin.locator('[data-change-places="2"]')).toBeVisible()
  await admin.locator('[data-change-save]').dblclick()
  await expect(requestPage(admin, 'CR-1', 'draft')).toBeVisible()
  await expect(admin).toHaveURL(new RegExp(`${changes(team, '/CR-1')}$`))

  // ---- what it touches, and what is missing ----
  const effect = admin.locator('[data-change-effect]')
  await expect(effect.locator('[data-effect-counts]')).toHaveText('Touches 2 requirements, 2 specs, 5 work items, 1 contract clause')
  await expect(effect.locator('[data-effect-spec="refunds"]')).toContainText(documentCalled('requirements'))
  await expect(effect.locator('[data-effect-spec="checkout"]')).toHaveCount(1)
  await expect(effect.locator('[data-effect-item]')).toHaveCount(5)
  await expect(effect.locator('[data-effect-demand="contract"]')).toContainText('Main contract 7.2')
  await expect(admin.locator('[data-change-missing]')).toHaveAttribute('data-change-missing', 'askedBy why what effort date')
  await admin.locator('[data-change-action="send"]').click()
  await expect(field(admin, 'askedBy')).toBeFocused()
  await field(admin, 'askedBy').fill('The customer')
  await field(admin, 'why').fill('Their law changed.\nFrom March on.')
  await field(admin, 'what').fill('Pay back within two days.')
  await field(admin, 'effortDays').fill('4,5')
  await field(admin, 'cost').fill('3600')
  await admin.locator('[data-change-action="send"]').click()
  await expect(field(admin, 'currency')).toBeFocused()
  await field(admin, 'currency').fill('eur')
  await field(admin, 'date').check()
  await expectNoSeriousViolations(admin, { include: '[data-change-draft]' })
  await fits(admin)

  // ---- sent: it saves first, says who decides, and is read from then on ----
  await admin.locator('[data-change-action="send"]').click()
  const send = dialogOf(admin, 'send-change-request')
  await expect(send.locator('[data-change-deciders]')).toContainText('Olivia Owner')
  await expectNoSeriousViolations(admin, { include: '[data-settings-dialog="send-change-request"]' })
  await send.locator('[data-change-send-confirm]').dblclick()
  await expect(requestPage(admin, 'CR-1', 'in_review')).toBeVisible()
  await expect(admin.locator('[data-change-draft]')).toHaveCount(0)
  await expect(admin.locator('[data-change-facts]')).toContainText('€3,600.00')
  await expect(admin.locator('h1[data-names-page]')).toBeFocused()
  // while it waits the dialog leads to it, so that nobody writes a second one
  await openSpec(admin, team, KEY, made.refunds.slug, 'requirements')
  await pressStep(admin, 'requirements', 'reopen')
  await expect(reopen.locator('[data-reopen-confirm]')).toHaveCount(0)
  await reopen.locator('[data-reopen-waiting="1"]').getByRole('link', { name: /^CR-1/ }).click()
  await expect(requestPage(admin, 'CR-1', 'in_review')).toBeVisible()

  // ---- the Owner is told, and accepts with a reason ----
  await openShown(owner, team, changes(team, '?state=in_review'), owner.locator('[data-change-row="CR-1"]'))
  await expect(owner.locator('[data-change-row="CR-1"] [data-change-my-turn]')).toBeVisible()
  await expectNoSeriousViolations(owner, { include: '[data-change-requests]' })
  await owner.locator('[data-change-row="CR-1"] [data-change-link]').click()
  await owner.locator('[data-change-action="decide"]').click()
  const decide = dialogOf(owner, 'decide-change-request')
  await decide.locator('[data-change-decide-confirm]').click()
  await expect(decide.locator('[data-change-decision="accepted"]')).toBeFocused()
  await owner.keyboard.press('Space')
  await decide.locator('[data-change-decide-confirm]').click()
  await expect(decide.locator('[data-change-reason-input]')).toBeFocused()
  await owner.keyboard.type('Agreed, the law asks for it.')
  await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="decide-change-request"]' })
  await decide.locator('[data-change-decide-confirm]').dblclick()
  await expect(requestPage(owner, 'CR-1', 'accepted')).toBeVisible()
  await expect(owner.locator('[data-change-verdict="accepted"]')).toContainText('Agreed, the law asks for it.')
  await expect(owner.locator('[data-change-to-reopen]')).toHaveCount(2)
  // the Admin's open page follows
  await expect(requestPage(admin, 'CR-1', 'accepted')).toBeVisible({ timeout: 15_000 })
  await expectNoSeriousViolations(admin, { include: '[data-change-request]' })
  await fits(admin)

  // ---- the phase opens for the request, without another reason ----
  await openSpec(admin, team, KEY, made.refunds.slug, 'requirements')
  await pressStep(admin, 'requirements', 'reopen')
  await expect(reopen.locator('[data-reopen-for]')).toBeFocused()
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(reopen.getByText(en('specs.changes.reopen.chooseMissing'))).toBeVisible()
  await reopen.locator('[data-reopen-for]').selectOption('request:1')
  await reopen.locator('[data-reopen-confirm]').dblclick()
  await expect(reopen).toHaveCount(0)
  await expect(step(admin, 'requirements')).toHaveAttribute('data-state', 'current', { timeout: 15_000 })
  await openPanel(admin, 'approvals')
  await expect(admin.locator('[data-history-for="CR-1"]')).toContainText('Refunds in two days')
  expect((await approvalsOf(team, made.refunds)).history.reopens).toHaveLength(1)

  // ---- done once both specs were opened for it and are approved again ----
  await clientOf(team).call('specs.phases.reopen', { params: { orgId: team.orgId, specId: made.checkout.id, phase: 'requirements' }, body: { changeRequest: 1 } })
  await expect(owner.locator('[data-change-reopened]')).toHaveCount(2, { timeout: 15_000 })
  await approve(team, made.checkout)
  await approve(team, made.refunds)
  await expect(requestPage(owner, 'CR-1', 'done')).toBeVisible({ timeout: 15_000 })
  await expect(owner.locator('[data-change-done]')).toBeVisible()
  await expect(owner.locator('[data-change-reopened][data-again="true"]')).toHaveCount(2)
})

test('a suggestion on an approved document leads to the form with it; the refused request changes no document and cannot be changed; a copy asks again', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const owner = team.owner.page
  const made = await shop(team)
  const { orgId } = team
  const suggestion = await clientOf(team, team.people[EDITOR]).call('specs.suggestions.create', { params: { orgId, documentId: made.refunds.documentId }, body: { kind: 'replace', anchor: { quote: { exact: 'five days' } }, text: 'two days' } })
  const before = await storedMarkdown(team, made.refunds.documentId)

  await openSpec(owner, team, KEY, made.refunds.slug, 'requirements')
  await openPanel(owner, 'suggestions')
  await owner.locator('[data-suggestion-accept]').first().click()
  guardOf(team, owner)!.allow(/status of 409/)
  await owner.locator('[data-suggestions-reopen="accept"] [data-suggestions-reopen-yes]').click()
  await expect(owner.locator('[data-suggestions-error]')).toContainText(en('specs.changes.errors.suggestionRequired'))
  await expect(owner.locator('[data-suggestions-retry]')).toHaveCount(0)
  await expectNoSeriousViolations(owner)
  await owner.locator('[data-suggestion-new-request]').click()

  await expect(owner.locator(`[data-change-suggestion="${suggestion.id}"]`)).toContainText('two days')
  await field(owner, 'title').fill('Refunds in two days')
  await field(owner, 'askedBy').fill('The customer')
  await field(owner, 'why').fill('Their law changed.')
  await field(owner, 'effortDays').fill('1')
  await owner.locator('[data-change-date="new"]').check()
  await owner.locator('[data-change-new-date]').fill(day(60))
  await owner.locator('[data-change-save]').click()
  await expect(requestPage(owner, 'CR-1', 'draft')).toBeVisible()
  // a suggestion says what changes: nothing is missing
  await expect(owner.locator('[data-change-missing]')).toHaveCount(0)
  await owner.locator('[data-change-action="send"]').click()
  await dialogOf(owner, 'send-change-request').locator('[data-change-send-confirm]').click()
  await owner.locator('[data-change-action="decide"]').click()
  const decide = dialogOf(owner, 'decide-change-request')
  await decide.locator('[data-change-decision="refused"]').check()
  await decide.locator('[data-change-reason-input]').fill('Too dear this year.')
  await decide.locator('[data-change-decide-confirm]').click()
  await expect(requestPage(owner, 'CR-1', 'refused')).toBeVisible()
  await expect(owner.locator('[data-change-made]')).toHaveCount(0)

  // nothing moved: the text, the approval and the suggestion
  expect(await storedMarkdown(team, made.refunds.documentId)).toBe(before)
  expect(await stateOf(team, made.refunds)).toBe('approved')
  expect((await clientOf(team).call('specs.suggestions.get', { params: { orgId, suggestionId: suggestion.id } })).status).toBe('pending')
  const at = { orgId, projectId: made.projectId, number: 1 }
  await expect(clientOf(team).call('specs.changeRequests.update', { params: at, body: { title: 'Another', version: 3 } })).rejects.toMatchObject({ status: 409 })
  // a refused request opens nothing
  await expect(clientOf(team).call('specs.phases.reopen', { params: { orgId, specId: made.refunds.id, phase: 'requirements' }, body: { changeRequest: 1 } })).rejects.toMatchObject({ status: 409 })

  // a copy asks again; the reload keeps it
  // the menu closes with the press, so a second one makes no second copy
  await pressTool(owner, '[data-change-action="copy"]')
  await expect(requestPage(owner, 'CR-2', 'draft')).toBeVisible()
  await expect(field(owner, 'why')).toHaveValue('Their law changed.')
  await expect(owner.locator('[data-change-request="CR-2"]')).toContainText('CR-1')
  expect((await clientOf(team).call('specs.changeRequests.list', { params: { orgId, projectId: made.projectId }, query: {} })).items).toHaveLength(2)

  // two people at once: the second hears that somebody changed it, and keeps their words
  await clientOf(team, team.people[EDITOR]).call('specs.changeRequests.update', { params: { ...at, number: 2 }, body: { askedBy: 'Finance', version: 1 } })
  await expect(field(owner, 'askedBy')).toHaveValue('Finance', { timeout: 15_000 })

  // deleting the draft goes back to the list
  await owner.locator('[data-change-action="delete"]').click()
  await dialogOf(owner, 'delete-change-request').locator('button[type="submit"]').click()
  await expect(owner.locator('[data-changes-list="1"]')).toBeVisible()
})

test('somebody from outside decides: the cost, their documents by name and the others as a number; not another guest, and nothing once their access ends', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const made = await shop(team)
  const editor = team.people[EDITOR]!.page
  const guest = await letIn(browser, team.owner.page, team.org, made.projectId, made.refunds.documentId)
  // as somebody who signed up with an email address: without a name
  const guestId = ((await (await guest.page.request.get('/api/v1/me')).json()) as { user: { id: string } }).user.id
  await systemSql([`update users set display_name = null where id = '${guestId}'`])
  const other = await letIn(browser, team.owner.page, team.org, made.projectId, made.checkout.documentId)
  const { request } = await draft(team, made, 'Refunds in two days')

  await openShown(editor, team, changes(team, '/CR-1'), requestPage(editor, 'CR-1', 'draft'))
  await editor.locator('[data-change-action="send"]').click()
  const send = dialogOf(editor, 'send-change-request')
  await send.locator('[data-change-who="outside"]').check()
  await send.locator('[data-change-send-confirm]').click()
  await expect(send.getByText(en('specs.changes.send.choosePerson'))).toBeVisible()
  await expect(send.locator('[data-change-outside] option')).toHaveCount(3)
  await send.locator('[data-change-outside]').selectOption(guestId)
  await send.locator('[data-change-send-confirm]').click()
  await expect(requestPage(editor, 'CR-1', 'in_review')).toBeVisible()
  await expect(editor.locator('[data-change-waits]')).toContainText('client.test')

  // ---- told by an email that leads to their own page and names nothing ----
  const mail = await waitForMail(guest.email, /decision|decide|change/i)
  expect(`${mail.Subject}\n${mail.Text}`).not.toContain('Refunds')
  expect(mail.Text).toContain(`/shared/${team.orgSlug}/changes/${request.id}`)
  await guest.page.goto(sharedPath(team.orgSlug))
  await expect(guest.page.locator('[data-guest-list="guest-changes"]')).toContainText('Refunds in two days')
  await expectNoSeriousViolations(guest.page)
  await guest.page.locator('[data-guest-change-link]').click()
  const page = guest.page.locator('[data-guest-change]')
  await expect(page).toContainText('€3,600.00')
  await expect(page.locator('[data-effect-document]')).toHaveCount(1)
  await expect(page.locator('[data-effect-hidden="1"]')).toBeVisible()
  await expect(page).not.toContainText('Checkout')
  await expect(page.locator('[data-effect-document] a')).toHaveAttribute('href', sharedPath(team.orgSlug, made.refunds.documentId))
  await expectNoSeriousViolations(guest.page)
  await fits(guest.page)

  // ---- while the system of the project is switched off it is read as before, and nobody decides ----
  const open = await switchOffSystem(team.orgId, made.projectId)
  await guest.page.reload()
  await expect(page.locator('[data-change-rests]')).toHaveText(en('specs.changes.rests'))
  await expect(page).toContainText('€3,600.00')
  await expect(page.locator('[data-change-action="decide"]')).toHaveCount(0)
  await expectNoSeriousViolations(guest.page)
  await guest.page.goto(sharedPath(team.orgSlug))
  await expect(guest.page.locator('[data-guest-list="guest-changes-resting"]')).toContainText('Refunds in two days')
  await expect(guest.page.locator('[data-guest-list="guest-changes"]')).toHaveCount(0)
  await open()
  await guest.page.locator('[data-guest-change-link]').click()

  // ---- their name first, then the decision ----
  await page.locator('[data-change-action="decide"]').click()
  const name = dialogOf(guest.page, 'guest-name')
  await name.locator('input').fill('Cora Customer')
  await guest.page.keyboard.press('Enter')
  const decide = dialogOf(guest.page, 'decide-change-request')
  await decide.locator('[data-change-decision="accepted"]').check()
  await decide.locator('[data-change-reason-input]').fill('Please go on.')
  await decide.locator('[data-change-decide-confirm]').dblclick()
  await expect(page.locator('[data-change-verdict="accepted"]')).toContainText('Please go on.')
  await expect(page.locator('[data-change-action="decide"]')).toHaveCount(0)
  expect(guest.refused).toEqual([])
  await expect(requestPage(editor, 'CR-1', 'accepted')).toBeVisible({ timeout: 15_000 })
  await expect(editor.locator('[data-change-verdict="accepted"]')).toContainText(en('specs.guests.nameWithMark', { name: 'Cora Customer', domain: 'client.test' }))

  // ---- nothing for another guest, nor for this one after their access ended ----
  other.consoleGuard.allow(/status of 404/)
  await other.page.goto(sharedPath(team.orgSlug))
  await expect(other.page.locator('[data-guest-row]')).toHaveCount(1)
  await expect(other.page.locator('[data-guest-change-row]')).toHaveCount(0)
  await other.page.goto(`${sharedPath(team.orgSlug)}/changes/${request.id}`)
  await expect(other.page.locator('[data-guest-gone]')).toBeVisible()
  const { items } = await clientOf(team).call('guests.list', { params: { orgId: team.orgId }, query: {} })
  await clientOf(team).call('guests.end', { params: { orgId: team.orgId }, body: { guestIds: items.filter((g) => g.email === guest.email).map((g) => g.id) } })
  guest.consoleGuard.allow(/status of 404/)
  await guest.page.reload()
  await expect(guest.page.locator('[data-guest-gone], [data-guest-nothing]')).toBeVisible()
  await expect(guest.page.locator('body')).not.toContainText('€3,600.00')
})

test('a deputy decides while the person who decides is away: they read for whom, and the request names both', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: ADMIN, orgRole: 'editor' }])
  const [eddie, adam] = [team.people[EDITOR]!.page, team.people[ADMIN]!.page]
  const made = await shop(team)
  const { orgId } = team
  const at = { orgId, projectId: made.projectId }
  const template = await clientOf(team).call(
    'specs.approvalTemplates.create',
    { params: { orgId }, body: { name: 'Sponsor', policy: { ...DEFAULT_APPROVAL_POLICY, approverRoles: [], approvers: [userIdOf(team, ADMIN)] } } },
    { idempotencyKey: randomUUID() },
  )
  await clientOf(team).call('specs.changeRequests.settings', { params: at, body: { required: true, templateId: template.id } })
  await clientOf(team, team.people[ADMIN]).call('specs.deputies.set', { params: { orgId }, body: { deputyUserId: userIdOf(team, EDITOR), from: day(0), until: day(6), timeZone: 'UTC', projectIds: null } }, { idempotencyKey: randomUUID() })
  const { request } = await draft(team, made, 'Refunds in two days')
  await clientOf(team).call('specs.changeRequests.send', { params: { ...at, number: 1 }, body: { version: request.version } })

  // the notice says why it came, and the list whose turn it is
  const asked = eddie.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.specs.change_request.waiting.title') })
  await openInbox(eddie, team)
  await expect(asked.locator('[data-inbox-detail]')).toHaveText(en('web.notifications.inbox.standsInFor', { name: 'Adam Admin' }))
  await openShown(eddie, team, changes(team), eddie.locator('[data-change-my-turn]'))
  await eddie.locator('[data-changes-list] a').first().click()
  await expect(eddie.locator('[data-change-my-turn]')).toContainText('This request waits for Adam Admin. You stand in for them until')
  await expect(eddie.locator('[data-change-action="decide"]')).toHaveText('Decide for Adam Admin')
  await fits(eddie)
  await eddie.locator('[data-change-action="decide"]').press('Enter')
  const decide = dialogOf(eddie, 'decide-change-request')
  await expect(decide.locator('[data-change-decide-for]')).toContainText('The decision names both of you.')
  await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog]' })
  await decide.locator('[data-change-decision="accepted"]').check()
  await decide.locator('[data-change-reason-input]').fill('Adam agreed before he left.')

  // the person they stand in for sees it at once, and has nothing left to give
  await openShown(adam, team, changes(team, '/CR-1'), adam.locator('[data-change-action="decide"]'))
  await expect(adam.locator('[data-change-action="decide"]')).toHaveText(en('specs.changes.decide.open'))
  await decide.locator('[data-change-decide-confirm]').click()
  await expect(requestPage(eddie, 'CR-1', 'accepted')).toBeVisible()
  await expect(eddie.locator('[data-change-verdict="accepted"]')).toContainText('Eddie Editor for Adam Admin')
  await expect(requestPage(adam, 'CR-1', 'accepted')).toBeVisible({ timeout: 15_000 })
  await expect(adam.locator('[data-change-verdict="accepted"]')).toContainText('Eddie Editor for Adam Admin')
  await expect(adam.locator('[data-change-action="decide"]')).toHaveCount(0)
})

test('an urgent fix opens a phase without a request and is listed beside them; a Viewer reads; another organisation and the switch off find no page', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const owner = team.owner.page
  const viewer = team.people[VIEWER]!.page
  const made = await shop(team)
  const { orgId } = team
  const at = { orgId, projectId: made.projectId }
  await clientOf(team).call('specs.urgentFixes.create', { params: at, body: { text: 'Refunds were paid twice' } }, { idempotencyKey: randomUUID() })
  const { request } = await draft(team, made, 'Refunds in two days')
  await draft(team, made, 'A draft that waits')
  await clientOf(team, team.people[EDITOR]).call('specs.changeRequests.send', { params: { ...at, number: 1 }, body: { version: request.version } })
  await clientOf(team).call('specs.changeRequests.decide', { params: { ...at, number: 1 }, body: { decision: 'postponed', reason: 'After the summer.', version: request.version + 1 } })

  await openSpec(owner, team, KEY, made.refunds.slug, 'requirements')
  await pressStep(owner, 'requirements', 'reopen')
  const reopen = dialogOf(owner, 'reopen-phase')
  // a postponed request opens nothing; the fix does
  await expect(reopen.locator('[data-reopen-for] option')).toHaveCount(2)
  await reopen.locator('[data-reopen-for]').selectOption({ index: 1 })
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'current', { timeout: 15_000 })
  await openPanel(owner, 'approvals')
  await expect(owner.locator('[data-history-for="urgent-fix"]')).toContainText('Refunds were paid twice')

  // ---- the Viewer: the list, the quarter, the fix beside them, the file; no button that changes something ----
  await openShown(viewer, team, changes(team), viewer.locator('[data-changes-list="2"]'))
  expect(await hasTool(viewer, '[data-change-new-open], [data-change-settings-open]')).toBe(false)
  await expect(viewer.locator('[data-change-urgent-fix="open"]')).toContainText('Refunds were paid twice')
  await expect(viewer.locator('[data-change-quarters="1"]')).toContainText('4.5')
  await viewer.locator('[data-change-filter="draft"]').click()
  await expect(viewer.locator('[data-changes-list="1"]')).toContainText('A draft that waits')
  await expect(viewer).toHaveURL(/\?state=draft$/)
  // a state that no request has is no choice there; an old link to it says so
  await expect(viewer.locator('[data-change-filter]')).toHaveCount(3)
  await openShown(viewer, team, changes(team, '?state=done'), viewer.locator('[data-change-filter="done"][aria-pressed="true"]'))
  await expect(viewer.locator('[data-changes-empty="filter"]')).toBeVisible()
  const download = viewer.waitForEvent('download')
  await pressTool(viewer, '[data-change-export]')
  expect((await download).suggestedFilename()).toMatch(/\.csv$/)
  await expectNoSeriousViolations(viewer)
  await fits(viewer)
  await openShown(viewer, team, changes(team, '/CR-1'), requestPage(viewer, 'CR-1', 'postponed'))
  expect(await hasTool(viewer, '[data-change-action]')).toBe(false)
  await openShown(viewer, team, changes(team, '/CR-2'), requestPage(viewer, 'CR-2', 'draft'))
  await expect(viewer.locator('[data-change-action], [data-change-save]')).toHaveCount(0)
  await openShown(viewer, team, changes(team, '/new'), viewer.getByText(en('specs.project.errors.forbidden')))
  guardOf(team, viewer)!.allow(/status of 404/)
  await viewer.goto(changes(team, '/CR-9'))
  await expect(viewer.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()

  // ---- another organisation, and the switch ----
  await outsider(browser, team, made)
  await setFlag('specs.change_requests', '--deny-org', team.orgSlug)
  await expect
    .poll(async () => {
      await owner.goto(specsPaths.project(team.orgSlug, KEY))
      const tabs = (await projectTabs(owner)).map((tab) => tab.id)
      return ['releases', 'changes'].filter((id) => tabs.includes(id))
    }, { timeout: 45_000 })
    .toEqual(['releases'])
  // the setting stops nobody then: a reason is enough
  await openSpec(owner, team, KEY, made.checkout.slug, 'requirements')
  await pressStep(owner, 'requirements', 'reopen')
  await expect(reopen.locator('[data-reopen-for]')).toHaveCount(0)
  await reopen.locator('[data-reopen-reason]').fill('A typo')
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'current', { timeout: 15_000 })
})

async function outsider(browser: Browser, team: SpecsTeam, made: Shop): Promise<void> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await signInAs(page, 'owner@globex.test', '/unsubscribe')
  const answer = await page.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${made.projectId}/change-requests/1`)
  expect(answer.status()).toBe(404)
  await page.goto(changes(team))
  await expect(page.locator('[data-change-requests]')).toHaveCount(0)
  await context.close()
}

test('whoever saves a request that a colleague has just sent reads why nothing came of it, and keeps what they typed', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const editor = team.people[EDITOR]!.page
  const made = await shop(team)
  const { request } = await draft(team, made, 'Refunds in two days')
  await openShown(editor, team, changes(team, '/1'), requestPage(editor, 'CR-1', 'draft'))
  await field(editor, 'title').fill('Refunds in two days, and by card')
  guardOf(team, editor)!.allow(/status of 409/)
  // the owner sends the request while what the editor pressed is on its way: the form goes, and with it the line that says why
  await editor.route(/change-requests\/1$/, async (route) => {
    if (route.request().method() !== 'GET') await clientOf(team).call('specs.changeRequests.send', { params: { orgId: team.orgId, projectId: made.projectId, number: 1 }, body: { version: request.version } })
    await route.continue()
  })
  await editor.locator('[data-change-save]').click()
  await expect(editor.locator('[data-change-draft]')).toHaveCount(0)
  await expect(editor.locator('[data-sonner-toast]').filter({ hasText: en('specs.changes.errors.notDraft') })).toBeVisible()
  await expect(editor.locator('[data-kept-typing]')).toContainText('Refunds in two days, and by card')
  await expect(requestPage(editor, 'CR-1')).toContainText('Their law changed.')
})
