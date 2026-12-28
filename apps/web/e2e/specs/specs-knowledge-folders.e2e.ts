/**
 * KB-2's knowledge folders on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - An Editor of the project makes "Interviews" and moves three files into it: two by dragging their rows onto the
 *   folder, one with the row's Move… form from the keyboard. A Viewer, with the Knowledge tab open in another browser,
 *   sees the folder and its three files without reloading, has no folder buttons, and reads "In Interviews" on the rows
 *   and in search. Deleting the folder while it holds files is refused with the reason; emptied, it is deleted.
 * - The tree by keyboard: arrows, Enter shows a folder's files; a sub-folder made with New folder here opens under it,
 *   and its parent still closes. The folder shown is in the address (`?folder=`): reload and Back show it again.
 * - Axe on the tree with a form open, and at 320 px.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { holds } from '../support/waits.ts'
import { dragOnto } from './support/drag.ts'
import { addProjectMember, createProject, expect, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A file is Ready within this on the local stack (SAG-02's acceptance: 60 s). */
const READY_MS = 60_000
/** A change reaches another open page through the project's event stream within this. */
const LIVE_MS = 15_000

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })
const folder = (page: Page, name: string) => page.locator('[data-knowledge-folder]').filter({ has: page.locator('[data-knowledge-folder-name]', { hasText: name }) })
const md = (name: string, text: string) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) })

async function newFolder(page: Page, name: string) {
  await page.locator('[data-knowledge-folder-new]').click()
  await page.locator('[data-knowledge-folder-name-input]').fill(name)
  await page.locator('[data-knowledge-folder-save]').click()
  await expect(page.locator('[data-knowledge-folder-form]')).toHaveCount(0)
}

