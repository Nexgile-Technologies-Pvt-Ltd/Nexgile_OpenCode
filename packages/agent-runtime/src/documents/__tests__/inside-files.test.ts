/** Archives and emails with files as an agent reads them (FIL-3): each file by its own reader, and what of them nobody has read. The real processes run here. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type MadeFile, bombFile, zipFile } from '@nexgile/file-readers/testing/archive-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { emlFile, type MadeMessage, msgFile, savedByOutlook } from '@nexgile/file-readers/testing/message-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import { encodePng } from '@nexgile/file-readers/png'
import { bytesInside } from '../whole/open-inside.ts'
import { createDocumentReader, paperOf, readAny, type WholeFile } from '../index.ts'

const ZIP = 'application/zip'
const reader = createDocumentReader()
const read = (file: Uint8Array, type: typeof ZIP | 'message/rfc822' = ZIP) => reader.readWhole(type, file)
const texts = (file: WholeFile): Array<[string, string]> => (file.kind === 'text' ? file.parts.map(({ place, text }) => [place, text]) : [])
const photo = await madeUpPicture('photo.heic').bytes()
const pngOf = (width: number, height: number): Uint8Array => encodePng({ width, height, kind: 2, data: new Uint8Array(width * height * 3).fill(width % 251) }, Infinity)!
const twoPages = await madeUpPicture('two-pages.tif').bytes()

const claim: MadeFile[] = [
  { name: 'claim/letter.docx', bytes: docxFile(paragraph('Delivery 4711: two pumps are missing.')) },
  { name: 'claim/photos/1.heic', bytes: photo },
  { name: 'claim/photos/fax.tif', bytes: twoPages },
  { name: 'claim/order.xlsx', bytes: excelFile({ sheets: [{ name: 'Order', rows: [['Part', 'Ordered', 'Came'], ['Pump P-20', 12, 10]] }] }) },
  { name: 'claim/receipt.pdf', bytes: pdfFile([{ lines: ['Receipt 88213'] }, { lines: ['Total EUR 640.00'] }]) },
  { name: 'claim/locked.xlsx', bytes: fixture('locked/pricing.xlsx') },
  { name: 'claim/film.mp4', bytes: 'no film' },
]

describe('an archive', () => {
  test('each file by its own reader, with its way as the place, and what nobody could read is said', async () => {
    const found = await read(zipFile(claim))
    expect(texts(found)).toEqual([
      ['claim/letter.docx', 'Delivery 4711: two pumps are missing.'],
      ['claim/order.xlsx, Order', expect.stringContaining('Pump P-20') as never],
      ['claim/receipt.pdf, Page 1', 'Receipt 88213'],
      ['claim/receipt.pdf, Page 2', 'Total EUR 640.00'],
      ['claim/film.mp4, Line 1', 'no film'],
    ])
    expect(found).toMatchObject({
      about: { holds: { files: 7 }, noticed: [{ code: 'files_password', count: 1 }] },
      files: [{ name: 'claim/letter.docx', parts: 1 }, { name: 'claim/photos/1.heic', parts: 0 }, { name: 'claim/photos/fax.tif', parts: 0 }, { name: 'claim/order.xlsx', parts: 1 }, { name: 'claim/receipt.pdf', parts: 2 }, { name: 'claim/locked.xlsx', parts: 0 }, { name: 'claim/film.mp4', parts: 1 }],
      notes: ['This is an archive with 7 files. The place of each part begins with the name of the file in which it stands.', '1 file in it opens only with a password, and was not read: "claim/locked.xlsx".'],
    })
  })

  test('the photos, scans and PDFs in it have their pages in one row, and can be opened again', async () => {
    const file = zipFile(claim)
    const { papers } = await read(file)
    expect(papers?.map(({ name, form, first, count, scans }) => [name, form, first, count, scans])).toEqual([['claim/photos/1.heic', 'picture', 1, 1, [1]], ['claim/photos/fax.tif', 'picture', 2, 2, [1, 2]], ['claim/receipt.pdf', 'pdf', 4, 2, []]])
    expect(await reader.papers(ZIP, file)).toEqual(papers!)
    expect([1, 3, 5].map((page) => [paperOf(papers!, page)!.paper.name, paperOf(papers!, page)!.page])).toEqual([['claim/photos/1.heic', 1], ['claim/photos/fax.tif', 2], ['claim/receipt.pdf', 2]])
    expect([paperOf(papers!, 6), paperOf(papers!, 0)]).toEqual([null, null])
  })

  test('for whoever needs the text alone, the pictures are named', async () => {
    const found = await readAny(reader, { name: 'claim.zip', bytes: zipFile(claim) }, true)
    expect(found).toMatchObject({ kind: 'text', notes: expect.arrayContaining(['3 pictures have no text here: "claim/photos/1.heic", "claim/photos/fax.tif, page 1", "claim/photos/fax.tif, page 2". What they show is not known.'.replaceAll('"', '')]) })
    expect(await readAny(reader, { name: 'photos.zip', bytes: zipFile([{ name: '1.heic', bytes: photo }]) }, true)).toEqual({ kind: 'unreadable', why: 'scan' })
    // where an area reads the kinds of before, an archive is none of them
    expect(await readAny(reader, { name: 'claim.zip', bytes: zipFile(claim) }, false)).toEqual({ kind: 'unreadable', why: 'other_kind' })
  })

  test('a broken file in the middle, one of an unknown kind and one without a word: the others are read', async () => {
    const found = await read(zipFile([{ name: 'a.txt', bytes: 'First' }, { name: 'b.txt', bytes: 'Broken', says: { crc: 7 } }, { name: 'c.docx', bytes: 'PK no Word file' }, { name: 'd.bin', bytes: new Uint8Array([0, 1, 2, 255]) }, { name: 'e.txt', bytes: ' ' }, { name: 'f.txt', bytes: 'Last' }]))
    expect(texts(found)).toEqual([['a.txt, Line 1', 'First'], ['c.docx, Line 1', 'PK no Word file'], ['f.txt, Line 1', 'Last']])
    expect(found).toMatchObject({ about: { noticed: [{ code: 'files_damaged', count: 1 }, { code: 'files_other', count: 1 }, { code: 'files_empty', count: 1 }] } })
    expect(found.kind === 'text' && found.notes.slice(1)).toEqual(['1 file in it is damaged, and was not read: "b.txt".', '1 file in it was not read, because nothing here reads its kind: "d.bin".', '1 file in it has no text: "e.txt".'])
  })

  test('what a file in it says of itself begins with its name', async () => {
    const found = await read(zipFile([{ name: 'fees.xlsx', bytes: fixture('excel-hidden.xlsx') }, { name: 'a.txt', bytes: 'First' }]))
    expect(found.kind === 'text' && found.notes.filter((note) => note.startsWith('In "fees.xlsx": ')).length).toBeGreaterThan(1)
    expect(found.about.noticed.map(({ code }) => code)).toContain('hidden_sheets')
  })

  test('nothing is read of one that is made to do harm, and each is refused in under a second', async () => {
    const zip = (...files: MadeFile[]) => zipFile(files)
    const deep = zip({ name: '2.zip', bytes: zip({ name: '3.zip', bytes: zip({ name: 'a.txt', bytes: 'x' }) }) })
    for (const [file, why] of [[bombFile(1_024, 10 * 1024 * 1024), 'archive_size'], [deep, 'archive_depth'], [zip({ name: 'a.txt', bytes: 'x' }, { name: '../../b.txt', bytes: 'x' }), 'archive_names'], [new TextEncoder().encode('PK\u0003\u0004 cut off'), 'damaged']] as const) {
      const start = performance.now()
      expect(await read(file)).toEqual({ kind: 'unreadable', why, about: { holds: {}, noticed: [] } })
      expect([why, performance.now() - start < 1_000]).toEqual([why, true])
      expect(await reader.papers(ZIP, file)).toEqual([])
    }
  })

  test('one in which nothing can be read says why', async () => {
    const locked: MadeFile = { name: 'a.txt', bytes: 'x', hasPassword: true }
    for (const [files, why] of [[[], 'empty'], [[locked], 'password'], [[{ name: 'a.bin', bytes: new Uint8Array([0, 1]) }], 'other_file'], [[locked, { name: 'b.txt', bytes: ' ' }], 'password'], [[{ name: 'b.txt', bytes: ' ' }], 'empty']] as const) expect([why, await read(zipFile(files))]).toMatchObject([why, { kind: 'unreadable', why }])
  })
})

test('an email with files is read with them, and one without stays as it was', async () => {
  const mail = (attachments: Array<{ name: string; bytes: Uint8Array | string }>) => emlFile({ subject: 'Claim 4711', from: ['Ann Berger', 'ann@nordwerk.test'], text: 'Please see the table.', attachments })
  const found = await read(mail([{ name: 'order.csv', bytes: 'Part,Came\nPump,10' }, { name: 'claim.zip', bytes: zipFile([{ name: 'photo.heic', bytes: photo }, { name: 'note.txt', bytes: 'Two are missing.' }]) }, { name: 'empty.txt', bytes: '' }]), 'message/rfc822')
  expect(texts(found)).toEqual([['Claim 4711', expect.stringContaining('Please see the table.') as never], ['order.csv', '| Row | Part | Came |\n| --- | --- | --- |\n| 2 | Pump | 10 |'], ['claim.zip/note.txt, Line 1', 'Two are missing.']])
  expect(found).toMatchObject({ files: [{ name: '', parts: 1 }, { name: 'order.csv', parts: 1 }, { name: 'claim.zip/photo.heic', parts: 0 }, { name: 'claim.zip/note.txt', parts: 1 }], papers: [{ name: 'claim.zip/photo.heic', first: 1, count: 1 }] })
  expect(found.kind === 'text' && found.notes).toEqual(['With the email came 3 files. The place of each part begins with the name of the file in which it stands.', '1 file attached to it was not read: "empty.txt".'])
  const alone = await read(mail([]), 'message/rfc822')
  expect([alone.files, alone.papers, alone.about]).toEqual([undefined, undefined, { holds: { files: 0 }, noticed: [] }])
})

describe('a screenshot that somebody has put into the text of an email', () => {
  const [shot, logo] = [pngOf(900, 400), pngOf(120, 40)]
  const page = '<p>Since the update I see this:</p><p><img src="cid:one" width="472"></p><p>Ann</p><p><img src="cid:logo"></p>'
  const inline = (name: string, number: string, bytes: Uint8Array) => ({ name, type: 'image/png', bytes, inline: number })
  const message: MadeMessage = { subject: 'Login fails', html: page, attachments: [inline('image.png', 'one', shot), inline('logo.png', 'logo', logo), { name: 'order.csv', bytes: 'Part,Came\nPump,10' }] }

  test.each([['message/rfc822', emlFile], ['application/vnd.ms-outlook', msgFile], ['application/vnd.ms-outlook', savedByOutlook]] as const)('%s: is a file of it that is read and looked at, and the text says where it stands', async (type, make) => {
    const file = make(message)
    const found = await reader.readWhole(type, file)
    expect(texts(found)).toEqual([['Login fails', '- Attached: order.csv; image.png\nSince the update I see this:\n[Picture: image.png, attached]\nAnn'], ['order.csv', '| Row | Part | Came |\n| --- | --- | --- |\n| 2 | Pump | 10 |']])
    expect(found).toMatchObject({ files: [{ name: '', parts: 1 }, { name: 'order.csv', parts: 1 }, { name: 'image.png', parts: 0 }], papers: [{ name: 'image.png', form: 'picture', first: 1, count: 1 }], about: { holds: { files: 2 }, noticed: [] } })
    expect(found.kind === 'text' && found.notes).toEqual(['With the email came 2 files. The place of each part begins with the name of the file in which it stands.'])
    const bytes = await bytesInside(file, found.papers![0]!.inside)
    expect(Buffer.compare(bytes as Uint8Array, shot)).toBe(0)
  })

  test('alone it makes the email one with a file, also in an archive, and a logo alone does not', async () => {
    const only = emlFile({ ...message, attachments: message.attachments!.slice(0, 1) })
    expect(await read(only, 'message/rfc822')).toMatchObject({ kind: 'text', papers: [{ name: 'image.png' }], about: { holds: { files: 1 } } })
    expect((await read(zipFile([{ name: 'mail.eml', bytes: only }]))).papers).toMatchObject([{ name: 'mail.eml/image.png', inside: { at: [0, 0] } }])
    const none = await read(emlFile({ ...message, attachments: message.attachments!.slice(1, 2) }), 'message/rfc822')
    expect([none.files, none.papers, none.about]).toEqual([undefined, undefined, { holds: { files: 0 }, noticed: [] }])
  })
})

test('an archive on an email that can do harm hides neither what the email says nor its other files', async () => {
  const out = zipFile([{ name: 'a.txt', bytes: 'x' }, { name: '../../b.txt', bytes: 'Never read' }])
  const deep = zipFile([{ name: '2.zip', bytes: zipFile([{ name: '3.zip', bytes: zipFile([{ name: 'a.txt', bytes: 'x' }]) }]) }])
  const mail = (words: string, attachments: Array<{ name: string; bytes: Uint8Array | string }>) => read(emlFile({ subject: 'Claim 4711', from: ['Ann Berger', 'ann@nordwerk.test'], text: words, attachments }), 'message/rfc822')
  const found = await mail('Two pumps are missing.', [{ name: 'photos.zip', bytes: out }, { name: 'logs.zip', bytes: deep }, { name: 'order.csv', bytes: 'Part,Came\nPump,10' }])
  expect(texts(found)).toEqual([['Claim 4711', expect.stringContaining('Two pumps are missing.') as never], ['order.csv', expect.stringContaining('| 2 | Pump | 10 |') as never]])
  expect(found.about).toEqual({ holds: { files: 3 }, noticed: [{ code: 'files_refused', count: 2 }] })
  expect(found.kind === 'text' && found.notes).toContain('2 archives attached to it were not opened, because they are built in a way that can do harm: "photos.zip", "logs.zip". When you need them, say so.')
  const one = await mail('See the logs.', [{ name: 'logs.zip', bytes: deep }])
  expect(one.kind === 'text' && one.notes.slice(1)).toEqual(['1 archive attached to it was not opened, because it is built in a way that can do harm: "logs.zip". When you need it, say so.'])
})

describe('a file that brings its process down', () => {
  const folder = mkdtemp(join(tmpdir(), 'inside-'))
  afterAll(async () => rm(await folder, { recursive: true, force: true }))
  /** `list` says these files; `inside` answers for each, and does what its name says. */
  const child = async (name: string, files: readonly string[]): Promise<string> => {
    const path = join(await folder, `${name}.ts`)
    await Bun.write(path, `
      const [, , form, , order] = process.argv
      await Bun.stdin.arrayBuffer()
      const names = ${JSON.stringify(files)}
      const say = (value: unknown) => Bun.write(Bun.stdout, JSON.stringify(value) + '\\n')
      if (form === 'list') await say({ files: names.map((name, index) => ({ name, at: [index], reader: 'text/plain', form: null, pages: 0, why: null })) })
      else for (const { at } of JSON.parse(order!).files) {
        const name = names[at[0]]!
        if (name === 'exits') process.exit(3)
        if (name === 'hangs') await Bun.sleep(60_000)
        if (name === 'half') { await Bun.write(Bun.stdout, '{"kind":'); process.exit(3) }
        if (name === 'later') process.exit(0)
        await say({ kind: 'text', parts: [{ place: '', text: name }], notes: [], about: { holds: {}, noticed: [] } })
      }`)
    return path
  }
  const readBy = async (name: string, files: readonly string[]) => {
    const found = await createDocumentReader({ child: await child(name, files), mostMs: 1_500 }).readWhole(ZIP, new Uint8Array([1]))
    return [texts(found).map(([place]) => place), found.about.noticed.map(({ code, count }) => `${code} ${count}`)]
  }

  test('is named, and all before and behind it are read, each once', async () => {
    expect(await readBy('exits', ['a', 'b', 'exits', 'c', 'half', 'd'])).toEqual([['a', 'b', 'c', 'd'], ['files_damaged 2']])
    expect(await readBy('hangs', ['a', 'hangs', 'c'])).toEqual([['a', 'c'], ['files_left_out 1']])
  }, 20_000)

  test('a process that ends before the last file is asked again', async () => {
    // it says after some time that somebody else has to go on
    expect(await readBy('later', ['a', 'later', 'c'])).toEqual([['a', 'c'], ['files_left_out 1']])
  }, 20_000)
})
