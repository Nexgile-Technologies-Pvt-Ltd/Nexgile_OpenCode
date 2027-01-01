/**
 * Somebody decides in a dialog while somebody else changes what it is about (#2503). The page behind the dialog reads itself again, and the
 * decision must not become one about words that the person never saw:
 *
 * - Approve a document: the text changes and the bar reads the approvals again while the note is written. The first press stores nothing and
 *   says why, the note stays, and the second press approves the text that is there now. The same with a signature, before anybody is sent to
 *   the sign-in.
 * - A guest: the same, after the window had lost the focus and got it back.
 * - Decide a change request, as a member and as a guest: taken back, changed and sent again meanwhile, it is not decided by the first press, and
 *   the dialog shows what is different.
 * - What did not change needs one press as before, also when somebody else approved, commented or decided meanwhile.
 * - Send a change request, and replace an API contract with a file: what a colleague changed meanwhile neither goes out nor goes away unseen.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { DEFAULT_APPROVAL_POLICY, type ChangeRequestDetail, type SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { editorSpec, openDocument, seedDocument, writeFromOutside, type EditorSpec } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, guardOf, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { closeGuests, letIn, sharedPath, type Guest } from './support/specs-guests.ts'

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'What we agreed.', '', '## Requirements', '', '### Requirement 1', '', '#### Acceptance Criteria', '', '1. WHEN a buyer sends goods back THEN the system SHALL pay within five days', ''].join('\n')
const LATER = 'Somebody wrote this while the dialog was open.'

const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const approvalsOf = (team: SpecsTeam, target: Pick<EditorSpec, 'spec'>): Promise<SpecApprovals> => clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
const requirementsOf = async (team: SpecsTeam, target: Pick<EditorSpec, 'spec'>) => (await approvalsOf(team, target)).phases.find((p) => p.phase === 'requirements')!

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.use({ actionTimeout: 30_000 })
test.afterEach(closeGuests)

/** The Editor changes the text from outside the page, and it is stored. */
async function changeText(team: SpecsTeam, target: EditorSpec): Promise<void> {
  const before = (await requirementsOf(team, target)).revision!
  expect(await writeFromOutside(team, target, 'requirements', EDITOR, LATER)).toMatchObject({ changed: true })
  await expect.poll(async () => (await requirementsOf(team, target)).revision!, { timeout: 20_000 }).toBeGreaterThan(before)
}

async function agreed(team: SpecsTeam): Promise<EditorSpec> {
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'DEC')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

for (const isSigned of [false, true])
  test(`a text that somebody changes while the dialog is open is not approved by the first press${isSigned ? ', and nobody is sent to the sign-in for it' : ''}`, async ({ browser, specsTeam }) => {
    test.slow()
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    const target = await agreed(team)
    const { page } = team.owner
    guardOf(team, page)!.allow(/status of 409/)
    if (isSigned) await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: target.spec.id }, body: { approverRoles: ['owner'], signature: { meanings: ['Agreed'] } } })
    await openDocument(page, team, target, 'requirements')

    // the approvals are read once more as the dialog opens: what is there then is what the person has read
    const fresh = page.waitForResponse((r) => r.url().endsWith(`/specs/${target.spec.id}/approvals`) && r.request().method() === 'GET')
    await pressStep(page, 'requirements', 'approve')
    const dialog = dialogOf(page, 'approve-phase')
    await (await fresh).finished()
    await dialog.locator('textarea').fill('As we said on Monday.')
    if (isSigned) await dialog.locator('[data-sign-meaning="Agreed"]').check()

    await changeText(team, target)
    // a colleague asks for the review: the bar behind the dialog reads the approvals again, with the newer text
    const again = page.waitForResponse(async (r) => r.url().endsWith(`/specs/${target.spec.id}/approvals`) && r.request().method() === 'GET')
    await clientOf(team, team.people[EDITOR]).call('specs.phases.requestReview', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { userIds: [team.owner.userId] } })
    await (await again).finished()
    await expect(page.locator('[data-workflow-phase="requirements"]')).toHaveAttribute('data-state', 'inReview')

    await dialog.locator('[data-approve-confirm]').click()
    await expect(dialog.getByText(en('specs.approvals.errors.staleRevision'))).toBeVisible()
    await expect(dialog.locator('textarea')).toHaveValue('As we said on Monday.')
    expect((await requirementsOf(team, target)).approvals ?? []).toHaveLength(0)
    await expectNoSeriousViolations(page)

    await dialog.locator('[data-approve-confirm]').click()
    if (isSigned) return void (await expect(page).not.toHaveURL(new RegExp(`/${target.spec.slug}/`), { timeout: 30_000 }))
    await expect(dialog).toHaveCount(0)
    const phase = await requirementsOf(team, target)
    expect(phase.approvals).toHaveLength(1)
    expect(phase.approvals![0]).toMatchObject({ revision: phase.revision, note: 'As we said on Monday.' })
  })

