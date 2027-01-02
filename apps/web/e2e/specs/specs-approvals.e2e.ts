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
 * - The last approval: the page stays at the tasks, and says how many work items were made from them.
 * - Accessibility: the bar and its dialogs have no serious or critical axe issue; the bar is used with the keyboard.
 */
import type { Page } from '@playwright/test'
import type { NotificationItem, SpecApprovals } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { approvedNotice, chooseMode, focusStep, inDocumentMenu, modesOffered, ownApproval, pressStep, stepsOffered } from './support/document-actions.ts'
import { clientOf, documentCalled, expect, openInbox, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorSpec, openDocument, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { commentsBeside, openPanel } from './support/side-panel.ts'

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

/** Types `text` at the end of the paragraph with these words. Not with the key "End": that is the end of a line, and how many lines the words take depends on the fonts of the machine. */
async function typeAfter(page: Page, words: string, text: string): Promise<void> {
  await caretAtEndOf(page, words)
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
  await expect.poll(() => stepsOffered(editor, 'requirements')).not.toContain('approve')
  await pressStep(editor, 'requirements', 'requestReview')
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
  await commentsBeside(owner)
  await focusStep(owner, 'requirements', 'approve')
  await owner.keyboard.press('Enter')
  const dialog = owner.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-approve-summary]')).toContainText(documentCalled('requirements'))
  await expectNoSeriousViolations(owner)
  // Escape leaves without approving
  await owner.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect((await approvalsOf(team, target)).phases[0]!.approvals).toEqual([])
  await pressStep(owner, 'requirements', 'approve')
  // someone who read to the end of the document finds the bar again, with what comes next
  const size = owner.viewportSize()!
  // the phases are in the panel, which scrolls by itself under its two tabs (PGE-1)
  const panel = owner.locator('[data-frame-page]').filter({ visible: true })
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
    approvedNotice(editor).waitFor({ timeout: 15_000 }).then(() => Date.now() - approvedAt),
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
  await expect(approvedNotice(editor)).toHaveText(en('specs.editor.approvedByBanner', { names: ownerName, date: today }))
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'read-only')
  expect(await modesOffered(editor)).not.toContain('editing')
  await expect(step(editor, 'requirements')).toHaveAttribute('data-state', 'approved')
  // the document that waits now is the design, but the Editor stays with what they read
  await expect(reads).toHaveAttribute('aria-current', 'page')
  // and is told where it goes on, as long as nothing is written there (QAL-1)
  if (isInFrame) {
    const next = editor.locator('[data-document-alert="approval-next"]')
    await expect(next).toContainText(en('specs.frame.alert.next.title', { file: documentCalled('design') }))
    await expect(next.getByRole('link', { name: en('specs.frame.alert.next.open', { file: documentCalled('design') }) })).toHaveAttribute('href', /\/design($|\?)/)
  }

  // E8: an Admin opens the approved document and reopens it with a reason
  await openDocument(admin, team, target, 'requirements')
  expect(await modesOffered(admin)).not.toContain('editing')
  await pressStep(admin, 'requirements', 'reopen')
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
    await expect(approvedNotice(page)).toHaveCount(0, { timeout: 5_000 })
    await expect.poll(() => modesOffered(page), { timeout: 5_000 }).toContain('editing')
    await expect(page.locator('[data-document-alert="approval-next"]')).toHaveCount(0)
  }
  await chooseMode(editor, 'editing')
  await typeAfter(editor, 'SHALL refuse it', ' and log it')
  await chooseMode(admin, 'editing')
  await expect(admin.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await untilStored(team, target.documents.requirements!, md => md.includes('SHALL refuse it and log it'), 'the Editor typed after the reopen')
  // the reason is in the Approvals tab; the owner, who had approved, is told
  await openPanel(admin, 'approvals')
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
  await (await inDocumentMenu(owner, '[data-approval-policy-open]')).click()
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
  await pressStep(admin, 'requirements', 'approve')
  const dialog = admin.locator('[data-settings-dialog="approve-phase"]')
  await expect(dialog.locator('[data-approve-count]')).toHaveText(en('specs.approvals.approve.count', { done: 0, required: 2 }))
  await dialog.locator('[data-approve-note]').fill('Reads well.')
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog).toBeHidden()
  await expect(stepWords(admin, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 1, required: 2 }))
  await expect.poll(() => stepsOffered(admin, 'requirements')).toContain('withdraw')

  // taken back in another window while this one asks: no mistake is told, and it can be given again
  await pressStep(admin, 'requirements', 'withdraw')
  const takeBack = admin.locator('[data-phase-confirm="withdraw"]')
  await expect(takeBack).toBeVisible()
  const path = `/api/v1/orgs/${team.orgId}/specs/${target.spec.id}/phases/requirements/approvals/withdraw`
  expect(await admin.evaluate(async (at) => {
    const { csrfToken } = await (await fetch('/api/v1/me')).json() as { csrfToken: string }
    return (await fetch(at, { method: 'POST', headers: { 'x-csrf-token': csrfToken } })).status
  }, path)).toBe(200)
  team.people[ADMIN]!.consoleGuard.allow(/status of 404/)
  // the page hears of it by itself a moment later and then asks nothing any more ("Nothing left to do here"): what stands there is pressed
  const nothingLeft = admin.locator('[data-settings-dialog="nothing-left"]')
  await takeBack.or(nothingLeft.getByRole('button', { name: en('specs.approvals.over.close') })).click()
  await expect(takeBack.or(nothingLeft)).toHaveCount(0)
  await expect(stepWords(admin, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 0, required: 2 }))
  await pressStep(admin, 'requirements', 'approve')
  await dialog.locator('[data-approve-confirm]').click()
  await expect(stepWords(admin, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 1, required: 2 }))
  await expect(stepWords(owner, 'requirements')).toHaveText(en('specs.approvals.step.counted', { done: 1, required: 2 }), { timeout: 10_000 })
  await expect(approvedNotice(owner)).toHaveCount(0)
  expect(await modesOffered(owner)).toContain('editing')

  // the owner's approval locks it
  await pressStep(owner, 'requirements', 'approve')
  await owner.locator('[data-settings-dialog="approve-phase"] [data-approve-confirm]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'approved')
  const view = await approvalsOf(team, target)
  const names = view.phases[0]!.approvals.map(a => a.displayName).join(', ')
  await expect(stepWords(owner, 'requirements')).toContainText(names)
  await expect(ownApproval(admin)).toBeVisible({ timeout: 5_000 })
})

