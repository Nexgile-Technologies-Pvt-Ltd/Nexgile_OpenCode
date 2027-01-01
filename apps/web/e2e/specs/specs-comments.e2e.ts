/**
 * SPC-05's comments on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1, AC10, AC17: a Commenter selects "lock the account for 15 minutes", presses Ctrl+Alt+M and comments; an Editor
 *   in another browser sees the highlight within 1 s, reaches its marker with the keyboard and opens the thread with
 *   Enter, replies mentioning the Owner with the mention picker, and the Commenter sees the reply within 1 s. The
 *   Owner gets one `specs.comment.mentioned` notification, read from the inbox, whose link lands on the thread with its
 *   text highlighted. The Owner's unread dot clears when the thread is opened and stays cleared after a reload. The
 *   highlight is underlined and has a marker (not colour alone); axe finds no serious issue with the panel open.
 * - AC3, AC4: Resolve hides the highlight and moves the thread under Resolved; Reopen brings both back. Deleting the
 *   whole anchored text marks the thread orphaned with its quote, and it can still be resolved.
 * - AC9, AC12, AC5: Copy link gives `…/<doc>?thread=<id>`, which another member opens on the thread with its text in
 *   view; a body with a `javascript:` link, an HTML `img` with `onerror` and a `<script>` shows as text and opens no
 *   dialog; a Viewer reads the thread with no reply box and no Resolve. A member who loses access opens the link and
 *   gets the not-found page, and the inbox item names the document only through its link.
 * - The answer to a comment changes its text: the comment stays on the new words, for everybody and after a reload, and
 *   says what the old ones were; it goes with its criterion when somebody moves that.
 * - #1121: words that did not go through are sent with Retry as they stand in the box, which is empty after; a comment or
 *   a reply whose answer was lost on the way back is there once.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { NotificationItem, SpecCommentThread } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { clientOf, expect, openInbox, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, selectText, type EditorSpec } from './support/spec-editor.ts'
import { pressStep } from './support/document-actions.ts'
import { expectPanelOpen, openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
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
  '2. WHEN the link is older than 15 minutes THEN the system SHALL refuse it',
  '',
].join('\n')

/** Polls often enough to measure the 1 s of AC1 and AC8. */
const soon = (timeout = 10_000) => ({ timeout, intervals: [20] })
const highlighted = (page: Page) => editorContent(page).locator('.spec-comment-range')
const highlightText = (page: Page) => highlighted(page).allTextContents().then(texts => texts.join(''))
const threadView = (page: Page) => page.locator('[data-comment-thread-view]')
/**
 * When the page has so many of these for the first time, by the clock that all browsers of the machine share. The page tells the time
 * itself: a question from outside, behind other questions, comes a few hundred milliseconds later on a busy machine.
 */
const shownAt = (page: Page, selector: string, count: number): Promise<number> =>
  page.evaluate(({ selector, count }) => new Promise<number>((resolve) => {
    const isShown = () => document.querySelectorAll(selector).length === count
    if (isShown()) return resolve(Date.now())
    const changes = new MutationObserver(() => {
      if (!isShown()) return
      changes.disconnect()
      resolve(Date.now())
    })
    changes.observe(document, { subtree: true, childList: true, attributes: true })
  }), { selector, count })

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId }
}

async function threads(team: SpecsTeam, documentId: string): Promise<SpecCommentThread[]> {
  return (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
}

async function displayName(team: SpecsTeam, target: EditorSpec, userId: string): Promise<string> {
  const { items } = await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { limit: 100 } })
  const name = items.find(m => m.userId === userId)?.displayName
  if (!name) throw new Error(`no display name for ${userId}`)
  return name
}

/** Records every dialog the page opens (none may). */
function dialogGuard(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  return dialogs
}

test('a triple click selects the paragraph, also where the menu beside the selected word comes up below the pointer', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target } = await setUp(team, { [EDITOR]: 'editor' })
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'requirements')
  const menu = page.locator('[data-selection-menu]')
  // as in a narrow cell of a table, where the menu has no room beside the word and comes up on it
  await page.addStyleTag({ content: '[data-selection-menu] { margin: -24px 0 0 -100px }' })
  const text = editorContent(page).locator('p').filter({ hasText: WORDS })
  await text.click({ clickCount: 2, position: { x: 30, y: 8 } })
  await expect(menu).toBeVisible()
  // the pointer stays where it is
  await page.mouse.down({ clickCount: 3 })
  await page.mouse.up({ clickCount: 3 })
  await expect.poll(() => page.evaluate(() => String(getSelection()).trim())).toBe('WHEN five sign-ins fail THEN the system SHALL lock the account for 15 minutes')
  await expect(page.locator('[data-new-comment]')).toHaveCount(0)
  // and the menu takes clicks again right after
  await menu.locator('[data-document-action="comments.new"]').click()
  await expect(page.locator('[data-new-comment]')).toBeVisible()
})