/** As if the guest had looked something up in another tab. */
const backToTheTab = async (page: Page, dialog: Locator, url: RegExp) => {
  const again = page.waitForResponse((r) => url.test(r.url()) && r.request().method() === 'GET')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await (await again).finished()
  await holds(() => dialog.isVisible(), true, 300, 'the dialog stays while the page reads itself again')
}
/** A guest gives a name before the first decision. */
async function named(page: Page, next: Locator): Promise<void> {
  const name = dialogOf(page, 'guest-name')
  await expect(name.or(next)).toBeVisible()
  if (!(await name.isVisible())) return
  await name.locator('input[name="name"]').fill('Cora Customer')
  await name.locator('[data-guest-name-save]').click()
  await expect(next).toBeVisible()
}

test('a guest who looks something up while they approve does not approve what somebody changed meanwhile', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await agreed(team)
  const documentId = target.documents.requirements!
  const guest: Guest = await letIn(browser, team.owner.page, team.org, target.project.id, documentId)
  const { page } = guest
  guest.consoleGuard.allow(/status of 409/)
  await page.locator('[data-guest-approve]').click()
  const dialog = dialogOf(page, 'guest-approve')
  await named(page, dialog)
  await dialog.locator('textarea').fill('Fine for us.')

  await changeText(team, target)
  await backToTheTab(page, dialog, new RegExp(`/documents/${documentId}$`))
  await dialog.locator('[data-guest-approve-confirm]').click()
  await expect(dialog.getByText(en('specs.approvals.errors.staleRevision'))).toBeVisible()
  await expect(dialog.locator('textarea')).toHaveValue('Fine for us.')
  expect((await requirementsOf(team, target)).approvals ?? []).toHaveLength(0)
  await expectNoSeriousViolations(page)

  await dialog.locator('[data-guest-approve-confirm]').click()
  await expect(dialog).toHaveCount(0)
  const phase = await requirementsOf(team, target)
  expect(phase.approvals![0]).toMatchObject({ revision: phase.revision, note: 'Fine for us.' })
})

// ---- change requests ----

