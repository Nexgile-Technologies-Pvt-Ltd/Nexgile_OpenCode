/**
 * SPC-06's history on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - Two people edit, name a version, compare, restore, undo: the Owner names the current version; an Editor in another
 *   browser changes a line; the Owner compares the named version with the current text (insertions and deletions
 *   marked by more than colour; next change with the keyboard; the lines view), opens the version read-only, downloads
 *   its exact bytes and restores it: both editors show the named text, the Editor sees who restored it, and restoring
 *   "Before restore" undoes it. axe finds no serious issue in the History panel, the compare view or the preview.
 * - A Viewer lists, opens and compares versions but cannot name or restore; an approved document is not restored.
 * - Two suggestions in two documents are accepted at once, right after a colleague typed. The version from before holds what was typed; opened
 *   first, it is where "Restore the spec to a point in time" begins, and one press gives both documents back without the accepted text (#1865).
 * - The project's history lists the versions of its documents, narrows by kind and opens a version on its document.
 */
import type { Page } from '@playwright/test'
import type { DocumentVersionSummary } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, lockDocument, openDocument, seedDocument, untilStored, writeFromOutside, type EditorSpec } from './support/spec-editor.ts'
import { expectPanelOpen, openPanel, SIDE_PANEL } from './support/side-panel.ts'
import { openFilters } from './support/own-bar.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const NAME = 'Shared with the client'
const ADDED = ' and say why'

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
  '1. WHEN five sign-ins fail THEN the system SHALL lock the account for 15 minutes',
  '2. WHEN the link is older than 15 minutes THEN the system SHALL refuse it',
  '',
].join('\n')

const panel = (page: Page) => page.locator('[data-history-panel]')
const rowNamed = (page: Page, name: string) => panel(page).locator('[data-history-row]').filter({ has: page.locator('[data-history-name]', { hasText: new RegExp(`^${name}$`) }) })

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId }
}

async function versions(team: SpecsTeam, documentId: string): Promise<DocumentVersionSummary[]> {
  return (await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId }, query: { limit: 100 } })).items
}

async function displayName(team: SpecsTeam, target: EditorSpec, userId: string): Promise<string> {
  const { items } = await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: { limit: 100 } })
  const name = items.find(m => m.userId === userId)?.displayName
  if (!name) throw new Error(`no display name for ${userId}`)
  return name
}

async function openHistory(page: Page): Promise<void> {
  await openPanel(page, 'history')
  await expectPanelOpen(page, 'history')
  await expect(panel(page).locator('[data-history-current]')).toBeVisible()
}

