/**
 * SPC-03's modes on the local stack: who may edit, and what the page offers each person (a fresh organisation per
 * test, SPC-16's `specsTeam`).
 *
 * - AC5: a Viewer changes nothing by typing, pasting or dropping, and an update sent from outside the page with their
 *   session is refused (SPC-02); a Commenter is offered Suggesting and Viewing only; on an approved document an Editor
 *   is offered Suggesting and Viewing only, with the approved banner.
 * - AC7: an Editor demoted to Viewer while typing is read-only within 2 s with the reason shown, and nothing typed
 *   after the switch is stored.
 * - AC15: with `specs.coediting` off for the organisation (OPS-16), the page opens read-only with "This feature is
 *   turned off for now." and no Editing (Suggesting stays, through SPC-04's API); turned on again, a reload offers
 *   Editing.
 * - AC9: axe finds no serious or critical issue in Editing, Suggesting (a test controller registered through the
 *   page's development hook, as SPC-04 will register its own) and Viewing; the modes, the task boxes, the meta chips
 *   and the outline work with the keyboard.
 * - Step 3: shared content this version's schema cannot hold (a node a newer version would add, put into the page's
 *   own Yjs document while it is offline, so the server never gets it) is kept, editing pauses, and the status line
 *   says to reload.
 *
 * Until SPC-04 registers its controller, Suggesting shows "(Coming soon)" and cannot be chosen; the tests say so where
 * a criterion names Suggesting.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { addProjectMember, expect, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, dropOnEditor, editorContent, editorSpec, lockDocument, openDocument, pasteHtml, REGISTRIES_GLOBAL, seedDocument, storedMarkdown, untilStored, writeFromOutside } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const modes = (page: Page) => page.locator('[data-mode-picker] [data-mode]').evaluateAll(els => els.map(e => `${e.getAttribute('data-mode')}${e.hasAttribute('data-mode-disabled') ? ' (disabled)' : ''}`))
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

/** A test Suggesting controller, registered through the page's development hook (SPC-04 registers the real one). */
async function registerTestSuggesting(page: Page): Promise<void> {
  await page.evaluate((name) => {
    const w = window as unknown as Record<string, { registerSuggestModeController(c: unknown): () => void }> & { __suggesting?: string[] }
    w.__suggesting = []
    w[name]!.registerSuggestModeController({
      enable: () => void w.__suggesting!.push('enable'),
      disable: () => void w.__suggesting!.push('disable'),
    })
  }, REGISTRIES_GLOBAL)
}

test('AC5: a Viewer changes nothing by typing, pasting, dropping or an update from outside the page; Viewing is all they are offered', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [VIEWER]: 'viewer' })
  const documentId = target.documents.requirements!
  const original = await storedMarkdown(team, documentId)
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements')

  expect(await modes(viewer)).toEqual(['viewing'])
  expect(await mode(viewer)).toBe('viewing')
  await expect(viewer.locator('[data-editor-editable="false"]')).toBeVisible()
  await expect(editorContent(viewer)).toHaveAttribute('contenteditable', 'false')
  await expect(editorContent(viewer)).toHaveAttribute('aria-readonly', 'true')
  await expect(collabStatus(viewer)).toHaveAttribute('data-collab-status', 'read-only')
  await expect(viewer.locator('[data-read-only-reason="role"]')).toHaveText(en('specs.editor.readOnly.role'))

  const before = await editorContent(viewer).textContent()
  await editorContent(viewer).locator('p').first().click()
  await viewer.keyboard.type('viewer typed this')
  await viewer.keyboard.press('Enter')
  await viewer.keyboard.press('Backspace')
  await pasteHtml(viewer, '<p>viewer pasted this</p>', 'viewer pasted this')
  await dropOnEditor(viewer, 'viewer dropped this')
  await holds(() => editorContent(viewer).textContent(), before, 500, "the viewer's document")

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
  // Suggesting waits for SPC-04's controller: shown, not yet choosable
  expect(await modes(commenter)).toEqual(['suggesting (disabled)', 'viewing'])
  await expect(commenter.locator('[data-mode="suggesting"]')).toContainText(en('specs.editor.mode.comingSoon'))
  expect(await mode(commenter)).toBe('viewing')
  await expect(editorContent(commenter)).toHaveAttribute('contenteditable', 'false')
  await registerTestSuggesting(commenter)
  await expect(commenter.locator('[data-mode="suggesting"]')).not.toHaveAttribute('data-mode-disabled', /.*/)
  expect(await modes(commenter)).toEqual(['suggesting', 'viewing'])

  // an approved design document (SPC-07 approves; the test sets the lock before it is opened)
  await lockDocument(team, target.documents.design!, 'approved')
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'design')
  expect(await modes(editor)).toEqual(['suggesting (disabled)', 'viewing'])
  expect(await mode(editor)).toBe('viewing')
  await expect(editor.locator('[data-approved-banner]')).toContainText(en('specs.editor.approvedBannerNoDate'))
  await expect(editor.locator('[data-read-only-reason="locked"]')).toHaveText(en('specs.editor.readOnly.locked'))
  await expect(editorContent(editor)).toHaveAttribute('contenteditable', 'false')
  // the requirements document of the same spec is not locked
  await openDocument(editor, team, target, 'requirements')
  expect(await modes(editor)).toEqual(['editing', 'suggesting (disabled)', 'viewing'])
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
  await expect.poll(() => modes(editor), { timeout: 5_000 }).toEqual(['viewing'])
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
})