interface Shop {
  projectId: string
  documentId: string
  spec: EditorSpec['spec']
}
const KEY = 'CHM'
const requestPath = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/changes/CR-1`
const requestPage = (page: Page, state: string) => page.locator(`[data-change-request="CR-1"][data-change-request-state="${state}"]`)
const requestAt = (team: SpecsTeam, { projectId }: Shop) => ({ params: { orgId: team.orgId, projectId, number: 1 } })
const requestOf = (team: SpecsTeam, shop: Shop): Promise<ChangeRequestDetail> => clientOf(team).call('specs.changeRequests.get', requestAt(team, shop))

async function asked(team: SpecsTeam): Promise<Shop> {
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  for (const [email, role] of [[ADMIN, 'admin'], [EDITOR, 'editor']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const spec = await createSpec(team, project.id, { name: 'Refunds', type: 'feature' })
  const documentId = (await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: spec.id } })).documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, documentId, REQUIREMENTS)
  await clientOf(team, team.people[EDITOR]).call(
    'specs.changeRequests.create',
    { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Refunds in two days', askedBy: 'The customer', why: 'Their law changed.', what: 'Pay back within two days.', places: [{ documentId, anchor: '1.1', change: 'changed' }], effortDays: 4, cost: { amount: 3600, currency: 'EUR' }, newDate: null, dateStays: true } },
    { idempotencyKey: randomUUID() },
  )
  return { projectId: project.id, documentId, spec }
}
const send = async (team: SpecsTeam, shop: Shop, outsideUserId: string | null = null) =>
  clientOf(team, team.people[EDITOR]).call('specs.changeRequests.send', { ...requestAt(team, shop), body: { version: (await requestOf(team, shop)).request.version, outsideUserId } })
/** The author takes it back, asks for ten times as much, and sends it again. */
async function askForMore(team: SpecsTeam, shop: Shop, outsideUserId: string | null = null): Promise<void> {
  const author = clientOf(team, team.people[EDITOR])
  const back = await author.call('specs.changeRequests.takeBack', { ...requestAt(team, shop), body: { version: (await requestOf(team, shop)).request.version } })
  await author.call('specs.changeRequests.update', { ...requestAt(team, shop), body: { version: back.request.version, cost: { amount: 36_000, currency: 'EUR' } } })
  await send(team, shop, outsideUserId)
}

test('a change request that comes back with other costs while somebody decides is not decided by the first press', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }])
  const shop = await asked(team)
  await send(team, shop)
  const { page } = team.owner
  guardOf(team, page)!.allow(/status of 409/)
  await openShown(page, team, requestPath(team), requestPage(page, 'in_review'))
  await page.locator('[data-change-action="decide"]').click()
  const dialog = dialogOf(page, 'decide-change-request')
  await dialog.locator('input[id$="-accepted"]').check()
  await dialog.locator('textarea').fill('That is a fair price.')

  await askForMore(team, shop)
  await expect(page.locator('[data-change-facts]')).toContainText('€36,000.00')
  await expect(dialog.locator('[data-changed-since]')).toContainText('€36,000.00')
  await expect(dialog.locator('[data-was]')).toHaveText(`${en('specs.meanwhile.was')} €3,600.00`)
  await dialog.locator('[data-change-decide-confirm]').click()
  await expect(dialog.getByText(en('specs.changes.errors.changed'))).toBeVisible()
  await expect(dialog.locator('textarea')).toHaveValue('That is a fair price.')
  expect((await requestOf(team, shop)).request.verdicts).toHaveLength(0)
  await expectNoSeriousViolations(page)

  await dialog.locator('[data-change-decide-confirm]').click()
  await expect(dialog).toHaveCount(0)
  expect((await requestOf(team, shop)).request).toMatchObject({ state: 'decided', cost: { amount: 36_000 }, verdicts: [{ reason: 'That is a fair price.' }] })
})

test('a guest who decides on a change request is asked again when it came back with other costs', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await asked(team)
  const guest = await letIn(browser, team.owner.page, team.org, shop.projectId, shop.documentId)
  const { page } = guest
  guest.consoleGuard.allow(/status of 409/)
  const guestId = ((await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } }).user.id
  const { request } = await send(team, shop, guestId)
  await page.goto(sharedPath(team.orgSlug, `changes/${request.id}`))
  await page.locator('[data-change-action="decide"]').click()
  const dialog = dialogOf(page, 'decide-change-request')
  await named(page, dialog)
  await dialog.locator('input[id$="-accepted"]').check()
  await dialog.locator('textarea').fill('We pay that.')

  await askForMore(team, shop, guestId)
  await backToTheTab(page, dialog, new RegExp(`/change-requests/${request.id}$`))
  await expect(dialog.locator('[data-changed-since]')).toContainText('€36,000.00')
  await expect(dialog.locator('[data-was]')).toHaveText(`${en('specs.meanwhile.was')} €3,600.00`)
  await dialog.locator('[data-change-decide-confirm]').click()
  await expect(dialog.getByText(en('specs.changes.errors.changed'))).toBeVisible()
  await expect(dialog.locator('textarea')).toHaveValue('We pay that.')
  expect((await requestOf(team, shop)).request.verdicts).toHaveLength(0)
  await expectNoSeriousViolations(page)

  await dialog.locator('[data-change-decide-confirm]').click()
  await expect(dialog).toHaveCount(0)
  expect((await requestOf(team, shop)).request).toMatchObject({ state: 'decided', verdicts: [{ reason: 'We pay that.' }] })
})

test('a draft that a colleague changes while its author chooses who decides does not go out unseen', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const shop = await asked(team)
  const editor = team.people[EDITOR]!.page
  guardOf(team, editor)!.allow(/status of 409/)
  await openShown(editor, team, requestPath(team), requestPage(editor, 'draft'))
  await editor.locator('[data-change-action="send"]').click()
  const dialog = dialogOf(editor, 'send-change-request')
  await expect(dialog).toBeVisible()
  const { request } = await requestOf(team, shop)
  await clientOf(team).call('specs.changeRequests.update', { ...requestAt(team, shop), body: { version: request.version, what: 'Pay back at once.' } })
  await expect(dialog.locator('[data-changed-since]')).toContainText('Pay back at once.')
  await expect(dialog.locator('[data-was]')).toHaveText(`${en('specs.meanwhile.was')} Pay back within two days.`)
  await dialog.locator('[data-change-send-confirm]').click()
  await expect(dialog.getByText(en('specs.changes.errors.changed'))).toBeVisible()
  expect((await requestOf(team, shop)).request.state).toBe('draft')
  await dialog.locator('[data-change-send-confirm]').click()
  await expect(requestPage(editor, 'in_review')).toBeVisible()
})

test('a text and a request that nobody changed need one press, also when somebody else decided about them meanwhile', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }])
  const shop = await asked(team)
  const { orgId } = team
  const owner = clientOf(team)
  const admin = clientOf(team, team.people[ADMIN])
  const two = { ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner' as const, 'admin' as const], required: 2 }
  const { page } = team.owner

  const { spec } = shop
  const now = () => requirementsOf(team, shop)
  await owner.call('specs.approvals.updatePolicy', { params: { orgId, specId: spec.id }, body: { approverRoles: ['owner', 'admin'], required: 2 } })
  await openDocument(page, team, { project: { key: KEY }, spec }, 'requirements')
  await pressStep(page, 'requirements', 'approve')
  const approve = dialogOf(page, 'approve-phase')
  await approve.locator('textarea').fill('Mine too.')
  const again = page.waitForResponse((r) => r.url().endsWith(`/specs/${spec.id}/approvals`) && r.request().method() === 'GET' && r.ok())
  await admin.call('specs.comments.createThread', { params: { orgId, documentId: shop.documentId }, body: { anchor: { type: 'document' }, body: 'Well said.' } }, { idempotencyKey: randomUUID() })
  await admin.call('specs.phases.approve', { params: { orgId, specId: spec.id, phase: 'requirements' }, body: { revision: (await now()).revision! } })
  await (await again).finished()
  await approve.locator('[data-approve-confirm]').click()
  await expect(approve).toHaveCount(0)
  expect((await now()).approvals!.map((a) => a.note)).toEqual(expect.arrayContaining(['Mine too.']))

  const template = await owner.call('specs.approvalTemplates.create', { params: { orgId }, body: { name: 'Two people', policy: two } }, { idempotencyKey: randomUUID() })
  await owner.call('specs.changeRequests.settings', { params: { orgId, projectId: shop.projectId }, body: { required: true, templateId: template.id } })
  await send(team, shop)
  await openShown(page, team, requestPath(team), requestPage(page, 'in_review'))
  await page.locator('[data-change-action="decide"]').click()
  const decide = dialogOf(page, 'decide-change-request')
  await decide.locator('input[id$="-accepted"]').check()
  await decide.locator('textarea').fill('Agreed, the law asks for it.')
  await admin.call('specs.changeRequests.decide', { ...requestAt(team, shop), body: { version: (await requestOf(team, shop)).request.version, decision: 'accepted', reason: 'Yes.' } })
  await expect(page.locator('[data-change-verdict="accepted"]')).toContainText('Yes.')
  await expect(decide.locator('[data-changed-since]')).toHaveCount(0)
  await decide.locator('[data-change-decide-confirm]').click()
  await expect(decide).toHaveCount(0)
  expect((await requestOf(team, shop)).request).toMatchObject({ state: 'decided', verdicts: expect.arrayContaining([expect.objectContaining({ reason: 'Agreed, the law asks for it.' })]) })
})

test('a contract that a colleague changes while the file is chosen is not replaced by the first press', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'DEC')
  const contractText = (title: string) => `openapi: 3.1.0\ninfo:\n  title: ${title}\n  version: 1.0.0\npaths: {}\n`
  const contract = await clientOf(team).call('specs.contracts.create', { params: { orgId: team.orgId, specId: target.spec.id }, body: { name: 'orders.openapi.yaml', text: contractText('Orders') } })
  const { page } = team.owner
  guardOf(team, page)!.allow(/status of 409/)
  await openShown(page, team, `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/contract/${contract.id}`, page.locator('[data-editor-ready="true"]'))
  await (await inDocumentMenu(page, '[data-contract-action="replace"]')).click()
  const dialog = dialogOf(page, 'replace-contract')
  await dialog.locator('[data-contract-file]').setInputFiles({ name: 'orders.openapi.yaml', mimeType: 'application/yaml', buffer: Buffer.from(contractText('Mine')) })

  const again = page.waitForResponse((r) => r.url().endsWith('/contracts') && r.request().method() === 'GET')
  await clientOf(team, team.people[EDITOR]).call('specs.contracts.replace', { params: { orgId: team.orgId, documentId: contract.id }, body: { text: contractText('Theirs'), revision: contract.revision } })
  await (await again).finished()
  await holds(() => dialog.isVisible(), true, 300, 'the dialog stays while the page reads the contracts again')
  await dialog.locator('[data-contract-submit]').click()
  await expect(dialog.getByText(en('specs.contracts.errors.stale'))).toBeVisible()
  await expect(page.locator('.ProseMirror').first()).toContainText('Theirs')
  await dialog.locator('[data-contract-submit]').click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.ProseMirror').first()).toContainText('Mine')
})