test('the last approval: the page stays at the tasks, says how many work items were made from them, and leads there', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  const target = await setUp(team, { [ADMIN]: 'admin' })
  const phases = [['requirements', null], ['design', '# Design Document\n\n## Overview\n\nA link has a date.\n'], ['tasks', '# Implementation Plan\n\n- [ ] 1. Send the link\n  - _Requirements: 1.1_\n- [ ] 2. Refuse an old one\n  - _Requirements: 1.1_\n']] as const
  for (const [phase, text] of phases) {
    if (text) await seedDocument(team, target.documents[phase]!, text)
    if (phase === 'tasks') break
    const status = (await approvalsOf(team, target)).phases.find((p) => p.phase === phase)
    await clientOf(team).call('specs.phases.approve', { params: { orgId: team.orgId, specId: target.spec.id, phase }, body: { revision: status!.revision! } })
  }
  const page = team.owner.page
  const admin = team.people[ADMIN]!.page
  // the address of the spec names no document: it opens on the one that waits
  const address = specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)
  await openSpec(page, team, target.project.key, target.spec.slug)
  await openDocument(admin, team, target, 'tasks')
  const tasks = (on: Page) => editorContent(on).getByText('Refuse an old one', { exact: true })
  await expect(tasks(page)).toBeVisible()
  await pressStep(page, 'tasks', 'approve')
  await page.locator('[data-settings-dialog="approve-phase"] [data-approve-confirm]').click()
  await expect(step(page, 'tasks')).toHaveAttribute('data-state', 'approved')
  await expect(tasks(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe(address)

  const said = page.getByRole('group', { name: en('specs.frame.alert.agreed.title') })
  await expect(said).toContainText(en('specs.frame.alert.agreed.text_other', { count: 2 }), { timeout: 15_000 })
  await expectNoSeriousViolations(page)
  await (said.getByRole('link', { name: en('specs.approvals.build.open') })).click()
  await expect(page.getByText('Refuse an old one').first()).toBeVisible()
  expect(new URL(page.url()).pathname).not.toBe(address)

  // who did not approve is told nothing, and coming back it is not said again
  await expect(step(admin, 'tasks')).toHaveAttribute('data-state', 'approved')
  await expect(tasks(admin)).toBeVisible()
  await expect(admin.getByRole('group', { name: en('specs.frame.alert.agreed.title') })).toHaveCount(0)
  await openDocument(page, team, target, 'tasks')
  await expect(step(page, 'tasks')).toHaveAttribute('data-state', 'approved')
  await expect(said).toHaveCount(0)
})

