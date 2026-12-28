/**
 * DRD-5 on the local stack, with the extract service's own text recognition (a fresh organisation per test, SPC-16's
 * `specsTeam`):
 *
 * - a scanned contract of 5 pages is Ready at once and read in the background; search then names page 4. In the preview
 *   the editor goes to page 4, sees its text beside the page and corrects a word with the keyboard: search finds the new
 *   word and no longer the wrong one. A Viewer reads the same and can change nothing. Axe, and a phone's width;
 * - two people correct the same page: the second is told, sees the first one's text and decides. Then what was read comes
 *   back.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const scan = (name: string) => join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/scans', name)
const VIEWER = 'viewer@acme.test'
const EDITOR = 'editor@acme.test'
/** A file is read, or a corrected page stored, within this on the local stack. */
const STORED_MS = 60_000
/** Five pages are read, a few seconds for each, on a machine that runs the whole stack. */
const SCANNED_MS = 180_000

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })
const text = (page: Page) => page.locator('[data-knowledge-scan]')
const words = (page: Page) => page.locator('[data-knowledge-scan-text]')
const draft = (page: Page) => page.locator('[data-knowledge-scan-draft]')
const button = (page: Page, action: 'correct' | 'save' | 'cancel' | 'take-back') => page.locator(`[data-knowledge-scan-${action}]`)

/** The passages a search of the project's knowledge shows. */
async function search(page: Page, query: string): Promise<string> {
  await panel(page).locator('[data-knowledge-search]').fill(query)
  const answered = page.waitForResponse(r => r.url().includes('/knowledge/search?'))
  await panel(page).locator('[data-knowledge-search-submit]').click()
  await answered
  await expect(panel(page).locator('[data-knowledge-hits], [data-knowledge-no-hits]').first()).toBeVisible()
  return (await panel(page).locator('[data-knowledge-hits]').allTextContents()).join('\n')
}

async function uploadScan(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await openShown(page, team, knowledgePath(team.orgSlug, key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles(scan(name))
  await expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: STORED_MS })
}

/** The file's preview with the text of its scanned pages. */
async function openPreview(page: Page, name: string): Promise<void> {
  await row(page, name).locator('[data-knowledge-preview-toggle]').click()
  await expect(row(page, name).locator('[data-pdf-preview]')).toBeVisible({ timeout: 20_000 })
  await expect(text(page)).toBeVisible()
}

