/**
 * SGN-11's signatures on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). Whoever signs is a person of
 * the test alone: a new sign-in ends the session of that browser, which other tests may be using.
 *
 * - An Owner asks for signatures in a spec's Approval settings. An Editor approves: they choose what the signature means,
 *   sign in again at the provider's page, and are back at the document, which shows what will be printed. A request that got
 *   lost can be sent again, and a double click signs once. The signature stands below the document and in the history, a check says that it fits, and the page's
 *   address has forgotten the request.
 * - Back from the provider without signing in, a request without a new sign-in, a cancelled one and somebody else's: each
 *   says so, and nothing is approved.
 * - A guest signs with their name and mail domain.
 * - The settings, the dialogs and the list fit 320 px, and none has a serious or critical axe issue.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { DEFAULT_APPROVAL_POLICY, type SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { atProvider, pressOnProvider } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { inDocumentMenu, pressStep } from './support/document-actions.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const REQUIREMENTS = ['# Requirements Document', '', '## Requirements', '', '### Requirement 1', '', '#### Acceptance Criteria', '', '1. WHEN a batch is released THEN the system SHALL keep its record', ''].join('\n')

const newPerson = (name: string) => `${name}-${randomBytes(4).toString('hex')}@acme.test`
const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const phase = (page: Page, kind: string) => page.locator(`[data-workflow-phase="${kind}"]`)
const approvalsOf = (team: SpecsTeam, specId: string): Promise<SpecApprovals> => clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId } })
const askForSignatures = (team: SpecsTeam, target: EditorSpec, meanings: string[], more: Record<string, unknown> = {}) =>
  clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: target.spec.id }, body: { approverRoles: ['owner', 'admin', 'editor'], ...more, signature: { meanings } } })

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

async function setUp(team: SpecsTeam, editors: string[]): Promise<EditorSpec> {
  const target = await editorSpec(team, Object.fromEntries(editors.map((email) => [email, 'editor' as const])), 'SGN')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** Signs in on the provider's page, which asks who it is. */
async function signInAtProvider(page: Page, email: string): Promise<void> {
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
}

/** The page and everything named by `parts` stay within 320 px (polled: the first read after a resize may be the old layout). */
async function fits320(page: Page, ...parts: Locator[]): Promise<void> {
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  for (const part of parts) {
    await expect.poll(() => part.evaluateAll((els) => Math.max(0, ...els.map((e) => e.getBoundingClientRect().right))), { message: `${String(part)} ends within the screen` }).toBeLessThanOrEqual(320.5)
    expect(await part.count(), `${String(part)} is there`).toBeGreaterThan(0)
  }
  await page.setViewportSize(size)
}