test('a triple click below the text of a table cell selects that cell and not the whole table', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const long = 'why a difference is allowed '.repeat(12).trim()
  await seedDocument(team, target.documents.requirements!, `# Requirements Document\n\n| Check | Allowed | Reason |\n| --- | --- | --- |\n| Sum of prices | <0> | ${long} |\n`)
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'requirements')
  const cells = editorContent(page).locator('td')
  // what stands above the document decides whether the table is in the window; a click below it meets nothing
  await cells.nth(1).scrollIntoViewIfNeeded()
  const box = (await cells.nth(1).boundingBox())!
  // the menu of the word that the second click selects comes up where the pointer is
  const [x, y] = [box.x + box.width / 2, box.y + 44]
  await page.mouse.click(x, y, { clickCount: 2 })
  await expect(page.locator('[data-selection-menu]')).toBeVisible()
  await page.mouse.down({ clickCount: 3 })
  await page.mouse.up({ clickCount: 3 })
  await page.keyboard.type('0.01')
  await expect(cells).toHaveText(['Sum of prices', '0.01', long])
  await expect(editorContent(page).locator('th')).toHaveText(['Check', 'Allowed', 'Reason'])
})

test('AC1: a Commenter comments with Ctrl+Alt+M; an Editor sees it within 1 s, opens it from the keyboard and replies mentioning the Owner, who gets one notification and lands on the thread', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter', [EDITOR]: 'editor' })
  const commenter = team.people[COMMENTER]!.page
  const editor = team.people[EDITOR]!.page
  const owner = team.owner.page
  const ownerName = await displayName(team, target, team.owner.userId)
  await openDocument(commenter, team, target, 'requirements')
  await openDocument(editor, team, target, 'requirements')

  // The Commenter: select the words, Ctrl+Alt+M, write, post
  await selectText(commenter, WORDS)
  // the menu beside the selected words goes with them when what loads above moves the text (dev39)
  const menu = commenter.locator('[data-selection-menu]')
  await expect(menu).toBeVisible()
  const top = (await menu.boundingBox())!.y
  await commenter.evaluate(() => {
    const later = document.createElement('style')
    later.id = 'e2e-moved'
    later.textContent = '.ProseMirror { padding-top: 90px !important }'
    document.head.append(later)
  })
  await expect.poll(async () => Math.round((await menu.boundingBox())!.y - top)).toBeGreaterThan(60)
  await commenter.evaluate(() => document.getElementById('e2e-moved')?.remove())
  await commenter.keyboard.press('Control+Alt+KeyM')
  const form = commenter.locator('[data-new-comment]')
  await expect(form).toBeVisible()
  await expect(form.locator('[data-new-comment-quote]')).toHaveText(WORDS)
  await expect(form.locator('[data-comment-input]')).toBeFocused()
  // the menu beside the selected words does not stay on the text meanwhile
  await expect(commenter.locator('[data-selection-menu]')).toHaveCount(0)
  await form.locator('[data-comment-input]').fill('Is 15 minutes long enough?')
  const markedAt = shownAt(editor, '.spec-comment-range', 1)
  await form.locator('[data-comment-send]').click()
  const postedAt = Date.now()

  // The Editor sees the highlight within 1 s, underlined, with a marker: not colour alone
  await expect.poll(() => highlightText(editor), soon()).toBe(WORDS)
  const seenAfter = (await markedAt) - postedAt
  expect(seenAfter, `the Editor saw the highlight ${seenAfter} ms after the post`).toBeLessThan(1_000)
  const underline = await highlighted(editor).first().evaluate(e => getComputedStyle(e).borderBottomStyle)
  expect(underline).toBe('solid')
  const marker = editorContent(editor).locator('[data-comment-marker]')
  await expect(marker).toHaveCount(1)
  await expect(marker).toHaveAccessibleName(en('specs.comments.highlight.label_one', { name: await displayName(team, target, team.people[COMMENTER]!.userId) }))
  await expect(marker).toHaveAccessibleDescription(WORDS)
  // Keyboard: Tab reaches the marker from the text, Enter opens the thread in the Comments tab
  await marker.focus()
  await expect(marker).toBeFocused()
  await editor.keyboard.press('Enter')
  await expectPanelOpen(editor, 'comments')
  const view = threadView(editor)
  await expect(view).toBeVisible()
  await expect(view.locator('[data-comment-quote]')).toHaveText(new RegExp(WORDS))
  await expect(view.locator('[data-comment-id]')).toHaveCount(1)
  await expect(editorContent(editor).locator('.spec-comment-range-active')).toHaveText(WORDS)

  // The Editor replies with a mention picked from the list
  const reply = view.locator('[data-comment-input]').last()
  await reply.click()
  await reply.pressSequentially(`Agreed, asking @${ownerName.slice(0, 3)}`)
  const picker = view.locator('[data-mention-picker]')
  await expect(picker.locator(`[data-mention-option="${team.owner.userId}"]`)).toBeVisible()
  await reply.press('ArrowDown')
  await reply.press('ArrowUp')
  await expect(picker.locator(`[data-mention-option="${team.owner.userId}"]`)).toHaveAttribute('aria-selected', 'true')
  await reply.press('Enter')
  await expect(picker).toHaveCount(0)
  await expect(reply).toHaveValue(`Agreed, asking @${ownerName} `)
  await reply.pressSequentially('to confirm.')
  const answeredAt = shownAt(commenter, '[data-comment-thread-view] [data-comment-id]', 2)
  await reply.press('Control+Enter')
  const repliedAt = Date.now()
  await expect(view.locator('[data-comment-id]')).toHaveCount(2)
  await expect(view.locator(`[data-comment-mention="${team.owner.userId}"]`)).toHaveText(`@${ownerName}`)

  // The Commenter, whose thread is open, sees the reply within 1 s
  await expect.poll(() => threadView(commenter).locator('[data-comment-id]').count(), soon()).toBe(2)
  const replySeen = (await answeredAt) - repliedAt
  expect(replySeen, `the Commenter saw the reply ${replySeen} ms after it was sent`).toBeLessThan(1_000)

  // Stored once each, in order
  const [stored] = await threads(team, documentId)
  expect(stored!.comments.map(c => [c.authorUserId, c.mentions])).toEqual([[team.people[COMMENTER]!.userId, []], [team.people[EDITOR]!.userId, [team.owner.userId]]])

  // The Owner: one mention, read from the inbox. The notice holds no comment words; its line says which question it is about, not the answer
  const mentions = async () => (await clientOf(team).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50 } })).items.filter((n: NotificationItem) => n.type === 'specs.comment.mentioned')
  await expect.poll(async () => (await mentions()).length, { timeout: 15_000 }).toBe(1)
  await holds(async () => (await mentions()).length, 1, 1_000, 'one mention notification')
  const [notice] = await mentions()
  expect(JSON.stringify(notice)).not.toContain('Agreed')
  expect(JSON.stringify(notice!.payload)).not.toContain(stored!.comments[0]!.body)
  expect(notice!.comment).toBe(stored!.comments[0]!.body)
  await openInbox(owner, team)
  await expect(owner.locator('[data-inbox-item]').filter({ has: owner.locator(`[data-inbox-link][href*="thread=${stored!.id}"]`) }).locator('[data-inbox-detail]')).toHaveText(`“${stored!.comments[0]!.body}”`)
  const link = owner.locator('[data-inbox-item]').filter({ has: owner.locator(`[data-inbox-link][href*="thread=${stored!.id}"]`) }).locator('[data-inbox-link]')
  await expect(link).toHaveAttribute('href', `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}?thread=${stored!.id}`)
  await link.click()
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(owner.locator(`[data-comment-thread-view="${stored!.id}"]`)).toBeVisible()
  await expect(editorContent(owner).locator('.spec-comment-range-active')).toHaveText(WORDS)
  await expect(editorContent(owner).locator('.spec-comment-range-active')).toBeInViewport()

  // Unread: the Owner opened it, so its dot is gone, also after a reload
  await owner.locator('[data-comment-close]').click()
  await expect(owner.locator(`[data-comment-thread-item="${stored!.id}"]`)).not.toHaveAttribute('data-comment-unread', /.*/)
  // the service has to know it first: what a page still has to send goes with it when it is loaded anew
  await expect.poll(async () => (await threads(team, documentId))[0]!.unread, soon()).toBe(false)
  await owner.goto(specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'))
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await openPanel(owner, 'comments')
  await expect(owner.locator(`[data-comment-thread-item="${stored!.id}"]`)).toBeVisible()
  await expect(owner.locator(`[data-comment-thread-item="${stored!.id}"]`)).not.toHaveAttribute('data-comment-unread', /.*/)
  await expectNoSeriousViolations(editor)
  await expectNoSeriousViolations(owner)
})

