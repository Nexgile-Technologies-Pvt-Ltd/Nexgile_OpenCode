/**
 * DRD-11 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a saved email in Knowledge.
 *
 * - An Editor uploads an email with a table of prices, an email inside it and a song attached. The email's row says that
 *   two files were attached and that the song is not here; a Viewer with the tab open sees the files appear. The list of
 *   the attached files leads to the file's row, that row leads back to the email, from All files and from a folder, with
 *   the keyboard. Search finds the words of each, and names the attached file. No address is shown, only its domain.
 * - A type this server has nothing to read with is refused in words before anything is stored.
 * - Axe with the list open, and a phone's width.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A file is Ready within this on the local stack, and the files attached to it soon after. */
const READY_MS = 60_000

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const panel = (page: Page) => page.locator('[data-knowledge-panel]')
/** A file's row by its whole name. */
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })
const list = (page: Page, email: string) => row(page, email).locator('[data-knowledge-attached-files]')

const part = (type: string, name: string, bytes: string) => [`Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(bytes).toString('base64')]
function email(subject: string, text: string, attached: string[][]): string {
  const boundary = `=_${subject.replace(/\W/g, '')}`
  const head = [`Subject: ${subject}`, 'From: "Ada Example" <ada.example@acme.test>', 'To: "Bo Buyer" <bo.buyer@globex.test>', 'Date: Thu, 05 Mar 2026 09:30:00 +0000', 'MIME-Version: 1.0']
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '', text, ...attached.flatMap((p) => [`--${boundary}`, ...p]), `--${boundary}--`, ''].join('\r\n')
}
const INNER = email('Limits', 'The night shift takes 40 crates at most.', [part('text/plain', 'deep.txt', 'The amber depth is 12 metres.')])
const OFFER = email('Offer for March', 'Here are the prices of the turquoise crates. Ask ada.example@acme.test about them.', [
  part('text/csv', 'prices.csv', 'Crate,Price\nTurquoise,140\n'),
  ['Content-Type: message/rfc822', 'Content-Disposition: attachment; filename="Limits.eml"', '', INNER],
  part('audio/mpeg', 'song.mp3', 'la la la'),
])

async function search(page: Page, text: string): Promise<string[]> {
  await panel(page).locator('[data-knowledge-search]').fill(text)
  const answered = page.waitForResponse((r) => r.url().includes('/knowledge/search?'))
  await panel(page).locator('[data-knowledge-search-submit]').click()
  await answered
  await expect(panel(page).locator('[data-knowledge-hits], [data-knowledge-no-hits]').first()).toBeVisible()
  return panel(page).locator('[data-knowledge-hit]').allTextContents()
}

test('a saved email becomes a file for itself and one for each attached file; each leads to the other', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Offers', key: 'OFR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const path = knowledgePath(team.orgSlug, project.key)
  await openShown(viewer, team, path, panel(viewer))
  await openShown(editor, team, path, panel(editor))

  // into a folder: what was attached goes where the email is
  await editor.locator('[data-knowledge-folder-new]').click()
  await editor.locator('[data-knowledge-folder-name-input]').fill('March')
  await editor.locator('[data-knowledge-folder-save]').click()
  await editor.locator('[data-knowledge-folder]').filter({ hasText: 'March' }).click()
  await expect(editor.locator('[data-knowledge-files-title]')).toHaveText('Files in March')
  await editor.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Offer.eml', mimeType: '', buffer: Buffer.from(OFFER) })
  await expect(row(editor, 'Offer.eml')).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READY_MS })
  for (const p of [editor, viewer]) for (const name of ['Offer - prices.csv', 'Offer - Limits.eml', 'Offer - Limits - deep.txt']) await expect(row(p, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READY_MS })
  await expect(row(editor, 'Offer - prices.csv').locator('[data-knowledge-file-folder]')).toHaveCount(0)

  // the email's row: how many files, and what is not here
  const toggle = row(editor, 'Offer.eml').locator('[data-knowledge-attached-toggle]')
  await expect(toggle).toHaveText('2 attached files')
  await expect(row(editor, 'Offer.eml')).toContainText('Files attached to this email are not here (1).')
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(list(editor, 'Offer.eml').locator('li')).toHaveText(['Offer - Limits.eml', 'Offer - prices.csv'])
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // to an attached file and back, with the keyboard
  await list(editor, 'Offer.eml').getByRole('button', { name: 'Offer - prices.csv' }).press('Enter')
  await expect(row(editor, 'Offer - prices.csv')).toBeFocused()
  await expect(row(editor, 'Offer - prices.csv')).toBeInViewport()
  await expect(editor.locator('[data-knowledge-announcement]')).toHaveText('Showing Offer - prices.csv.')
  await row(editor, 'Offer - prices.csv').getByRole('button', { name: 'Offer.eml' }).press('Enter')
  await expect(row(editor, 'Offer.eml')).toBeFocused()
  // the email inside is an email with a file of its own
  await expect(row(editor, 'Offer - Limits.eml')).toContainText('Attached to Offer.eml')
  await expect(row(editor, 'Offer - Limits.eml').locator('[data-knowledge-attached-toggle]')).toHaveText('1 attached file')

  // a file that is not in the folder shown is brought: All files opens on it
  await row(editor, 'Offer - prices.csv').locator('[data-knowledge-file-move]').click()
  await editor.locator('[data-knowledge-file-move-to]').selectOption('none')
  await editor.locator('[data-knowledge-file-move-save]').click()
  await expect(row(editor, 'Offer - prices.csv')).toHaveCount(0)
  await expect(list(editor, 'Offer.eml')).toBeVisible()
  await list(editor, 'Offer.eml').getByRole('button', { name: 'Offer - prices.csv' }).click()
  await expect(row(editor, 'Offer - prices.csv')).toBeFocused()
  await expect(editor.locator('[data-knowledge-files-title]')).toHaveText('Files')

  // search finds the words of the email and of the files, and no whole address
  expect((await search(viewer, 'turquoise crates')).join('\n')).toContain('Offer.eml')
  const hits = (await search(viewer, 'amber depth')).join('\n')
  expect(hits).toContain('Offer - Limits - deep.txt')
  const asked = (await search(viewer, 'Ada Example')).join('\n')
  expect(asked).toContain('acme.test')
  expect(asked).not.toContain('ada.example')

  // a Viewer has the same way between them
  await row(viewer, 'Offer - Limits - deep.txt').getByRole('button', { name: 'Offer - Limits.eml' }).click()
  await expect(row(viewer, 'Offer - Limits.eml')).toBeFocused()

  // the email goes; what was attached to it stays, without the way back
  await row(editor, 'Offer.eml').locator('[data-knowledge-delete]').click()
  await row(editor, 'Offer.eml').locator('[data-knowledge-delete-confirm]').click()
  await expect(row(editor, 'Offer.eml')).toHaveCount(0)
  await openShown(editor, team, path, panel(editor))
  await expect(row(editor, 'Offer - prices.csv')).toBeVisible()
  await expect(row(editor, 'Offer - prices.csv')).not.toContainText('Attached to')
})

test('a type this server cannot read is refused in words, before anything is stored', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Old files', key: 'OLD' })
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  team.owner.consoleGuard.allow(/\/knowledge$/)
  // what platform-api answers without LibreOffice (knowledge-emails.integration.ts); this machine may have it
  await page.route(/\/knowledge$/, (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 415, json: { error: { code: 'unsupported_media_type', message: 'not read here', details: { reason: 'cannot_read_here' }, requestId: 'r1' } } }) : route.fallback(),
  )
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Terms.doc', mimeType: 'application/msword', buffer: Buffer.from('old') })
  await expect(panel(page).getByRole('alert')).toHaveText(en('specs.knowledge.errors.cannotReadHere'))
  await expect(page.locator('[data-knowledge-file]')).toHaveCount(0)
})
