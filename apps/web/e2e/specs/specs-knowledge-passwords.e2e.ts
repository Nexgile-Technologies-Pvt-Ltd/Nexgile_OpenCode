/**
 * DRD-13 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): locked files in Knowledge.
 *
 * - An Editor uploads a PDF and an Excel file that need a password. Each row says so, to a Viewer too, who cannot enter one.
 *   With the keyboard alone: the form opens and Escape closes it, a wrong password says so, the right one makes the file
 *   ready and search finds its words. Its preview says that the pages stay locked. A new version of the file asks again.
 * - Five wrong passwords, and the sixth is refused in words that say when to try again.
 * - A file under rights management and an old Excel file say what to do instead, without a form. Where LibreOffice is
 *   missing, as on GitHub's machines, the old Excel file is refused before anything is stored.
 * - Axe with the form open, and a phone's width.
 */
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A file is read within this on the local stack. */
const READ_MS = 60_000
/** Whether the local stack's platform-api, which runs on this machine, reads old Office files: `extractor.ts` looks for LibreOffice in PATH. */
const READS_OLD_OFFICE = (process.env.PATH ?? '').split(delimiter).some((folder) => existsSync(join(folder, 'soffice')))
const LOCKED = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/locked')

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const reason = (page: Page, name: string) => row(page, name).locator('[data-knowledge-reason]')
const upload = (page: Page, files: Array<[name: string, source: string]>) =>
  page.locator('[data-knowledge-file-input]').setInputFiles(files.map(([name, source]) => ({ name, mimeType: '', buffer: readFileSync(join(LOCKED, source)) })))

const NEEDS = 'This file needs a password to open, so it could not be read.'
const WRONG = 'The password was not right, so this file could not be read.'

/** Types the password and sends it with Enter. */
async function enter(page: Page, name: string, password: string): Promise<void> {
  await row(page, name).locator('[data-knowledge-password-ask]').press('Enter')
  await expect(row(page, name).locator('[data-knowledge-password]')).toBeFocused()
  await page.keyboard.type(password)
  await page.keyboard.press('Enter')
}