test('AC15: with specs.coediting off for the organisation the page is read-only with OPS-16\'s sentence; on again, a reload offers Editing', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await setFlag('specs.coediting', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await openDocument(page, team, target, 'requirements')
      await expect(page.locator('[data-collab-status]')).toHaveText(en('web.flags.disabled'), { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    // no Editing; Suggesting stays (SPC-04 suggests through its API while the live document is read-only), shown as
    // coming soon until SPC-04 registers its controller
    expect(await modes(page)).toEqual(['suggesting (disabled)', 'viewing'])
    expect(await mode(page)).toBe('viewing')
    await expect(editorContent(page)).toHaveAttribute('contenteditable', 'false')
    await expect(page.locator('[data-read-only-reason]')).toHaveCount(0)
  } finally {
    await setFlag('specs.coediting', '--remove-deny-org', team.orgSlug)
  }
  await expect(async () => {
    await page.reload()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    expect(await modes(page)).toContain('editing')
  }).toPass({ timeout: 60_000 })
  expect(await mode(page)).toBe('editing')
  await expect(editorContent(page)).toHaveAttribute('contenteditable', 'true')
})

test('step 3: content this version cannot show is kept, not removed; editing pauses and the status line says to reload', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|net::ERR_NETWORK_CHANGED/)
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
  const shown = await editorContent(page).textContent()
  await editorContent(page).click()
  await page.keyboard.type('typed after the error')
  expect(await editorContent(page).textContent()).toBe(shown)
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

  // the mode picker: Tab reaches the chosen mode, arrows move, the shortcut switches from anywhere
  const picker = page.locator('[data-mode-picker]')
  await page.locator('[data-mode="editing"]').focus()
  await page.keyboard.press('ArrowRight')
  // Suggesting is not choosable yet: the arrow skips to Viewing
  await expect(picker.locator('[aria-checked="true"]')).toHaveAttribute('data-mode', 'viewing')
  expect(await mode(page)).toBe('viewing')
  await expect(page.locator('[data-editor-announcement]')).toHaveText(en('specs.editor.mode.changed', { mode: en('specs.editor.mode.viewing') }))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Control+Alt+KeyE')
  expect(await mode(page)).toBe('editing')

  // Suggesting with a controller registered (as SPC-04 will)
  await registerTestSuggesting(page)
  await page.keyboard.press('Control+Alt+KeyS')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __suggesting: string[] }).__suggesting)).toEqual(['enable'])
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Control+Alt+KeyE')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __suggesting: string[] }).__suggesting)).toEqual(['enable', 'disable'])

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
  const entry = page.locator('[data-outline] [data-outline-entry]').filter({ hasText: 'Tasks' })
  await entry.focus()
  await page.keyboard.press('Enter')
  await expect(editorContent(page)).toBeFocused()
  expect(await page.evaluate(() => window.getSelection()?.anchorNode?.parentElement?.closest('h2')?.textContent ?? null)).toBe('Tasks')

  // Viewing as a Viewer
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'tasks')
  expect(await mode(viewer)).toBe('viewing')
  await expect(editorContent(viewer).locator('[data-task-box]').first()).toHaveAttribute('aria-disabled', 'true')
  await expectNoSeriousViolations(viewer)
})