test('name a version, compare it after another person changes the text, open and download it, restore it for everyone, and undo', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page
  await openDocument(owner, team, target, 'requirements')
  await openDocument(editor, team, target, 'requirements')

  // The Owner names the current text
  await openHistory(owner)
  await panel(owner).locator('[data-name-current-version]').click()
  const nameInput = owner.locator('[data-version-name-input]')
  await expect(nameInput).toBeFocused()
  await nameInput.fill(NAME)
  await nameInput.press('Enter')
  await expect(rowNamed(owner, NAME)).toHaveCount(1)
  await expectNoSeriousViolations(owner, { include: SIDE_PANEL })
  await owner.locator(SIDE_PANEL).screenshot({ path: test.info().outputPath('versions-history-panel.png') })
  const named = (await versions(team, documentId)).find(v => v.name === NAME)!
  expect(named.kind).toBe('named')

  // The Editor changes a line; the Owner's history gets an automatic version of it once it is stored
  await caretAtEndOf(editor, 'SHALL refuse it')
  await editor.keyboard.type(ADDED)
  await untilStored(team, documentId, md => md.includes(`refuse it${ADDED}`), 'the Editor\'s change')

  // A version without a name gets one, it is not renamed, and needs a word to save
  await panel(owner).locator('[data-history-kind="auto"]').first().locator('[data-history-rename]').click()
  await expect(owner.getByRole('dialog', { name: en('specs.versions.name.nameTitle') })).toBeVisible()
  await expect(owner.locator('[data-name-version-save]')).toBeDisabled()
  await owner.keyboard.press('Escape')
  await expect(owner.getByRole('dialog')).toHaveCount(0)

  // Compare the named version with the current text
  await rowNamed(owner, NAME).locator('[data-history-compare]').click()
  const compare = owner.locator('[data-version-compare-view]')
  await expect(compare).toBeVisible()
  await expect(owner.locator('[data-live-editor-area]')).toBeHidden()
  await expect(compare.locator('[data-compare-title]')).toHaveText(en('specs.versions.compare.title', { from: NAME, to: en('specs.versions.compare.current') }))
  const removedBlock = compare.locator('[data-compare-block="removed"]').filter({ hasText: 'SHALL refuse it' })
  const addedBlock = compare.locator('[data-compare-block="added"]').filter({ hasText: `refuse it${ADDED}` })
  await expect(removedBlock).toHaveCount(1)
  await expect(addedBlock).toHaveCount(1)
  // not colour alone: struck in a <del>, an <ins>, the - and + gutters and the words read out
  await expect(removedBlock.locator('del')).toHaveCount(1)
  await expect(addedBlock.locator('ins')).toHaveCount(1)
  await expect(removedBlock.locator('[data-compare-gutter="-"]')).toHaveText('-')
  await expect(addedBlock.locator('[data-compare-gutter="+"]')).toHaveText('+')
  await expect(removedBlock.locator('.sr-only')).toHaveText(en('specs.versions.compare.removed'))
  await expect(addedBlock.locator('.sr-only')).toHaveText(en('specs.versions.compare.added'))
  // the keyboard: Next change focuses the change; the lines view is a table
  await compare.locator('[data-compare-next]').focus()
  await owner.keyboard.press('Enter')
  await expect(compare.locator('[data-compare-hunk="0"]')).toBeFocused()
  await expect(compare.locator('[data-compare-position]')).toHaveText(en('specs.versions.compare.position', { n: 1, count: 1 }))
  await compare.locator('[data-compare-mode-option="lines"]').click()
  await expect(compare.locator('[data-compare-lines] [data-compare-row="changed"]')).toHaveCount(1)
  // still open, it takes up what the Editor types next
  await editor.keyboard.type(' Later too.')
  await expect(compare.locator('[data-compare-lines]')).toContainText(`refuse it${ADDED} Later too.`, { timeout: 20_000 })
  await expect(compare.locator('[data-compare-position]')).toHaveText(en('specs.versions.compare.position', { n: 1, count: 1 }))
  await expectNoSeriousViolations(owner, { include: '[data-version-compare-view]' })
  await owner.screenshot({ path: test.info().outputPath('versions-compare.png') })
  await compare.locator('[data-version-back]').click()
  await expect(owner.locator('[data-live-editor-area]')).toBeVisible()

  // Open it: read-only, without the Editor's words; the download is its exact Markdown
  // (#1123: on a phone, where the list is below the text, the version comes into sight)
  const desktop = owner.viewportSize()!
  await owner.setViewportSize({ width: 390, height: 844 })
  // the list is on a page of its own there, which goes when the version comes (PGE-1)
  if (await owner.locator('[data-document-frame]').isVisible()) await owner.locator('.frame-bar [data-frame-open]').click()
  await rowNamed(owner, NAME).locator('[data-history-open]').click()
  const preview = owner.locator(`[data-version-preview="${named.id}"]`)
  await expect(preview.locator('[data-version-banner]')).toBeInViewport()
  await owner.setViewportSize(desktop)
  await expect(preview).toBeVisible()
  await expect(preview.locator('[data-version-content]')).toContainText('SHALL refuse it')
  await expect(preview.locator('[data-version-content]')).not.toContainText(ADDED.trim())
  await expect(preview.locator('[data-version-content]')).toHaveAttribute('contenteditable', 'false')
  // #1123: the version looks as the document does: its headings are headings, not lines of plain text
  // (the document's name is the large line, and `# Requirements Document` a small one under it, PGE-1)
  const live = await editorContent(editor).locator('h1').first().evaluate((h1) => getComputedStyle(h1).fontSize)
  if (!(await owner.locator('[data-document-frame]').isVisible())) expect(live).toBe('24px')
  await expect(preview.locator('[data-version-content] h1').first()).toHaveCSS('font-size', live)
  await expect(preview.locator('[data-version-content] h2').first()).toHaveCSS('font-weight', '600')
  const href = await preview.locator('[data-version-download]').getAttribute('href')
  const downloaded = await owner.evaluate(async (url) => {
    const r = await fetch(url!, { credentials: 'same-origin' })
    return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }
  }, href)
  const stored = await clientOf(team).call('specs.versions.get', { params: { orgId: team.orgId, versionId: named.id } })
  expect(downloaded.status).toBe(200)
  expect(downloaded.type).toContain('text/markdown')
  expect(downloaded.text).toBe(stored.markdown)
  await expectNoSeriousViolations(owner, { include: '[data-version-preview]' })
  await owner.screenshot({ path: test.info().outputPath('versions-preview.png') })

  // Restore it for everyone
  await preview.locator('[data-version-restore]').click()
  const confirm = owner.locator('[data-restore-confirm]')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(owner.locator('[data-live-editor-area]')).toBeVisible()
  await expect(editorContent(owner)).not.toContainText(ADDED.trim())
  await expect(editorContent(editor)).not.toContainText(ADDED.trim(), { timeout: 10_000 })
  await expect(editorContent(editor)).toContainText('SHALL refuse it')
  const ownerName = await displayName(team, target, team.owner.userId)
  await expect(editor.locator('[data-restore-notice]')).toContainText(ownerName, { timeout: 10_000 })
  await expect(owner.locator('[data-restore-notice]')).toHaveCount(0)
  await untilStored(team, documentId, md => !md.includes(ADDED), 'the restored text')

  // "Before restore" holds the Editor's change: restoring it undoes the restore
  await expect(rowNamed(owner, 'Before restore')).toHaveCount(1)
  await rowNamed(owner, 'Before restore').locator('[data-history-open]').click()
  await owner.locator('[data-version-restore]').click()
  await owner.locator('[data-restore-confirm]').click()
  // the page goes back to the live text once the restore has answered, so its version is written
  await expect(owner.locator('[data-live-editor-area]')).toBeVisible()
  await expect(editorContent(editor)).toContainText(`refuse it${ADDED}`, { timeout: 10_000 })
  await untilStored(team, documentId, md => md.includes(`refuse it${ADDED}`), 'the undone restore')
  await expect.poll(async () => (await versions(team, documentId)).filter(v => v.kind === 'restore').length, { timeout: 10_000 }).toBe(2)
})

