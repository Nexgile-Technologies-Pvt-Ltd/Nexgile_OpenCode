/**
 * SPC-04's Suggesting mode on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1: an Editor in Suggesting replaces "15 minutes" with "30 minutes" in a criterion; the owner sees the deletion
 *   struck through and the insertion underlined within 500 ms, described as "Suggested insertion by <the editor>";
 *   the record is one replacement by the Editor with source Person; the stored Markdown keeps the before-text.
 * - AC2: a Commenter does the same; their edit is a draft until the server applied it (their socket stays read-only
 *   and sends nothing), then the owner sees it and the record names the Commenter.
 * - Typing goes on while the suggestion is being saved: the next words go behind the ones that arrived, although the
 *   sync puts the whole paragraph in anew, and somebody else writes in it meanwhile.
 * - What a Commenter corrects of their own suggestion changes that one, at once, on a slow connection and after a reload; taken away
 *   completely it is gone.
 * - A line suggested below a criterion shows the number that it gets, and is a criterion of its own once it is accepted.
 * - Undo and Redo of a Commenter: the last suggestion goes and comes back, for everyone; one that was accepted stays.
 * - A draft whose request found no connection says that it is sent when the connection is back, with Retry, and Retry
 *   sends it.
 * - What cannot be suggested is said (formatting); Enter in a paragraph is a suggested line break, and typing after it
 *   goes on suggesting. A line break is "\n" text, which typing beside it in Editing keeps too (the page reads typing
 *   back with line breaks as text: `LineBreaksAsText`).
 * - Accessibility: not colour alone (underline, strikethrough, a margin marker), each run described, and axe finds no
 *   serious or critical issue on a page with suggestions.
 */
import type { Page } from '@playwright/test'
import type { Suggestion } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gate } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { clientOf, expect, openInbox, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorSpec, openDocument, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { chooseMode, modesOffered } from './support/document-actions.ts'
import { expectPanelOpen, openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'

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

/**
 * The text of every suggested insertion (or deletion) on the page, joined: the parts the marks view draws inside `<ins>`
 * and `<del>`, so a remote caret's name label drawn inside the mark is not part of it, and a caret that splits a run
 * in two does not split the text.
 */
const marked = (page: Page, part: 'insert' | 'delete') => editorContent(page).locator(`.spec-suggest-part[data-suggest-part="${part}"]`).allTextContents().then(texts => texts.join(''))
const inserted = (page: Page) => marked(page, 'insert')
const deleted = (page: Page) => marked(page, 'delete')
/** Polls often enough to measure the 500 ms of AC1. */
const soon = (timeout = 10_000) => ({ timeout, intervals: [20] })
const mode = (page: Page) => page.locator('[data-editor-mode]').getAttribute('data-editor-mode')

async function pending(team: SpecsTeam, documentId: string): Promise<Suggestion[]> {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId }
}

/** Selects `text` and types `typed` over it, as a person does. */
async function replace(page: Page, text: string, typed: string): Promise<void> {
  await selectText(page, text)
  await page.keyboard.type(typed)
}

test('AC1: an Editor suggests a replacement; the owner sees it struck and underlined within 500 ms, by the Editor, with source Person', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(editor, team, target, 'requirements')
  expect(await mode(editor)).toBe('editing')
  // Suggesting is no longer "Coming soon"
  expect(await modesOffered(editor)).toContain('suggesting')
  await editor.keyboard.press('Control+Alt+KeyS')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')

  await replace(editor, '15 minutes', '30 minutes')
  const typedAt = Date.now()
  await expect.poll(() => inserted(owner), soon(5_000)).toBe('30 minutes')
  await expect.poll(() => deleted(owner), soon()).toBe('15 minutes')
  const seenAfter = Date.now() - typedAt
  expect(seenAfter, `the owner saw the suggestion ${seenAfter} ms after the last keystroke`).toBeLessThan(500)
  // the Editor's own page shows the same marks; nothing was edited directly
  await expect.poll(() => inserted(editor), soon()).toBe('30 minutes')
  await expect.poll(() => deleted(editor), soon()).toBe('15 minutes')

  // one record: a replacement by the Editor, source Person, its texts filled from the marks
  await expect.poll(async () => (await pending(team, documentId)).map(s => ({ kind: s.kind, source: s.source, author: s.authorUserId, before: s.beforeText, after: s.afterText })), { timeout: 15_000 }).toEqual([
    { kind: 'replace', source: 'person', author: team.people[EDITOR]!.userId, before: '15 minutes', after: '30 minutes' },
  ])
  const [record] = await pending(team, documentId)
  // described with who proposed it, and marked in the margin: not colour alone
  await expect(owner.locator(`[aria-description="${en('specs.suggestions.marks.insertionBy', { name: record!.authorName! })}"]`)).toHaveText('30 minutes', { timeout: 10_000 })
  await expect(owner.locator(`[aria-description="${en('specs.suggestions.marks.deletionBy', { name: record!.authorName! })}"]`)).toHaveText('15 minutes')
  await expect(editorContent(owner).locator('.spec-suggest-block')).toHaveCount(1)
  const looks = await owner.locator('.spec-suggest-part[data-suggest-part="insert"]').first().evaluate(e => getComputedStyle(e).textDecorationLine)
  expect(looks).toContain('underline')
  const struck = await owner.locator('.spec-suggest-part[data-suggest-part="delete"]').first().evaluate(e => getComputedStyle(e).textDecorationLine)
  expect(struck).toContain('line-through')
  // the Markdown is the text before the suggestion
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
  await expectNoSeriousViolations(owner)
  await expectNoSeriousViolations(editor)
})

/** The suggestions that this person sends wait until `open()`. `asked()`: how many are on their way or were. */
async function holdSuggestions(page: Page, team: SpecsTeam, documentId: string): Promise<{ open: () => void; asked: () => number }> {
  const held = gate()
  let asked = 0
  await page.route(`**/api/v1/orgs/${team.orgId}/documents/${documentId}/suggestions`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    asked++
    await held.promise
    return route.fallback()
  })
  return { open: held.open, asked: () => asked }
}