test('an Editor files three interviews in a new folder; a Viewer sees it live; a folder that holds files is not deleted', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await setNewScreens(team, false) // the folders of the page of today; those of the tree: specs-knowledge-screen.e2e.ts and specs-knowledge-screen-actions.e2e.ts
  const project = await createProject(team, { name: 'Folders demo', key: 'KF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const path = knowledgePath(team.orgSlug, project.key)
  // the refusals below answer 409 (a name taken, a folder that holds files): the browser logs them
  team.people[EDITOR]!.consoleGuard.allow(/\/knowledge-folders(\/[0-9a-f-]+)?$/)

  // the Editor adds four notes at the top
  await editor.goto(path)
  await expect(editor.locator('[data-knowledge-folder-tree]')).toBeVisible()
  await expect(editor.locator('[data-knowledge-files-title]')).toHaveText('Files')
  const names = ['ann-interview.md', 'bo-interview.md', 'cy-interview.md', 'pricing.md']
  await editor.locator('[data-knowledge-file-input]').setInputFiles(names.map((n) => md(n, `# ${n}\n\nWhat the customer said about the turquoise ledger.\n`)))
  for (const n of names) await expect(row(editor, n)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READY_MS })

  // the Viewer has the tab open meanwhile: no folder buttons, no Move…
  await viewer.goto(path)
  await expect(row(viewer, 'ann-interview.md')).toBeVisible()
  await expect(viewer.locator('[data-knowledge-folder-new]')).toHaveCount(0)
  await expect(viewer.locator('[data-knowledge-file-move]')).toHaveCount(0)

  // a folder, with a name too long refused before any request
  await editor.locator('[data-knowledge-folder-new]').click()
  await expect(editor.locator('[data-knowledge-folder-name-input]')).toHaveAttribute('maxlength', '100')
  await editor.locator('[data-knowledge-folder-name-input]').fill('a/b')
  await editor.locator('[data-knowledge-folder-save]').click()
  await expect(editor.locator('[data-knowledge-folder-error]')).toContainText('without / or')
  await expectNoSeriousViolations(editor)
  await editor.locator('[data-knowledge-folder-name-input]').fill('Interviews')
  await editor.locator('[data-knowledge-folder-save]').click()
  await expect(folder(editor, 'Interviews')).toBeVisible()
  await expect(editor.locator('[data-knowledge-announcement]')).toContainText('The folder Interviews was created.')
  // the same name in other capitals is refused by the server
  await newFolder(editor, 'Pricing')
  await editor.locator('[data-knowledge-folder-all]').click()
  await editor.locator('[data-knowledge-folder-new]').click()
  await editor.locator('[data-knowledge-folder-name-input]').fill('INTERVIEWS')
  await editor.locator('[data-knowledge-folder-save]').click()
  await expect(editor.locator('[data-knowledge-folder-error]')).toHaveText('Another folder there has this name.')
  await editor.keyboard.press('Escape')

  // two files dragged onto the folder
  for (const n of ['ann-interview.md', 'bo-interview.md']) {
    await dragOnto(row(editor, n), folder(editor, 'Interviews'))
    await expect(row(editor, n).locator('[data-knowledge-file-folder]')).toHaveText('In Interviews')
  }
  // one with Move… from the keyboard
  await row(editor, 'cy-interview.md').locator('[data-knowledge-file-move]').focus()
  await editor.keyboard.press('Enter')
  const select = editor.locator('[data-knowledge-file-move-to]')
  await expect(select).toBeFocused()
  await select.selectOption({ label: 'Interviews' })
  // Cancel, then Move
  await editor.keyboard.press('Tab')
  await editor.keyboard.press('Tab')
  await expect(editor.locator('[data-knowledge-file-move-save]')).toBeFocused()
  await editor.keyboard.press('Enter')
  await expect(row(editor, 'cy-interview.md').locator('[data-knowledge-file-folder]')).toHaveText('In Interviews')
  await expect(folder(editor, 'Interviews').locator('[data-knowledge-folder-count]')).toHaveText('3 files')

  // the Viewer sees it without reloading
  await expect(folder(viewer, 'Interviews').locator('[data-knowledge-folder-count]')).toHaveText('3 files', { timeout: LIVE_MS })
  await expect(row(viewer, 'ann-interview.md').locator('[data-knowledge-file-folder]')).toHaveText('In Interviews')
  await folder(viewer, 'Interviews').click()
  await expect(viewer.locator('[data-knowledge-files-title]')).toHaveText('Files in Interviews')
  await expect(viewer.locator('[data-knowledge-file]')).toHaveCount(3)
  await expect(row(viewer, 'pricing.md')).toHaveCount(0)
  // and search names the folder
  await viewer.locator('[data-knowledge-search]').fill('turquoise ledger')
  await viewer.locator('[data-knowledge-search-submit]').click()
  await expect(viewer.locator('[data-knowledge-hit]').filter({ hasText: 'ann-interview.md' }).locator('[data-knowledge-hit-folder]')).toContainText('Interviews')

  // a folder that holds files is not deleted
  await folder(editor, 'Interviews').click()
  await editor.locator('[data-knowledge-folder-delete]').click()
  await editor.locator('[data-knowledge-folder-delete-confirm]').click()
  await expect(editor.locator('[data-knowledge-folder-error]')).toHaveText('This folder still holds files or folders. Move or delete them first.')
  await expect(folder(editor, 'Interviews')).toBeVisible()
  // Pricing is empty: it goes
  await folder(editor, 'Pricing').click()
  await editor.locator('[data-knowledge-folder-delete]').click()
  await editor.locator('[data-knowledge-folder-delete-confirm]').click()
  await expect(folder(editor, 'Pricing')).toHaveCount(0)
  await expect(folder(viewer, 'Pricing')).toHaveCount(0, { timeout: LIVE_MS })
})

