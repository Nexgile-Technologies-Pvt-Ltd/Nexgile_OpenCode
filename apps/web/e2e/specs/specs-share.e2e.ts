/**
 * EDT-7 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): one document of a private project
 * shared with a member of the organisation who is not in the project.
 *
 * - AC1: the project's Owner presses Share on the requirements, finds the member by name and shares as Commenter. The
 *   member finds it under "Shared with me" on the Specs home, opens it, sees only the panels a shared document has (no
 *   Share, no Checks, no Agent), selects words and comments with Ctrl+Alt+M; the Owner sees the comment. The project
 *   and another document of it are the not-found page for the member. axe finds no serious issue on the dialog or the
 *   shared page.
 * - AC2: the Owner takes the share back in the dialog; the member's open document closes within a few seconds and
 *   the page says it is no longer shared; Shared with me no longer lists it.
 * - As Viewer: read only (no comment action, no reply box); made Commenter while open, the reply box comes on the
 *   next look without a reload. The project's Editor sees no Share button; the
 *   organisation's view-only member shared as Commenter is told they can only view.
 * - On the new screens the dialog says where somebody belongs who should write, and leads to the members of the project.
 * - EDT-3's prototype in the shared document is drawn on the frames origin for the person it is shared with, who
 *   presses its button but has no Replace and no Insert prototype or video.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { expectFocusAt, expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, HAS_NEW_SCREENS, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, selectText, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { openPanel, panelsOffered } from './support/side-panel.ts'

const OUTSIDER = 'member@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const WORDS = 'lock the account for 15 minutes'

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
  '**User Story:** As a person, I want my account kept safe, so that nobody guesses my password.',
  '',
  '#### Acceptance Criteria',
  '',
  `1. WHEN five sign-ins fail THEN the system SHALL ${WORDS}`,
  '',
].join('\n')

const sharedPath = (team: SpecsTeam, documentId: string) => `/o/${team.orgSlug}/specs/shared/${documentId}`
const notFoundHeading = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const shareDialog = (page: Page) => page.locator('[data-settings-dialog="share-document"]')

async function setUp(team: SpecsTeam, roles: Record<string, 'editor' | 'commenter' | 'viewer'> = {}): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles, 'SH')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId }
}

async function displayNameOf(team: SpecsTeam, userId: string): Promise<string> {
  const { items } = await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
  const name = items.find(m => m.userId === userId)?.displayName
  if (!name) throw new Error(`no display name for ${userId}`)
  return name
}

async function openShared(page: Page, team: SpecsTeam, documentId: string): Promise<void> {
  await page.goto(sharedPath(team, documentId))
  await expect(page.locator(`[data-shared-document="${documentId}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

test('AC1, AC2: the Owner shares one document as Commenter; the member opens it from Shared with me and comments, nothing else of the project opens, and taking the share back closes their document within seconds', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: OUTSIDER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  const member = team.people[OUTSIDER]!
  const memberName = await displayNameOf(team, member.userId)
  // the project and its other documents answer 404 to the member: the not-found page, and the browser logs the 404s
  member.consoleGuard.allow(/status of 404/)

  // Before: the member cannot open it
  await member.page.goto(sharedPath(team, documentId))
  await expect(notFoundHeading(member.page)).toBeVisible()

  // The Owner shares it from the toolbar
  await openDocument(owner, team, target, 'requirements')
  await runDocumentAction(owner, 'shares.share')
  const dialog = shareDialog(owner)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-shares-empty]')).toBeVisible()
  const person = dialog.locator('[data-share-person]')
  await expect(person).toBeEnabled()
  await person.pressSequentially(memberName.slice(0, 4))
  await dialog.locator(`[data-share-option="${member.userId}"]`).click()
  await expect(person).toHaveValue(memberName)
  await expect(dialog.locator('[data-share-picker] select')).toHaveValue('commenter')
  await dialog.locator('[data-share-button]').click()
  await expect(dialog.locator(`[data-share-row="${member.userId}"] select`)).toHaveValue('commenter')
  await expect(dialog.locator('[data-share-said]')).toHaveText(en('specs.shares.dialog.shared', { name: memberName, role: 'Commenter' }))
  // the next person can be typed at once; the person now shared with is not offered again
  await expect(person).toBeFocused()
  await person.pressSequentially(memberName.slice(0, 4))
  await expect(dialog.locator(`[data-share-option="${member.userId}"]`)).toHaveCount(0)
  await person.fill('')
  await expectNoSeriousViolations(owner)
  await owner.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expectFocusAt(owner, 'shares.share')

  // The member: Shared with me on the Specs home, then the document
  await member.page.goto(specsPaths.home(team.orgSlug))
  const row = member.page.locator(`[data-shared-row="${documentId}"]`)
  await expect(row).toBeVisible()
  await expect(row.locator('[data-role]')).toHaveAttribute('data-role', 'commenter')
  await expect(row).toContainText(target.project.name)
  // QAL-1: whoever is asked to read a page need not know which file it is in
  await expect(row.locator('[data-shared-file]')).toHaveCount(HAS_NEW_SCREENS ? 0 : 1)
  await row.locator('[data-shared-link]').click()
  await expect(member.page).toHaveURL(new RegExp(`${sharedPath(team, documentId)}$`))
  await expect(member.page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(member.page.locator('[data-shared-notice="commenter"]')).toBeVisible()
  await expect(member.page.locator('[data-shared-file]')).toHaveCount(HAS_NEW_SCREENS ? 0 : 1)
  await expect(editorContent(member.page)).toContainText(WORDS)
  // only the shared document's panels and actions
  const tabs = await panelsOffered(member.page)
  expect(tabs).toContain('comments')
  expect(tabs).toContain('suggestions')
  // TRC-1.3: the sources of its requirements too, each named only to people who may open it
  for (const tab of tabs) expect(['comments', 'suggestions', 'sources', 'history']).toContain(tab)
  await expectNoDocumentAction(member.page, 'shares.share')

  // Comment with Ctrl+Alt+M
  await selectText(member.page, WORDS)
  await member.page.keyboard.press('Control+Alt+KeyM')
  const form = member.page.locator('[data-new-comment]')
  await expect(form).toBeVisible()
  await form.locator('[data-comment-input]').fill('Should a locked account email its owner?')
  await form.locator('[data-comment-send]').click()
  await expect(member.page.locator('[data-comment-thread-view] [data-comment-id]')).toHaveCount(1)
  const threads = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
  expect(threads.items.map(t => [t.comments[0]!.authorUserId, t.anchor.type === 'range' ? t.anchor.quote.exact : null])).toEqual([[member.userId, WORDS]])
  await expectNoSeriousViolations(member.page)

  // Nothing else of the project: another document, the spec, the project
  await member.page.goto(sharedPath(team, target.documents.design!))
  await expect(notFoundHeading(member.page)).toBeVisible()
  await member.page.goto(specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'))
  await expect(notFoundHeading(member.page)).toBeVisible()
  await member.page.goto(specsPaths.project(team.orgSlug, target.project.key))
  await expect(notFoundHeading(member.page)).toBeVisible()

  // AC2: the Owner takes it back while the member has it open
  await openShared(member.page, team, documentId)
  await runDocumentAction(owner, 'shares.share')
  await expect(dialog.locator(`[data-share-row="${member.userId}"]`)).toBeVisible()
  await dialog.locator(`[data-share-remove="${member.userId}"]`).click()
  const removedAt = Date.now()
  await expect(dialog.locator('[data-shares-empty]')).toBeVisible()
  await expect(member.page.locator('[data-share-ended]')).toBeVisible({ timeout: 10_000 })
  const closedAfter = Date.now() - removedAt
  expect(closedAfter, `the member's document closed ${closedAfter} ms after the share was taken back`).toBeLessThan(5_000)
  await expect(member.page.locator('[data-spec-editor-content]')).toHaveCount(0)
  const { title } = await clientOf(team).call('specs.document.get', { params: { orgId: team.orgId, documentId } })
  await expect(member.page.getByRole('heading', { level: 1 })).toHaveText(title)
  await member.page.goto(specsPaths.home(team.orgSlug))
  await expect(member.page.locator('[data-specs-home]')).toBeVisible()
  await expect(member.page.locator(`[data-shared-row="${documentId}"]`)).toHaveCount(0)
  // the comment stays, by its author
  const after = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
  expect(after.items).toHaveLength(1)
})

test('as Viewer the shared document is read only; the project Editor has no Share; the organisation\'s view-only member is told they can only view', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: OUTSIDER, orgRole: 'editor' },
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const member = team.people[OUTSIDER]!
  const owner = clientOf(team)
  await owner.call('specs.shares.put', { params: { orgId: team.orgId, documentId, userId: member.userId }, body: { role: 'viewer' } })
  await owner.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Is 15 minutes right?' } })

  // Viewer: reads the document and the comment, no way to write
  await openShared(member.page, team, documentId)
  await expect(member.page.locator('[data-shared-notice="viewer"]')).toBeVisible()
  await selectText(member.page, WORDS)
  await expect(member.page.locator('[data-selection-menu] [data-document-action="comments.new"]')).toHaveCount(0)
  await openPanel(member.page, 'comments')
  await member.page.locator('[data-comment-thread-item] button').first().click()
  await expect(member.page.locator('[data-comment-thread-view]')).toBeVisible()
  await expect(member.page.locator('[data-comment-thread-view] [data-comment-input]')).toHaveCount(0)
  await expect(member.page.locator('[data-comment-resolve]')).toHaveCount(0)
  // made Commenter while the page is open: on the next look (window focus) the reply box is there, without a reload
  await owner.call('specs.shares.put', { params: { orgId: team.orgId, documentId, userId: member.userId }, body: { role: 'commenter' } })
  await member.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(member.page.locator('[data-shared-notice="commenter"]')).toBeVisible()
  await expect(member.page.locator('[data-comment-thread-view] [data-comment-input]')).toHaveCount(1)

  // The project's Editor: the document, no Share
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await expect(editor.locator('[data-document-toolbar], .frame-page-bar')).toBeVisible()
  await expectNoDocumentAction(editor, 'shares.share')

  // The organisation's view-only member: the dialog says that they can only view
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  await runDocumentAction(page, 'shares.share')
  const dialog = shareDialog(page)
  await expect(dialog.locator(`[data-share-row="${member.userId}"] select`)).toHaveValue('commenter')
  const viewerId = userIdOf(team, VIEWER)
  const viewerName = await displayNameOf(team, viewerId)
  await dialog.locator('[data-share-person]').pressSequentially(viewerName.slice(0, 4))
  await dialog.locator(`[data-share-option="${viewerId}"]`).click()
  await expect(dialog.locator('[data-share-viewer-note]')).toBeVisible()
  // nothing to choose for them: neither before nor after does the dialog call them a Commenter
  await expect(dialog.locator('select[data-share-role]')).toHaveCount(1)
  await dialog.locator('[data-share-button]').click()
  const theirs = dialog.locator(`[data-share-row="${viewerId}"]`)
  await expect(theirs.locator('[data-share-role]')).toHaveText(en('specs.members.role.viewer'))
  await expect(theirs).toContainText(en('specs.shares.dialog.orgViewer'))
  await expect(theirs.locator('select')).toHaveCount(0)
  const viewer = team.people[VIEWER]!.page
  await openShared(viewer, team, documentId)
  await expect(viewer.locator('[data-shared-notice="viewer"]')).toBeVisible()
})

/** EDT-3's prototype: a Pay button that says when it was pressed. */
const CHECKOUT = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Checkout</title></head><body><h1>Checkout</h1><button id="pay" type="button">Pay</button><p id="state">Not paid</p><script>document.getElementById("pay").addEventListener("click", function () { document.getElementById("state").textContent = "Paid"; });</script></body></html>\n'