test('AC2: a Commenter suggests the same; it reaches others only once the server applied it, and names the Commenter', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')
  // a Commenter opens in Suggesting, on a socket that lets them read only
  expect(await mode(commenter)).toBe('suggesting')
  await expect(collabStatus(commenter)).toHaveAttribute('data-collab-status', 'read-only')
  await expect(editorContent(commenter)).toHaveAttribute('contenteditable', 'true')

  const held = await holdSuggestions(commenter, team, documentId)
  await selectText(commenter, '15 minutes')
  // at once, as from a keyboard that puts in whole words: what counts here is the way of one draft
  await commenter.keyboard.insertText('half an hour')
  // a draft: struck and typed on the Commenter's page only
  await expect(commenter.locator('.spec-suggest-draft-delete')).toHaveText('15 minutes')
  await expect(commenter.locator('.spec-suggest-draft-insert')).toHaveText('half an hour')
  expect(await inserted(owner)).toBe('')
  // sent 800 ms after typing stops; the marks come back from the server for everyone
  await expect.poll(() => held.asked(), soon()).toBe(1)
  await expect(commenter.locator('.spec-suggest-draft-insert')).toHaveText('half an hour')
  held.open()
  await expect.poll(() => inserted(owner), soon()).toBe('half an hour')
  await expect.poll(() => deleted(owner), soon()).toBe('15 minutes')
  await expect.poll(() => inserted(commenter), soon()).toBe('half an hour')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  // nothing went over the Commenter's own socket: still read-only, nothing waiting to be sent, no unsent banner
  await expect(collabStatus(commenter)).toHaveAttribute('data-collab-status', 'read-only')
  await expect(commenter.locator('[data-unsent-banner]')).toHaveCount(0)

  const items = await pending(team, documentId)
  expect(items.map(s => ({ kind: s.kind, source: s.source, author: s.authorUserId, before: s.beforeText, after: s.afterText }))).toEqual([
    { kind: 'replace', source: 'person', author: team.people[COMMENTER]!.userId, before: '15 minutes', after: 'half an hour' },
  ])
  await expect(owner.locator(`[aria-description="${en('specs.suggestions.marks.insertionBy', { name: items[0]!.authorName! })}"]`)).toHaveText('half an hour', { timeout: 10_000 })
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
  await expectNoSeriousViolations(commenter)
})

test('a Commenter undoes and redoes what they suggested, one after the other; what was accepted meanwhile stays, and the page says so', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const { page: commenter, consoleGuard } = team.people[COMMENTER]!
  // the suggestion that was accepted cannot be taken back
  consoleGuard.allow(/\/withdraw$/)
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')
  const both = async (text: string, struck: string) => {
    for (const page of [owner, commenter]) {
      await expect.poll(() => inserted(page), soon()).toBe(text)
      await expect.poll(() => deleted(page), soon()).toBe(struck)
    }
    await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  }

  await selectText(commenter, '15 minutes')
  await commenter.keyboard.insertText('half an hour')
  await both('half an hour', '15 minutes')
  await caretAtEndOf(commenter, 'without a password.')
  await commenter.keyboard.insertText(' They work once.')
  await both(' They work once.half an hour', '15 minutes')

  await commenter.keyboard.press('ControlOrMeta+z')
  await both('half an hour', '15 minutes')
  await commenter.keyboard.press('ControlOrMeta+z')
  await both('', '')
  // everybody sees the text a moment before the record of the suggestion is written
  await expect.poll(() => pending(team, documentId), { timeout: 10_000 }).toEqual([])
  await commenter.keyboard.press('ControlOrMeta+Shift+z')
  await both('half an hour', '15 minutes')
  await commenter.keyboard.press('ControlOrMeta+Shift+z')
  await both(' They work once.half an hour', '15 minutes')
  // what is typed and not sent yet goes first
  await commenter.keyboard.type(' x')
  await commenter.keyboard.press('ControlOrMeta+z')
  await both(' They work once.half an hour', '15 minutes')
  // nobody has to be told what they did themselves
  await expect(commenter.getByText(/took back/)).toHaveCount(0)

  const lastOf = async () => (await pending(team, documentId)).find((s) => s.afterText === ' They work once.')
  await expect.poll(lastOf, { timeout: 10_000 }).toBeDefined()
  const last = (await lastOf())!
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: last.id } })
  await both('half an hour', '15 minutes')
  await commenter.keyboard.press('ControlOrMeta+z')
  await expect(commenter.getByRole('alert').filter({ hasText: en('specs.suggestions.errors.alreadyDecided') })).toBeVisible()
  await expect(editorContent(commenter)).toContainText('without a password. They work once.')
  await commenter.keyboard.press('ControlOrMeta+z')
  await both('', '')
  expect(await storedMarkdown(team, documentId)).toContain('without a password. They work once.')
})

test('a Commenter types on while the first words are being saved, and the owner writes in the same line: every word stands where it was typed', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')
  const held = await holdSuggestions(commenter, team, documentId)

  await replace(commenter, '15 minutes', '30 minut')
  await expect.poll(() => held.asked(), soon()).toBe(1)
  await commenter.keyboard.type('e')
  await expect(commenter.locator('.spec-suggest-draft-insert')).toHaveText(['30 minut', 'e'])
  // the owner's words land in the same paragraph, before and behind the drafts
  await selectText(owner, 'WHEN the link')
  await owner.keyboard.press('ArrowRight')
  await owner.keyboard.type(' in the mail')
  await caretAtEndOf(owner, 'SHALL refuse it')
  await owner.keyboard.type(' and say why')
  await expect(editorContent(commenter)).toContainText('WHEN the link in the mail is older than')
  await expect(editorContent(commenter)).toContainText('SHALL refuse it and say why')
  // longer than the pause after which words are sent: they wait behind the first, and are one piece with what comes next
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  expect(held.asked()).toBe(1)
  await commenter.keyboard.type('s')
  await expect(commenter.locator('.spec-suggest-draft-insert')).toHaveText(['30 minut', 'es'])

  held.open()
  await expect.poll(() => inserted(owner), soon()).toBe('30 minutes')
  await expect.poll(() => deleted(owner), soon()).toBe('15 minutes')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  // the caret is behind the last letter: what comes next goes on there
  await commenter.keyboard.type(' or more')
  await expect.poll(() => inserted(owner), soon()).toBe('30 minutes or more')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  // the Commenter's name stands at their caret, behind the last letter
  await expect(editorContent(owner)).toHaveText(/WHEN the link in the mail is older than 15 minutes30 minutes or more(Mia Member)? THEN the system SHALL refuse it and say why/)

  const items = await pending(team, documentId)
  // one text, however many requests brought it: there is one thing to decide
  expect(items.map((s) => [s.kind, s.beforeText, s.afterText])).toEqual([['replace', '15 minutes', '30 minutes or more']])
})