test('the folder tree by keyboard; a sub-folder; axe, and at 320 px', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  await setNewScreens(team, false) // as above; the keys of the tree: specs-knowledge-screen.e2e.ts
  const project = await createProject(team, { name: 'Folders keys', key: 'KK' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await page.goto(knowledgePath(team.orgSlug, project.key))
  await newFolder(page, 'Research')
  await newFolder(page, 'Archive')
  // Archive sorts first; New folder here makes one under the selected folder
  await folder(page, 'Research').click()
  await expect(page.locator('[data-knowledge-folder-new]')).toHaveText('New folder here')
  await newFolder(page, '2026 ✨ 研究')
  // the new folder shows: its parent opened for it
  await expect(folder(page, '2026 ✨ 研究')).toHaveAttribute('aria-level', '3')
  await expect(folder(page, 'Research')).toHaveAttribute('aria-expanded', 'true')
  // with the sub-folder shown, its parent still closes (and stays closed), and opens again
  await folder(page, '2026 ✨ 研究').click()
  await expect(page.locator('[data-knowledge-files-title]')).toHaveText('Files in 2026 ✨ 研究')
  await page.keyboard.press('ArrowLeft')
  await expect(folder(page, 'Research')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(folder(page, 'Research')).toHaveAttribute('aria-expanded', 'false')
  await expect(folder(page, '2026 ✨ 研究')).toHaveCount(0)
  await holds(() => folder(page, 'Research').getAttribute('aria-expanded'), 'false', 1_000, "Research's aria-expanded")
  await page.keyboard.press('ArrowRight')
  await expect(folder(page, '2026 ✨ 研究')).toBeVisible()

  // the keyboard: Home is All files, Down goes to Archive, Enter shows it
  await page.locator('[data-knowledge-folder-all]').focus()
  await page.keyboard.press('ArrowDown')
  await expect(folder(page, 'Archive')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-knowledge-files-title]')).toHaveText('Files in Archive')
  await page.keyboard.press('ArrowDown')
  await expect(folder(page, 'Research')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(folder(page, 'Research')).toHaveAttribute('aria-expanded', 'false')
  await expect(folder(page, '2026 ✨ 研究')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(folder(page, '2026 ✨ 研究')).toBeFocused()
  await page.keyboard.press('Home')
  await expect(page.locator('[data-knowledge-folder-all]')).toBeFocused()
  await page.keyboard.press('End')
  await expect(folder(page, 'Research').or(folder(page, '2026 ✨ 研究')).last()).toBeFocused()
  await expectNoSeriousViolations(page)

  // move Research into Archive with its sub-folder (the folder's Move… form)
  await folder(page, 'Research').click()
  await page.locator('[data-knowledge-folder-move]').click()
  await page.locator('[data-knowledge-folder-move-to]').selectOption({ label: 'Archive' })
  await page.locator('[data-knowledge-folder-move-save]').click()
  await expect(folder(page, 'Research')).toHaveAttribute('aria-level', '3')
  await expect(page.locator('[data-knowledge-announcement]')).toContainText('The folder Research is in Archive now.')

  // the folder shown is in the address: a reload, and Back from another page, show it again, its parents open
  expect(new URL(page.url()).searchParams.get('folder')).toMatch(/^[0-9a-f-]{36}$/)
  await page.reload()
  await expect(page.locator('[data-knowledge-files-title]')).toHaveText('Files in Research')
  await expect(folder(page, 'Archive')).toHaveAttribute('aria-expanded', 'true')
  await expect(folder(page, 'Research')).toHaveAttribute('aria-selected', 'true')
  await page.goto(specsPaths.project(team.orgSlug, project.key))
  await page.goBack()
  await expect(page.locator('[data-knowledge-files-title]')).toHaveText('Files in Research')
  // All files takes it out; a folder that is not there, or not an id, shows All files
  await page.locator('[data-knowledge-folder-all]').click()
  expect(new URL(page.url()).searchParams.has('folder')).toBe(false)
  for (const bad of [crypto.randomUUID(), 'not-a-folder']) {
    await page.goto(`${knowledgePath(team.orgSlug, project.key)}?folder=${bad}`)
    await expect(folder(page, 'Archive')).toBeVisible()
    await expect(page.locator('[data-knowledge-files-title]')).toHaveText('Files')
    await expect(page.locator('[data-knowledge-folder-all]')).toHaveAttribute('aria-selected', 'true')
  }

  // 320 px: the Viewer reads the tree
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 800 })
  await viewer.goto(knowledgePath(team.orgSlug, project.key))
  await expect(folder(viewer, 'Archive')).toBeVisible()
  const overflow = await viewer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(viewer)
})
