/** The process that draws a page for somebody who looks at it: photos, PDFs, limits, and what cannot be drawn. What ends the process is tried in `page-reader.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { createPageShower, type ShownPage } from '../index.ts'

const shower = createPageShower()
const formOf = async (answer: ShownPage) => (answer.ok ? { ...(await new Bun.Image(answer.bytes).metadata()), says: [answer.width, answer.height] } : answer.why)

describe('a page is drawn', () => {
  test('from a photo of a phone, a fax and a PDF, at most as large as asked, two at the same time and the third behind them', async () => {
    const pdf = pdfFile([{ lines: ['A letter'] }, { lines: ['Its second page'] }])
    const [heic, fax, page, small] = await Promise.all([
      shower.show(await madeUpPicture('photo.heic').bytes(), { form: 'picture', page: 1, mostSide: 600 }),
      shower.show(await madeUpPicture('two-pages.tif').bytes(), { form: 'picture', page: 2, mostSide: 400 }),
      shower.show(pdf, { form: 'pdf', page: 2, mostSide: 1000 }),
      shower.show(pdf, { form: 'pdf', page: 1, mostSide: 100 }),
    ])
    for (const [answer, side] of [[heic, 600], [fax, 400], [page, 1000], [small, 100]] as const) {
      const form = await formOf(answer!)
      expect(form).toMatchObject({ format: 'webp' })
      const { width, height, says } = form as { width: number; height: number; says: number[] }
      expect([Math.max(width, height), says]).toEqual([side, [width, height]])
    }
  }, 60_000)

  test('from a photo of 48 million dots, as newer phones take them, in the memory that the process has', async () => {
    const shown = await shower.show(await madeUpPicture('photo-48.heic').bytes(), { form: 'picture', page: 1, mostSide: 4000 })
    expect(shown.ok && [shown.width, shown.height]).toEqual([4000, 3000])
  }, 60_000)

  test('from a paper in an archive, and in an archive on an email (FIL-3)', async () => {
    const photo = await madeUpPicture('photo.heic').bytes()
    const archive = zipFile([{ name: 'note.txt', bytes: 'x' }, { name: 'photo.heic', bytes: photo }])
    const order = { form: 'picture', page: 1, mostSide: 300 } as const
    const [alone, inArchive, onEmail, nowhere, text] = await Promise.all([
      shower.show(photo, order), shower.show(archive, { ...order, inside: { type: 'application/zip', at: [1] } }),
      shower.show(emlFile({ subject: 'x', from: ['Ann', 'ann@nordwerk.test'], text: 'x', attachments: [{ name: 'a.zip', bytes: archive }] }), { ...order, inside: { type: 'message/rfc822', at: [0, 1] } }),
      shower.show(archive, { ...order, inside: { type: 'application/zip', at: [7] } }), shower.show(archive, { ...order, inside: { type: 'application/zip', at: [0] } }),
    ])
    expect(alone.ok && inArchive).toEqual(alone)
    expect(onEmail).toEqual(alone)
    expect([nowhere, text]).toEqual([{ ok: false, why: 'broken' }, { ok: false, why: 'broken' }])
  }, 60_000)

  test('and somebody who asks how many pages there are gets their number, and nothing for what cannot be opened', async () => {
    const pdf = pdfFile([{ lines: ['one'] }, { lines: ['two'] }, { lines: ['three'] }])
    const counts = [shower.count(pdf, 'pdf'), shower.count(await madeUpPicture('two-pages.tif').bytes(), 'picture'), shower.count(await madeUpPicture('photo.heic').bytes(), 'picture'), shower.count(pdf.subarray(0, 40), 'pdf'), shower.count(new Uint8Array(), 'pdf')]
    expect(await Promise.all(counts)).toEqual([3, 2, 1, null, null])
  }, 60_000)

  test('and not from what is damaged, has no such page or takes too much', async () => {
    const photo = await madeUpPicture('photo.heic').bytes()
    const pdf = pdfFile([{ lines: ['one page'] }])
    const order = { page: 1, mostSide: 500 }
    expect(await formOf(await shower.show(photo.subarray(0, 900), { ...order, form: 'picture' }))).toBe('broken')
    expect(await formOf(await shower.show(pdf, { ...order, form: 'pdf', page: 2 }))).toBe('broken')
    expect(await formOf(await createPageShower({ mostMs: 50 }).show(photo, { ...order, form: 'picture' }))).toBe('too_much')
    await expect(shower.show(photo, { ...order, form: 'picture' }, AbortSignal.timeout(20))).rejects.toThrow()
  }, 60_000)
})