test('a Commenter corrects what they suggested, at once, while it is on its way, and after the page was opened again: it stays one suggestion', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')
  const says = async (words: string, struck = '15 minutes') => {
    for (const page of [owner, commenter]) {
      await expect.poll(() => inserted(page), soon()).toBe(words)
      await expect.poll(() => deleted(page), soon()).toBe(struck)
    }
    await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  }
  const waiting = () => pending(team, documentId).then((items) => items.map((s) => [s.kind, s.beforeText, s.afterText]))

  // a slip that they see after it was saved
  await replace(commenter, '15 minutes', '30 minuts')
  await says('30 minuts')
  await commenter.keyboard.press('Backspace')
  await says('30 minut')
  await commenter.keyboard.type('es')
  await says('30 minutes')
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([['replace', '15 minutes', '30 minutes']])

  // a word of it taken back while it is on its way: the word goes, and no letter before it
  const held = await holdSuggestions(commenter, team, documentId)
  await commenter.keyboard.type(' or why')
  await expect.poll(() => held.asked(), soon()).toBe(1)
  await commenter.keyboard.press(process.platform === 'darwin' ? 'Alt+Backspace' : 'Control+Backspace')
  await expect(editorContent(commenter)).not.toContainText('why')
  await commenter.keyboard.type('so')
  held.open()
  await says('30 minutes or so')
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([['replace', '15 minutes', '30 minutes or so']])

  // each Undo takes back one change of it; Redo makes it again
  await commenter.keyboard.press('ControlOrMeta+z')
  await commenter.keyboard.press('ControlOrMeta+z')
  await says('30 minutes')
  await commenter.keyboard.press('ControlOrMeta+Shift+z')
  await commenter.keyboard.press('ControlOrMeta+Shift+z')
  await says('30 minutes or so')

  // the next day, on a page that knows nothing of it
  await commenter.reload()
  await expect(commenter.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => inserted(commenter), soon(10_000)).toBe('30 minutes or so')
  await selectText(commenter, '30')
  await commenter.keyboard.type('45')
  await says('45 minutes or so')
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([['replace', '15 minutes', '45 minutes or so']])

  // the one who decides has one thing to decide, which reads as it was meant
  await openPanel(owner, 'suggestions')
  await expect(pendingItems(owner.locator('[data-suggestions-panel]'))).toHaveCount(1)
  const [only] = await pending(team, documentId)
  await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: only!.id } })
  await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toContain('older than 45 minutes or so THEN')

  // what they take away again completely is no suggestion
  await caretAtEndOf(commenter, 'without a password.')
  await commenter.keyboard.type(' It')
  await expect.poll(() => inserted(owner), soon()).toBe(' It')
  for (let i = 0; i < 3; i++) await commenter.keyboard.press('Backspace')
  await says('', '')
  await expect.poll(waiting, { timeout: 10_000 }).toEqual([])
  expect(await storedMarkdown(team, documentId)).toContain('without a password.\n')
})

test('a Commenter suggests a criterion with Enter below the last one: it shows the number that it gets, and is a criterion of its own once it is accepted', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')
  await caretAtEndOf(commenter, 'SHALL refuse it')
  await commenter.keyboard.press('Enter')
  await commenter.keyboard.type('WHEN a link is used twice THEN the system SHALL say so')
  for (const page of [owner, commenter]) await expect(editorContent(page).locator('[data-new-item]')).toHaveAttribute('data-new-item', '2.', { timeout: 15_000 })
  // "No test" is said of the criterion above: it stands behind its words, not behind the ones that are suggested below it
  const isBehindItsOwn = () => editorContent(owner).evaluate((text) => {
    const [mark, words] = [text.querySelector('[data-criterion-tests="1.1"]'), text.querySelector('[data-new-item]')]
    return mark !== null && words !== null && (mark.compareDocumentPosition(words) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  })
  await expect.poll(isBehindItsOwn, { timeout: 15_000 }).toBe(true)
  const before = (await editorContent(owner).locator('[data-new-item]').boundingBox())!
  expect(await storedMarkdown(team, documentId)).not.toContain('used twice')

  await openPanel(owner, 'suggestions')
  const [item, ...others] = await pendingItems(owner.locator('[data-suggestions-panel]')).all()
  expect(others).toEqual([])
  await item!.locator('[data-suggestion-accept]').click()
  const criteria = editorContent(owner).locator('li', { hasText: 'THEN the system SHALL' })
  await expect(criteria).toHaveCount(2)
  // the mark of a criterion without a test comes when the tests are read, now before this line and now after it
  await expect(criteria.nth(1)).toHaveText(new RegExp(`^WHEN a link is used twice THEN the system SHALL say so\\s*(${en('specs.tests.criterion.none')})?$`))
  await expect(editorContent(commenter).locator('li', { hasText: 'THEN the system SHALL' })).toHaveCount(2)
  // the words stay where they were read
  await holds(async () => Math.abs((await criteria.nth(1).boundingBox())!.y - before.y) < 24, true, 1_000, 'the words where they were read')
  await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toContain('SHALL refuse it\n2. WHEN a link is used twice THEN the system SHALL say so\n')
  await expectNoSeriousViolations(owner)
})

