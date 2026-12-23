/**
 * DRD-9 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - a runbook of 600 lines with one key and a private key of 27 lines is Ready with a note; its details, opened with the
 *   keyboard, name both places and what they look like, and ask to remove the secret where the file comes from. Search shows
 *   the line as hidden, the key is nowhere on the page, and the download still has it. A Viewer sees the same. A new version
 *   without the secrets has no note. Axe, and a phone's width;
 * - "Refuse files with secrets" on the organisation's Knowledge settings page: turned on with the keyboard, one line refuses a
 *   file; turned off, Retry reads the file without the line. An Editor of the organisation reads the setting and cannot
 *   change it.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** Key shapes, joined at run time so that no scanner sees one in the source. */
const AWS_KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const KEY_LINE = 'IBAAKCAQEA7Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc8Vb7Nm6Qw5E'
const PRIVATE_KEY = [['-----BEGIN ', 'RSA PRIVATE KEY-----'].join(''), ...Array.from({ length: 25 }, (_, i) => `MIIEow${String(i).padStart(2, '0')}${KEY_LINE}`), ['-----END ', 'RSA PRIVATE KEY-----'].join('')]
const prose = (count: number, word: string) => Array.from({ length: count }, (_, i) => `Step ${i + 1}: restart the ${word} service and look at its log.`)
const VIEWER = 'viewer@acme.test'
const EDITOR = 'editor@acme.test'
/** A file is read within this on the local stack. */
const READ_MS = 60_000

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const settingsPath = (orgSlug: string) => `/o/${encodeURIComponent(orgSlug)}/settings/knowledge`
const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })
const status = (page: Page, name: string, expected: 'ready' | 'refused') => expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', expected, { timeout: READ_MS })
const noWiderThanScreen = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

async function add(page: Page, name: string, lines: readonly string[]): Promise<void> {
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(lines.join('\n')) })
}

async function search(page: Page, query: string): Promise<string> {
  await panel(page).locator('[data-knowledge-search]').fill(query)
  const answered = page.waitForResponse(r => r.url().includes('/knowledge/search?'))
  await panel(page).locator('[data-knowledge-search-submit]').click()
  await answered
  await expect(panel(page).locator('[data-knowledge-hits], [data-knowledge-no-hits]').first()).toBeVisible()
  return (await panel(page).locator('[data-knowledge-hits]').allTextContents()).join('\n')
}

async function expectNoSecret(page: Page): Promise<void> {
  const html = await page.content()
  for (const value of [AWS_KEY, KEY_LINE]) expect(html).not.toContain(value)
}

test('a runbook with a key is read without that line, and says which lines are hidden and what to do', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Runbooks', key: 'RUN' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  // 600 lines, so that the 28 hidden ones are under 5 %
  await add(page, 'runbook.md', [...prose(87, 'vermilion'), `aws_access_key_id = ${AWS_KEY}`, ...prose(212, 'turquoise'), ...PRIVATE_KEY, ...prose(273, 'umber')])
  await status(page, 'runbook.md', 'ready')

  const file = row(page, 'runbook.md')
  await expect(file.locator('[data-knowledge-reading-note]')).toContainText(en('specs.knowledge.reading.hiddenLines', { total: 2 }))
  await file.locator('[data-knowledge-reading-toggle]').focus()
  await page.keyboard.press('Enter')
  const item = file.locator('[data-knowledge-reading-item="hidden_lines"]')
  await expect(item).toContainText('line 88: an AWS access key, lines 301 to 327: a private key block')
  await expect(item).toContainText(en('specs.knowledge.reading.hiddenLinesTodo'))
  await expectNoSeriousViolations(page)

  // search has the lines around it, the words in its place, and never the key
  expect(await search(page, 'vermilion hidden secret')).toContain('[line hidden: looks like a secret]')
  await expectNoSecret(page)
  expect(await search(page, AWS_KEY)).toBe('')

  // the file itself still holds it, as the note says
  await file.locator('[data-knowledge-versions-toggle]').click()
  const href = await file.locator('[data-knowledge-download="1"]').getAttribute('href')
  const stored = await page.context().request.get(new URL(href!, page.url()).toString())
  expect(await stored.text()).toContain(AWS_KEY)

  await page.setViewportSize({ width: 320, height: 720 })
  await expect(item).toBeVisible()
  await noWiderThanScreen(page)
  expect(await item.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expectNoSeriousViolations(page)

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledgePath(team.orgSlug, project.key), panel(viewer))
  await expect(row(viewer, 'runbook.md').locator('[data-knowledge-reading-note="hidden_lines"]')).toBeVisible()
  await expectNoSecret(viewer)

  // a new version without the secrets has no note
  await page.setViewportSize({ width: 1280, height: 800 })
  await panel(page).locator('[data-knowledge-search]').fill('')
  await add(page, 'runbook.md', [...prose(87, 'vermilion'), 'The key is in the password manager.', ...prose(60, 'turquoise')])
  await expect(file.locator('[data-knowledge-reading-note]')).toHaveCount(0, { timeout: READ_MS })
  await status(page, 'runbook.md', 'ready')
})

test('an owner lets files with secrets be refused, and reads a refused one again after that was turned off', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Strict', key: 'STR' })
  const setting = (of: Page) => of.locator('[data-refuse-secret-files]')
  const toggle = page.locator('[data-refuse-secret-files-switch]')
  await openShown(page, team, settingsPath(team.orgSlug), setting(page))
  await expect(setting(page)).toHaveAttribute('data-refuse-secret-files', 'off')
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(setting(page)).toHaveAttribute('data-refuse-secret-files', 'on')
  await expect(setting(page)).toContainText(en('specs.knowledge.secretFiles.savedOn'))
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await noWiderThanScreen(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, settingsPath(team.orgSlug), setting(editor))
  await expect(setting(editor)).toContainText(en('specs.knowledge.secretFiles.onReadOnly'))
  await expect(editor.locator('[data-refuse-secret-files-switch]')).toHaveCount(0)

  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await add(page, 'strict.md', [...prose(150, 'vermilion'), `aws_access_key_id = ${AWS_KEY}`])
  await status(page, 'strict.md', 'refused')
  await expect(row(page, 'strict.md').locator('[data-knowledge-reason]')).toContainText('line 151')
  await expectNoSecret(page)
  await expectNoSeriousViolations(page)

  await openShown(page, team, settingsPath(team.orgSlug), setting(page))
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(setting(page)).toContainText(en('specs.knowledge.secretFiles.savedOff'))
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await row(page, 'strict.md').locator('[data-knowledge-retry]').click()
  await status(page, 'strict.md', 'ready')
  await expect(row(page, 'strict.md').locator('[data-knowledge-reading-note="hidden_lines"]')).toBeVisible()
  await expect(row(page, 'strict.md').locator('[data-knowledge-retry]')).toHaveCount(0)
  await expectNoSecret(page)
})
