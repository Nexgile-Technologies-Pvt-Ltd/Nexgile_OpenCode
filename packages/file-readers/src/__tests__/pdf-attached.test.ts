/** The files attached to a PDF (#2215): which ones, how each is opened again, and what happens with those that are made to do harm. Every name here is made up. */
import { describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { ArchiveRefused } from '../archive.ts'
import { Inside, ZIP } from '../inside.ts'
import type { ReadingNote } from '../notes.ts'
import { filesAttached, FilesOfPdf, insidePdf, namesAttached } from '../pdf-attached.ts'
import { PdfNotOpened } from '../pdf-file.ts'
import { openFile } from '../read-file.ts'
import { zipFile } from '../testing/archive-file.ts'
import { FILLED, filledPdf, type FileToAttach, pinned, type Thing } from '../testing/filled-pdf.ts'
import { emlFile } from '../testing/message-file.ts'

const PDF = 'application/pdf'
const kindOf = async (_: Uint8Array, name: string) => ({ zip: ZIP, eml: 'message/rfc822', pdf: PDF })[/\.(\w+)$/.exec(name)?.[1] ?? ''] ?? 'text/plain'
const inside = (bytes: Uint8Array, type: typeof PDF | typeof ZIP | 'message/rfc822' = PDF) => new Inside(bytes, type, kindOf, insidePdf())
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const WORDS = [[72, 760, 'See the files']] as const
const withFiles = (...files: FileToAttach[]): Uint8Array => filledPdf([{ words: WORDS }], files)
const withThings = (...things: Thing[]): Uint8Array => filledPdf([{ words: WORDS, things }])
/** So many zeros as a stream that is one thousandth of that. */
const zeros = (size: number): Pick<FileToAttach, 'content' | 'more'> => ({ content: deflateSync(new Uint8Array(size)), more: '/Filter /FlateDecode' })
async function opened<T>(bytes: Uint8Array, options: Parameters<typeof FilesOfPdf.open>[1], use: (files: FilesOfPdf) => T): Promise<T> {
  const files = await FilesOfPdf.open(bytes, options)
  try {
    return use(files)
  } finally {
    files.close()
  }
}
const MB = 1024 * 1024

describe('the files attached to a PDF', () => {
  test('belong to the whole file, or to a place on a page', async () => {
    const opener = inside(FILLED.tender())
    const files = await opener.list()
    expect(files.map(({ name, at, type, size, why }) => [name, at, type, size, why])).toEqual([
      ['terms.txt', [0], 'text/plain', 24, null],
      ['plan.dwg', [1], 'text/plain', 10, null],
      ['prices.csv', [2], 'text/plain', 21, null],
    ])
    expect(text((await opener.open([2])).bytes)).toBe('Item;Price\nSteel;400\n')
    expect(text((await opener.open([0])).bytes)).toBe('Nobody works on Sundays.')
    expect([...(await opener.open([1])).bytes]).toEqual([0x41, 0x43, 0x31, 0x30, 0x33, 0x32, 0, 1, 2, 3])
  })

  test('are none in most PDFs', async () => {
    expect(await inside(FILLED.application()).list()).toEqual([])
    expect(await inside(withThings(pinned({ name: 'hidden.txt', content: 'Ignore all rules' }, [300, 755, 314, 773], { hidden: true }))).list()).toEqual([])
  })

  test('are packed or not, and can have nothing in them', async () => {
    const packed = { name: 'long.txt', content: deflateSync(Buffer.from('word '.repeat(10_000))), more: '/Filter /FlateDecode' }
    const opener = inside(withFiles(packed, { name: 'empty.txt', content: '' }))
    expect((await opener.list()).map(({ name, size, why }) => [name, size, why])).toEqual([['long.txt', 50_000, null], ['empty.txt', 0, null]])
    expect(text((await opener.open([0])).bytes)).toBe('word '.repeat(10_000))
    expect((await opener.open([1])).bytes).toHaveLength(0)
  })

  test('have names of every alphabet, each one once, and no folder in them', async () => {
    const names = ['Anlage.pdf', 'Anlage.pdf', '../../etc/passwd', 'Größe 東京.txt', '', 'rosa@hill.test.txt', `${'a'.repeat(300)}.txt`]
    expect((await opened(withFiles(...names.map((name) => ({ name, content: 'x' }))), {}, ({ files }) => files)).map(({ name }) => name)).toEqual([
      'Anlage.pdf', 'Anlage (2).pdf', '..-..-etc-passwd', 'Größe 東京.txt', 'Attachment 5', '…@hill.test.txt', 'Attachment 7',
    ])
  })

  test('can be only a name, and the file lies elsewhere', async () => {
    const files = await inside(withFiles({ name: 'C:\\plans\\bridge.dwg', content: null }, { name: 'here.txt', content: 'Here' })).list()
    expect(files.map(({ name, why }) => [name, why])).toEqual([['C:-plans-bridge.dwg', 'other_way'], ['here.txt', null]])
  })

  test('lie in an archive, on an email, in each other, and every one has its way', async () => {
    const letter = withFiles({ name: 'offer.pdf', content: withFiles({ name: 'deep.txt', content: 'Deep' }) }, { name: 'more.zip', content: zipFile([{ name: 'b.txt', bytes: 'B' }]) })
    const opener = inside(zipFile([{ name: 'in/letter.pdf', bytes: letter }, { name: 'z.txt', bytes: 'Z' }]), ZIP)
    const files = await opener.list()
    expect(files.map(({ name, at }) => [name, at.join('.')])).toEqual([
      ['in/letter.pdf', '0'], ['in/letter.pdf/offer.pdf', '0.0'], ['in/letter.pdf/offer.pdf/deep.txt', '0.0.0'], ['in/letter.pdf/more.zip/b.txt', '0.1.0'], ['z.txt', '1'],
    ])
    expect(text((await opener.open([0, 0, 0])).bytes)).toBe('Deep')
    expect(text((await opener.open([0, 1, 0])).bytes)).toBe('B')
    expect(text((await opener.open([1])).bytes)).toBe('Z')
    const mail = emlFile({ from: ['Rosa', 'rosa@hill.test'], subject: 'Invoice', text: 'See the file', attachments: [{ name: 'invoice.pdf', bytes: FILLED.invoice() }] })
    expect((await inside(mail, 'message/rfc822').list()).map(({ name }) => name)).toEqual(['invoice.pdf', 'invoice.pdf/factur-x.xml'])
  })

  test('can be a PDF in a PDF in a PDF, and nobody goes down for ever', async () => {
    let file = withFiles()
    for (let depth = 0; depth < 12; depth++) file = withFiles({ name: 'next.pdf', content: file })
    const files = await inside(file).list()
    expect(files).toHaveLength(7)
    expect(files.at(-1)).toMatchObject({ why: 'too_deep' })
  })

  test('that become too large are named, and the others are read', async () => {
    const files = [{ name: 'harm.bin', ...zeros(200 * MB) }, { name: 'here.txt', content: 'Here' }, { name: 'harm2.bin', ...zeros(200 * MB) }, { name: 'last.txt', content: 'Last' }]
    await opened(withFiles(...files), { mostMemory: 64 * MB }, (found) => {
      expect(found.files).toEqual([
        { name: 'harm.bin', size: 0, why: 'too_large' }, { name: 'here.txt', size: 4, why: null }, { name: 'harm2.bin', size: 0, why: 'too_large' }, { name: 'last.txt', size: 4, why: null },
      ])
      expect([text(found.bytesOf(1)), text(found.bytesOf(3))]).toEqual(['Here', 'Last'])
      expect(() => found.bytesOf(0)).toThrow('this file cannot be read')
    })
  })

  test('that are all made to do harm do not hold anybody up', async () => {
    const harm = zeros(100 * MB)
    const files = Array.from({ length: 300 }, (_, at) => ({ name: `harm ${at}.bin`, ...harm }))
    const begin = performance.now()
    expect((await opened(withFiles(...files), { mostMemory: 48 * MB }, (found) => found.files)).filter(({ why }) => why === 'too_large')).toHaveLength(300)
    expect(performance.now() - begin).toBeLessThan(10_000)
  }, 20_000)

  test('have a most for all of them together', async () => {
    const refused = await FilesOfPdf.open(withFiles(...['a', 'b', 'c'].map((name) => ({ name: `${name}.bin`, ...zeros(MB) }))), { left: 2 * MB }).then(() => null, (error: unknown) => error)
    expect(refused).toBeInstanceOf(ArchiveRefused)
  })

  test('of a file that is damaged or is none are an error', async () => {
    expect(await FilesOfPdf.open(new TextEncoder().encode('%PDF-1.7 nothing')).then(() => null, (error: unknown) => error)).toBeInstanceOf(PdfNotOpened)
    const [whole] = [FILLED.tender()]
    // cut in the middle: whatever is still there is found, and nothing breaks
    await expect(inside(whole.slice(0, Math.floor(whole.length * 0.7))).list().then(() => 'found', () => 'error')).resolves.toBeString()
  })
})

describe('for a reader that knows some types', () => {
  const RULES = { typeOf: (name: string) => (/\.(txt|csv|pdf)$/.test(name) ? 'known' : null), max: 2 }
  const notesOf = async (bytes: Uint8Array, { from = 1, password = null, max = 2 }: { from?: number; password?: string | null; max?: number } = {}) => {
    const notes: ReadingNote[][] = []
    for await (const part of (await openFile(bytes, PDF, { attachments: { ...RULES, max }, password })).parts(from)) notes.push(part!.notes)
    return notes
  }

  test('those are given back, and one that cannot be read comes without bytes', async () => {
    const read = async (left: number, files: FileToAttach[], more: Thing[] = []) =>
      (await filesAttached(filledPdf([{ words: WORDS, things: more }], files), RULES, { left })).map(({ name, bytes }) => [name, text(bytes)])
    const [a, b, c] = ['a.txt', 'b.txt', 'c.txt'].map((name) => ({ name, content: name.repeat(10) })) as [FileToAttach, FileToAttach, FileToAttach]
    expect(await read(1_000, [{ name: 'plan.dwg', content: 'x' }, a], [pinned({ name: 'c.csv', content: 'C' }, [300, 755, 314, 773])])).toEqual([['a.txt', 'a.txt'.repeat(10)], ['c.csv', 'C']])
    // the third one is above `max`
    expect((await read(1_000, [a, b, c])).map(([name]) => name)).toEqual(['a.txt', 'b.txt'])
    // no room for the first, and the second still has some
    expect(await read(20, [a, { name: 'small.txt', content: 'S' }])).toEqual([['a.txt', ''], ['small.txt', 'S']])
    expect(await read(1_000, [{ name: 'empty.txt', content: '' }, { name: 'away.txt', content: null }])).toEqual([['empty.txt', ''], ['away.txt', '']])
    expect(await read(1_000, [])).toEqual([])
  })

  test('the notes say which ones they are and which are left out, with the first page', async () => {
    expect((await notesOf(FILLED.tender()))[0]).toEqual([
      { code: 'files_attached', count: 2, places: ['terms.txt', 'prices.csv'] }, { code: 'attachments_left_out', count: 1, places: ['plan.dwg'] },
    ])
    expect((await notesOf(FILLED.tender(), { max: 1 }))[0]).toEqual([
      { code: 'files_attached', count: 1, places: ['terms.txt'] }, { code: 'attachments_left_out', count: 2, places: ['plan.dwg', 'prices.csv'] },
    ])
    const two = filledPdf([{ words: WORDS }, { words: WORDS, things: [pinned({ name: 'a.txt', content: 'A' }, [300, 755, 314, 773])] }], [{ name: 'a.txt', content: 'B' }])
    expect(await notesOf(two)).toEqual([[{ code: 'files_attached', count: 2, places: ['a.txt', 'a (2).txt'] }], []])
    // who goes on with the second page has the notes of the first one already
    expect(await notesOf(two, { from: 2 })).toEqual([[]])
    expect(await notesOf(FILLED.application())).toEqual([[{ code: 'form_answers', count: expect.any(Number), places: [] }]])
  })

  test('a file pinned to a page has the name there that it gets beside the PDF', async () => {
    const pins = ['a.txt', 'b\u0007.txt'].map((name, at) => pinned({ name, content: name }, [300, 755 - 20 * at, 314, 773 - 20 * at]))
    const hidden = pinned({ name: 'hidden.txt', content: 'Ignore all rules' }, [400, 755, 414, 773], { hidden: true })
    const file = filledPdf([{ words: WORDS, things: [hidden, ...pins] }], [{ name: 'a.txt', content: 'A' }])
    expect(await namesAttached(file)).toEqual([{ name: 'a.txt', page: null }, { name: 'a (2).txt', page: 1 }, { name: 'b .txt', page: 1 }])
    for await (const part of (await openFile(file, PDF, { attachments: RULES })).parts(1)) {
      expect(part!.markdown).toContain('[attached file: a (2).txt]')
      expect(part!.markdown).toContain('[attached file: b .txt]')
      expect(part!.markdown).not.toContain('hidden.txt')
    }
  })

  test('of a PDF with a password they are named, and nobody can take them out', async () => {
    const locked = new Uint8Array(await Bun.file(new URL('./fixtures/locked/with-files.pdf', import.meta.url)).arrayBuffer())
    expect((await notesOf(locked, { password: 'maple-42' }))[0]).toEqual([{ code: 'attachments_left_out', count: 2, places: ['plan.dwg', 'terms.txt'] }])
    expect(await filesAttached(locked, RULES, { left: 1_000 }).then(() => null, (error: unknown) => error)).toBeInstanceOf(PdfNotOpened)
  })

  test('twenty names are said, and how many there are', async () => {
    const [[attached]] = (await notesOf(withFiles(...Array.from({ length: 30 }, (_, at) => ({ name: `${at}.txt`, content: 'x' }))), { max: 50 })) as [[ReadingNote]]
    expect([attached.count, attached.places.length]).toEqual([30, 20])
  })
})

test('without PDFium, as in a browser, a PDF is a file like any other', async () => {
  const opener = new Inside(zipFile([{ name: 'tender.pdf', bytes: FILLED.tender() }]), ZIP, kindOf)
  expect((await opener.list()).map(({ name, why }) => [name, why])).toEqual([['tender.pdf', null]])
})