test('a prototype in the shared document is drawn for the person it is shared with, who uses it but cannot replace or add one', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: OUTSIDER, orgRole: 'editor' },
    { email: EDITOR, orgRole: 'editor' },
  ])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const member = team.people[OUTSIDER]!
  const editor = team.people[EDITOR]!.page

  // The project's Editor puts checkout.html at the end of the document
  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, WORDS)
  const chooser = editor.waitForEvent('filechooser')
  await runDocumentAction(editor, 'attachments.insert-embed')
  await (await chooser).setFiles({ name: 'checkout.html', mimeType: 'text/html', buffer: Buffer.from(CHECKOUT) })
  await untilStored(team, documentId, md => /\[checkout\.html\]\(\/api\/v1\/orgs\/[0-9a-f-]{36}\/attachments\/[0-9a-f-]{36}\)\{embed\}/.test(md), "the prototype's line")

  // Shared as Viewer: the member sees it drawn on the frames origin and presses Pay, with no Replace and no Insert
  await clientOf(team).call('specs.shares.put', { params: { orgId: team.orgId, documentId, userId: member.userId }, body: { role: 'viewer' } })
  await openShared(member.page, team, documentId)
  const prototype = editorContent(member.page).locator('[data-spec-embed="prototype"]')
  const element = await prototype.locator('iframe[data-embed-frame]').elementHandle({ timeout: 30_000 })
  await expect.poll(async () => (await element!.contentFrame())?.url() ?? '', { timeout: 15_000 }).toContain('/frame.html')
  const frame = (await element!.contentFrame())!
  await expect(frame.locator('#pay')).toBeVisible({ timeout: 15_000 })
  await prototype.locator('[data-embed-interact]').click()
  await frame.locator('#pay').click()
  await expect(frame.locator('#state')).toHaveText('Paid')
  await expect(prototype.locator('[data-embed-replace]')).toBeHidden()
  await expectNoDocumentAction(member.page, 'attachments.insert-embed')
})