test('in a list whose criteria carry quality targets a Commenter suggests a further criterion, and one that goes takes its target with it; a heading says where to ask for more', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const [first, second, third] = ['WHEN a link is sent THEN the system SHALL say so', 'WHEN a link is lost THEN the system SHALL send another one', 'WHEN a link is used twice THEN the system SHALL refuse it']
  const document = (...criteria: string[]) => ['# Requirements Document', '', '## Requirements', '', '### Requirement 1: Sign in', '', '#### Acceptance Criteria', '', ...criteria, ''].join('\n')
  const targetLine = (seconds: number) => `   - _Quality target: 95 percent within ${seconds} seconds_`
  await seedDocument(team, documentId, document(`1. ${first}`, targetLine(2), `2. ${second}`, targetLine(5)))
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(commenter, team, target, 'requirements')

  await caretAtEndOf(commenter, 'Acceptance Criteria')
  await commenter.keyboard.press('Enter')
  await expect(commenter.locator('[data-paste-refused]')).toHaveText(en('specs.suggestions.refused.structureHere'))

  await caretAtEndOf(commenter, 'SHALL say so')
  await commenter.keyboard.press('Enter')
  await commenter.keyboard.type(third)
  await expect(editorContent(owner).locator('[data-new-item]')).toHaveAttribute('data-new-item', '3.', { timeout: 15_000 })
  await selectText(commenter, second)
  await commenter.keyboard.press('Delete')
  await openPanel(owner, 'suggestions')
  const items = pendingItems(owner.locator('[data-suggestions-panel]'))
  await expect(items).toHaveCount(2, { timeout: 15_000 })
  for (const left of [1, 0]) {
    await items.first().locator('[data-suggestion-accept]').click()
    await expect(items).toHaveCount(left, { timeout: 10_000 })
  }
  await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toBe(document(`1. ${first}`, targetLine(2), `3. ${third}`))
  await expect(editorContent(commenter).locator('li', { hasText: second })).toHaveCount(0)

  // Undo brings the criterion back with its target
  await owner.locator('[data-dock-undo]').click()
  await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toBe(document(`1. ${first}`, targetLine(2), `3. ${third}`, `2. ${second}`, targetLine(5)))
  await expect(items).toHaveCount(1)
})

test('a draft that found no connection says that it is sent later, with Retry; Retry sends it once the request goes through', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const commenter = team.people[COMMENTER]!.page
  // another area's texts, which the header loads ahead a moment after the page is ready: they come while the words wait
  let textsAsked = false
  let bringTexts = () => {}
  const textsWanted = new Promise<void>((resolve) => { bringTexts = resolve })
  await commenter.route('**/assets/locale-en-app-*.js', async (route) => {
    textsAsked = true
    await textsWanted
    await route.continue()
  })
  await openDocument(commenter, team, target, 'requirements')
  const create = `**/api/v1/orgs/${team.orgId}/documents/${documentId}/suggestions`
  let tries = 0
  await commenter.route(create, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    tries++
    return route.abort('failed')
  })
  team.people[COMMENTER]!.consoleGuard.allow(/suggestions|Failed to load resource|ERR_FAILED/)

  await caretAtEndOf(commenter, 'SHALL refuse it')
  await commenter.keyboard.type(' and log it')
  const draft = commenter.locator('[data-suggest-draft="refused"]')
  await expect(draft).toContainText(en('specs.suggestions.errors.notSentYet'), { timeout: 30_000 })
  await expect(draft.locator('[data-suggest-draft-action="retry"]')).toHaveText(en('specs.suggestions.draft.retry'))
  expect(await pending(team, documentId)).toEqual([])
  // the header asks for nothing ahead on a line that looks slow, as every line does on a busy machine; the pointer on the area asks always
  await commenter.locator('[data-product-link="agents"]').hover()
  await expect.poll(() => textsAsked, { timeout: 15_000 }).toBe(true)
  const texts = commenter.waitForResponse(/locale-en-app-/)
  bringTexts()
  await (await texts).finished()
  // still in its own sentence: the page draws the whole text anew then
  const inItsSentence = editorContent(commenter).locator('li, p').filter({ hasText: 'SHALL refuse it' }).locator('[data-suggest-draft] .spec-suggest-draft-insert').first()
  await expect(inItsSentence).toHaveText(' and log it')
  // Suggesting turned off takes nothing back: the words stay with Retry, and go on being sent
  await chooseMode(commenter, 'viewing')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'viewing')
  await expect(inItsSentence).toHaveText(' and log it')
  await chooseMode(commenter, 'suggesting')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(inItsSentence).toHaveText(' and log it')
  // the page tries again by itself after 1, 2 and 4 seconds, each time with three requests (`client.ts`), and then after
  // 8 seconds: time to press Retry before it does
  await expect.poll(() => tries, { timeout: 45_000 }).toBeGreaterThanOrEqual(12)
  await expect(draft).toBeVisible()

  await commenter.unroute(create)
  await draft.locator('[data-suggest-draft-action="retry"]').click({ timeout: 5_000 })
  await expect.poll(() => inserted(commenter), soon(5_000)).toBe(' and log it')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  // the text shows a moment before the record of the suggestion is written, here as well
  await expect.poll(async () => (await pending(team, documentId)).map(s => [s.kind, s.afterText]), { timeout: 10_000 }).toEqual([['insert', ' and log it']])
  await expect(editorContent(commenter)).toContainText('SHALL refuse it and log it')
})

test('words that wait for the connection are still sent after the person went to another page of the app', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const commenter = team.people[COMMENTER]!.page
  await openDocument(commenter, team, target, 'requirements')
  const create = `**/api/v1/orgs/${team.orgId}/documents/${documentId}/suggestions`
  let tries = 0
  await commenter.route(create, (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    tries++
    return route.abort('failed')
  })
  team.people[COMMENTER]!.consoleGuard.allow(/suggestions|Failed to load resource|ERR_FAILED/)
  await caretAtEndOf(commenter, 'SHALL refuse it')
  await commenter.keyboard.type(' and log it')
  await expect(commenter.locator('[data-suggest-draft="refused"]')).toContainText(en('specs.suggestions.errors.notSentYet'), { timeout: 30_000 })
  // through the menu, without loading the page again
  await commenter.getByRole('navigation', { name: en('web.shell.products.label') }).getByRole('link', { name: en('web.shell.products.home') }).click()
  await expect(commenter.locator('[data-editor-ready]')).toHaveCount(0)
  const before = tries
  await expect.poll(() => tries, { timeout: 30_000 }).toBeGreaterThan(before)
  expect(await pending(team, documentId)).toEqual([])
  await commenter.unroute(create)
  await commenter.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(async () => (await pending(team, documentId)).map(s => [s.kind, s.afterText]), { timeout: 30_000 }).toEqual([['insert', ' and log it']])
})