test('AC3, AC4: Resolve hides the highlight and Reopen brings it back; deleting the anchored words orphans the thread, which can still be resolved', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  const made = await clientOf(team, team.people[EDITOR]!).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Too short?' },
  })
  await openDocument(editor, team, target, 'requirements')
  await expect.poll(() => highlightText(editor), soon()).toBe(WORDS)
  await openPanel(editor, 'comments')
  await editor.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  const view = threadView(editor)

  await view.locator('[data-comment-resolve]').click()
  await expect(view).toHaveAttribute('data-comment-status', 'resolved')
  await expect(highlighted(editor)).toHaveCount(0)
  await expect(editorContent(editor).locator('[data-comment-marker]')).toHaveCount(0)
  await view.locator('[data-comment-close]').click()
  await expect(editor.locator(`[data-comment-thread-item="${made.id}"]`)).toHaveCount(0)
  await editor.locator('[data-comments-filter="resolved"]').click()
  await editor.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  await expect(view).toContainText(en('specs.comments.thread.resolvedBy', { name: '' }).trim())
  // the answer takes its time, and the Editor goes on in the text: Resolve does not take the focus from there
  await editor.route(/\/comment-threads\/[^/]+\/reopen$/, async (route) => {
    const answer = await route.fetch()
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await route.fulfill({ response: answer })
  })
  await view.locator('[data-comment-reopen]').click()
  await expect(view).toHaveAttribute('data-comment-status', 'open')
  await expect.poll(() => highlightText(editor), soon()).toBe(WORDS)
  await selectText(editor, WORDS)
  await expect(view.locator('[data-comment-resolve]')).toBeEnabled()
  await holds(() => editorContent(editor).evaluate((text) => text === document.activeElement), true, 500, 'the focus in the text')

  // The Editor deletes the commented words: once the document is stored, the thread is orphaned with its quote
  await editor.keyboard.press('Backspace')
  await expect(highlighted(editor)).toHaveCount(0)
  await expect.poll(async () => (await threads(team, documentId))[0]!.orphanedAt !== null, { timeout: 40_000, intervals: [500] }).toBe(true)
  await expect(view).toHaveAttribute('data-comment-orphaned', '', { timeout: 10_000 })
  await expect(view.locator('[data-comment-orphaned-note]')).toContainText(en('specs.comments.thread.orphaned'))
  await expect(view.locator('[data-comment-orphaned-note]')).toContainText(WORDS)
  await view.locator('[data-comment-resolve]').click()
  await expect(view).toHaveAttribute('data-comment-status', 'resolved')
  expect((await threads(team, documentId))[0]!.status).toBe('resolved')
})