test('a Viewer reads the history but cannot name or restore; an approved document is not restored', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await setUp(team, { [VIEWER]: 'viewer' })
  const named = await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: NAME } })
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements')
  await openHistory(viewer)
  await expect(rowNamed(viewer, NAME)).toHaveCount(1)
  await expect(panel(viewer).locator('[data-name-current-version]')).toHaveCount(0)
  await expect(panel(viewer).locator('[data-history-rename]')).toHaveCount(0)
  await expect(panel(viewer).locator('[data-spec-restore-open]')).toHaveCount(0)
  await rowNamed(viewer, NAME).locator('[data-history-open]').click()
  await expect(viewer.locator(`[data-version-preview="${named.id}"]`)).toBeVisible()
  await expect(viewer.locator('[data-version-restore]')).toHaveCount(0)
  await expect(viewer.locator('[data-version-compare]')).toBeVisible()

  // The Owner on an approved document: Restore is not offered, and the preview says why
  await lockDocument(team, documentId, 'approved')
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await openHistory(owner)
  await rowNamed(owner, NAME).locator('[data-history-open]').click()
  await expect(owner.locator('[data-version-restore]')).toHaveCount(0)
  await expect(owner.locator('[data-version-restore-blocked]')).toHaveText(en('specs.versions.errors.documentLocked'))
})

