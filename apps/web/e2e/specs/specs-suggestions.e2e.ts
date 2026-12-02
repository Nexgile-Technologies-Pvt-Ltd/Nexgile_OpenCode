/**
 * SPC-04's Suggesting mode on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1: an Editor in Suggesting replaces "15 minutes" with "30 minutes" in a criterion; the owner sees the deletion
 *   struck through and the insertion underlined within 500 ms, described as "Suggested insertion by <the editor>";
 *   the record is one replacement by the Editor with source Person; the stored Markdown keeps the before-text.
 * - AC2: a Commenter does the same; their edit is a draft until the server applied it (their socket stays read-only
 *   and sends nothing), then the owner sees it and the record names the Commenter.
 * - A refused draft (the request fails) keeps "This change could not be applied. Try again." with Retry, and Retry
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
import { en } from '../support/session-checks.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorSpec, openDocument, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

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
  await expect(editor.locator('[data-mode="suggesting"]')).not.toHaveAttribute('data-mode-disabled', /.*/)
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

  await replace(commenter, '15 minutes', '30 minutes')
  // a draft: struck and typed on the Commenter's page only
  await expect(commenter.locator('.spec-suggest-draft-delete')).toHaveText('15 minutes')
  await expect(commenter.locator('.spec-suggest-draft-insert')).toHaveText('30 minutes')
  expect(await inserted(owner)).toBe('')
  // sent 800 ms after typing stops; the marks come back from the server for everyone
  await expect.poll(() => inserted(owner), soon()).toBe('30 minutes')
  await expect.poll(() => deleted(owner), soon()).toBe('15 minutes')
  await expect.poll(() => inserted(commenter), soon()).toBe('30 minutes')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  // nothing went over the Commenter's own socket: still read-only, nothing waiting to be sent, no unsent banner
  await expect(collabStatus(commenter)).toHaveAttribute('data-collab-status', 'read-only')
  await expect(commenter.locator('[data-unsent-banner]')).toHaveCount(0)

  const items = await pending(team, documentId)
  expect(items.map(s => ({ kind: s.kind, source: s.source, author: s.authorUserId, before: s.beforeText, after: s.afterText }))).toEqual([
    { kind: 'replace', source: 'person', author: team.people[COMMENTER]!.userId, before: '15 minutes', after: '30 minutes' },
  ])
  await expect(owner.locator(`[aria-description="${en('specs.suggestions.marks.insertionBy', { name: items[0]!.authorName! })}"]`)).toHaveText('30 minutes', { timeout: 10_000 })
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
  await expectNoSeriousViolations(commenter)
})

test('a refused draft keeps its reason with Retry; Retry sends it once the request goes through', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter' })
  const commenter = team.people[COMMENTER]!.page
  await openDocument(commenter, team, target, 'requirements')
  const create = `**/api/v1/orgs/${team.orgId}/documents/${documentId}/suggestions`
  await commenter.route(create, route => (route.request().method() === 'POST' ? route.abort('failed') : route.fallback()))
  team.people[COMMENTER]!.consoleGuard.allow(/suggestions|Failed to load resource|ERR_FAILED/)

  await caretAtEndOf(commenter, 'SHALL refuse it')
  await commenter.keyboard.type(' and log it')
  const draft = commenter.locator('[data-suggest-draft="refused"]')
  await expect(draft).toContainText(en('specs.suggestions.errors.notApplied'), { timeout: 30_000 })
  await expect(draft.locator('[data-suggest-draft-action="retry"]')).toHaveText(en('specs.suggestions.draft.retry'))
  expect(await pending(team, documentId)).toEqual([])

  await commenter.unroute(create)
  await draft.locator('[data-suggest-draft-action="retry"]').click()
  await expect.poll(() => inserted(commenter), soon()).toBe(' and log it')
  await expect(commenter.locator('[data-suggest-draft]')).toHaveCount(0)
  expect((await pending(team, documentId)).map(s => [s.kind, s.afterText])).toEqual([['insert', ' and log it']])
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

  await caretAtEndOf(editor, 'without a password.')
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('Links are sent by email.')
  await expect.poll(() => inserted(editor), soon()).toBe('\nLinks are sent by email.')
  await expect.poll(async () => (await pending(team, documentId)).map(s => [s.kind, s.afterText]), { timeout: 15_000 }).toEqual([['insert', '\nLinks are sent by email.']])
  expect(await storedMarkdown(team, documentId)).toBe(REQUIREMENTS)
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
