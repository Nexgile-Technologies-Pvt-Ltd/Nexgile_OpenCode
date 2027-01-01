/**
 * TRC-1.3's sources of requirements on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - Accept and read: a suggestion that names a knowledge file waits in the Sources tab; once it is accepted its
 *   criterion has a mark, on a second person's page within two seconds, and the tab shows the file, its version, the
 *   headings and the quote. The document's Markdown says nothing of it. A criterion written above it does not take it.
 * - Add by keyboard only: from the toolbar's button to the new source, with the file searched for and the sentence
 *   chosen; what is missing is said under its field; the same source again is refused; a source is taken away again.
 * - Who sees what: a Viewer reads the sources and changes none; somebody the document is only shared with sees "A
 *   source you cannot open" in place of the file and gets no more from the API; an approved document takes no source.
 * - A version from before keeps the sources it had.
 * - A criterion that is split with Enter has its source at both halves, whose maps show it (LNK-3); undone, it is there once.
 * - axe on the tab and the form, and 320 px.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { RequirementSource } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { documentActions, focusDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, lockDocument, openDocument, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const GUEST = 'member@acme.test'

const FIRST = 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.'
const SECOND = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Refunds of the shop.', '', '### Requirement 1: Refunds', '', '**User Story:** As a buyer, I want my money back, so that I can order again.', '', '#### Acceptance Criteria', '', `1. ${FIRST}`, `2. ${SECOND}`, ''].join('\n')

const FILE_NAME = 'Refund policy 2026.md'
const PERIOD = 'A refund is paid within 10 days of the request.'
const GIFT = 'A gift is refunded to the giver.'
const POLICY = `# Refund policy\n\n## Periods\n\n${PERIOD}\n\n${GIFT}\n`

const mark = (page: Page, anchor: string) => page.locator(`[data-spec-editor-content] [data-source-mark="${anchor}"]`)
/** Presses the mark of a place, once "No test" stands before it: that comes a moment later and moves the mark away from under the pointer. */
async function pressMark(page: Page, anchor: string): Promise<void> {
  await expect(page.locator(`[data-spec-editor-content] [data-criterion-tests="${anchor}"]`)).toBeVisible()
  await mark(page, anchor).click()
}
const panel = (page: Page) => page.locator('[data-sources-panel]')
const dialog = (page: Page) => page.locator('[data-settings-dialog="add-source"]')
const field = (page: Page, name: string) => dialog(page).locator(`[data-add-field="${name}"]`)

/** The policy as a knowledge file of the project, Ready (uploaded as the page does it). */
async function uploadPolicy(team: SpecsTeam, projectId: string): Promise<string> {
  const client = clientOf(team)
  const bytes = Buffer.from(POLICY)
  const body = { files: [{ name: FILE_NAME, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
  const upload = (await client.call('specs.knowledge.project.upload', { params: { orgId: team.orgId, projectId }, body }, { idempotencyKey: randomUUID() })).uploads[0]!
  const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })
  expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: upload.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: upload.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  return upload.fileId
}

const sourcesOf = async (team: SpecsTeam, documentId: string, as?: Page): Promise<RequirementSource[]> => (await clientOf(team, as).call('specs.sources.list', { params: { orgId: team.orgId, documentId }, query: { state: 'all' } })).items

function addSource(team: SpecsTeam, documentId: string, anchor: string, target: { kind: 'knowledge'; fileId: string; quote: string } | { kind: 'statement'; statement: string }): Promise<RequirementSource> {
  return clientOf(team).call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor, target } }, { idempotencyKey: randomUUID() })
}

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<{ target: EditorSpec; documentId: string; fileId: string }> {
  const target = await editorSpec(team, roles, 'SRC')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId, fileId: await uploadPolicy(team, target.project.id) }
}