test("the project's history lists its documents' versions, narrows by kind and opens a version on its document", async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { target, documentId } = await setUp(team, {})
  const named = await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId }, body: { name: NAME } })
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await openHistory(owner)
  await panel(owner).locator('[data-project-history-link]').click()
  await expect(owner).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, target.project.key)}/history\\?documentId=${documentId}$`))
  const page = owner.locator('[data-project-history]')
  await expect(page.locator(`[data-history-row="${named.id}"]`)).toBeVisible()
  await expect(owner.locator('.project-menu [data-place][aria-current="page"] .project-menu-name')).toHaveText(en('specs.menu.tool.history'))
  await openFilters(owner)
  await page.locator('[data-history-filter="kind"]').selectOption('named')
  await expect(page.locator('[data-history-row]')).toHaveCount(1)
  await expect(page.locator(`[data-history-row="${named.id}"] [data-history-document="${documentId}"]`)).toContainText('Requirements')
  await expectNoSeriousViolations(owner, { include: '[data-project-history]' })
  await owner.screenshot({ path: test.info().outputPath('versions-project-history.png'), fullPage: true })
  await page.locator(`[data-history-row="${named.id}"] [data-history-open-version]`).click()
  // the version shows in place of the editor, which connects underneath
  await expect(owner.locator(`[data-version-preview="${named.id}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(owner).toHaveURL(new RegExp(`${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}$`))
  await expect(owner.locator('[data-live-editor-area]')).toBeHidden()
  await owner.locator('[data-version-back]').click()
  await expect(owner.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
})

test('what was accepted at once goes back for the whole spec, and what a colleague typed a moment before stays', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const designId = target.documents.design!
  // written as a person writes, so that it has the time at which it was written; no version holds it yet
  expect(await writeFromOutside(team, target, 'design', EDITOR, 'A link is valid for 15 minutes.')).toMatchObject({ stored: true })
  const client = clientOf(team)
  const suggest = (id: string, exact: string, text: string) => client.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: id }, body: { kind: 'replace', anchor: { quote: { exact } }, text } })
  const acceptAll = async (id: string) => expect((await client.call('specs.suggestions.decide', { params: { orgId: team.orgId, documentId: id }, body: { decision: 'accept' } })).decided).toHaveLength(1)
  await suggest(documentId, 'refuse it', 'take it')
  await suggest(designId, '15 minutes', '3 days')

  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, 'refuse it')
  await editor.keyboard.type(ADDED)
  await untilStored(team, documentId, md => md.includes(ADDED), 'what the Editor typed')
  await acceptAll(documentId)
  await acceptAll(designId)
  await untilStored(team, documentId, md => md.includes(`take it${ADDED}`), 'the accepted text')

  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')
  await openHistory(owner)
  // it stays right however soon an automatic version of the accepted text comes
  const kept = []
  for (const { id } of await versions(team, documentId)) if ((await client.call('specs.versions.get', { params: { orgId: team.orgId, versionId: id } })).markdown.includes(`refuse it${ADDED}`)) kept.push(id)
  expect(kept).toHaveLength(1)
  await panel(owner).locator(`[data-history-row="${kept[0]}"] [data-history-open]`).click()
  await expect(owner.locator('[data-version-preview]')).toContainText(`refuse it${ADDED}`)
  await panel(owner).locator('[data-spec-restore-open]').click()
  const dialog = owner.locator('dialog[data-settings-dialog="spec-restore"]')
  await expect(dialog).toContainText(en('specs.versions.specRestore.atShown'))
  await dialog.locator('[data-spec-restore-preview]').click()
  await expect(dialog.locator('[data-spec-restore-action="restore"]')).toHaveCount(2)
  await dialog.locator('[data-spec-restore-confirm]').click()
  await expect(dialog).toHaveCount(0)
  await untilStored(team, documentId, md => md.includes(`refuse it${ADDED}`), 'the text from before, with what was typed')
  await untilStored(team, designId, md => md.includes('valid for 15 minutes'), 'the design from before')
  await expect(editorContent(editor)).toContainText(`refuse it${ADDED}`)
})