test('what cannot be suggested is said; Enter in a paragraph is a suggested line break', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await editor.keyboard.press('Control+Alt+KeyS')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await selectText(editor, 'password')
  await editor.keyboard.press('ControlOrMeta+KeyB')
  await expect(editor.locator('[data-paste-refused]')).toHaveText(en('specs.suggestions.refused.formatting'))
  await expect(editorContent(editor).locator('strong')).toHaveCount(1)
  // further down in the text the review bar holds the top of the page: the words must not end up behind it
  await editor.setViewportSize({ width: 1280, height: 420 })
  await caretAtEndOf(editor, 'without a password.')
  await editorContent(editor).evaluate(text => text.scrollIntoView({ block: 'end' }))
  await selectText(editor, 'password')
  await editor.keyboard.press('ControlOrMeta+KeyB')
  await expect.poll(() => editor.locator('[data-paste-refused]').evaluate((notice) => {
    const box = notice.getBoundingClientRect()
    return notice.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })).toBe(true)
  await editor.setViewportSize({ width: 1280, height: 800 })

  await caretAtEndOf(editor, 'without a password.')
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('Links are sent by email.')
  await expect.poll(() => inserted(editor), soon()).toBe('\nLinks are sent by email.')
  await expect.poll(async () => (await pending(team, documentId)).map(s => [s.kind, s.afterText]), { timeout: 15_000 }).toEqual([['insert', '\nLinks are sent by email.']])
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
})

test('#1116: a line cut and pasted elsewhere has the text as it stands; undone, its suggestion waits again and can be accepted', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team, {})
  await seedDocument(team, documentId, '# Requirements Document\n\nThe pager waits 10 minutes.\n\nIt calls Ana.\n')
  const { page } = team.owner
  await openDocument(page, team, target, 'requirements')
  await clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact: '10 minutes' } }, text: '5 minutes' } })
  await expect.poll(() => inserted(page), soon()).toBe('5 minutes')

  await caretAtEndOf(page, 'waits ')
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('ControlOrMeta+x')
  await expect.poll(async () => (await pending(team, documentId)).length, { timeout: 15_000 }).toBe(0)
  await caretAtEndOf(page, 'It calls Ana.')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ControlOrMeta+v')
  await untilStored(team, documentId, md => md.includes('It calls Ana.\n\nThe pager waits 10 minutes.\n'), 'the line at its new place')

  for (let i = 0; i < 6 && (await inserted(page)) === ''; i++) await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => inserted(page), soon()).toBe('5 minutes')
  await expect.poll(async () => (await pending(team, documentId)).length, { timeout: 15_000 }).toBe(1)
  // the card at the change (LIV-5)
  await page.locator('[data-change-decision="accept"]').click()
  await untilStored(team, documentId, md => md.includes('The pager waits 5 minutes.\n\nIt calls Ana.'), 'the accepted suggestion')
})

test('typing beside a soft line break in Editing keeps it a line break, not a hard one', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  const soft = REQUIREMENTS.replace('let people in without', 'let people in\nwithout')
  await seedDocument(team, documentId, soft)
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  expect(await mode(owner)).toBe('editing')
  await caretAtEndOf(owner, 'without a password.')
  await owner.keyboard.type(' Always.')
  const stored = await untilStored(team, documentId, md => md.includes('Always.'), 'the typed words')
  expect(stored).toBe(soft.replace('without a password.', 'without a password. Always.'))
  await expect(editorContent(owner).locator('p br:not(.ProseMirror-trailingBreak)')).toHaveCount(0)
})

/** The Suggestions tab of the side panel, opened. */
async function suggestionsPanel(page: Page) {
  await openPanel(page, 'suggestions')
  const panel = page.locator('[data-suggestions-panel]')
  await expect(panel).toBeVisible()
  return panel
}
const pendingItems = (panel: ReturnType<Page['locator']>) => panel.locator('[data-suggestions-pending] > li')
const decidedItems = (panel: ReturnType<Page['locator']>) => panel.locator('[data-suggestions-decided] > li')

