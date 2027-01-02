/**
 * A photo of a telephone in Specs (#2215), on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - One that lies on its side, one of an iPhone (HEIC, which Chromium and Firefox cannot open) and one of 12 MB go into a work item. Each arrives
 *   upright, as a picture that everybody can open, small enough, and without the place where it was taken and whose telephone it was.
 * - The same in the knowledge of a project: the preview shows it, and its words are read. A damaged one says what helps, and the others go.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { openFile, panel, showPreview } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MB = 1024 * 1024
/** 600 × 800 as a person sees it, with a red corner above on the left; the camera lay on its side. It names a place, a person and a camera. */
const ON_ITS_SIDE = readFileSync(join(import.meta.dirname, 'fixtures/photo-on-its-side.jpg'))
const IPHONE = readFileSync(join(import.meta.dirname, '../../../../packages/text-recognition/src/__tests__/fixtures/photo.heic'))
const SECRET = 'KESTREL-7'
/** The same photo with so much in it that no place takes it. */
const large = (bytes: number): Buffer => {
  const more = Buffer.concat([Buffer.from([0xff, 0xfe, 0xfd, 0xea]), Buffer.alloc(0xfdea - 2, 7)])
  return Buffer.concat([ON_ITS_SIDE.subarray(0, 2), ...Array.from({ length: Math.ceil(bytes / more.length) }, () => more), ON_ITS_SIDE.subarray(2)])
}
const jpeg = (name: string, buffer: Buffer) => ({ name, mimeType: 'image/jpeg', buffer })
// Windows and Linux know no HEIC: the browser gives such a file no type
const iphone = (name: string, buffer: Buffer = IPHONE) => ({ name, mimeType: '', buffer })

/** What a browser shows of these bytes: the size, and whether the corner above on the left is the red one. */
const looks = (page: Page, bytes: Buffer): Promise<{ width: number; height: number; isRed: boolean }> =>
  page.evaluate(async (base64) => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]))
    const pen = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height }).getContext('2d')!
    pen.drawImage(picture, 0, 0)
    const [red, green, blue] = pen.getImageData(picture.width / 10, picture.height / 10, 1, 1).data
    return { width: picture.width, height: picture.height, isRed: red! > 150 && green! < 100 && blue! < 100 }
  }, bytes.toString('base64'))

test('photos of telephones in a work item: upright, small enough, and without the place', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'The parcel was damaged' } })
  const { page } = team.people[EDDIE]!
  await openShown(page, team, specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-1'), page.locator('[data-work-item="SHOP-1"]'))

  await page.locator('[data-item-attach-input]').setInputFiles([jpeg('IMG_0006.JPG', ON_ITS_SIDE), iphone('IMG_0007.HEIC'), jpeg('IMG_0048.JPG', large(12 * MB)), iphone('IMG_0009.HEIC', IPHONE.subarray(0, 9000))])
  const links = page.locator('[data-item-attachment-link]')
  await expect(links).toHaveCount(3, { timeout: 60_000 })
  await expect(page.locator('[data-item-fold="attachments"]')).toContainText('This photo could not be opened. Choose it again, or save it as a JPEG and choose that.')

  const arrived = new Map<string, Buffer>()
  for (const link of await links.all()) arrived.set((await link.textContent())!.trim(), await (await page.context().request.get(new URL((await link.getAttribute('href'))!, page.url()).href)).body())
  expect([...arrived.keys()].sort()).toEqual(['IMG_0006.JPG', 'IMG_0007.jpg', 'IMG_0048.jpg'])
  for (const bytes of arrived.values()) {
    expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff')
    for (const word of [SECRET, 'Mia Example', 'GPSLatitude']) expect(bytes.includes(word)).toBe(false)
    expect(bytes.length).toBeLessThan(10 * MB)
  }
  for (const name of ['IMG_0006.JPG', 'IMG_0048.jpg']) expect(await looks(page, arrived.get(name)!)).toEqual({ width: 600, height: 800, isRed: true })
  const photo = await looks(page, arrived.get('IMG_0007.jpg')!)
  expect(Math.min(photo.width, photo.height)).toBeGreaterThan(500)
})

test('photos of telephones in the knowledge: shown and read, a damaged one says what helps', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const { page } = team.people[EDDIE]!
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/knowledge`, panel(page))
  await page.locator('[data-knowledge-file-input]').setInputFiles([iphone('IMG_0001.HEIC'), iphone('IMG_0002.HEIC', Buffer.from('no photo')), jpeg('IMG_0003.JPG', large(21 * MB))])
  await expect(page.getByText('This photo could not be opened. Choose it again, or save it as a JPEG and choose that.')).toBeVisible({ timeout: 60_000 })
  // the words on the photo of the iPhone were read: it is an invoice
  await expect(await openFile(page, 'IMG_0001.jpg')).toContainText('1 IBAN found', { timeout: 60_000 })
  const shown = (await showPreview(page, 'IMG_0003.jpg')).locator('img[data-knowledge-preview-image]')
  await expect(shown).toBeVisible({ timeout: 60_000 })
  expect(await shown.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([600, 800])
})
