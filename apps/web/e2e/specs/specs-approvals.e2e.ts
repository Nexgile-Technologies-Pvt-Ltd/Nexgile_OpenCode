/**
 * SPC-07's approvals on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - E5 to E8, AC1, AC7: an Editor asks the owner to review requirements from the workflow bar; the request is in the
 *   owner's inbox (once) and its link opens the document; the owner approves with the keyboard; the Editor's page turns read-only
 *   within 2 s, offers Suggesting only, and its banner names the owner; an Admin who opened the approved document
 *   reopens it with a reason; both can type again, the owner is told, and the Approvals tab shows the reason.
 * - AC3, C16: with 2 approvals needed (set in Approval settings) the first approval is "1 of 2" and does not lock;
 *   the second does, and the bar names both.
 * - AC6: on an approved document, accepting a suggestion asks first ("Accepting reopens it…"), then reopens the phase
 *   and accepts it.
 * - Accessibility: the bar and its dialogs have no serious or critical axe issue; the bar is used with the keyboard.
 */
import type { Page } from '@playwright/test'
import type { NotificationItem, SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, openInbox, openSpec, showThisPage, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { collabStatus, editorContent, editorSpec, openDocument, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Sign-in links let people in without a password.',
  '',
  '## Requirements',
  '',
  '### Requirement 1',
  '',
  '**User Story:** As a person, I want a sign-in link, so that I can sign in.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the link is older than 15 minutes THEN the system SHALL refuse it',
  '',
].join('\n')

const step = (page: Page, phase: string) => page.locator(`[data-workflow-phase="${phase}"]`)
const stepWords = (page: Page, phase: string) => step(page, phase).locator('[data-step-words]')
const modes = (page: Page) => page.locator('[data-mode-picker] [data-mode]').evaluateAll(els => els.map(e => e.getAttribute('data-mode')))

/** The owner's notifications of this type in the test's organisation. */
async function notices(team: SpecsTeam, type: string): Promise<NotificationItem[]> {
  return (await clientOf(team).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n: NotificationItem) => n.type === type)
}