test('somebody answers a comment in the text: it stays on the new words and says what they were, for who reads along, after a reload and at another place of the document', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const [editor, asker] = [team.people[EDITOR]!.page, team.people[COMMENTER]!.page]
  const made = await clientOf(team, team.people[COMMENTER]!).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: '15 minutes', prefix: 'lock the account for ', suffix: '' } }, body: 'Why so long?' },
  })
  await openDocument(asker, team, target, 'requirements')
  await openPanel(asker, 'comments')
  await asker.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  const note = threadView(asker).locator('[data-comment-changed-note]')
  await expect.poll(() => highlightText(asker), soon()).toBe('15 minutes')
  await expect(note).toHaveCount(0)

  await openDocument(editor, team, target, 'requirements')
  await expect.poll(() => highlightText(editor), soon()).toBe('15 minutes')
  // the other criterion says 15 minutes as well
  await selectText(editor, '15 minutes')
  await editor.keyboard.type('an hour', { delay: 10 })
  for (const page of [editor, asker]) await expect.poll(() => highlightText(page), soon()).toBe('an hour')
  await expect(note).toHaveText(`${en('specs.comments.thread.textChanged')}15 minutes`)
  await expect(threadView(asker).locator('[data-comment-quote]')).toContainText('an hour')

  // as it was, and cut and pasted below the other: it is stored at its new place, where it is answered again
  await editor.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => highlightText(asker), soon()).toBe('15 minutes')
  await expect(note).toHaveCount(0)
  await caretAtEndOf(editor, WORDS)
  // the whole criterion, word by word past the comment's own marker: with the key for a paragraph Safari takes one line of it
  const chosen = () => editor.evaluate(() => getSelection()!.toString())
  for (let word = 0; word < 20 && !(await chosen()).startsWith('WHEN'); word++) await editor.keyboard.press('ControlOrMeta+Shift+ArrowLeft')
  await expect.poll(chosen).toBe(`WHEN five sign-ins fail THEN the system SHALL ${WORDS}`)
  await editor.keyboard.press('ControlOrMeta+x')
  await expect(highlighted(editor)).toHaveCount(0)
  await caretAtEndOf(editor, 'refuse it')
  await editor.keyboard.press('Enter')
  await editor.keyboard.press('ControlOrMeta+v')
  await expect(editorContent(editor).locator('li').last()).toContainText(WORDS)
  await expect.poll(() => highlightText(asker), soon()).toBe('15 minutes')
  await expect.poll(async () => JSON.stringify((await threads(team, documentId))[0]!.anchor) !== JSON.stringify(made.anchor), { timeout: 40_000, intervals: [500] }).toBe(true)
  await caretAtEndOf(editor, WORDS)
  for (let word = 0; word < 2; word++) await editor.keyboard.press('ControlOrMeta+Shift+ArrowLeft')
  await editor.keyboard.type('one day', { delay: 10 })
  for (const page of [editor, asker]) await expect.poll(() => highlightText(page), soon()).toBe('one day')
  await asker.reload()
  await openPanel(asker, 'comments')
  await expect.poll(() => highlightText(asker), soon(20_000)).toBe('one day')
  await expect(asker.locator(`[data-comment-thread-item="${made.id}"] [data-comment-text-changed]`)).toHaveText(en('specs.comments.panel.textChanged'))
  expect((await threads(team, documentId))[0]).toMatchObject({ orphanedAt: null, anchor: { quote: { exact: '15 minutes' } } })
})

test('the commented words stand in another sentence too: deleted, the comment does not go there, and with an undo it is at its own place again, for everybody', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  await seedDocument(team, documentId, `${REQUIREMENTS}3. WHERE a team has rules of its own THE system SHALL not ${WORDS}\n`)
  const [editor, asker] = [team.people[EDITOR]!.page, team.people[COMMENTER]!.page]
  const criterion = (page: Page) => editorContent(page).locator('li').filter({ hasText: 'five sign-ins fail' })
  const isAtItsPlace = (page: Page) => expect.poll(() => criterion(page).locator('.spec-comment-range').allTextContents().then((texts) => texts.join('')), soon(20_000)).toBe(WORDS)
  await openDocument(asker, team, target, 'requirements')
  // the first one of them
  await selectText(asker, WORDS)
  await asker.keyboard.press('Control+Alt+KeyM')
  await asker.locator('[data-new-comment] [data-comment-input]').fill('Why so long?')
  await asker.locator('[data-new-comment] [data-comment-send]').click()
  await isAtItsPlace(asker)

  await openDocument(editor, team, target, 'requirements')
  await isAtItsPlace(editor)
  await selectText(editor, WORDS)
  await editor.keyboard.press('Backspace')
  await expect.poll(async () => (await threads(team, documentId))[0]!.orphanedAt !== null, { timeout: 40_000, intervals: [500] }).toBe(true)
  for (const page of [editor, asker]) await expect(highlighted(page)).toHaveCount(0)
  await expect(threadView(asker).locator('[data-comment-orphaned-note]')).toContainText(en('specs.comments.thread.orphaned'))

  await editor.keyboard.press('ControlOrMeta+z')
  for (const page of [editor, asker]) await isAtItsPlace(page)
  await expect.poll(async () => (await threads(team, documentId))[0]!.orphanedAt, { timeout: 40_000, intervals: [500] }).toBeNull()
  await asker.reload()
  await isAtItsPlace(asker)
  await expect(highlighted(asker)).toHaveCount(1)
})

