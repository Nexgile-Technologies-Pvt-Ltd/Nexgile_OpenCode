/**
 * SPC-03's modes on the local stack: who may edit, and what the page offers each person (a fresh organisation per
 * test, SPC-16's `specsTeam`).
 *
 * - AC5: a Viewer changes nothing by typing, pasting or dropping, and an update sent from outside the page with their
 *   session is refused (SPC-02); a Commenter is offered Suggesting and Viewing only; on an approved document an Editor
 *   is offered Suggesting and Viewing only, with the approved banner.
 * - AC7: an Editor demoted to Viewer while typing is read-only within 2 s with the reason shown, and nothing typed
 *   after the switch is stored.
 * - AC15: with `specs.coediting` off for the organisation (OPS-16), the page opens read-only with "Editing is turned
 *   off for now, so this document is read-only." and no Editing (Suggesting stays, through SPC-04's API); turned on
 *   again, a reload offers Editing.
 * - OPS-16 AC3: with it off, a second editor opening a document the first has open gets it read-only with that
 *   sentence, the first editor's open connection turns read-only too, and nothing sent to the live document is stored.
 * - AC9: axe finds no serious or critical issue in Editing, Suggesting and Viewing; the modes, the task boxes, the
 *   meta chips and the outline work with the keyboard.
 * - Step 3: shared content this version's schema cannot hold (a node a newer version would add, put into the page's
 *   own Yjs document while it is offline, so the server never gets it) is kept, editing pauses, and the status line
 *   says to reload.
 *
 * - SHL-6: Ctrl+S says that all is saved, from the text and from beside it, and the browser does not offer to store the web page; for a
 *   Viewer, who has nothing to save, the browser does what it does.
 * - Undo of the browser's own menu, in Editing and in Suggesting, takes back what this person wrote, whole, and nothing else, as Ctrl+Z does.
 *   Redo is with the keys: the browser offers its own only for an Undo that it did itself.
 *
 * Suggesting is SPC-04's (its own suite, `specs-suggestions.e2e.ts`, covers what a suggestion does); here it is one of
 * the modes offered.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { approvedNotice, closeDocumentMenu, focusInDocumentMenu, inDocumentMenu, isNewPage, modesOffered } from './support/document-actions.ts'
import { addProjectMember, expect, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, documentText, dropOnEditor, editorContent, editorSpec, lockDocument, openDocument, pasteHtml, seedDocument, storedMarkdown, untilStored, writeFromOutside } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const mode = (page: Page) => page.locator('[data-editor-mode]').getAttribute('data-editor-mode')

const TASKS = [
  '# Implementation Plan',
  '',
  '## Tasks',
  '',
  '- [ ] 1. Add the theme setting',
  '  - [ ] 1.1 Store the choice per person',
  '  - _Requirements: 1.1_',
  '- [ ] 2. Apply the theme',
  '',
].join('\n')

test('AC5: a Viewer changes nothing by typing, pasting, dropping or an update from outside the page; Viewing is all they are offered', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' })
  const documentId = target.documents.requirements!
  const original = await storedMarkdown(team, documentId)
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements')

  expect(await modesOffered(viewer)).toEqual(['viewing'])
  expect(await mode(viewer)).toBe('viewing')
  await expect(viewer.locator('[data-editor-editable="false"]')).toBeVisible()
  await expect(editorContent(viewer)).toHaveAttribute('contenteditable', 'false')
  await expect(editorContent(viewer)).toHaveAttribute('aria-readonly', 'true')
  await expect(collabStatus(viewer)).toHaveAttribute('data-collab-status', 'read-only')
  await expect(viewer.locator('[data-read-only-reason="role"]')).toHaveText(en('specs.editor.readOnly.role'))

  const before = await documentText(viewer)
  await editorContent(viewer).locator('p').first().click()
  await viewer.keyboard.type('viewer typed this')
  await viewer.keyboard.press('Enter')
  await viewer.keyboard.press('Backspace')
  await pasteHtml(viewer, '<p>viewer pasted this</p>', 'viewer pasted this')
  await dropOnEditor(viewer, 'viewer dropped this')
  await holds(() => documentText(viewer), before, 500, "the viewer's document")

  const outside = await writeFromOutside(team, target, 'requirements', VIEWER, 'viewer sent this from outside')
  expect(outside).toEqual({ status: 'read-only', sent: true, changed: false, stored: false })
  expect(await storedMarkdown(team, documentId)).toBe(original)
  // the same from the owner is stored: the refusal is the Viewer's role, not the way it was sent
  expect(await writeFromOutside(team, target, 'requirements', team.owner.email, 'owner sent this from outside')).toEqual({ status: 'synced', sent: true, changed: true, stored: true })
})

test('AC5: a Commenter is offered Suggesting and Viewing only; on an approved document an Editor is too, under the approved banner', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [COMMENTER]: 'commenter', [EDITOR]: 'editor' })
  const commenter = team.people[COMMENTER]!.page
  await openDocument(commenter, team, target, 'requirements')
  // a Commenter opens in Suggesting (SPC-04): what they type becomes a suggestion
  expect(await modesOffered(commenter)).toEqual(['suggesting', 'viewing'])
  await expect(await inDocumentMenu(commenter, '[data-mode="suggesting"]')).not.toContainText(en('specs.editor.mode.comingSoon'))
  if (await isNewPage(commenter)) await closeDocumentMenu(commenter)
  expect(await mode(commenter)).toBe('suggesting')
  await expect(editorContent(commenter)).toHaveAttribute('contenteditable', 'true')

  // an approved design document (SPC-07 approves; the test sets the lock before it is opened)
  await lockDocument(team, target.documents.design!, 'approved')
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'design')
  // no Editing; Suggesting (an approved document takes suggestions; deciding them is SPC-07's)
  expect(await modesOffered(editor)).toEqual(['suggesting', 'viewing'])
  expect(await mode(editor)).toBe('suggesting')
  await expect(approvedNotice(editor)).toContainText(en('specs.editor.approvedBannerNoDate'))
  if (await isNewPage(editor)) {
    // the reason stands where a person looks for Editing
    await expect(await inDocumentMenu(editor, '[data-mode="editing"][aria-disabled="true"]')).toContainText(en('specs.editor.readOnly.locked'))
    await closeDocumentMenu(editor)
  } else await expect(editor.locator('[data-read-only-reason="locked"]')).toHaveText(en('specs.editor.readOnly.locked'))
  await expect(collabStatus(editor)).toHaveAttribute('data-collab-status', 'read-only')
  // the requirements document of the same spec is not locked
  await openDocument(editor, team, target, 'requirements')
  expect(await modesOffered(editor)).toEqual(['editing', 'suggesting', 'viewing'])
  expect(await mode(editor)).toBe('editing')
})

test('AC7: an Editor demoted to Viewer while typing is read-only within 2 s with the reason, and nothing typed after is stored', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const editor = team.people[EDITOR]!.page
  // the owner watches: what reaches them is what the server took
  await openDocument(page, team, target, 'requirements')
  await openDocument(editor, team, target, 'requirements')
  expect(await mode(editor)).toBe('editing')
  await caretAtEndOf(editor, 'so that <benefit>')

  // Between the socket's "rights changed" and the page reading the project again, the page still has the Editor's
  // rights and offers Suggesting: a word typed then is sent as a suggestion and the server refuses it (403)
  team.people[EDITOR]!.consoleGuard.allow(new RegExp(`/documents/${documentId}/suggestions$`))
  let typing = true
  let typed = 0
  const typist = (async () => {
    while (typing) {
      await editor.keyboard.type(` w${typed++}`, { delay: 20 }).catch(() => undefined)
    }
  })()
  // the role changes while the editor's words keep reaching the owner
  await expect(editorContent(page)).toContainText(' w15')
  const demoted = Date.now()
  await addProjectMember(team, target.project.id, EDITOR, 'viewer')
  await expect(editor.locator('[data-editor-mode]')).not.toHaveAttribute('data-editor-mode', 'editing', { timeout: 5_000 })
  await expect(editor.locator('[data-read-only-reason]')).toBeVisible({ timeout: 5_000 })
  const switchedAfter = Date.now() - demoted
  typing = false
  await typist
  console.log(`[spc-03] read-only ${switchedAfter} ms after the role change (${typed} words typed)`)
  expect(switchedAfter, 'read-only within 2 s').toBeLessThan(2_000)
  // the reason: "your role changed" at once, then (the page read the project again) a Viewer's "your role lets you read"
  const reasons = [en('specs.editor.readOnly.rightsChanged'), en('specs.editor.readOnly.role')]
  expect(reasons).toContain(await editor.locator('[data-read-only-reason]').textContent())
  await expect.poll(() => modesOffered(editor), { timeout: 5_000 }).toEqual(['viewing'])
  await expect(editor.locator('[data-read-only-reason]')).toHaveText(en('specs.editor.readOnly.role'))
  await expect(editorContent(editor)).toHaveAttribute('contenteditable', 'false')

  // typing after the switch changes nothing, here or on the server
  await editor.keyboard.type(' AFTERSWITCH')
  await expect(editorContent(editor)).not.toContainText('AFTERSWITCH')
  // SPC-02 stores the Markdown 2 s after a change: 3 s without the words
  await holds(async () => (await storedMarkdown(team, documentId)).includes('AFTERSWITCH'), false, 3_000, 'AFTERSWITCH in the stored Markdown')
  const stored = await storedMarkdown(team, documentId)
  await expect(editorContent(page)).not.toContainText('AFTERSWITCH')
  // what the server took before the switch is what the owner sees
  expect(stored).toContain(' w0')

  // an Editor again: the open page types again, without a reload and without choosing Editing
  await addProjectMember(team, target.project.id, EDITOR, 'editor')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing', { timeout: 10_000 })
  await expect(editor.locator('[data-read-only-reason]')).toHaveCount(0)
  await caretAtEndOf(editor, 'so that <benefit>')
  await editor.keyboard.type(' BACKAGAIN')
  await expect(editorContent(page)).toContainText('BACKAGAIN')
})

test('AC15: with specs.coediting off for the organisation the page is read-only with OPS-16\'s sentence; on again, a reload offers Editing', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await setFlag('specs.coediting', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await openDocument(page, team, target, 'requirements')
      await expect(page.locator('[data-collab-status]')).toHaveText(en('specs.editor.status.off'), { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    // no Editing; Suggesting stays (SPC-04 suggests through its API while the live document is read-only)
    expect(await modesOffered(page)).toEqual(['suggesting', 'viewing'])
    expect(await mode(page)).toBe('suggesting')
    await expect(editorContent(page)).toHaveAttribute('contenteditable', 'true')
    await expect(page.locator('[data-read-only-reason]')).toHaveCount(0)
  } finally {
    await setFlag('specs.coediting', '--remove-deny-org', team.orgSlug)
  }
  await expect(async () => {
    await page.reload()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    expect(await modesOffered(page)).toContain('editing')
  }).toPass({ timeout: 60_000 })
  expect(await mode(page)).toBe('editing')
  await expect(editorContent(page)).toHaveAttribute('contenteditable', 'true')
})

test('OPS-16 AC3: with specs.coediting off, a second editor opening a document the first has open gets it read-only with OPS-16\'s sentence, and the first turns read-only too', async ({ page, browser, specsTeam, consoleGuard }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const second = team.people[EDITOR]!.page
  // The reloads at the end cut each page's open event streams (notifications, the project's events) mid-answer
  const streamCut = /ERR_INCOMPLETE_CHUNKED_ENCODING/
  consoleGuard.allow(streamCut)
  team.people[EDITOR]!.consoleGuard.allow(streamCut)
  // the first editor has the document open and writing
  await openDocument(page, team, target, 'requirements')
  expect(await mode(page)).toBe('editing')
  await setFlag('specs.coediting', '--deny-org', team.orgSlug)
  try {
    // the second editor opens it: read-only, with "Editing is turned off for now, so this document is read-only."
    await expect(async () => {
      await openDocument(second, team, target, 'requirements')
      await expect(second.locator('[data-collab-status]')).toHaveText(en('specs.editor.status.off'), { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    expect(await modesOffered(second)).toEqual(['suggesting', 'viewing'])
    await expect(second.locator('[data-read-only-reason]')).toHaveCount(0)
    // the first editor's open connection turns read-only as well: rooms read the flag every 10 s
    await expect(page.locator('[data-collab-status]')).toHaveText(en('specs.editor.status.off'), { timeout: 30_000 })
    expect(await modesOffered(page)).toEqual(['suggesting', 'viewing'])
    // nothing either editor sends to the live document is stored while it is off
    const before = await storedMarkdown(team, documentId)
    expect(await writeFromOutside(team, target, 'requirements', EDITOR, 'second editor wrote this while off')).toMatchObject({ sent: true, stored: false })
    expect(await writeFromOutside(team, target, 'requirements', team.owner.email, 'first editor wrote this while off')).toMatchObject({ sent: true, stored: false })
    expect(await storedMarkdown(team, documentId)).toBe(before)
  } finally {
    await setFlag('specs.coediting', '--remove-deny-org', team.orgSlug)
  }
  // on again: a reload offers Editing to both
  for (const editor of [page, second]) {
    await expect(async () => {
      await editor.reload()
      await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
      expect(await modesOffered(editor)).toContain('editing')
    }).toPass({ timeout: 60_000 })
  }
})

test('step 3: content this version cannot show is kept, not removed; editing pauses and the status line says to reload', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(OFFLINE_ERRORS)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  const original = await storedMarkdown(team, documentId)
  await openDocument(page, team, target, 'requirements')
  expect(await mode(page)).toBe('editing')
  // offline first: what follows stays in this page
  await page.context().setOffline(true)
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')

  // a block a newer version would add, as if it came from someone on that version
  await page.evaluate(() => {
    type YType = { get(i: number): { constructor: new (name: string) => unknown }; length: number; insert(i: number, c: unknown[]): void; doc: { transact(f: () => void, origin: unknown): void } }
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { plugins: Array<{ key: string; getState(s: unknown): { type: YType } }> } } }) | null
    const state = element!.editor!.state
    const type = state.plugins.find(plugin => plugin.key.startsWith('y-sync'))!.getState(state).type
    const XmlElement = type.get(0).constructor
    type.doc.transact(() => type.insert(type.length, [new XmlElement('futureBlock')]), 'a newer version')
  })
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'content-error')
  await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.contentError'))
  await expect(page.locator('[data-editor-editable]')).toHaveAttribute('data-editor-editable', 'false')
  await expect(editorContent(page)).toHaveAttribute('contenteditable', 'false')
  // the block is still in the shared document (nothing removed it for the others), and the rest is still shown
  const names = await page.evaluate(() => {
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { plugins: Array<{ key: string; getState(s: unknown): { type: { toArray(): Array<{ nodeName?: string }> } } }> } } }) | null
    const state = element!.editor!.state
    return state.plugins.find(plugin => plugin.key.startsWith('y-sync'))!.getState(state).type.toArray().map(child => child.nodeName)
  })
  expect(names.at(-1)).toBe('futureBlock')
  await expect(editorContent(page)).toContainText('so that <benefit>')
  // typing changes nothing
  const shown = await documentText(page)
  await editorContent(page).click()
  await page.keyboard.type('typed after the error')
  expect(await documentText(page)).toBe(shown)
  expect(await storedMarkdown(team, documentId)).toBe(original)
})

test('AC9: axe finds nothing serious in Editing, Suggesting and Viewing; modes, task boxes, meta chips and the outline work with the keyboard', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' })
  const documentId = target.documents.tasks!
  await seedDocument(team, documentId, TASKS)
  await openDocument(page, team, target, 'tasks')
  expect(await mode(page)).toBe('editing')
  await expectNoSeriousViolations(page)

  // the mode picker: Tab reaches the chosen mode, arrows move, the shortcut switches from anywhere. On the new screens
  // the modes are entries of the menu: the arrows go through them and Enter chooses
  const isNew = await isNewPage(page)
  const nextMode = async (next: string) => {
    if (isNew) {
      await focusInDocumentMenu(page, `[data-mode="${next}"]`, async () => undefined)
      await page.keyboard.press('Enter')
    } else await page.keyboard.press('ArrowRight')
    await expect(await inDocumentMenu(page, '[data-mode][aria-checked="true"]')).toHaveAttribute('data-mode', next)
    if (isNew) await closeDocumentMenu(page)
  }
  if (!isNew) await page.locator('[data-mode="editing"]').focus()
  await nextMode('suggesting')
  expect(await mode(page)).toBe('suggesting')
  await expect(page.locator('[data-editor-announcement]')).toHaveText(en('specs.editor.mode.changed', { mode: en('specs.editor.mode.suggesting') }))
  await expectNoSeriousViolations(page)
  await nextMode('viewing')
  expect(await mode(page)).toBe('viewing')
  await expect(page.locator('[data-editor-announcement]')).toHaveText(en('specs.editor.mode.changed', { mode: en('specs.editor.mode.viewing') }))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Control+Alt+KeyS')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await page.keyboard.press('Control+Alt+KeyE')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')

  // a task's state with Mod+Enter, from inside its title
  await caretAtEndOf(page, 'Store the choice per person')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(editorContent(page).locator('[data-task-id="1.1"] [data-task-box]')).toHaveAttribute('aria-checked', 'mixed')
  // a meta line: the arrow selects the chip, Enter opens its field, Enter writes it
  await caretAtEndOf(page, 'Store the choice per person')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const field = editorContent(page).locator('[data-type="spec-meta"] input').first()
  await expect(field).toBeFocused()
  await field.fill('1.1, 1.2')
  await page.keyboard.press('Enter')
  await expect(editorContent(page).locator('[data-meta-chip]').first()).toContainText('1.1, 1.2')
  const stored = await untilStored(team, documentId, md => md.includes('_Requirements: 1.1, 1.2_') && md.includes('- [-] 1.1 Store'), 'the state and the meta line')
  expect(stored).toBe(TASKS.replace('  - [ ] 1.1 Store', '  - [-] 1.1 Store').replace('_Requirements: 1.1_', '_Requirements: 1.1, 1.2_'))

  // the outline: a button per heading that takes the caret there
  if (isNew) await (await inDocumentMenu(page, '[data-bar-entry="outline"]')).click()
  const entry = page.locator('[data-outline] [data-outline-entry]').filter({ hasText: 'Tasks' })
  await entry.focus()
  await page.keyboard.press('Enter')
  await expect(editorContent(page)).toBeFocused()
  expect(await page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent ?? null)).toBe('Tasks')

  // forty headings push the side panel below them off the screen: the column scrolls to it, and with the outline folded it is there at once
  await seedDocument(team, target.documents.design!, Array.from({ length: 40 }, (_, i) => `## Part ${i + 1}\n\nWords.\n`).join('\n'))
  await openDocument(page, team, target, 'design')
  await expect(page.locator('[data-outline] [data-outline-entry]')).toHaveCount(40)
  // on the new screens it has a place of its own below the tree, which stands beside the text again when somebody asks for it
  if (isNew) await (await inDocumentMenu(page, '[data-bar-entry="outline"]')).click()
  else {
    const comments = page.locator('[data-side-panel-tab="comments"]')
    await comments.focus()
    await expect(comments).toBeInViewport()
    const fold = page.locator('[data-outline] h2 button')
    await fold.focus()
    await expect(fold).toBeInViewport()
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Enter')
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(fold).toBeFocused()
    await expect(page.locator('[data-outline] [data-outline-entry]').first()).toBeHidden()
    await expect(comments).toBeInViewport()
    await expectNoSeriousViolations(page, { include: '[data-editor-sidebar]' })
    await page.keyboard.press('Enter')
  }
  await page.locator('[data-outline] [data-outline-entry]').last().focus()
  await expect(page.locator('[data-outline] [data-outline-entry]').last()).toBeInViewport()
  // the first press on a page whose text never had the focus goes there, and shows what is below the heading
  await page.locator('[data-outline] [data-outline-entry]').filter({ hasText: 'Part 20' }).click()
  await expect(editorContent(page).locator('h2', { hasText: 'Part 20' })).toBeInViewport()
  await expect(editorContent(page).locator('h2', { hasText: 'Part 21' })).toBeInViewport()

  // Viewing as a Viewer
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'tasks')
  expect(await mode(viewer)).toBe('viewing')
  await expect(editorContent(viewer).locator('[data-task-box]').first()).toHaveAttribute('aria-disabled', 'true')
  await expectNoSeriousViolations(viewer)
})

test('Ctrl+S says that what was written is saved, and stores no web page; for a Viewer the key is the browser\'s', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' })
  const documentId = target.documents.requirements!
  const owner = team.owner.page
  const viewer = team.people[VIEWER]!.page
  const said = (page: Page) => page.getByText(en('specs.editor.status.savesItself'))
  /** Whether the page took the key. What it leaves stays without an effect here: the browser of a test has no such dialog. */
  const press = async (page: Page) => {
    const taken = page.evaluate(() => new Promise<boolean>((resolve) => window.addEventListener('keydown', (event) => event.key === 's' && setTimeout(() => resolve(event.defaultPrevented)), true)))
    await page.evaluate(() => null)
    await page.keyboard.press('ControlOrMeta+s')
    return taken
  }

  await seedDocument(team, documentId, '# Requirements\n\nThe basket is kept.\n')
  await openDocument(owner, team, target, 'requirements')
  await caretAtEndOf(owner, 'The basket is kept.')
  await owner.keyboard.type(' Nobody presses a button.')
  await untilStored(team, documentId, (markdown) => markdown.includes('Nobody presses a button.'), 'what was written')
  await expect(collabStatus(owner)).toHaveAttribute('data-collab-status', 'synced')
  expect(await press(owner)).toBe(true)
  await expect(said(owner)).toHaveCount(1)
  // again, from a button beside the text: one notice, not two
  await owner.locator('main button').first().focus()
  expect(await press(owner)).toBe(true)
  await expect(said(owner)).toHaveCount(1)
  expect(await documentText(owner)).not.toContain('button.s')

  await openDocument(viewer, team, target, 'requirements')
  expect(await press(viewer)).toBe(false)
  await expect(said(viewer)).toHaveCount(0)
})