async function approvalsOf(team: SpecsTeam, target: EditorSpec): Promise<SpecApprovals> {
  return await clientOf(team).call('specs.approvals.get', { params: { orgId: team.orgId, specId: target.spec.id } })
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<EditorSpec> {
  const target = await editorSpec(team, roles)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** Types `text` at the end of the document's last paragraph. */
async function typeAtEnd(page: Page, text: string): Promise<void> {
  await editorContent(page).locator('li, p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(text)
}

test('E5 to E8: review asked, approved, read-only within 2 s with the approver named, reopened with a reason, writable again', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: ADMIN, orgRole: 'admin' }])
  const target = await setUp(team, { [EDITOR]: 'editor', [ADMIN]: 'admin' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const admin = team.people[ADMIN]!.page

  // E5: the Editor asks the owner from the workflow bar; the spec's own address opens the document that waits
  await openSpec(editor, team, target.project.key, target.spec.slug)
  const reads = editor.locator('[data-document-tab="requirements"]')
  await expect(reads).toHaveAttribute('aria-current', 'page')
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(step(editor, 'requirements')).toHaveAttribute('data-state', 'current')
  await expect(step(editor, 'design')).toHaveAttribute('data-state', 'waiting')
  await expect(step(editor, 'requirements').locator('[data-step-action="approve"]')).toHaveCount(0)
  await step(editor, 'requirements').locator('[data-step-action="requestReview"]').click()
  const review = editor.locator('[data-settings-dialog="request-review"]')
  await expect(review).toBeVisible()
  await review.locator(`[data-review-person="${team.owner.userId}"]`).check()
  await review.locator('[data-request-review-confirm]').click()
  await expect(review).toBeHidden()
  await expect(step(editor, 'requirements')).toHaveAttribute('data-state', 'inReview')
  const ownerName = (await approvalsOf(team, target)).approvers.find(a => a.userId === team.owner.userId)!.displayName!
  await expect(stepWords(editor, 'requirements')).toHaveText(en('specs.approvals.step.inReview', { names: ownerName }))

  // E6: the request is in the owner's inbox and opens the document; Approve with the keyboard
  await expect.poll(async () => (await notices(team, 'specs.review.requested')).length, { timeout: 15_000 }).toBe(1)
  await openInbox(owner, team)
  const href = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')
  const item = owner.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.specs.review.requested.title') }).filter({ has: owner.locator(`[data-inbox-link][href="${href}"]`) })
  await expect(item).toHaveCount(1, { timeout: 30_000 })
  await item.locator('[data-inbox-link]').click()
  await expect(owner).toHaveURL(new RegExp(`${href}$`))
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await showThisPage(owner)
  const approveButton = step(owner, 'requirements').locator('[data-step-action="approve"]')
  await approveButton.focus()
  await owner.keyboard.press('Enter')
  const dialog = owner.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-approve-summary]')).toContainText('requirements.md')
  await expectNoSeriousViolations(owner)
  // Escape leaves without approving
  await owner.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect((await approvalsOf(team, target)).phases[0]!.approvals).toEqual([])
  await approveButton.click()
  // someone who read to the end of the document finds the bar again, with what comes next
  const size = owner.viewportSize()!
  // on the new screens the phases are in the panel, which scrolls by itself under its two tabs (PGE-1)
  const panel = owner.locator('[data-frame-page]')
  const isInFrame = await panel.isVisible()
  await owner.setViewportSize({ ...size, height: isInFrame ? 420 : 260 })
  // as far as the page goes: how much of it is below the bar differs between browsers
  await editorContent(owner).locator('li, p').last().evaluate((end) => end.scrollIntoView({ block: 'start' }))
  if (isInFrame) await panel.evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await expect(step(owner, 'requirements')).not.toBeInViewport()
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog).toBeHidden()
  const approvedAt = Date.now()
  const today = new Date().toLocaleDateString('en', { dateStyle: 'medium' })
  // both pages at once: a browser that takes a second to draw the owner's page does not count against the editor's
  const [lockedAfter] = await Promise.all([
    editor.locator('[data-approved-banner]').waitFor({ timeout: 15_000 }).then(() => Date.now() - approvedAt),
    (async () => {
      await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'approved')
      await expect(step(owner, 'design')).toHaveAttribute('data-state', 'current')
      await expect(stepWords(owner, 'requirements')).toHaveText(en('specs.approvals.step.approvedBy', { names: ownerName, date: today }))
    })(),
  ])

  // E7: the Editor's page within 2 s: read-only, Suggesting only, the banner names the owner
  expect(lockedAfter, 'the lock reached the Editor within 2 s').toBeLessThanOrEqual(2_000)
  // in a narrow column only the step's name has a box of its own
  await expect(isInFrame ? owner.locator('[data-document-tab="design"]') : step(owner, 'design')).toBeInViewport()
  await owner.setViewportSize(size)
  await expect(editor.locator('[data-approved-banner]')).toHaveText(en('specs.editor.approvedByBanner', { names: ownerName, date: today }))
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'read-only')
  expect(await modes(editor)).not.toContain('editing')
  await expect(step(editor, 'requirements')).toHaveAttribute('data-state', 'approved')
  // the document that waits now is the design, but the Editor stays with what they read
  await expect(reads).toHaveAttribute('aria-current', 'page')

  // E8: an Admin opens the approved document and reopens it with a reason
  await openDocument(admin, team, target, 'requirements')
  expect(await modes(admin)).not.toContain('editing')
  await step(admin, 'requirements').locator('[data-step-action="reopen"]').click()
  const reopen = admin.locator('[data-settings-dialog="reopen-phase"]')
  await expect(reopen).toBeVisible()
  // the reason is required
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(reopen.locator('[data-reopen-reason]')).toHaveAttribute('aria-invalid', 'true')
  const reason = 'Requirement 1 needs a second factor.'
  await reopen.locator('[data-reopen-reason]').fill(reason)
  await expectNoSeriousViolations(admin)
  await reopen.locator('[data-reopen-confirm]').click()
  await expect(reopen).toBeHidden()
  await expect(step(admin, 'requirements')).toHaveAttribute('data-state', 'current')
  // both can type again: the Editor who had it open, and the Admin who opened it while approved
  for (const page of [editor, admin]) {
    await expect(page.locator('[data-approved-banner]')).toHaveCount(0, { timeout: 5_000 })
    await expect.poll(() => modes(page), { timeout: 5_000 }).toContain('editing')
  }
  await editor.locator('[data-mode-picker] [data-mode="editing"]').click()
  await typeAtEnd(editor, ' and log it')
  await admin.locator('[data-mode-picker] [data-mode="editing"]').click()
  await expect(admin.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await untilStored(team, target.documents.requirements!, md => md.includes('SHALL refuse it and log it'), 'the Editor typed after the reopen')
  // the reason is in the Approvals tab; the owner, who had approved, is told
  await admin.locator('[data-side-panel-tab="approvals"]').click()
  await expect(admin.locator('[data-history-kind="reopened"]').first()).toContainText(reason)
  await expectNoSeriousViolations(admin)
  await expect.poll(async () => (await notices(team, 'specs.phase.reopened')).length, { timeout: 15_000 }).toBe(1)
})