test('a long discussion opens with its first and its newest answers; a notice leads to what is new in the open document, and says nothing of what the person has before them', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const page = team.owner.page
  const [owner, editor, asker] = [clientOf(team), clientOf(team, team.people[EDITOR]!), clientOf(team, team.people[COMMENTER]!)]
  const made = await asker.call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: '15 minutes', prefix: 'lock the account for ', suffix: '' } }, body: 'Why so long?' },
  })
  const answer = (by: typeof owner, body: string) => by.call('specs.comments.reply', { params: { orgId: team.orgId, threadId: made.id }, body: { body } })
  for (let n = 1; n <= 12; n++) await answer([owner, editor, asker][n % 3]!, `Answer ${n}`)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'comments')
  const line = page.locator(`[data-comment-thread-item="${made.id}"] button`)
  const comments = threadView(page).locator('[data-comment-id]')
  const news = threadView(page).locator('[data-comment-new-from]')
  // the same people are in other tests at this moment: a notice from there names its organisation
  const toasts = page.locator('[data-sonner-toast]').filter({ hasNotText: /E2E \d+ [\da-f]{8}/ })

  // the first one and the last ones; the others come for a button, and the keyboard goes on at the first of them
  await line.press('Enter')
  await expect(comments).toHaveCount(5)
  await expect(comments.nth(0)).toContainText('Why so long?')
  await expect(comments.nth(1)).toContainText('Answer 9')
  await expect(news).toHaveCount(0)
  const earlier = threadView(page).locator('[data-comment-show-earlier]')
  await expect(earlier).toHaveText(en('specs.comments.thread.showEarlier_other').replace('{{formatted}}', '8'))
  await earlier.press('Enter')
  await expect(comments).toHaveCount(13)
  await expect(comments.nth(1)).toBeFocused()
  await expect(comments.nth(1)).toContainText('Answer 1')
  // closed with the keyboard: back at its line of the list
  await threadView(page).locator('[data-comment-close]').press('Enter')
  await expect(threadView(page)).toHaveCount(0)
  await expect(line).toBeFocused()

  // two more: the notice leads to the thread, though the document was open all the time
  await expect.poll(async () => (await threads(team, documentId))[0]!.unread, soon()).toBe(false)
  await answer(editor, 'New one')
  await answer(asker, 'New two')
  // both are here before the thread opens; one that comes to an open thread stands there beside the others
  await expect(line).toContainText('14')
  // notices lie on each other, and one of another test can be in front: with the mouse on them each has a place of its own
  await expect(toasts).not.toHaveCount(0)
  await page.locator('[data-sonner-toast][data-front="true"]').hover()
  await expect(toasts.first()).toHaveAttribute('data-expanded', 'true')
  await toasts.getByRole('button', { name: en('web.notifications.toast.view') }).first().click()
  await expect(news).toHaveText(en('specs.comments.thread.newSince'))
  await expect(comments.filter({ has: page.locator('[data-comment-new-from]') })).toContainText('New one')
  await expect(comments).toHaveCount(5)
  await expect(comments.last()).toContainText('New two')
  await expect(toasts).toHaveCount(0)

  // one that comes while the person writes theirs: it stands in the thread, so no notice covers it, and their box stays in sight
  const box = threadView(page).locator('textarea')
  await box.click()
  await page.keyboard.type('I will ask')
  await answer(editor, 'New three')
  await expect(comments.last()).toContainText('New three')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('I will ask')
  await expect(box).toBeInViewport({ ratio: 1 })
  // it is read as well: nothing waits in the inbox
  await expect.poll(async () => (await owner.call('me.notifications.list', { query: { orgId: team.orgId, unreadOnly: 'true' } })).items.filter((i: NotificationItem) => i.type.startsWith('specs.comment.')).length, soon()).toBe(0)
  await expect(toasts).toHaveCount(0)
  await expect(news).toHaveCount(1)
})