test('QAL-1: what is still wrong or empty in the text is said before the approval, and a press goes there; the yes is said for the eye too', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await setUp(team, {})
  const hint = '<How data moves through the system for the main scenarios.>'
  const texts = [
    ['requirements', REQUIREMENTS.replace('### Requirement 1', '### Requirement 1: <requirement title>')],
    ['design', `# Design Document\n\n## Overview\n\nA link has a date.\n\n## Data Flow\n\n${hint}\n\n## Key Decisions\n\n<Choices made, alternatives and trade-offs.>\n`],
    ['tasks', '# Implementation Plan\n\n- [ ] 1. Send the link\n  - _Requirements: 1.1, 2.1_\n- [ ] 2. Refuse an old one\n  - _Requirements: 1.1_\n'],
  ] as const
  for (const [phase, text] of texts) await seedDocument(team, target.documents[phase]!, text)
  const { page } = team.owner
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  const file = (phase: 'requirements' | 'design' | 'tasks') => en(`specs.approvals.document.${phase}`)
  const chosen = () => page.evaluate(() => getSelection()?.toString())
  // the address names no document: the page goes on with each approval
  await openSpec(page, team, target.project.key, target.spec.slug)

  await test.step('a word of the template: said, pressed, and typed over as a whole', async () => {
    const blank = editorContent(page).locator('[data-check-code="SPEC_PLACEHOLDER"]')
    await expect(blank).toHaveText('<requirement title>')
    await pressStep(page, 'requirements', 'approve')
    await expect(dialog.locator('[data-approve-blanks="1"]')).toContainText('<requirement title>')
    await expect(dialog.locator('[data-approve-errors]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await dialog.locator('[data-approve-goes-to]').click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(chosen).toBe('<requirement title>')
    // from another place in the text: a press in the middle of it
    await editorContent(page).getByText('Sign-in links let people in').click()
    await blank.click()
    await expect.poll(chosen).toBe('<requirement title>')
    await page.keyboard.type('Sign in with a link')
    await expect(editorContent(page).getByRole('heading', { name: 'Requirement 1: Sign in with a link' })).toBeVisible()
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('### Requirement 1: Sign in with a link\n'), 'the title as it was typed')
    await expect(blank).toHaveCount(0)
    await pressStep(page, 'requirements', 'approve')
    await expect(dialog.locator('[data-approve-suggestions]')).toBeVisible()
    await expect(dialog.locator('[data-approve-blanks]')).toHaveCount(0)
    await dialog.locator('[data-approve-confirm]').click()
    await expect(page.getByText(en('specs.approvals.said.approved', { file: file('requirements') }))).toBeVisible()
  })

  await test.step('parts of a design that nobody wrote', async () => {
    await expect(editorContent(page).getByText('A link has a date.')).toBeVisible({ timeout: 15_000 })
    await expect(editorContent(page).locator('[data-check-code="SPEC_PLACEHOLDER"]')).toHaveCount(2)
    await pressStep(page, 'design', 'approve')
    await expect(dialog.locator('[data-approve-blanks="2"]')).toContainText(hint)
    // it holds nobody up
    await dialog.locator('[data-approve-confirm]').click()
    await expect(page.getByText(en('specs.approvals.said.approved', { file: file('design') }))).toBeVisible()
  })

  await test.step('a task that names a requirement that is not there', async () => {
    await expect(editorContent(page).getByText('Refuse an old one', { exact: true })).toBeVisible({ timeout: 15_000 })
    const words = en('specs.productDocs.checks.noSuchCriterion', { task: '1', id: '2.1' })
    await expect(editorContent(page).locator('[data-check-code="SPEC102"]')).toBeVisible()
    await pressStep(page, 'tasks', 'approve')
    await expect(dialog.locator('[data-approve-errors="1"]')).toContainText(words)
    await dialog.getByRole('button', { name: words }).press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect.poll(chosen).toContain('Send the link')
  })
})