test('AC3: with 2 approvals needed the first is "1 of 2" and does not lock; the second locks and both are named', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  const target = await setUp(team, { [ADMIN]: 'admin' })
  const owner = team.owner.page
  const admin = team.people[ADMIN]!.page
  await openDocument(owner, team, target, 'requirements')

  // Approval settings: 2 approvals
  await owner.locator('[data-approval-policy-open]').click()
  const settings = owner.locator('[data-settings-dialog="approval-policy"]')
  await expect(settings).toBeVisible()
  await settings.locator('[data-policy-required]').fill('2')
  await expectNoSeriousViolations(owner)
  await settings.locator('[data-approval-policy-save]').click()
  await expect(settings).toBeHidden()
  await expect(stepWords(owner, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 0, required: 2 }))
  expect((await approvalsOf(team, target)).policy.required).toBe(2)

  // the Admin's approval: 1 of 2, still writable; they may withdraw it
  await openDocument(admin, team, target, 'requirements')
  await step(admin, 'requirements').locator('[data-step-action="approve"]').click()
  const dialog = admin.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog.locator('[data-approve-count]')).toHaveText(en('specs.approvals.approve.count', { done: 0, required: 2 }))
  await dialog.locator('[data-approve-note]').fill('Reads well.')
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog).toBeHidden()
  await expect(stepWords(admin, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 1, required: 2 }))
  await expect(step(admin, 'requirements').locator('[data-step-action="withdraw"]')).toBeVisible()
  await expect(stepWords(owner, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 1, required: 2 }), { timeout: 10_000 })
  await expect(owner.locator('[data-approved-banner]')).toHaveCount(0)
  expect(await modes(owner)).toContain('editing')

  // the owner's approval locks it
  await step(owner, 'requirements').locator('[data-step-action="approve"]').click()
  await owner.locator('[data-settings-dialog="approve-phase"] [data-approve-confirm]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'approved')
  const view = await approvalsOf(team, target)
  const names = view.phases[0]!.approvals.map(a => a.displayName).join(', ')
  await expect(stepWords(owner, 'requirements')).toContainText(names)
  await expect(admin.locator('[data-approved-banner]')).toContainText(names, { timeout: 5_000 })
})

test('AC6: on an approved document, rejecting a suggestion keeps the approval; accepting one asks first, then reopens the phase', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await setUp(team, { [EDITOR]: 'editor' })
  const owner = team.owner.page
  const documentId = target.documents.requirements!
  const view = await approvalsOf(team, target)
  await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase: 'requirements' }, body: { revision: view.phases[0]!.revision! } })
  // the Editor proposes a change to the approved text
  const suggestion = await clientOf(team, team.people[EDITOR]!).call('specs.suggestions.create', {
    params: { orgId: team.orgId, documentId },
    body: { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' },
  })

  await openDocument(owner, team, target, 'requirements')
  await expect(owner.locator('[data-approved-banner]')).toBeVisible()
  await owner.locator('[data-side-panel-tab="suggestions"]').click()
  // refusing one asks nothing and leaves the approval (#1301)
  const refused = await clientOf(team, team.people[EDITOR]!).call('specs.suggestions.create', {
    params: { orgId: team.orgId, documentId },
    body: { kind: 'delete', anchor: { quote: { exact: '15 minutes' } } },
  })
  await owner.locator(`[data-suggestion-id="${refused.id}"] [data-suggestion-reject]`).click()
  await expect(owner.locator(`[data-suggestion-id="${refused.id}"] [data-suggestion-reject]`)).toHaveCount(0)
  expect((await clientOf(team).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: refused.id } })).status).toBe('rejected')
  expect((await approvalsOf(team, target)).phases[0]!.state).toBe('approved')
  await expect(owner.locator('[data-approved-banner]')).toBeVisible()

  await owner.locator('[data-suggestion-accept]').first().click()
  const ask = owner.locator('[data-suggestions-reopen="accept"]')
  await expect(ask).toContainText(en('specs.suggestions.panel.reopenOnAccept', { file: 'requirements.md' }))
  await expectNoSeriousViolations(owner)
  // nothing happened yet
  expect((await approvalsOf(team, target)).phases[0]!.state).toBe('approved')
  await ask.locator('[data-suggestions-reopen-yes]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'current', { timeout: 10_000 })
  await expect(owner.locator('[data-approved-banner]')).toHaveCount(0, { timeout: 5_000 })
  const decided = await clientOf(team).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  expect(decided.status).toBe('accepted')
  await untilStored(team, documentId, md => md.includes('older than 30 minutes'), 'the accepted suggestion')
  const after = await approvalsOf(team, target)
  expect(after.history.reopens[0]).toMatchObject({ phase: 'requirements', cause: 'suggestion' })
})