test('the Suggestions panel: in document order with author and source Person; the owner accepts and rejects; Decided says who; axe and the keyboard', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
  ])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await editor.keyboard.press('Control+Alt+KeyS')
  await replace(editor, '15 minutes', '30 minutes')
  // the Commenter's, through the API as their page sends it
  await clientOf(team, team.people[COMMENTER]).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'insert', anchor: { quote: { exact: 'without a password' } }, text: ' or a code' } })
  await expect.poll(async () => (await pending(team, documentId)).map(s => s.afterText).sort(), { timeout: 15_000 }).toEqual([' or a code', '30 minutes'])
  const records = await pending(team, documentId)
  const nameOf = (email: string) => records.find(s => s.authorUserId === team.people[email]!.userId)!.authorName!

  await openDocument(owner, team, target, 'requirements')
  const panel = await suggestionsPanel(owner)
  const items = pendingItems(panel)
  await expect(items).toHaveCount(2, { timeout: 15_000 })
  // document order: the Introduction's insertion before the criterion's replacement
  await expect(items.nth(0)).toHaveAttribute('data-suggestion-kind', 'insert')
  await expect(items.nth(0).locator('[data-suggestion-author]')).toHaveText(nameOf(COMMENTER))
  await expect(items.nth(1)).toHaveAttribute('data-suggestion-kind', 'replace')
  await expect(items.nth(1).locator('[data-suggestion-author]')).toHaveText(nameOf(EDITOR))
  for (const i of [0, 1]) await expect(items.nth(i).locator('[data-source-badge="person"]')).toHaveText(en('specs.suggestions.badge.person'))
  await expect(items.nth(1).locator('[data-suggestion-before]')).toHaveText('15 minutes')
  await expect(items.nth(1).locator('[data-suggestion-after]')).toHaveText('30 minutes')
  await expect(panel.locator('h2')).toHaveText(en('specs.suggestions.panel.pendingHeading_other', { count: 2 }))
  await expectNoSeriousViolations(owner)

  // a click shows it in the document (its text is selected)
  await items.nth(1).locator('[data-suggestion-show]').click()
  await expect.poll(() => owner.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('30 minutes')

  // Accept from the keyboard. The focus follows the selection with the page's next picture: a key before that is typed into the text
  await owner.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await items.nth(1).locator('[data-suggestion-accept]').focus()
  await owner.keyboard.press('Enter')
  await expect(items).toHaveCount(1, { timeout: 10_000 })
  await expect.poll(() => inserted(owner), soon()).toBe(' or a code')
  await expect.poll(() => inserted(editor), soon()).toBe(' or a code')
  await expect(decidedItems(panel)).toHaveCount(1, { timeout: 10_000 })
  const [accepted] = (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'decided' } })).items
  await expect(decidedItems(panel).first()).toHaveAttribute('data-suggestion-status', 'accepted')
  await expect(decidedItems(panel).first().locator('[data-suggestion-decision]')).toHaveText(en('specs.suggestions.panel.acceptedBy', { name: accepted!.decidedByName! }))

  // Reject the Commenter's
  await items.first().locator('[data-suggestion-reject]').click()
  await expect(items).toHaveCount(0, { timeout: 10_000 })
  await expect(panel).toContainText(en('specs.suggestions.panel.empty'))
  await expect.poll(() => inserted(owner), soon()).toBe('')
  await expect(decidedItems(panel)).toHaveCount(2, { timeout: 10_000 })
  await expect(panel.locator('[data-suggestion-status="rejected"] [data-suggestion-decision]')).toHaveText(en('specs.suggestions.panel.rejectedBy', { name: accepted!.decidedByName! }))
  expect(await untilStored(team, documentId, md => md.includes('30 minutes'), 'the accepted text')).toBe(REQUIREMENTS.replace('15 minutes', '30 minutes'))
  await expectNoSeriousViolations(owner)
  // and in the dark theme (C12)
  await owner.emulateMedia({ colorScheme: 'dark' })
  await owner.reload()
  await expect(owner.locator('html')).toHaveClass(/dark/)
  await expect(decidedItems(await suggestionsPanel(owner))).toHaveCount(2, { timeout: 10_000 })
  await expectNoSeriousViolations(owner)
})

test('the network changes while a suggestion is decided: the page asks once more by itself and never says of a decision that was made that it was not', async ({ page, browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const asEditor = clientOf(team, team.people[EDITOR])
  for (const [exact, text] of [['15 minutes', '30 minutes'], ['password', 'secret'], ['refuse it', 'say no']] as const)
    await asEditor.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact } }, text } })
  // the requests that are cut short, and the 409 for the one that asks again after a decision whose answer was lost
  consoleGuard.allow(/\/suggestions\/[0-9a-f-]+\/(accept|reject)$/)

  await openDocument(page, team, target, 'requirements')
  const panel = await suggestionsPanel(page)
  const items = pendingItems(panel)
  await expect(items).toHaveCount(3, { timeout: 15_000 })
  const problem = page.locator('[data-suggestions-error], [data-dock-problem]')
  let asked = 0
  /** The next requests go wrong: `answer`: the server hears them and only the answer is lost. */
  const lose = async (what: 'request' | 'answer', times: number) => {
    asked = 0
    await page.unrouteAll({ behavior: 'wait' })
    await page.route(/\/suggestions\/[0-9a-f-]+\/(accept|reject)$/, async (route) => {
      if (++asked > times) return route.fallback()
      if (what === 'answer') await route.fetch()
      return route.abort('connectionreset')
    })
  }

  // in the panel: only the answer is lost
  await lose('answer', 1)
  await items.first().locator('[data-suggestion-accept]').click()
  await expect(items).toHaveCount(2, { timeout: 10_000 })
  await expect.poll(() => asked).toBe(2)
  await expect(panel).toContainText(en('specs.suggestions.panel.acceptedCount_one', { count: 1 }))
  await expect(problem).toHaveCount(0)

  // in the text: the request never arrives, twice
  await lose('request', 2)
  await page.locator('[data-change-card] [data-change-decision="reject"]').click()
  await expect(items).toHaveCount(1, { timeout: 10_000 })
  expect(asked).toBe(3)
  await expect(problem).toHaveCount(0)

  // the connection stays away: the page says so, and Retry decides once it is back
  await lose('request', 3)
  await items.first().locator('[data-suggestion-accept]').click()
  await expect(panel.locator('[data-suggestions-error]')).toContainText(en('specs.suggestions.errors.notApplied'), { timeout: 10_000 })
  expect(asked).toBe(3)
  await expect(items).toHaveCount(1)
  await panel.locator('[data-suggestions-retry]').click()
  await expect(items).toHaveCount(0, { timeout: 10_000 })
  await expect(problem).toHaveCount(0)
  const decided = (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'decided' } })).items
  expect(decided.map((s) => s.status).sort()).toEqual(['accepted', 'accepted', 'rejected'])
})