test('headings that were never on the screen are named before the approval, a press goes there, and nobody is held up', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await setUp(team, {})
  const lines = Array.from({ length: 14 }, (_, at) => `Sentence ${at + 1} of this part says what happens to a link that is too old.`).join('\n\n')
  await seedDocument(team, target.documents.requirements!, `# Requirements Document\n\n${Array.from({ length: 8 }, (_, at) => `## Part ${at + 1}\n\n${lines}`).join('\n\n')}\n`)
  const { page } = team.owner
  const dialog = page.locator('[data-settings-dialog="approve-phase"]')
  const away = dialog.locator('[data-approve-away]')
  const part = (at: number) => editorContent(page).getByRole('heading', { name: `Part ${at}`, exact: true })
  const sent: string[] = []
  page.on('request', (request) => void sent.push(`${request.url()} ${request.postData() ?? ''}`))
  await openSpec(page, team, target.project.key, target.spec.slug)
  await expect(part(8)).toBeAttached()
  // the end of the text rushes by: that is not to have seen it
  await part(8).evaluate((element) => new Promise<void>((done) => {
    const first = [...element.parentElement!.querySelectorAll('h2')].find((heading) => heading.textContent === 'Part 1')!
    element.scrollIntoView()
    setTimeout(() => {
      first.scrollIntoView({ block: 'center' })
      done()
    }, 200)
  }))
  await holds(async () => await part(1).isVisible(), true, 700, 'part 1')

  await pressStep(page, 'requirements', 'approve')
  await expect(away).toContainText(/^[67] of 9 headings have not been on your screen since you opened this page\. That does not hold up the approval, and nobody else is told\. The first:/)
  await expect(away.getByRole('button')).toHaveCount(3)
  await expect(dialog.locator('[data-approve-confirm]')).toBeEnabled()
  await expectNoSeriousViolations(page)
  await away.getByRole('button').first().click()
  await expect(dialog).toHaveCount(0)
  await expect(part(3).or(part(2)).first()).toBeInViewport()

  // whoever goes through the text hears nothing more about it
  for (let at = 1; at <= 8; at++) {
    await part(at).scrollIntoViewIfNeeded()
    // a heading that only rushes by does not count
    await holds(async () => await part(at).isVisible(), true, 700, `part ${at}`)
  }
  await pressStep(page, 'requirements', 'approve')
  await expect(dialog.locator('[data-approve-suggestions]')).toBeVisible()
  await expect(away).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain('Part 8')
  await dialog.locator('[data-approve-confirm]').click()
  await expect(page.getByText(en('specs.approvals.said.approved', { file: en('specs.approvals.document.requirements') }))).toBeVisible()
  expect(sent.filter((one) => one.includes('/approve')).map((one) => one.slice(one.indexOf(' ') + 1)).join()).not.toMatch(/Part|away|screen/)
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
  await expect(ownApproval(owner)).toBeVisible()
  await openPanel(owner, 'suggestions')
  // refusing one asks nothing and leaves the approval (#1301)
  const refused = await clientOf(team, team.people[EDITOR]!).call('specs.suggestions.create', {
    params: { orgId: team.orgId, documentId },
    body: { kind: 'delete', anchor: { quote: { exact: '15 minutes' } } },
  })
  await owner.locator(`[data-suggestion-id="${refused.id}"] [data-suggestion-reject]`).click()
  await expect(owner.locator(`[data-suggestion-id="${refused.id}"] [data-suggestion-reject]`)).toHaveCount(0)
  expect((await clientOf(team).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: refused.id } })).status).toBe('rejected')
  expect((await approvalsOf(team, target)).phases[0]!.state).toBe('approved')
  await expect(ownApproval(owner)).toBeVisible()

  await owner.locator('[data-suggestion-accept]').first().click()
  const ask = owner.locator('[data-suggestions-reopen="accept"]')
  await expect(ask).toContainText(en('specs.suggestions.panel.reopenOnAccept', { file: documentCalled('requirements') }))
  await expectNoSeriousViolations(owner)
  // nothing happened yet
  expect((await approvalsOf(team, target)).phases[0]!.state).toBe('approved')
  await ask.locator('[data-suggestions-reopen-yes]').click()
  await expect(step(owner, 'requirements')).toHaveAttribute('data-state', 'current', { timeout: 10_000 })
  await expect(ownApproval(owner)).toHaveCount(0, { timeout: 5_000 })
  const decided = await clientOf(team).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  expect(decided.status).toBe('accepted')
  await untilStored(team, documentId, md => md.includes('older than 30 minutes'), 'the accepted suggestion')
  const after = await approvalsOf(team, target)
  expect(after.history.reopens[0]).toMatchObject({ phase: 'requirements', cause: 'suggestion' })
})