test('on the new screens, who wants somebody to help write gets from Share to the members of the project', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await runDocumentAction(owner, 'shares.share')
  const way = shareDialog(owner).locator('[data-share-members]')
  await expect(way).toHaveText(en('specs.shares.dialog.addToProject'))
  // Somebody whom nobody knows here yet: straight to the invitation, not by way of the members of the project (QAL-1)
  const invite = shareDialog(owner).locator('[data-share-invite]')
  await expect(invite).toHaveText(en('specs.members.invite'))
  await expect(invite).toHaveAttribute('href', new RegExp(`/o/${team.orgSlug}/settings/members`))
  await expectNoSeriousViolations(owner)
  await way.click()
  await expect(owner).toHaveURL(new RegExp(`/specs/${target.project.key}/settings/members$`))
  await expect(shareDialog(owner)).toHaveCount(0)
  await expect(owner.getByRole('button', { name: en('specs.members.add'), exact: true })).toBeVisible()

  // the invitation has the page in hand that was open, to read (QAL-1); who leaves the form has forgotten it
  await owner.goBack()
  await openDocument(owner, team, target, 'requirements')
  await runDocumentAction(owner, 'shares.share')
  await invite.click()
  await expect(owner.locator('[data-invite-role="viewer"] input')).toBeChecked()
  const first = owner.getByLabel(en('web.settings.invite.start.title'))
  await expect(first.locator('option:checked')).toHaveText(en('web.settings.invite.start.option', { name: target.spec.title, place: target.project.name }))
  await expect(owner.locator('[data-invite-preview]')).toContainText(target.spec.title)
  await expectNoSeriousViolations(owner)
  expect(new URL(owner.url()).searchParams.get('show')).toBe(documentId)
})
