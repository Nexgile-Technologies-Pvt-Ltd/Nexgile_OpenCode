/**
 * Comments that no guest reads (docs/specs/comments.md#only-for-members), on the local stack (a fresh organisation per test):
 *
 * - The Owner invites a customer to a document that members have commented on: those comments are kept for members, the dialog says how
 *   many, and the open Comments tab marks them at once. From the invitation on, the box for a new comment says that guests read it.
 * - A comment for members only keeps its words and its tick over a reload, offers no guest to mention, and is marked. The customer sees
 *   the other comment alone, in the list and in the document.
 * - Showing it to guests asks first, and can be left with the keyboard; then the customer reads it. A thread that the customer wrote in
 *   cannot be kept from them any more.
 * - The dialog and the panel fit a phone, and neither has a serious or critical axe issue.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const BEFORE = 'Is our margin enough for this?'
const OPEN = 'Which carrier brings the parcel?'
const KEPT = 'The customer hears this once legal has agreed'

const dialogOf = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const items = (page: Page) => page.locator('[data-comment-thread-item]')
const thread = (page: Page) => page.locator('[data-comment-thread-view]')
const form = (page: Page) => page.locator('[data-new-comment]')
const openComments = (page: Page) => openPanel(page, 'comments')

async function commentOnAll(page: Page): Promise<void> {
  await editorContent(page).locator('h1').first().click()
  await page.keyboard.press('Control+Alt+m')
  await expect(form(page)).toBeVisible()
}

async function setUp(team: SpecsTeam): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'MO')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Requirements Document\n\nWhat we agreed with the customer.\n')
  await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'document' }, body: BEFORE } })
  return { target, documentId }
}

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

test('members talk among themselves on a document that a customer reads: kept from before, ticked for a new comment, shown when it is time', async ({ browser, specsTeam }) => {
  test.slow()
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team)
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await openComments(owner)
  await expect(items(owner)).toHaveCount(1)
  // nobody from outside reads the document: nothing to say about it
  await commentOnAll(owner)
  await expect(form(owner).locator('[data-comment-input]')).toBeFocused()
  await expect(form(owner).locator('[data-new-comment-audience]')).toHaveCount(0)
  await form(owner).getByRole('button', { name: en('common.cancel') }).click()

  // the invitation keeps what is there
  const email = newAddress('cora')
  await runDocumentAction(owner, 'shares.share')
  await dialogOf(owner, 'share-document').locator('[data-invite-guest]').click()
  const invite = dialogOf(owner, 'invite-guest')
  await invite.locator('[data-guest-role-option="commenter"]').check()
  await invite.locator('[data-guest-email]').fill(email)
  await expect(invite.locator('[data-guest-keep-comments]')).toBeChecked()
  await owner.setViewportSize({ width: 360, height: 740 })
  await expect.poll(() => invite.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize({ width: 1280, height: 800 })
  await invite.locator('[data-invite-guest-send]').click()
  await expect(invite.locator('[data-guest-kept-comments="1"]')).toHaveText(en('specs.guests.invite.kept_one', { count: 1 }))
  const link = await invite.locator('[data-guest-link]').inputValue()
  await invite.locator('[data-invite-guest-done]').click()
  await owner.keyboard.press('Escape')
  await expect(dialogOf(owner, 'share-document')).toHaveCount(0)
  await expect(items(owner).locator('[data-comment-members-only]')).toHaveText(en('specs.comments.audience.badge'))

  // from the invitation on, whoever writes knows who reads it
  await commentOnAll(owner)
  const audience = form(owner).locator('[data-new-comment-audience]')
  await expect(audience).toContainText(en('specs.comments.audience.guestsRead'))
  await form(owner).locator('[data-comment-input]').fill(OPEN)
  await form(owner).locator('[data-comment-send]').click()
  await expect(thread(owner).locator('[data-comment-readers="all"]')).toHaveText(en('specs.comments.audience.threadRead'))

  // for members only: the words and the tick are there after a reload
  await commentOnAll(owner)
  await form(owner).getByRole('checkbox', { name: en('specs.comments.audience.only') }).check()
  await expect(audience).toContainText(en('specs.comments.audience.onlyHint'))
  await form(owner).locator('[data-comment-input]').fill(KEPT)
  await owner.reload()
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await openComments(owner)
  await commentOnAll(owner)
  await expect(form(owner).locator('[data-comment-input]')).toHaveValue(KEPT)
  await expect(audience).toHaveAttribute('data-new-comment-audience', 'members')
  await expectNoSeriousViolations(owner)
  await form(owner).locator('[data-comment-send]').click()
  await expect(thread(owner).locator('[data-comment-members-only]')).toBeVisible()
  await expect(thread(owner)).toContainText(KEPT)

  // the customer reads the one that is for them, and comments on it
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(link)
  signedInNow(guest)
  await guest.page.locator('[data-guest-open]').click()
  await expect(guest.page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await openComments(guest.page)
  await expect(items(guest.page)).toHaveCount(1)
  await expect(items(guest.page)).toContainText(OPEN)
  await expect(guest.page.locator('[data-comment-members-only], [data-comment-readers]')).toHaveCount(0)
  for (const words of [BEFORE, KEPT]) await expect(guest.page.locator('body')).not.toContainText(words)

  // a new comment for members only offers no guest to mention, the other does
  await owner.reload()
  await openComments(owner)
  await commentOnAll(owner)
  const input = form(owner).locator('[data-comment-input]')
  await input.pressSequentially('@')
  const options = form(owner).locator('[data-mention-option]')
  await expect(options.filter({ hasText: 'client.test' })).toHaveCount(1)
  await form(owner).getByRole('checkbox', { name: en('specs.comments.audience.only') }).check()
  await input.fill('')
  await input.pressSequentially('@')
  await expect(options.first()).toBeVisible()
  await expect(options.filter({ hasText: 'client.test' })).toHaveCount(0)
  await input.fill('')
  await form(owner).getByRole('checkbox', { name: en('specs.comments.audience.only') }).uncheck()
  await form(owner).getByRole('button', { name: en('common.cancel') }).click()

  // shown to guests: asked first, and the keyboard stays there
  await items(owner).filter({ hasText: KEPT }).getByRole('button').click()
  await thread(owner).getByRole('button', { name: en('specs.comments.audience.show') }).click()
  const ask = thread(owner).locator('[data-comment-show-ask]')
  await expect(ask).toContainText(en('specs.comments.audience.showAsk'))
  await expect(ask.locator('[data-comment-show-no]')).toBeFocused()
  await owner.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(thread(owner).locator('[data-comment-audience="members"]')).toBeFocused()
  await owner.keyboard.press('Enter')
  await ask.locator('[data-comment-show-yes]').click()
  await expect(thread(owner).locator('[data-comment-audience="all"]')).toBeFocused()
  await expect(thread(owner).locator('[data-comment-members-only]')).toHaveCount(0)
  await guest.page.reload()
  await openComments(guest.page)
  await expect(items(guest.page)).toHaveCount(2)
  await expect(items(guest.page).filter({ hasText: KEPT })).toHaveCount(1)

  // what the customer wrote in stays theirs to read
  await clientOf(team, guest.page).call('me.update', { body: { displayName: 'Cora Customer' } })
  await guest.page.reload()
  await openComments(guest.page)
  await items(guest.page).filter({ hasText: OPEN }).getByRole('button').click()
  await thread(guest.page).locator('[data-comment-input]').last().fill('The one of last year')
  await thread(guest.page).locator('[data-comment-send]').last().click()
  await expect(thread(guest.page).locator('[data-comment-id]')).toHaveCount(2)
  await items(owner).filter({ hasText: OPEN }).getByRole('button').click()
  await expect(thread(owner).locator('[data-comment-id]')).toHaveCount(2)
  await expect(thread(owner).locator('[data-comment-readers="all"]')).toBeVisible()
  await expect(thread(owner).locator('[data-comment-audience]')).toHaveCount(0)

  // on a phone
  await owner.setViewportSize({ width: 360, height: 740 })
  await expect.poll(() => owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  expect((await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items.filter((t) => t.membersOnly)).toHaveLength(1)
})
