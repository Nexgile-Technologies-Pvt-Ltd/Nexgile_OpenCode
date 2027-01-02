/**
 * DRD-11 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a saved email in Knowledge.
 *
 * - An Editor uploads an email with a table of prices, an email inside it and a song attached. The email's row says that
 *   two files were attached and that the song is not here; a Viewer with the tab open sees the files appear. The list of
 *   the attached files leads to the file's row, that row leads back to the email, from All files and from a folder, with
 *   the keyboard. Search finds the words of each, and names the attached file. No address is shown, only its domain.
 * - A screenshot between two sentences of an email: the row counts it and shows it, a person says what it shows, and search
 *   finds these words with the email. The logo of the signature is nowhere.
 * - An email that Outlook has saved, whose page is only packed inside it: search finds a cell of its table, the sheet that was pasted into it is a file
 *   beside it, and the screenshot from the clipboard is looked at.
 * - A type this server has nothing to read with is refused in words before anything is stored.
 * - Axe with the list open, and a phone's width.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { msgFile } from '../../../../packages/file-readers/src/testing/message-file.ts'
import { pricesFromOutlook } from '../../../../packages/file-readers/src/testing/outlook-email.ts'
import { deleteFile, everyFile, expectBroughtTo, expectStatus, listed, moveFile, newFolder, openFile, panel, pressAction, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A file is Ready within this on the local stack, and the files attached to it soon after. */
const READY_MS = 60_000

const SCREEN = readFileSync(join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/checkout-screen.png'))

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`

/** The files attached to the email. On its own page they are folded again each time the page is opened. */
async function list(page: Page, email: string): Promise<Locator> {
  const file = await openFile(page, email)
  const toggle = file.locator('[data-knowledge-attached-toggle]')
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.press('Enter')
  return file.locator('[data-knowledge-attached-files]')
}

const part = (type: string, name: string, bytes: string) => [`Content-Type: ${type}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(bytes).toString('base64')]
function email(subject: string, text: string, attached: string[][], type: 'text/plain' | 'text/html' = 'text/plain'): string {
  const boundary = `=_${subject.replace(/\W/g, '')}`
  const head = [`Subject: ${subject}`, 'From: "Ada Example" <ada.example@acme.test>', 'To: "Bo Buyer" <bo.buyer@globex.test>', 'Date: Thu, 05 Mar 2026 09:30:00 +0000', 'MIME-Version: 1.0']
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, `Content-Type: ${type}; charset=utf-8`, '', text, ...attached.flatMap((p) => [`--${boundary}`, ...p]), `--${boundary}--`, ''].join('\r\n')
}
const INNER = email('Limits', 'The night shift takes 40 crates at most.', [part('text/plain', 'deep.txt', 'The amber depth is 12 metres.')])
const OFFER = email('Offer for March', 'Here are the prices of the turquoise crates. Ask ada.example@acme.test about them.', [
  part('text/csv', 'prices.csv', 'Crate,Price\nTurquoise,140\n'),
  ['Content-Type: message/rfc822', 'Content-Disposition: attachment; filename="Limits.eml"', '', INNER],
  part('audio/mpeg', 'song.mp3', 'la la la'),
])

const search = async (page: Page, text: string): Promise<string[]> => {
  await searchFor(page, text)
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
  await newFolder(editor, 'March')
  await editor.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Offer.eml', mimeType: '', buffer: Buffer.from(OFFER) })
  await expectStatus(editor, 'Offer.eml', 'ready', READY_MS)
  for (const p of [editor, viewer]) for (const name of ['Offer - prices.csv', 'Offer - Limits.eml', 'Offer - Limits - deep.txt']) await expectStatus(p, name, 'ready', READY_MS)
  await expect((await openFile(editor, 'Offer - prices.csv')).locator('[data-knowledge-file-folder]')).toHaveCount(0)

  // the email's row: how many files, and what is not here
  const toggle = (await openFile(editor, 'Offer.eml')).locator('[data-knowledge-attached-toggle]')
  await expect(toggle).toHaveText('2 attached files')
  await expect(await openFile(editor, 'Offer.eml')).toContainText('Files attached to this one are not here (1).')
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect((await list(editor, 'Offer.eml')).locator('li')).toHaveText(['Offer - Limits.eml', 'Offer - prices.csv'])
  await expectNoSeriousViolations(editor)
  await editor.setViewportSize({ width: 320, height: 720 })
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // to an attached file and back, with the keyboard
  await (await list(editor, 'Offer.eml')).getByRole('button', { name: 'Offer - prices.csv' }).press('Enter')
  await expectBroughtTo(editor, 'Offer - prices.csv')
  await (await openFile(editor, 'Offer - prices.csv')).getByRole('button', { name: 'Offer.eml' }).press('Enter')
  await expectBroughtTo(editor, 'Offer.eml')
  // the email inside is an email with a file of its own
  await expect(await openFile(editor, 'Offer - Limits.eml')).toContainText('Attached to Offer.eml')
  await expect((await openFile(editor, 'Offer - Limits.eml')).locator('[data-knowledge-attached-toggle]')).toHaveText('1 attached file')

  // a file that is not in the folder shown is brought: All files opens on it
  await moveFile(editor, 'Offer - prices.csv', null)
  await expect(await list(editor, 'Offer.eml')).toBeVisible()
  await (await list(editor, 'Offer.eml')).getByRole('button', { name: 'Offer - prices.csv' }).click()
  await expectBroughtTo(editor, 'Offer - prices.csv')

  // search finds the words of the email and of the files, and no whole address
  expect((await search(viewer, 'turquoise crates')).join('\n')).toContain('Offer.eml')
  const hits = (await search(viewer, 'amber depth')).join('\n')
  expect(hits).toContain('Offer - Limits - deep.txt')
  const asked = (await search(viewer, 'Ada Example')).join('\n')
  expect(asked).toContain('acme.test')
  expect(asked).not.toContain('ada.example')

  // a Viewer has the same way between them
  await (await openFile(viewer, 'Offer - Limits - deep.txt')).getByRole('button', { name: 'Offer - Limits.eml' }).click()
  await expectBroughtTo(viewer, 'Offer - Limits.eml')

  // the email goes; what was attached to it stays, without the way back
  await deleteFile(editor, 'Offer.eml')
  await openShown(editor, team, path, panel(editor))
  await expect(listed(editor, 'Offer - prices.csv')).toBeVisible()
  await expect(await openFile(editor, 'Offer - prices.csv')).not.toContainText('Attached to')
})

