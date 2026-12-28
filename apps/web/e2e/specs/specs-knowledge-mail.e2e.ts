/**
 * SRC-13 (#916) on the local stack: the address of a project for forwarded emails.
 *
 * - An Editor makes the address on the Knowledge page and copies it. They forward an email with a PDF: the email and the PDF
 *   are there within five minutes, each leads to the other, and the email counts as a conversation. An email with a forged
 *   sender, one of a stranger and one of a Viewer leave nothing. A Viewer sees no address.
 * - The Owner changes it, with the keyboard, and takes it away: the old one takes no emails at once, and the files stay.
 * - Where the switch is off, nothing is shown. Axe, and a phone's width.
 *
 * No mail server runs here: `support/forwarded-mail.ts` hands the emails to platform-api as our mail Worker does.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { forwardMail } from './support/forwarded-mail.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const words = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.mail.${key}`, values)
const PDF = readFileSync(resolve(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/rate-limits.pdf'))

const card = (page: Page) => page.locator('[data-knowledge-mail]')
const panel = (page: Page) => page.locator('[data-knowledge-panel]')
const address = (page: Page) => card(page).locator('[data-told="mail"] .select-all')
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const pathOf = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`

/** Forwards an email as `from`; `proven: false` is one with a forged sender. */
const forward = (from: string, to: string, subject: string, { proven = true, attach = false } = {}): Promise<boolean> =>
  forwardMail(from, to, subject, { proven, text: 'We keep a hired scaffold for 14 days, not longer.', files: attach ? [{ name: 'limits.pdf', type: 'application/pdf', bytes: PDF }] : [] })

async function shop(team: SpecsTeam, on = true) {
  const project = await createProject(team, { name: 'Scaffolds', key: 'SCF' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  if (on) {
    await setFlag('specs.knowledge_mail', '--allow-org', team.orgSlug)
    await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_mail'], { timeout: 30_000 }).toBe(true)
  }
  return project
}
const people = [
  { email: EDITOR, orgRole: 'editor' },
  { email: VIEWER, orgRole: 'viewer' },
] as const

test('an Editor makes the address and forwards an email with a PDF: two files that lead to each other', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [...people])
  const project = await shop(team)
  const path = pathOf(team, project.key)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  // only Chromium lets a test read the clipboard back
  if (browserName === 'chromium') await editor.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await openShown(editor, team, path, card(editor))
  await expect(card(editor)).toContainText(words('introNone'))
  await editor.locator('[data-knowledge-mail-make]').click()
  await expect(address(editor)).toHaveText(/^scf-[a-z2-9]{12}@mail\.nexgile\.test$/)
  await expect(card(editor).getByRole('heading')).toBeFocused()
  await expect(card(editor)).toContainText(words('counts', { max: 50 }))
  // an Editor cannot change it
  await expect(card(editor)).toContainText(words('whoChanges'))
  await expect(card(editor).locator('[data-knowledge-mail-change], [data-knowledge-mail-remove]')).toHaveCount(0)
  const to = await address(editor).innerText()
  await card(editor).getByRole('button', { name: /^Copy/ }).click()
  await expect(card(editor)).toContainText('Copied')
  if (browserName === 'chromium') expect(await editor.evaluate(() => navigator.clipboard.readText())).toBe(to)
  await expectNoSeriousViolations(editor)

  await openShown(viewer, team, path, panel(viewer))
  await expect(card(viewer)).toHaveCount(0)

  // nothing comes of these three
  expect(await forward('stranger@elsewhere.test', to, 'From a stranger')).toBe(false)
  expect(await forward(EDITOR, to, 'Forged', { proven: false })).toBe(false)
  expect(await forward(VIEWER, to, 'From a Viewer')).toBe(false)

  expect(await forward(EDITOR, to, 'Hired scaffolds', { attach: true })).toBe(true)
  // the page shows them without a reload
  for (const page of [editor, viewer]) for (const name of ['Hired scaffolds.eml', 'Hired scaffolds - limits.pdf']) await expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: 120_000 })
  await expect(row(editor, 'Hired scaffolds - limits.pdf')).toContainText('Attached to Hired scaffolds.eml')
  await expect(row(editor, 'Hired scaffolds.eml').locator('[data-knowledge-attached-toggle]')).toHaveText('1 attached file')
  await expect(row(editor, 'Hired scaffolds.eml')).toContainText('Conversation')
  await expect(editor.locator('[data-knowledge-folder]').filter({ hasText: 'Emails' })).toBeVisible()
  await expect(editor.locator('[data-knowledge-file]')).toHaveCount(2)
})

test('the Owner gives it another address and takes it away, with the keyboard and on a phone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [...people])
  const project = await shop(team)
  await page.setViewportSize({ width: 320, height: 720 })
  await openShown(page, team, pathOf(team, project.key), card(page))
  await page.locator('[data-knowledge-mail-make]').press('Enter')
  await expect(address(page)).toBeVisible()
  const first = await address(page).innerText()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  expect(await forward(EDITOR, first, 'Before the change')).toBe(true)

  const dialog = page.getByRole('dialog')
  await page.locator('[data-knowledge-mail-change]').press('Enter')
  await expect(dialog).toContainText(words('changeHelp'))
  await expectNoSeriousViolations(page)
  // not now
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-knowledge-mail-change]')).toBeFocused()
  await expect(address(page)).toHaveText(first)
  await page.locator('[data-knowledge-mail-change]').press('Enter')
  await dialog.getByRole('button', { name: words('change') }).press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(address(page)).not.toHaveText(first)
  const second = await address(page).innerText()
  await expect(page.locator('[data-knowledge-mail-said]')).toHaveText(words('changed'))
  expect(await forward(EDITOR, first, 'To the old one')).toBe(false)
  expect(await forward(EDITOR, second, 'To the new one')).toBe(true)

  await page.locator('[data-knowledge-mail-remove]').press('Enter')
  await dialog.getByRole('button', { name: words('remove') }).press('Enter')
  await expect(card(page)).toContainText(words('introNone'))
  await expect(card(page).getByRole('heading')).toBeFocused()
  expect(await forward(EDITOR, second, 'After it was taken away')).toBe(false)
  await reloadShown(page, team, card(page))
  await expect(page.locator('[data-knowledge-mail-make]')).toBeVisible()
  for (const name of ['Before the change.eml', 'To the new one.eml']) await expect(row(page, name)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-knowledge-file]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
})

test('where the switch is off, nobody sees that there could be an address', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [...people])
  const project = await shop(team, false)
  await openShown(page, team, pathOf(team, project.key), panel(page))
  await expect(page.locator('[data-knowledge-file-input]')).toHaveCount(1)
  await expect(card(page)).toHaveCount(0)
})