test('SGN-11: an Owner asks for signatures, and an Editor approves with one: the meaning, a new sign-in, what is printed, the signature and its check', async ({ browser, specsTeam }) => {
  test.slow()
  const kim = newPerson('kim')
  const team = await specsTeam(browser, [{ email: kim, orgRole: 'editor' }])
  const target = await setUp(team, [kim])
  const owner = team.owner.page

  await openDocument(owner, team, target, 'requirements')
  await expect(owner.locator('[data-signatures]')).toHaveCount(0)
  await (await inDocumentMenu(owner, '[data-approval-policy-open]')).click()
  const settings = dialogOf(owner, 'approval-policy')
  await settings.locator('[data-policy-role="editor"]').check()
  await settings.locator('[data-policy-sign]').focus()
  await owner.keyboard.press('Space')
  const meanings = settings.locator('[data-policy-meanings]')
  await expect(meanings).toHaveValue(['author', 'reviewer', 'approver', 'responsible'].map((k) => en(`specs.signatures.policy.${k}`)).join('\n'))
  // what cannot be saved says why
  await meanings.fill('Approver\napprover')
  await expect(settings.locator('[data-meanings-fault="twice"]')).toBeVisible()
  await expect(settings.locator('[data-approval-policy-save]')).toBeDisabled()
  const long = `Released for production in the plant ${'x'.repeat(43)}`
  await meanings.fill(`Approver\n\n  ${long}  `)
  await expectNoSeriousViolations(owner)
  await fits320(owner, settings, meanings)
  await settings.locator('[data-approval-policy-save]').click()
  await expect(settings).toHaveCount(0)
  expect((await approvalsOf(team, target.spec.id)).policy.signature).toEqual({ meanings: ['Approver', long] })

  // the Editor chooses what the signature means: nothing is chosen for them
  const page = team.people[kim]!.page
  await openDocument(page, team, target, 'requirements')
  await pressStep(page, 'requirements', 'approve')
  const approve = dialogOf(page, 'approve-phase')
  await expect(approve.locator('[data-sign-meaning]')).toHaveCount(2)
  const go = approve.locator('[data-approve-confirm]')
  await expect(go).toHaveText(en('specs.signatures.approve.action'))
  await go.click()
  await expect(approve.locator('[data-sign-meaning-missing]')).toBeVisible()
  await approve.locator('[data-sign-meaning="Approver"]').check()
  await approve.locator('[data-approve-note]').fill('Read with the plant.')
  await expectNoSeriousViolations(page)
  await fits320(page, approve, approve.locator('[data-sign-meanings]'))
  await go.click()
  await signInAtProvider(page, kim)

  // back at the document, with what will be printed
  const sign = dialogOf(page, 'sign-approval')
  await expect(sign.locator('[data-sign-state="ready"]')).toBeVisible({ timeout: 30_000 })
  await expect(sign.locator('[data-sign-fact="meaning"]')).toHaveText('Approver')
  await expect(sign.locator('[data-sign-fact="note"]')).toHaveText('Read with the plant.')
  const name = (await sign.locator('[data-sign-fact="name"]').textContent())!
  expect(name.trim()).not.toBe('')
  expect((await approvalsOf(team, target.spec.id)).phases[0]!.approvals, 'nothing is approved before Sign').toEqual([])
  await expectNoSeriousViolations(page)
  await fits320(page, sign)
  // a request that is lost on its way says so, and can be sent again without another sign-in
  await page.route('**/signing-requests/*/sign', (route) => route.abort(), { times: 1 })
  team.people[kim]!.consoleGuard.allow(/net::ERR_FAILED/)
  await sign.locator('[data-sign-confirm]').click()
  await expect(sign.getByRole('alert')).toBeVisible()
  await expect(sign.locator('[data-sign-start-again]')).toHaveCount(0)
  await sign.locator('[data-sign-confirm]').dblclick()
  await expect(sign).toHaveCount(0)
  await expect(phase(page, 'requirements')).toHaveAttribute('data-state', 'approved')
  expect(new URL(page.url()).searchParams.has('sign')).toBe(false)

  // the signature stands below the document, once, and a check says that it fits
  const signature = page.locator('[data-signature]')
  await expect(signature).toHaveCount(1)
  await expect(signature.locator('[data-signature-name]')).toHaveText(name)
  await expect(signature.locator('[data-signature-meaning]')).toHaveText('Approver')
  await expect(signature.locator('[data-signature-time]')).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} \(.+\)$/)
  await showTab(page, 'history')
  await signature.locator('[data-signature-check]').focus()
  await page.keyboard.press('Enter')
  await expect(signature.locator('[data-signature-fits="true"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await fits320(page, page.locator('[data-signatures]'), signature)

  // the Owner reads the same without a reload, and the history says it too
  await expect(owner.locator('[data-signature] [data-signature-name]')).toHaveText(name)
  await openPanel(owner, 'approvals')
  await expect(owner.locator('[data-history-signature]')).toContainText('Approver')
  // loading the page again asks for nothing
  await page.reload()
  await expect(signature).toHaveCount(1)
  await expect(sign).toHaveCount(0)

  // what was signed is never deleted for good: who archives the project reads that before, and in the list of the archived ones
  await owner.goto(specsPaths.settings(team.orgSlug, target.project.key, 'general'))
  const archive = owner.locator('[data-archive-project]')
  await expect(archive).toContainText(en('specs.project.archive.descriptionSigned'))
  await archive.getByRole('button', { name: en('specs.project.archive.button') }).click()
  const asked = owner.locator('[data-settings-dialog="archive-project"]')
  await expect(asked).toContainText('It stays stored, because documents were signed in it.')
  await expect(asked).not.toContainText('is deleted')
  // the Editor's page stands on the project, and asks for it once more
  team.people[kim]!.consoleGuard.allow(/status of 404/)
  await asked.getByRole('button', { name: en('specs.project.archive.button') }).click()
  const archived = owner.locator(`[data-archived-project="${target.project.key}"]`)
  await expect(archived).toContainText('Can be restored until ')
  await expect(archived).toContainText(en('specs.project.archived.staysStored'))
  await expectNoSeriousViolations(owner)
  await fits320(owner, archived)
})