test('a scanned contract is found by its words; an editor corrects one beside the page, and search follows', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Contracts', key: 'CON' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await uploadScan(page, team, project.key, 'contract-en.pdf')

  // Ready already, its pages are read in the background; the notes follow without a reload
  const notes = row(page, 'contract-en.pdf')
  await notes.locator('[data-knowledge-reading-toggle]').click()
  await expect(notes.locator('[data-knowledge-reading-item="recognised_pages"]')).toContainText('(5)', { timeout: SCANNED_MS })
  await expect(notes.locator('[data-knowledge-reading-item="waiting_pages"]')).toHaveCount(0)
  const found = await search(page, 'kilometres')
  expect(found).toContain('Page 4 (read from a scan)')
  expect(found).toContain('second data centre')

  await openPreview(page, 'contract-en.pdf')
  await expect(text(page)).toHaveAttribute('data-knowledge-scan', '1')
  await page.locator('[data-knowledge-scan-pages]').selectOption('4')
  await expect(row(page, 'contract-en.pdf').locator('[data-pdf-preview]')).toContainText('4')
  await expect(words(page)).toContainText('at least 200 kilometres away')
  await expect(text(page)).toContainText(en('specs.knowledge.scans.state.read'))
  await expectNoSeriousViolations(page)

  // corrected with the keyboard alone
  await button(page, 'correct').focus()
  await page.keyboard.press('Enter')
  await expect(draft(page)).toBeFocused()
  const read = await draft(page).inputValue()
  await draft(page).fill(read.replace('kilometres', 'Umbrellamiles'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Tab')
  await expect(button(page, 'save')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(text(page)).toHaveAttribute('data-knowledge-scan-state', 'corrected')
  await expect(button(page, 'correct')).toBeFocused()
  await expect(words(page)).toContainText('at least 200 Umbrellamiles away')
  await expect(page.locator('[data-knowledge-scan-saved]')).toBeVisible()
  await expect(text(page)).toContainText('Corrected by ')

  // search finds the new word within seconds, and the wrong one no longer
  await expect(async () => expect(await search(page, 'Umbrellamiles')).toContain('Page 4 (read from a scan, corrected by a person)')).toPass({ timeout: STORED_MS })
  expect(await search(page, 'kilometres')).toBe('')
  await expect(notes.locator('[data-knowledge-reading-item="corrected_pages"]')).toContainText('(1)', { timeout: STORED_MS })

  // a phone's width: the text stands below the page, and nothing is cut off
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  expect(await text(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await button(page, 'correct').click()
  await expect(draft(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await button(page, 'cancel').click()
  await expect(button(page, 'correct')).toBeFocused()

  // a Viewer reads the page and its text
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledgePath(team.orgSlug, project.key), panel(viewer))
  await openPreview(viewer, 'contract-en.pdf')
  await viewer.locator('[data-knowledge-scan-pages]').selectOption('4')
  await expect(words(viewer)).toContainText('at least 200 Umbrellamiles away')
  await expect(viewer.locator('[data-knowledge-scan-correct], [data-knowledge-scan-take-back], [data-knowledge-scan-draft]')).toHaveCount(0)
})

test('two people correct one page: the second sees the text of the first and decides', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Minutes', key: 'MIN' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await uploadScan(page, team, project.key, 'blurred-en.pdf')
  const notes = row(page, 'blurred-en.pdf')
  await notes.locator('[data-knowledge-reading-toggle]').click()
  await expect(notes.locator('[data-knowledge-reading-item="unsure_pages"]')).toContainText('(1)', { timeout: SCANNED_MS })
  await openPreview(page, 'blurred-en.pdf')
  await expect(text(page)).toContainText(en('specs.knowledge.scans.state.hard'))

  const editor = team.people[EDITOR]!
  await openShown(editor.page, team, knowledgePath(team.orgSlug, project.key), panel(editor.page))
  await openPreview(editor.page, 'blurred-en.pdf')
  await button(editor.page, 'correct').click()
  await draft(editor.page).fill('Text of the editor')

  await button(page, 'correct').click()
  await draft(page).fill('Text of the owner')
  await button(page, 'save').click()
  await expect(words(page)).toHaveText('Text of the owner')

  // the second one: told, both texts shown, the own one kept
  editor.consoleGuard.allow(/status of 409/)
  await button(editor.page, 'save').click()
  const theirs = editor.page.locator('[data-knowledge-scan-theirs]')
  await expect(theirs).toContainText('Text of the owner')
  await expect(draft(editor.page)).toHaveValue('Text of the editor')
  await expectNoSeriousViolations(editor.page)
  await button(editor.page, 'save').click()
  await expect(words(editor.page)).toHaveText('Text of the editor')
  await expect(theirs).toHaveCount(0)

  // the first one's page is an older one now: taking the correction back is refused, and shows what is there
  consoleGuard.allow(/status of 409/)
  await button(page, 'take-back').click()
  await expect(words(page)).toHaveText('Text of the editor')
  await expect(text(page)).toContainText(en('specs.knowledge.scans.changedMeanwhile'))
  await button(page, 'take-back').click()
  await expect(text(page)).toHaveAttribute('data-knowledge-scan-state', 'hard')
  await expect(words(page)).not.toHaveText('Text of the editor')
  await expect(async () => expect(await search(page, 'Text of the editor')).not.toContain('corrected by a person')).toPass({ timeout: STORED_MS })
})