test('Undo of the browser’s menu takes back what was written, as the keys do, in Editing and in Suggesting, and leaves the rest alone', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.design!
  const { page } = team.owner
  const tools = await page.context().newCDPSession(page)
  /** What the Edit menu asks for, which no key and no script can. */
  const menuUndo = () => tools.send('Input.dispatchKeyEvent', { type: 'keyDown', commands: ['undo'] } as Parameters<typeof tools.send<'Input.dispatchKeyEvent'>>[1])
  const text = () => documentText(page)
  const until = async (wanted: string, step: () => Promise<unknown>) => {
    await expect(async () => {
      if ((await text()) !== wanted) await step()
      expect(await text()).toBe(wanted)
    }).toPass({ timeout: 15_000, intervals: [100] })
    // and one more, which has nothing to do
    await step()
    await holds(text, wanted, 500, 'the text')
  }

  await seedDocument(team, documentId, '# Design\n\nFirst place\n\n- [ ] one\n- [ ] two\n\nSecond place\n')
  await openDocument(page, team, target, 'design')
  const before = await text()
  await caretAtEndOf(page, 'First place')
  await page.keyboard.type(' and one more')
  await page.keyboard.press('Enter')
  await page.keyboard.type('A new paragraph')
  const written = await text()
  // a small z: so the key comes on a Mac, and with Caps Lock. Once too often it was an Undo
  const redo = () => page.keyboard.press('ControlOrMeta+Shift+z')
  await until(before, menuUndo)
  await until(written, redo)
  // the keys, also when nothing is left to take back
  await until(before, () => page.keyboard.press('ControlOrMeta+z'))
  await until(written, redo)
  await untilStored(team, documentId, (markdown) => markdown.includes('First place and one more\n\nA new paragraph\n\n- [ ] one\n- [ ] two\n\nSecond place'), 'what was written')

  await page.keyboard.press('Control+Alt+KeyS')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await caretAtEndOf(page, 'Second place')
  const inserted = page.locator('.spec-suggest-part[data-suggest-part="insert"]')
  await page.keyboard.type(' of two')
  await expect(inserted).toHaveText(' of two')
  await expect(async () => {
    if ((await inserted.count()) > 0) await menuUndo()
    expect(await text()).toBe(written)
  }).toPass({ timeout: 15_000, intervals: [100] })
})