test('a PDF and an Excel file with a password are read once somebody enters it, with the keyboard', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Contracts', key: 'CTR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const path = knowledgePath(team.orgSlug, project.key)
  await openShown(viewer, team, path, panel(viewer))
  await openShown(editor, team, path, panel(editor))

  await upload(editor, [['Limits.pdf', 'rate-limits.pdf'], ['Pricing.xlsx', 'pricing.xlsx']])
  for (const page of [editor, viewer]) for (const name of ['Limits.pdf', 'Pricing.xlsx']) await expect(reason(page, name)).toHaveText(NEEDS, { timeout: READ_MS })
  await expect(row(editor, 'Limits.pdf').locator('[data-knowledge-retry]')).toHaveCount(0)
  await expect(viewer.locator('[data-knowledge-password-ask]')).toHaveCount(0)

  // opened, looked at, and closed again with Escape
  const ask = row(editor, 'Limits.pdf').getByRole('button', { name: 'Enter the password of Limits.pdf' })
  await ask.press('Enter')
  const field = row(editor, 'Limits.pdf').getByLabel('Password of the file')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('type', 'password')
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await editor.setViewportSize({ width: 1280, height: 800 })
  await field.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(ask).toBeFocused()

  await enter(editor, 'Limits.pdf', 'walnut-77')
  await expect(row(editor, 'Limits.pdf')).toBeFocused()
  await expect(reason(editor, 'Limits.pdf')).toHaveText(WRONG, { timeout: READ_MS })
  await expect(panel(editor).locator('[role="status"]').filter({ hasText: WRONG })).toHaveCount(1)
  // Tab from the row leads to the button again, after those of what the file is (its owner, its labels)
  for (let press = 0; press < 6; press++) {
    await editor.keyboard.press('Tab')
    if (await ask.evaluate((button) => button === document.activeElement)) break
  }
  await expect(ask).toBeFocused()

  for (const name of ['Limits.pdf', 'Pricing.xlsx']) {
    await enter(editor, name, 'maple-42')
    await expect(row(editor, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READ_MS })
    await expect(reason(editor, name)).toHaveCount(0)
  }
  await openShown(viewer, team, path, panel(viewer))
  for (const name of ['Limits.pdf', 'Pricing.xlsx']) await expect(row(viewer, name)).toHaveAttribute('data-knowledge-file-status', 'ready')
  await panel(editor).locator('[data-knowledge-search]').fill('burst allowance')
  await panel(editor).locator('[data-knowledge-search-submit]').click()
  await expect(panel(editor).locator('[data-knowledge-hit]').first()).toContainText('Limits.pdf')

  // the stored file stays locked: its pages say so, in the page's own words and not in a dialog of the browser
  const dialogs: string[] = []
  viewer.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  const LOCKED_PAGES = 'This PDF opens only with its password, which is not kept here.'
  await row(viewer, 'Limits.pdf').locator('[data-knowledge-preview-toggle]').click()
  await expect(row(viewer, 'Limits.pdf').locator('[data-knowledge-preview-problem="locked"]')).toContainText(LOCKED_PAGES, { timeout: 30_000 })
  await expect(row(viewer, 'Limits.pdf').getByRole('link', { name: 'Download Limits.pdf' })).toBeVisible()
  await row(viewer, 'Limits.pdf').getByRole('link', { name: /Read the text/ }).click()
  await expect(viewer.locator('[data-knowledge-preview-problem="locked"]')).toBeVisible({ timeout: 30_000 })
  await expect(viewer.getByText('600 requests a minute').first()).toBeVisible()
  expect(dialogs).toEqual([])

  // the next version is locked too, and nobody kept the password
  await upload(editor, [['Limits.pdf', 'rate-limits-2005.pdf']])
  await expect(row(editor, 'Limits.pdf')).toContainText('version 2')
  await expect(reason(editor, 'Limits.pdf')).toHaveText(NEEDS, { timeout: READ_MS })
})

test('what cannot be entered says what to do instead, and the sixth try has to wait', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Contracts', key: 'CTR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const { page, consoleGuard } = team.people[EDITOR]!
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  if (!READS_OLD_OFFICE) consoleGuard.allow(/\b415\b/)
  await upload(page, [['Rights.pdf', 'rights.pdf'], ['Old.xls', 'pricing.xls'], ['Limits.pdf', 'rate-limits.pdf']])
  await expect(reason(page, 'Rights.pdf')).toContainText('Upload an unprotected copy.', { timeout: READ_MS })
  if (READS_OLD_OFFICE) await expect(reason(page, 'Old.xls')).toContainText('Save a copy without the password and upload that.', { timeout: READ_MS })
  else {
    await expect(panel(page).getByRole('alert')).toContainText(en('specs.knowledge.errors.cannotReadHere'))
    await expect(row(page, 'Old.xls')).toHaveCount(0)
  }
  await expect(reason(page, 'Limits.pdf')).toHaveText(NEEDS, { timeout: READ_MS })
  await expect(page.locator('[data-knowledge-password-ask]')).toHaveCount(1)

  for (let i = 0; i < 5; i++) {
    await enter(page, 'Limits.pdf', `walnut-${i}`)
    await expect(reason(page, 'Limits.pdf')).toHaveText(WRONG, { timeout: READ_MS })
  }
  consoleGuard.allow(/429/)
  await enter(page, 'Limits.pdf', 'maple-42')
  await expect(row(page, 'Limits.pdf').locator('[data-knowledge-password-error]')).toHaveText(/entered too often\. Try again in \d+ minutes?\.$/)
  await expect(reason(page, 'Limits.pdf')).toHaveText(WRONG)
})