test('whoever approves reads which questions are open and goes to one; months after its answer it is found at its place, with what stood there', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const page = team.owner.page
  const [owner, editor, asker] = [clientOf(team), clientOf(team, team.people[EDITOR]!), clientOf(team, team.people[COMMENTER]!)]
  const ask = (by: typeof owner, exact: string, body: string) =>
    by.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact, prefix: '', suffix: '' } }, body } })
  const settle = (threadId: string) => owner.call('specs.comments.resolve', { params: { orgId: team.orgId, threadId }, body: {} })
  // asked in another order than that of the text
  const late = await ask(editor, 'refuse it', 'And what do they read then?')
  const minutes = await ask(asker, WORDS, 'Why **15** minutes?')
  await openDocument(page, team, target, 'requirements')
  await expect.poll(() => highlighted(page).count(), soon()).toBe(2)

  await pressStep(page, 'requirements', 'approve')
  const dialog = page.getByRole('dialog')
  const line = dialog.locator('[data-approve-comments]')
  await expect(line).toHaveAttribute('data-approve-comments', '2')
  await expect(line.locator('[data-approve-comment]')).toHaveCount(2)
  await expect(line.locator(`[data-approve-comment="${minutes.id}"]`)).toContainText('Why 15 minutes?')
  await expectNoSeriousViolations(page)
  await line.locator(`[data-approve-comment="${minutes.id}"]`).press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(threadView(page)).toHaveAttribute('data-comment-thread-view', minutes.id)
  await expect(threadView(page).locator('h3')).toBeFocused()

  // the answer is written into the text, and both are settled
  await threadView(page).locator('[data-comment-close]').click()
  await selectText(page, '15 minutes')
  await page.keyboard.type('5 minutes', { delay: 10 })
  await settle(late.id)
  await settle(minutes.id)
  await expect(highlighted(page)).toHaveCount(0)

  // months later: the settled ones stand in the order of the text, and the open one shows its place
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'comments')
  await page.locator('[data-comments-filter="resolved"]').click()
  const items = page.locator('[data-comment-thread-item]')
  await expect.poll(() => items.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.commentThreadItem)), soon()).toEqual([minutes.id, late.id])
  await expect(items.first().locator('[data-comment-text-changed]')).toBeVisible()
  await expect(highlighted(page)).toHaveCount(0)
  await items.first().getByRole('button').click()
  await expect.poll(() => highlightText(page), soon()).toBe('lock the account for 5 minutes')
  await expect(threadView(page).locator('[data-comment-changed-note]')).toContainText(WORDS)
  await expect(threadView(page).locator('[data-comment-quote]')).toBeEnabled()
  await threadView(page).locator('[data-comment-close]').click()
  await expect(highlighted(page)).toHaveCount(0)
})

test('whoever approves reads a question that somebody asked after an agent had left more findings than one page of the list holds', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const [org, owner] = [literal(team.orgId), literal(team.owner.userId)]
  await systemSql([
    `with t as (insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at)
       select gen_random_uuid(), ${org}, ${literal(target.project.id)}, ${literal(documentId)}, '{"type": "document"}'::jsonb, ${owner}, now() - make_interval(mins => 200 - n) from generate_series(1, 130) n returning id, created_at)
     insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, created_at) select gen_random_uuid(), ${org}, id, ${owner}, 'agent', 'A finding of a check', created_at from t`,
  ])
  const { id } = await clientOf(team, team.people[COMMENTER]!).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Why **15** minutes?' },
  })
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  await pressStep(page, 'requirements', 'approve')
  const dialog = page.getByRole('dialog')
  const line = dialog.locator('[data-approve-comments]')
  await expect(line).toHaveAttribute('data-approve-comments', '131')
  await expect(line.locator('[data-approve-comment]')).toHaveCount(3)
  await expect(line.locator('[data-approve-comment]').first()).toHaveAttribute('data-approve-comment', id)
  await expect(line.locator('[data-approve-comment]').first()).toContainText('Why 15 minutes?')
  await expect(line.locator('[data-approve-comments-all]')).toContainText('131')
  await line.locator('[data-approve-comment]').first().click()
  await expect(dialog).toHaveCount(0)
  await expect(threadView(page)).toHaveAttribute('data-comment-thread-view', id)
})

test('AC9, AC12, AC5: Copy link opens the thread for another member, and a link to one that is gone says so; unsafe Markdown shows as text with no dialog; a Viewer only reads; lost access gives the not-found page', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const unsafe = '[x](javascript:alert(1)) <img src=x onerror=alert(1)> <script>alert(1)</script>'
  const made = await clientOf(team).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: unsafe },
  })

  // Copy link, as the Owner (the clipboard is the page's own, recorded)
  await owner.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void ((window as unknown as { __copied?: string }).__copied = text) } })
  })
  await openDocument(owner, team, target, 'requirements')
  await openPanel(owner, 'comments')
  await owner.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  await owner.locator('[data-comment-copy-link]').click()
  await expect(owner.locator('[data-comment-copy-link]')).toHaveText(en('specs.comments.thread.linkCopied'))
  const copied = await owner.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? '')
  expect(copied).toBe(`${new URL(owner.url()).origin}${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}?thread=${made.id}`)
  // a browser that keeps the clipboard to itself: the address bar has the link, and the thread says so
  await owner.evaluate(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('not allowed')) } })
    document.execCommand = () => false
  })
  await owner.locator('[data-comment-copy-link]').click()
  await expect(owner.locator('[data-comment-link-copied="byHand"]')).toHaveText(en('cloud.common.copyFailed'))
  await expect(owner.locator('[data-comment-link-copied="byHand"]')).toBeInViewport()
  expect(owner.url()).toBe(copied)
  // the thread stays open and the page works on
  await expect(owner.locator('[data-comment-copy-link]')).toHaveText(en('specs.comments.thread.copyLink'))

  // The Editor opens it: the thread is open and its words are in view, highlighted
  const dialogs = dialogGuard(editor)
  await editor.setViewportSize({ width: 1280, height: 500 })
  await editor.goto(copied)
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const view = editor.locator(`[data-comment-thread-view="${made.id}"]`)
  await expect(view).toBeVisible()
  await expect(editorContent(editor).locator('.spec-comment-range-active')).toHaveText(WORDS)
  await expect(editorContent(editor).locator('.spec-comment-range-active')).toBeInViewport()

  // Unsafe Markdown: text only, no link, no image, no script, no dialog
  const body = view.locator('[data-comment-body]')
  await expect(body).toHaveText('x <img src=x onerror=alert(1)> <script>alert(1)</script>')
  await expect(body.locator('a, img, script')).toHaveCount(0)
  await holds(() => dialogs.length, 0, 500, 'a dialog')

  // A Viewer reads it: no reply box, no Resolve, no Edit or Delete
  await openDocument(viewer, team, target, 'requirements', `?thread=${made.id}`)
  const read = viewer.locator(`[data-comment-thread-view="${made.id}"]`)
  await expect(read).toBeVisible()
  await expect(read.locator('[data-comment-input], [data-comment-resolve], [data-comment-edit], [data-comment-delete]')).toHaveCount(0)
  await expect(clientOf(team, team.people[VIEWER]!).call('specs.comments.reply', { params: { orgId: team.orgId, threadId: made.id }, body: { body: 'no' } })).rejects.toMatchObject({ status: 403 })
  await expectNoSeriousViolations(viewer)

  // A link to a comment that is gone: the list says so, and the next one opens as always
  await openDocument(viewer, team, target, 'requirements', `?thread=${randomUUID()}`)
  const gone = viewer.locator('[data-comments-notice]')
  await expect(gone).toHaveText(en('specs.comments.linkGone'))
  await viewer.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  await expect(read).toBeVisible()
  await expect(gone).toHaveCount(0)

  // The Editor loses access to the project: the same link is the not-found page (the project's read answers 404)
  team.people[EDITOR]!.consoleGuard.allow(/spec-projects\/by-key\/ED/)
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: target.project.id, userId: team.people[EDITOR]!.userId } })
  await editor.goto(copied)
  await expect(editor.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible({ timeout: 15_000 })
  await expect(editor.locator('[data-comment-thread-view]')).toHaveCount(0)
})