test('a screenshot that somebody has put into an email is looked at and described in its row, and a logo is not there', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'The till', key: 'TIL' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const inText = (number: string, bytes: Buffer) => [`Content-Type: image/png; name="${number}.png"`, 'Content-Disposition: inline', `Content-ID: <${number}@acme.test>`, 'Content-Transfer-Encoding: base64', '', bytes.toString('base64')]
  // the logo is another file with the same picture, shown as small as a logo is
  const text = [
    '<p>This comes up when I pay:</p><p><img width="720" height="450" alt="The screen of the till" src="cid:shot@acme.test"></p>',
    '<p>It was fine yesterday.</p><p>Ada</p><p><img width="120" height="40" src="cid:logo@acme.test"></p>',
  ].join('\r\n')
  const mail = email('The till stops', text, [inText('shot', SCREEN), inText('logo', Buffer.concat([SCREEN, Buffer.from([0])])), part('text/plain', 'log.txt', 'Till 3 stopped at noon.')], 'text/html')
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Till.eml', mimeType: '', buffer: Buffer.from(mail) })
  await expectStatus(page, 'Till.eml', 'ready', READY_MS)
  // the picture stands in the text, so it is no file beside the email
  await expectStatus(page, 'Till - log.txt', 'ready', READY_MS)
  await expect(everyFile(page)).toHaveCount(2)

  await pressAction(page, 'Till.eml', 'pictures')
  const dialog = page.locator('[data-settings-dialog="knowledge-pictures"]')
  const picture = dialog.locator('[data-knowledge-picture="1"]')
  await expect(picture).toContainText('under "The till stops"')
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1440, 900])
  await expect(dialog.locator('[data-knowledge-picture]')).toHaveCount(1)
  await expectNoSeriousViolations(page)
  await picture.locator('[data-knowledge-picture-write]').press('Enter')
  await page.keyboard.type('The till shows Periwinkle in place of the sum.')
  await picture.locator('[data-knowledge-picture-confirm]').click()
  await expect(picture).toContainText(en('specs.knowledge.pictures.onItsWay'))
  await expect(picture).not.toContainText(en('specs.knowledge.pictures.onItsWay'), { timeout: READY_MS })
  await dialog.locator('[data-knowledge-pictures-close]').click()

  await openShown(team.people[VIEWER]!.page, team, knowledgePath(team.orgSlug, project.key), panel(team.people[VIEWER]!.page))
  const hits = (await search(team.people[VIEWER]!.page, 'Periwinkle')).join('\n')
  expect(hits).toContain('Till.eml')
  expect(hits).toContain('The till shows Periwinkle in place of the sum.')
  expect(hits).toContain('(The screen of the till)')
})

test('an email that Outlook has saved: its table, the sheet and the file in its text, and the screenshot from the clipboard', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Prices of March', key: 'PRI' })
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'Prices.msg', mimeType: '', buffer: Buffer.from(msgFile(pricesFromOutlook())) })
  for (const name of ['Prices.msg', 'Prices - Worksheet.xlsx', 'Prices - rules.txt']) await expectStatus(page, name, 'ready', READY_MS)
  await expect(everyFile(page)).toHaveCount(3)

  const hit = (await search(page, 'Kestrel lamp')).join('\n')
  expect(hit).toContain('Prices.msg')
  // the old price is not the price
  expect(hit).toMatch(/1\.200.*removed.*980/s)
  expect((await search(page, 'Falcon sum')).join('\n')).toContain('Prices - Worksheet.xlsx')
  await page.screenshot({ path: test.info().outputPath('found.png') })

  await pressAction(page, 'Prices.msg', 'pictures')
  const picture = page.locator('[data-settings-dialog="knowledge-pictures"] [data-knowledge-picture="1"]')
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([900, 420])
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('picture.png') })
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
  await expect(panel(page).getByRole('alert')).toContainText('Terms.doc')
  await expect(panel(page).getByRole('alert')).toContainText(en('specs.knowledge.errors.cannotReadHere'))
  await expect(everyFile(page)).toHaveCount(0)
})