/** Presses Tab until the focus is on `selector` (at most `times`). */
async function tabTo(page: Page, selector: string, times = 12): Promise<void> {
  for (let i = 0; i < times; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab does not reach ${selector}`)
}

test('accept a suggestion with a source, see it on a second page, open it; a criterion above it does not take it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId, fileId } = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'requirements')
  await openDocument(editor, team, target, 'requirements')
  await expect(page.locator('[data-source-mark]')).toHaveCount(0)

  // named with a suggestion of the owner's own: it waits with it
  const client = clientOf(team)
  const suggestion = await client.call('specs.suggestions.create', {
    params: { orgId: team.orgId, documentId },
    body: { kind: 'replace', anchor: { quote: { exact: 'accept the request.', prefix: '', suffix: '' } }, text: 'accept the request and pay it within 10 days.', note: 'From the policy' },
  })
  await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId }, body: { anchor: '1.1', target: { kind: 'knowledge', fileId, quote: PERIOD }, suggestionId: suggestion.id } }, { idempotencyKey: randomUUID() })
  await openPanel(page, 'sources')
  await expect(panel(page).locator('[data-sources-waiting="1"]')).toContainText(PERIOD)
  await expect(page.locator('[data-source-mark]')).toHaveCount(0)

  await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  const seen = Date.now()
  await expect(mark(editor, '1.1')).toHaveAttribute('data-count', '1', { timeout: 2_000 })
  test.info().annotations.push({ type: 'seen by the other after', description: `${Date.now() - seen} ms` })
  await expect(mark(page, '1.1')).toBeVisible()
  await expect(panel(page).locator('[data-sources-waiting]')).toHaveCount(0)

  await test.step('the mark opens its place in the tab, by keyboard too', async () => {
    await mark(editor, '1.1').press('Enter')
    const group = panel(editor).locator('[data-source-group="1.1"]')
    await expect(group).toBeFocused()
    // not only somewhere in the tab: in sight, also where much stands above it
    await expect(group).toBeInViewport({ ratio: 0.5 })
    const item = panel(editor).locator('[data-source-kind="knowledge"]')
    await expect(item).toContainText(FILE_NAME)
    await expect(item.locator('[data-source-version="1"]')).toHaveText(en('specs.sources.version', { version: 1 }))
    await expect(item.locator('[data-source-headings]')).toHaveText('Refund policy › Periods')
    await expect(item.locator('[data-source-quote]')).toHaveText(PERIOD)
    const href = await item.locator('[data-source-download]').getAttribute('href')
    const file = await editor.request.get(href!)
    expect([file.status(), await file.text()]).toEqual([200, POLICY])
    await expectNoSeriousViolations(editor)
  })

  await test.step('the text has nothing of it, and a criterion above it does not get it', async () => {
    expect(await storedMarkdown(team, documentId)).not.toContain('olicy')
    await caretAtEndOf(page, 'Acceptance Criteria')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Home')
    await page.keyboard.type('WHEN a buyer signs in THE SYSTEM SHALL list the orders.')
    await page.keyboard.press('Enter')
    const words = page.locator('[data-spec-editor-content] li', { hasText: 'within 10 days' })
    await expect(words.locator('[data-source-mark]')).toHaveCount(1)
    await expect(page.locator('[data-spec-editor-content] li', { hasText: 'list the orders' }).locator('[data-source-mark]')).toHaveCount(0)
    await untilStored(team, documentId, (markdown) => markdown.includes('list the orders'), 'the new criterion')
    // the number stays with the words that it named: a test of 1.1 is no test of the new sentence (WLK-6)
    expect(await storedMarkdown(team, documentId)).toMatch(/^1\. WHEN a buyer asks within 14 days/m)
    expect((await sourcesOf(team, documentId))[0]!.anchor).toBe('1.1')
    await expect.poll(async () => (await sourcesOf(team, documentId))[0]!.anchorText).toContain('within 10 days')
    expect((await sourcesOf(team, documentId))[0]!.anchorGone).toBe(false)
  })
})

test('add a source by keyboard only, what is missing and refused is said, take it away; the form under axe and at 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // the same source a second time
  consoleGuard.allow(/status of 422/)
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team, {})
  await openDocument(page, team, target, 'requirements')
  const before = await storedMarkdown(team, documentId)
  await caretAtEndOf(page, 'ask for the giver.')

  await test.step('from the toolbar to the source, without the pointer', async () => {
    await focusDocumentAction(page, 'sources.add-toolbar')
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toBeVisible()
    await expect(field(page, 'place')).toBeFocused()
    await expect(field(page, 'place')).toHaveValue('1.2')
    await tabTo(page, '[data-add-submit]')
    await page.keyboard.press('Enter')
    await expect(field(page, 'file')).toBeFocused()
    await expect(dialog(page).getByRole('alert')).toHaveText(en('specs.sources.add.fileMissing'))
    await page.keyboard.type('policy')
    await expect(dialog(page).locator('[data-choices="file"] [data-choices-status="ready"]')).toBeVisible()
    await tabTo(page, 'button[data-choice]')
    await page.keyboard.press('Enter')
    await expect(field(page, 'quote')).toBeFocused()
    await page.keyboard.type('giver')
    await expect(dialog(page).locator('[data-choices-list="1"]')).toContainText(GIFT)
    await tabTo(page, 'input[type="radio"][data-choice]')
    await page.keyboard.press('Space')
    await expectNoSeriousViolations(page)
    await tabTo(page, '[data-add-submit]')
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(mark(page, '1.2')).toHaveAttribute('data-count', '1')
    await expect(page.locator('[data-sources-notice]')).toHaveText(en('specs.sources.add.added', { place: en('specs.sources.place.criterion', { id: '1.2' }) }))
  })

  await test.step('a statement; a double press adds one; the same again is refused and what was typed stays', async () => {
    const said = 'Decided by the head of support on 3 March 2026.'
    for (const again of [false, true]) {
      await page.locator('[data-source-add]').click()
      await dialog(page).locator('[data-add-kind="statement"]').check()
      await field(page, 'place').selectOption('1.2')
      await field(page, 'statement').fill(said)
      await dialog(page).locator('[data-add-submit]').dblclick()
      if (!again) await expect(dialog(page)).toHaveCount(0)
    }
    await expect(dialog(page).getByRole('alert')).toContainText(en('specs.sources.errors.alreadyThere'))
    await expect(field(page, 'statement')).toHaveValue(said)
    await page.setViewportSize({ width: 320, height: 700 })
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(mark(page, '1.2')).toHaveAttribute('data-count', '2')
  })

  await test.step('taken away, after a question', async () => {
    await panel(page).locator('[data-source-kind="statement"] [data-source-remove]').click()
    await page.getByRole('button', { name: en('specs.sources.remove'), exact: true }).last().click()
    await expect(mark(page, '1.2')).toHaveAttribute('data-count', '1')
    await expect(page.locator('#spec-sources-heading')).toBeFocused()
    expect(await sourcesOf(team, documentId)).toHaveLength(1)
  })
  expect(await storedMarkdown(team, documentId)).toBe(before)
})

test('a Viewer, somebody it is only shared with, an approved document, and an old version', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: GUEST, orgRole: 'editor' }])
  const { target, documentId, fileId } = await setUp(team, { [VIEWER]: 'viewer' })
  const client = clientOf(team)
  await addSource(team, documentId, '1.1', { kind: 'knowledge', fileId, quote: PERIOD })
  const statement = await addSource(team, documentId, '1.2', { kind: 'statement', statement: 'Ana said so on Monday.' })
  await client.call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: 'Before the review' } })
  await client.call('specs.sources.remove', { params: { orgId: team.orgId, documentId, sourceId: statement.id } })

  await test.step('a Viewer reads the sources and is offered no change', async () => {
    const viewer = team.people[VIEWER]!.page
    await openDocument(viewer, team, target, 'requirements')
    await pressMark(viewer, '1.1')
    await expect(panel(viewer)).toContainText(PERIOD)
    await expect(viewer.locator('[data-source-add], [data-source-remove]')).toHaveCount(0)
    expect((await documentActions(viewer)).filter((id) => id.startsWith('sources.'))).toEqual([])
  })

  await test.step('shared with somebody who may not read the file: neither the page nor the API names it', async () => {
    const guest = team.people[GUEST]!.page
    await client.call('specs.shares.put', { params: { orgId: team.orgId, documentId, userId: team.people[GUEST]!.userId }, body: { role: 'viewer' } })
    await openShown(guest, team, `${specsPaths.home(team.orgSlug)}/shared/${documentId}`, guest.locator('[data-editor-ready="true"]'))
    await mark(guest, '1.1').click()
    await expect(panel(guest).locator('[data-source-readable="false"]')).toHaveText(en('specs.sources.notOpen'))
    await expect(guest.locator('body')).not.toContainText(FILE_NAME)
    const answer = await guest.request.get(`/api/v1/orgs/${team.orgId}/documents/${documentId}/sources`)
    const text = await answer.text()
    expect([answer.status(), text.includes(FILE_NAME), text.includes(PERIOD), text.includes(fileId)]).toEqual([200, false, false, false])
  })

  await test.step('the version from before lists the source that was taken away since', async () => {
    await openDocument(page, team, target, 'requirements')
    await expect(mark(page, '1.1')).toBeVisible()
    await expect(mark(page, '1.2')).toHaveCount(0)
    await openPanel(page, 'history')
    await page.locator('[data-history-row]', { hasText: 'Before the review' }).locator('[data-history-open]').click()
    await page.locator('[data-source-mark="1.2"]').click()
    await expect(page.locator('[data-sources-panel="version"]')).toContainText('Ana said so on Monday.')
    await expect(page.locator('[data-sources-version]')).toContainText('Before the review')
    await expect(page.locator('[data-source-add]')).toHaveCount(0)
  })

  await test.step('an approved document shows its sources and takes none', async () => {
    await lockDocument(team, documentId, 'approved')
    await openDocument(page, team, target, 'requirements')
    await pressMark(page, '1.1')
    await expect(page.locator('[data-sources-locked]')).toHaveText(en('specs.sources.errors.locked'))
    await expect(page.locator('[data-source-add], [data-source-remove]')).toHaveCount(0)
  })
})

/** What the paragraph with the caret has behind it; null while something is selected. */
const behindCaret = (page: Page): Promise<string | null> =>
  editorContent(page).evaluate((element) => {
    const { empty, $head } = (element as HTMLElement & { editor: { state: { selection: { empty: boolean; $head: { parentOffset: number; parent: { textContent: string } } } } } }).editor.state.selection
    return empty ? $head.parent.textContent.slice($head.parentOffset) : null
  })

test('LNK-3: a criterion split in two with Enter: both halves show the old source, in the text and on their maps; undone, there is one', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId, fileId } = await setUp(team, { [EDITOR]: 'editor' })
  await addSource(team, documentId, '1.1', { kind: 'knowledge', fileId, quote: PERIOD })
  await openDocument(page, team, target, 'requirements')
  await expect(mark(page, '1.1')).toBeVisible()
  const text = page.locator('[data-spec-editor-content]')
  // a press of an arrow is lost when the marks behind the words are drawn at that moment: again, until the caret is before them
  await expect(async () => {
    await selectText(page, 'accept the request.')
    await page.keyboard.press('ArrowLeft')
    expect(await behindCaret(page)).toBe('accept the request.')
  }).toPass({ timeout: 20_000 })
  await page.keyboard.press('Enter')
  // the others keep their numbers, the new half takes the next free one
  await untilStored(team, documentId, (markdown) => /\n3\. accept the request\.\n2\. WHEN the order/.test(markdown), 'the two halves')
  const at = async () => (await sourcesOf(team, documentId)).filter((s) => s.state === 'active').map((s) => [s.anchor, s.anchorGone, s.quote]).sort()
  await expect.poll(at).toEqual([['1.1', false, PERIOD], ['1.3', false, PERIOD]])
  await expect(mark(page, '1.3')).toBeVisible({ timeout: 15_000 })
  for (const anchor of ['1.1', '1.3']) {
    await text.locator(`[data-place-number="${anchor}"]`).click()
    await expect(page.locator(`[data-map-box="criterion:${documentId}/${anchor}"]`)).toHaveAttribute('aria-current', 'true')
    await expect(page.locator(`[data-map-box="knowledge:${fileId}"]`)).toBeVisible({ timeout: 15_000 })
  }
  // the neighbour got nothing of it
  await text.locator('[data-place-number="1.2"]').click()
  await expect(page.locator(`[data-map-gap="source"]`)).toBeVisible()
  await caretAtEndOf(page, 'accept the request.')
  await page.keyboard.press('ControlOrMeta+z')
  await untilStored(team, documentId, (markdown) => markdown.includes(`1. ${FIRST}\n2. WHEN the order`), 'the criterion as it was')
  await expect.poll(at).toEqual([['1.1', false, PERIOD]])
})