test('the owner rejects a suggestion and says why, and accepts one that takes another one away: the inbox of whoever suggested them says so, and opens them with the reason', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
  ])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const owner = team.owner.page
  const commenter = team.people[COMMENTER]!.page
  const suggest = (email: string, body: { kind: 'insert' | 'replace' | 'delete'; exact: string; text?: string }) =>
    clientOf(team, team.people[email]).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: body.kind, anchor: { quote: { exact: body.exact } }, ...(body.text === undefined ? {} : { text: body.text }) } })
  const minutes = await suggest(COMMENTER, { kind: 'replace', exact: '15 minutes', text: '30 minutes' })
  const inside = await suggest(COMMENTER, { kind: 'replace', exact: 'a password', text: 'a secret' })
  const whole = await suggest(EDITOR, { kind: 'delete', exact: ' without a password' })

  await openDocument(owner, team, target, 'requirements')
  const panel = await suggestionsPanel(owner)
  const item = (id: string) => panel.locator(`[data-suggestions-pending] > [data-suggestion-id="${id}"]`)
  const [open, form] = [item(minutes.id).locator('[data-suggestion-why]'), item(minutes.id).locator('[data-suggestion-rejecting]')]
  // opened by mistake: Escape closes the field, and not the panel
  await open.press('Enter')
  await expect(form.getByLabel(en('specs.suggestions.panel.whyNot'))).toBeFocused()
  await owner.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(open).toBeFocused()
  await open.press('Enter')
  await expect(form.locator('[data-suggestion-reject-why]')).toBeInViewport({ ratio: 1 })
  await expectNoSeriousViolations(owner)
  // the letters are keys of the review bar elsewhere
  const reason = 'Legal wants 15 minutes, and x or j change nothing.\nAsk again in May.'
  await owner.keyboard.type(reason.split('\n')[0]!)
  await owner.keyboard.press('Enter')
  await owner.keyboard.type(reason.split('\n')[1]!)
  // a look at what somebody else suggested takes the form away: the reason is there again
  const author = panel.locator('#spec-suggestions-author')
  await author.selectOption(whole.authorUserId!)
  await expect(form).toHaveCount(0)
  await author.selectOption('')
  await open.click()
  await expect(form.getByLabel(en('specs.suggestions.panel.whyNot'))).toHaveValue(reason)
  await form.locator('[data-suggestion-reject-why]').click()
  await expect(item(minutes.id)).toHaveCount(0, { timeout: 10_000 })
  const decided = (page: Page, id: string) => page.locator(`[data-suggestions-decided] > [data-suggestion-id="${id}"]`)
  await expect(decided(owner, minutes.id).locator('[data-suggestion-decision-note]')).toContainText(reason)

  await item(whole.id).locator('[data-suggestion-accept]').click()
  await expect(pendingItems(panel)).toHaveCount(0, { timeout: 15_000 })
  await expect(decided(owner, inside.id)).toHaveAttribute('data-suggestion-status', 'outdated')

  const { decidedByName: deciderName } = await clientOf(team).call('specs.suggestions.get', { params: { orgId: team.orgId, suggestionId: minutes.id } })
  const says = (key: string) => en(`web.notifications.email.specs.suggestion.decided.${key}`, { deciderName: deciderName!, count: 1 })
  await openInbox(commenter, team)
  const line = (text: string) => commenter.locator('[data-inbox-item]').filter({ hasText: text })
  await expect(line(en('web.notifications.types.specs.suggestion.decided.title'))).toHaveCount(2, { timeout: 15_000 })
  await expect(line(says('overtaken_one'))).toHaveCount(1)
  await expect(commenter.locator('body')).not.toContainText('Legal wants')
  await line(says('withReason')).locator('[data-inbox-link]').click()
  await expectPanelOpen(commenter, 'suggestions')
  await expect(decided(commenter, minutes.id)).toHaveAttribute('aria-current', 'true', { timeout: 30_000 })
  await expect(decided(commenter, minutes.id).locator('[data-suggestion-decision-note]')).toContainText(reason)
  await expect(decided(commenter, minutes.id)).toBeInViewport()
  await expectNoSeriousViolations(commenter)

  await openInbox(commenter, team)
  await line(says('overtaken_one')).locator('[data-inbox-link]').click()
  await expect(decided(commenter, inside.id)).toHaveAttribute('aria-current', 'true', { timeout: 30_000 })
  await expect(decided(commenter, inside.id)).toContainText(en('specs.suggestions.panel.outdated'))

  // the document is open all the time: the notice of the next one leads to it there
  const later = await suggest(COMMENTER, { kind: 'replace', exact: '15 minutes', text: '20 minutes' })
  await clientOf(team).call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: later.id }, body: { note: 'Not this year.' } })
  // the same people are in other tests at this moment: a notice from there names its organisation
  await commenter.locator('[data-sonner-toast]').filter({ hasNotText: /E2E \d+ [\da-f]{8}/ }).getByRole('button', { name: en('web.notifications.toast.view') }).first().click()
  await expect(decided(commenter, later.id)).toHaveAttribute('aria-current', 'true', { timeout: 30_000 })
  await expect(decided(commenter, later.id)).toContainText('Not this year.')
})

test('bulk: "Accept all from" one author accepts only theirs; a bulk that cannot be applied shows notApplied with Retry, and Retry accepts them (AC8, AC15)', async ({ page, browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
  ])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' })
  const params = { orgId: team.orgId, documentId }
  const asEditor = clientOf(team, team.people[EDITOR])
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '30 minutes' } })
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'password' } }, text: 'secret' } })
  await clientOf(team, team.people[COMMENTER]).call('specs.suggestions.create', { params, body: { kind: 'insert', anchor: { quote: { exact: 'refuse it' } }, text: ' and log it' } })
  const editorName = (await pending(team, documentId)).find(s => s.authorUserId === team.people[EDITOR]!.userId)!.authorName!

  await openDocument(page, team, target, 'requirements')
  const panel = await suggestionsPanel(page)
  await expect(pendingItems(panel)).toHaveCount(3, { timeout: 15_000 })
  await panel.getByLabel(en('specs.suggestions.panel.author')).selectOption({ label: editorName })
  await expect(pendingItems(panel)).toHaveCount(2)
  const acceptAll = panel.locator('[data-suggestions-bulk-accept]')
  await expect(acceptAll).toHaveText(en('specs.suggestions.panel.acceptAllFrom', { name: editorName, count: 2 }))

  // the first try cannot be applied (the server answers 503): all stay pending, the sentence comes with Retry
  const decide = `**/api/v1/orgs/${team.orgId}/documents/${documentId}/suggestions/decide`
  await page.route(decide, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The change could not be applied; try again.', requestId: 'e2e' } }) }))
  consoleGuard.allow(/503|Service Unavailable/)
  await acceptAll.click()
  await expect(panel.locator('[data-suggestions-confirm]')).toContainText(en('specs.suggestions.panel.confirmAccept_other', { count: 2 }))
  await panel.locator('[data-suggestions-confirm-yes]').click()
  const failed = panel.locator('[data-suggestions-error]')
  await expect(failed).toContainText(en('specs.suggestions.errors.notApplied'))
  expect((await pending(team, documentId)).length).toBe(3)
  await expectNoSeriousViolations(page)

  await page.unroute(decide)
  await failed.locator('[data-suggestions-retry]').click()
  await expect(failed).toHaveCount(0)
  await expect(panel.locator('[data-suggestions-outcome]')).toHaveText(en('specs.suggestions.panel.acceptedCount_other', { count: 2 }))
  // the Editor has none left: the filter lets the Commenter's show, still pending
  await expect(pendingItems(panel)).toHaveCount(1, { timeout: 10_000 })
  await expect(pendingItems(panel).first().locator('[data-suggestion-after]')).toHaveText(' and log it')
  expect((await pending(team, documentId)).map(s => s.authorUserId)).toEqual([team.people[COMMENTER]!.userId])
  const stored = await untilStored(team, documentId, md => md.includes('30 minutes') && md.includes('secret'), 'both accepted')
  expect(stored).toBe(REQUIREMENTS.replace('15 minutes', '30 minutes').replace('password', 'secret'))
  await expect(decidedItems(panel)).toHaveCount(2, { timeout: 10_000 })
})