test('#1121: Retry sends what stands in the box and empties it; a comment or reply whose answer was lost is there once', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const { page, consoleGuard } = team.people[COMMENTER]!
  consoleGuard.allow('net::ERR_CONNECTION_RESET')
  await openDocument(page, team, target, 'requirements')
  /** The next comment or reply does not get its answer, nor do the two tries the client makes itself; the server has it when `reached`. */
  let lost = 0
  let reaches = false
  await page.route(/\/comment-threads/, async (route) => {
    if (route.request().method() !== 'POST' || lost === 0) return route.fallback()
    lost -= 1
    if (reaches) await route.fetch()
    await route.abort('connectionreset')
  })
  const loseNext = (reached: boolean) => { lost = 3; reaches = reached }
  const bodies = async () => (await threads(team, documentId)).map(thread => thread.comments.map(c => c.body))

  // a new comment: stored, and its answer lost
  await selectText(page, WORDS)
  await page.keyboard.press('Control+Alt+KeyM')
  const form = page.locator('[data-new-comment]')
  await form.locator('[data-comment-input]').fill('Is 15 minutes long enough?')
  loseNext(true)
  await form.locator('[data-comment-send]').click()
  await form.locator('[data-comment-retry]').click()
  const view = threadView(page)
  await expect(view.locator('[data-comment-id]')).toHaveCount(1)
  await expect(form).toHaveCount(0)
  expect(await bodies()).toEqual([['Is 15 minutes long enough?']])

  // a reply that never got there, its words changed before Retry
  const reply = view.locator('[data-comment-input]').last()
  await reply.fill('I think so')
  loseNext(false)
  await view.locator('[data-comment-send]').last().click()
  await expect(view.locator('[data-comment-error]')).toBeVisible()
  await expect(reply).toHaveValue('I think so')
  await reply.fill('I think so.')
  await view.locator('[data-comment-retry]').click()
  await expect(view.locator('[data-comment-id]')).toHaveCount(2)
  await expect(reply).toHaveValue('')
  await expect(view.locator('[data-comment-error]')).toHaveCount(0)
  expect(await bodies()).toEqual([['Is 15 minutes long enough?', 'I think so.']])
})

test('#1500: what is written while a reply is sent, and in the moment its answer comes, stays in the box; what was sent goes', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const { page } = team.people[COMMENTER]!
  await clientOf(team, team.people[COMMENTER]!).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Too short?' },
  })
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'comments')
  await page.locator('[data-comment-thread-item] button').first().click()
  const view = threadView(page)
  const reply = view.locator('[data-comment-input]').last()
  const answered = Promise.withResolvers<void>()
  await page.route(/\/comment-threads\/[^/]+\/comments$/, async (route) => {
    const answer = await route.fetch()
    await answered.promise
    await route.fulfill({ response: answer })
  })

  await reply.fill('I think so.')
  await reply.press('Control+Enter')
  await reply.pressSequentially('And one ')
  await expect(reply).toHaveValue('I think so.And one ')
  // the person goes on writing over the moment in which the answer comes
  const writing = reply.pressSequentially('more thing, which is a little longer', { delay: 20 })
  answered.resolve()
  await writing
  await expect(reply).toHaveValue('And one more thing, which is a little longer')
  await expect(view.locator('[data-comment-id]')).toHaveCount(2)
  expect((await threads(team, documentId))[0]!.comments.map((c) => c.body)).toEqual(['Too short?', 'I think so.'])
  // the caret is behind the last word, and the next reply holds only itself
  await reply.press('Control+Enter')
  await expect(view.locator('[data-comment-id]')).toHaveCount(3)
  await expect(reply).toHaveValue('')
  expect((await threads(team, documentId))[0]!.comments.map((c) => c.body)).toEqual(['Too short?', 'I think so.', 'And one more thing, which is a little longer'])
})