test('SGN-11: without a new sign-in, after a cancel, and as somebody else, nothing is signed, and the page says why', async ({ browser, specsTeam }) => {
  test.slow()
  const [kim, ed] = [newPerson('kim'), newPerson('ed')]
  const team = await specsTeam(browser, [{ email: kim, orgRole: 'editor' }, { email: ed, orgRole: 'editor' }])
  const target = await setUp(team, [kim, ed])
  await askForSignatures(team, target, ['Approver'])
  const { page, consoleGuard } = team.people[kim]!
  await openDocument(page, team, target, 'requirements')
  const approve = dialogOf(page, 'approve-phase')
  const sign = dialogOf(page, 'sign-approval')
  const nothingApproved = async () => expect((await approvalsOf(team, target.spec.id)).phases[0]!.approvals).toEqual([])
  const start = async (): Promise<string> => {
    await pressStep(page, 'requirements', 'approve')
    // the only meaning is chosen
    await expect(approve.locator('[data-sign-meaning="Approver"]')).toBeChecked()
    // the page that comes back after the sign-in names the request (the answer itself is gone with the page that asked)
    const leaving = page.waitForRequest((r) => r.url().startsWith(`${stack.web}/api/v1/auth/sign-in?`))
    await approve.locator('[data-approve-confirm]').click()
    const back = new URL((await leaving).url()).searchParams.get('returnTo')!
    await atProvider(page)
    return new URL(back, stack.web).searchParams.get('sign')!
  }

  // the browser's Back button: the document again, and approving works again
  const first = await start()
  await page.goBack()
  await expect(editorContent(page)).toContainText('keep its record', { timeout: 30_000 })
  const at = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')
  await page.goto(`${at}?sign=${first}`)
  await expect(sign.locator('[data-sign-state="sign_in"]')).toBeVisible({ timeout: 30_000 })
  await expect(sign.locator('[data-sign-confirm]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  // Cancel ends it, for its address too
  await sign.locator('[data-sign-cancel]').click()
  await expect(sign).toHaveCount(0)
  await expect(page).toHaveURL(`${stack.web}${at}`)
  await page.goto(`${at}?sign=${first}`)
  await expect(sign.locator('[data-sign-state="ended"]')).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(sign).toHaveCount(0)
  await nothingApproved()

  // somebody else signs in at the provider: the request is not theirs
  consoleGuard.allow(/status of 404/)
  await start()
  await signInAtProvider(page, ed)
  await expect(sign).toContainText(en('specs.signatures.sign.notYours'), { timeout: 30_000 })
  await expect(sign.locator('[data-sign-confirm]')).toHaveCount(0)
  await sign.locator('[data-sign-cancel]').click()
  await expect(page).toHaveURL(`${stack.web}${at}`)
  await nothingApproved()
})

test('SGN-11: a guest signs with their name and mail domain', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [])
  const target = await setUp(team, [])
  await askForSignatures(team, target, ['Agreed for the customer', 'Reviewed'], { approverRoles: [...DEFAULT_APPROVAL_POLICY.approverRoles] })
  const documentId = target.documents.requirements!
  const guest = await letIn(browser, team.owner.page, team.org, target.project.id, documentId)
  const { page, email } = guest
  await page.locator('[data-guest-approve]').click()
  // an account without a name gives it first
  const nameDialog = dialogOf(page, 'guest-name')
  const approve = dialogOf(page, 'guest-approve')
  await expect(nameDialog.or(approve)).toBeVisible()
  if (await nameDialog.isVisible()) {
    await nameDialog.locator('input[name="name"]').fill('Cora Customer')
    await nameDialog.locator('[data-guest-name-save]').click()
  }
  await approve.locator('[data-sign-meaning="Agreed for the customer"]').check()
  await expectNoSeriousViolations(page)
  await fits320(page, approve)
  await approve.locator('[data-guest-approve-confirm]').click()
  await signInAtProvider(page, email)
  const sign = dialogOf(page, 'sign-approval')
  await expect(sign.locator('[data-sign-state="ready"]')).toBeVisible({ timeout: 30_000 })
  await sign.locator('[data-sign-confirm]').click()
  await expect(sign).toHaveCount(0)
  await expect(page.locator('[data-guest-signing="approved"]')).toBeVisible()
  const signature = page.locator('[data-signature]')
  await expect(signature).toContainText(email.split('@')[1]!)
  await expect(signature).toContainText('Agreed for the customer')
  await signature.locator('[data-signature-check]').click()
  await expect(signature.locator('[data-signature-fits="true"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await fits320(page, page.locator('[data-signatures]'))
})