test('Accept all takes the suggestions that were there when it asked: one that comes while the question stands waits for its own answer', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const params = { orgId: team.orgId, documentId }
  const suggest = (exact: string, text: string) =>
    clientOf(team, team.people[EDITOR]).call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact } }, text } })
  await suggest('15 minutes', '30 minutes')
  await suggest('password', 'secret')

  await openDocument(page, team, target, 'requirements')
  const panel = await suggestionsPanel(page)
  await expect(pendingItems(panel)).toHaveCount(2, { timeout: 15_000 })
  await panel.locator('[data-suggestions-bulk-accept]').click()
  const question = panel.locator('[data-suggestions-confirm]')
  await expect(question).toContainText(en('specs.suggestions.panel.confirmAccept_other', { count: 2 }))

  // a third one arrives: the list shows it, the question keeps its number and its two
  await suggest('refuse it', 'turn it away')
  await expect(pendingItems(panel)).toHaveCount(3, { timeout: 15_000 })
  await expect(question).toContainText(en('specs.suggestions.panel.confirmAccept_other', { count: 2 }))
  await expectNoSeriousViolations(page)
  await panel.locator('[data-suggestions-confirm-yes]').click()
  await expect(panel.locator('[data-suggestions-outcome]')).toHaveText(en('specs.suggestions.panel.acceptedCount_other', { count: 2 }))
  await expect(pendingItems(panel)).toHaveCount(1, { timeout: 10_000 })
  await expect(pendingItems(panel).first().locator('[data-suggestion-after]')).toHaveText('turn it away')
  expect(await pending(team, documentId)).toHaveLength(1)
  const stored = await untilStored(team, documentId, md => md.includes('30 minutes') && md.includes('secret'), 'both accepted')
  expect(stored).toBe(REQUIREMENTS.replace('15 minutes', '30 minutes').replace('password', 'secret'))
})

test('RVW-4: a link to a suggestion that is decided marks it in the Decided list, also an old one; one of another document or a wrong one does nothing', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const client = clientOf(team, team.people[EDITOR])
  const decided: Suggestion[] = []
  for (let i = 0; i < 23; i++) {
    const made = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'insert', anchor: { quote: { exact: 'without a password', prefix: '', suffix: '' } }, text: ` (${i})` } })
    decided.push(await client.call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: made.id }, body: {} }))
  }
  const page = team.people[EDITOR]!.page
  const list = page.locator('[data-suggestions-decided]')
  const [oldest, newest] = [decided[0]!, decided.at(-1)!]
  await openDocument(page, team, target, 'requirements', `?suggestion=${oldest.id}`)
  await expectPanelOpen(page, 'suggestions')
  const marked = list.locator('[aria-current="true"]')
  await expect(marked).toHaveAttribute('data-suggestion-id', oldest.id, { timeout: 30_000 })
  await expect(marked).toContainText('(0)')
  await expect(marked).toBeInViewport()
  const shown = await list.locator('[data-suggestion-id]').count()

  // one that is in the list is marked where it stands
  await openDocument(page, team, target, 'requirements', `?suggestion=${newest.id}`)
  await expect(marked).toHaveAttribute('data-suggestion-id', newest.id, { timeout: 30_000 })
  await expect(list.locator('[data-suggestion-id]')).toHaveCount(shown - 1)

  // QAL (#1865): the list shows twenty and does not call them all: a press shows the three before them, and goes there
  expect(shown - 1).toBe(20)
  await page.locator('[data-suggestions-decided-more]').press('Enter')
  await expect(list.locator('[data-suggestion-id]')).toHaveCount(23)
  await expect(page.locator('[data-suggestions-decided-more], [data-suggestions-decided-newest]')).toHaveCount(0)
  await expect(list.locator(`[data-suggestion-id="${decided[2]!.id}"]`)).toBeFocused()

  // of another document, and one that does not exist: the tab as it always is
  team.people[EDITOR]!.consoleGuard.allow('404')
  const design = target.documents.design!
  await seedDocument(team, design, '# Design\n\nOne page.\n')
  const elsewhere = await client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: design }, body: { kind: 'insert', anchor: { quote: { exact: 'One page', prefix: '', suffix: '' } }, text: ' only' } })
  await client.call('specs.suggestions.reject', { params: { orgId: team.orgId, suggestionId: elsewhere.id }, body: {} })
  for (const id of [elsewhere.id, '01a2273d-97a2-7000-9e62-000000000099']) {
    await openDocument(page, team, target, 'requirements', `?suggestion=${id}`)
    await expect(list.locator('[data-suggestion-id]').first()).toBeVisible({ timeout: 30_000 })
    await expect(marked).toHaveCount(0)
  }
})