test('#1116: Delete asks before the words of a comment are gone for good, and Keep it or Escape keeps them', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team, {})
  const { page } = team.owner
  const made = await clientOf(team).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Is 15 minutes long enough?' },
  })
  const bodies = async () => (await threads(team, documentId)).flatMap(thread => thread.comments.map(c => c.body))
  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'comments')
  await page.locator(`[data-comment-thread-item="${made.id}"] button`).click()
  const view = threadView(page)

  await view.locator('[data-comment-delete]').click()
  await expect(view.locator('[data-comment-delete-no]')).toBeFocused()
  await view.locator('[data-comment-delete-no]').click()
  await view.locator('[data-comment-delete]').click()
  await expect(view.locator('[data-comment-delete-ask]')).toContainText(en('specs.comments.thread.deleteAsk'))
  await page.keyboard.press('Escape')
  await expect(view.locator('[data-comment-delete-ask]')).toHaveCount(0)
  expect(await bodies()).toEqual(['Is 15 minutes long enough?'])

  await view.locator('[data-comment-delete]').click()
  await view.locator('[data-comment-delete-yes]').click()
  await expect(view).toContainText(en('specs.comments.thread.deleted'))
  expect(await bodies()).not.toContain('Is 15 minutes long enough?')
})

test('#1123: the mark of a comment in a table stands beside the words of the cell, not on them', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.design!
  await seedDocument(team, documentId, '# Design\n\n| Route | Answer |\n| --- | --- |\n| GET /pause | 200 PauseView |\n')
  await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact: '200 PauseView', prefix: '', suffix: '' } }, body: 'Which fields?' } })
  await openDocument(page, team, target, 'design')
  await expect(highlighted(page)).toHaveText('200 PauseView')
  const room = await editorContent(page).locator('.spec-comment-marker').evaluate((marker) => {
    const mark = getComputedStyle(marker, '::before')
    const end = marker.getBoundingClientRect().left + parseFloat(mark.left) + parseFloat(mark.width)
    return marker.closest('td')!.querySelector('.spec-comment-range')!.getBoundingClientRect().left - end
  })
  expect(room).toBeGreaterThanOrEqual(-1)
})

test('beside a criterion the mark of a comment and the bar of a suggestion stand left of its number, and nothing stands on the words', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const params = { orgId: team.orgId, documentId }
  await clientOf(team).call('specs.comments.createThread', { params, body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Long enough?' } })
  const measure = () =>
    editorContent(page).locator('li .spec-comment-marker').evaluate((marker) => {
      const line = marker.closest('p')!
      const box = (of: Element, part: string) => {
        const drawn = getComputedStyle(of, part)
        const left = of.getBoundingClientRect().left + parseFloat(drawn.left)
        return { left, end: left + parseFloat(drawn.width) }
      }
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
      const words = document.createRange()
      while (texts.nextNode()) {
        if (texts.currentNode.nodeValue?.trim() && !texts.currentNode.parentElement!.closest('button')) {
          words.selectNodeContents(texts.currentNode)
          break
        }
      }
      const text = words.getClientRects()[0]!.left
      const number = marker.closest('li')!.querySelector('.spec-place-number')?.getBoundingClientRect()
      return {
        mark: box(marker, '::before'),
        bar: line.classList.contains('spec-suggest-block') ? box(line, '::before') : null,
        // the number that the list counts is drawn by the browser: it takes the last 20 pixels before the words
        number: number ? { left: number.left, end: number.right } : { left: text - 20, end: text },
        text,
        isPressed: document.elementFromPoint(box(marker, '::before').left + 2, marker.getBoundingClientRect().top + 12) === marker,
      }
    })
  for (const isSuggested of [false, true]) {
    if (isSuggested) await clientOf(team).call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: WORDS } }, text: `${WORDS} at most` } })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await openDocument(page, team, target, 'requirements')
      await expect(highlighted(page).first()).toBeVisible()
      if (isSuggested) await expect(editorContent(page).locator('li .spec-suggest-block')).toHaveCount(1)
      // LNK-3: a button takes the place of the number that the list counts, a moment after the page is there
      await expect(editorContent(page).locator('.spec-place-number').first()).toBeVisible()
      // the marks are drawn anew when the numbers come: the one that is scrolled to can be gone at that moment
      await expect(() => editorContent(page).locator('li .spec-comment-marker').scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass()
      const at = await measure()
      const where = `${width} pixels, ${JSON.stringify(at)}`
      expect(at.mark.left, where).toBeGreaterThanOrEqual(0)
      expect(at.isPressed, `${where}: the mark can be pressed`).toBe(true)
      expect(at.bar === null, where).toBe(!isSuggested)
      // the mark may stand on the bar, as a flag on its pole: both are left of the number
      for (const one of [at.mark, ...(at.bar ? [at.bar] : [])]) expect(one.end, where).toBeLessThanOrEqual(at.number.left + 1)
      expect(at.number.end, where).toBeLessThanOrEqual(at.text + 1)
    }
  }
})
