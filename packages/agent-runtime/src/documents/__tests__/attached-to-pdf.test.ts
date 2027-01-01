/** A PDF with attached files as an agent reads it (#2215): the PDF and each file by its own reader, and what of them nobody has read. The real processes run here. */
import { describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { FILLED, filledPdf, type FileToAttach } from '@nexgile/file-readers/testing/filled-pdf'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import { PapersOfFiles } from '../../recognition/papers-of-files.ts'
import { papersWithPictures } from '../../recognition/whole.ts'
import { createDocumentReader, paperOf, readAny, type WholeFile } from '../index.ts'
import { isInPart } from '../whole/any.ts'

const [PDF, ZIP] = ['application/pdf', 'application/zip'] as const
const reader = createDocumentReader()
const texts = (file: WholeFile): Array<[string, string]> => (file.kind === 'text' ? file.parts.map(({ place, text }) => [place, text]) : [])
const notesOf = (file: { kind: string; notes?: string[] }): string[] => file.notes ?? []
const words = (text: string) => [[72, 760, text]] as const
const withFiles = (text: string, ...files: FileToAttach[]): Uint8Array => filledPdf([{ words: text === '' ? [] : words(text) }], files)
const photo = await madeUpPicture('photo.heic').bytes()
/** A page that is a picture of text. */
const SCAN = '60 60 475 700 re S'

describe('an agent that reads a PDF with files', () => {
  test('gets the data of an invoice with the page for people', async () => {
    const file = await reader.readWhole(PDF, FILLED.invoice())
    expect(texts(file)).toEqual([['Page 1', 'Invoice 2026-118\nTotal 1,904.00 EUR'], ['factur-x.xml, Line 1', expect.stringContaining('<DueDate>2027-01-31</DueDate>') as never]])
    expect(file).toMatchObject({ about: { holds: { pages: 1, files: 1 }, noticed: [] }, files: [{ name: '', parts: 1 }, { name: 'factur-x.xml', parts: 1 }] })
    expect(notesOf(file)).toEqual(['Attached to this PDF is 1 file. The place of each part of such a file begins with the name of the file, and the other parts are those of the PDF.'])
    // nothing of it is missing, so nobody is told that something is
    const any = await readAny(reader, { name: 'invoice.pdf', type: PDF, bytes: FILLED.invoice() }, true)
    expect(any.kind === 'text' && isInPart(any)).toBe(false)
  })

  test('hears where on a page a file is attached, and which one nobody here can read', async () => {
    const file = await reader.readWhole(PDF, FILLED.tender())
    expect(texts(file)).toEqual([
      ['Page 1', 'Tender for a bridge'], ['Page 2', 'The prices are in the table. [attached file: prices.csv]\nSend it back by 1 March.'],
      ['terms.txt, Line 1', 'Nobody works on Sundays.'], ['prices.csv', expect.stringContaining('Steel') as never],
    ])
    expect(file.about.noticed).toEqual([{ code: 'files_other', count: 1 }])
    expect(notesOf(file)[0]).toBe('Attached to this PDF are 3 files. The place of each part of such a file begins with the name of the file, and the other parts are those of the PDF.')
    expect(notesOf(file)[1]).toBe('1 file in it was not read, because nothing here reads its kind: "plan.dwg".')
  })

  test('without the feature for files gets the text, and the names of what it does not get', async () => {
    const any = await readAny(reader, { name: 'tender.pdf', type: PDF, bytes: FILLED.tender() }, false)
    expect(notesOf(any)).toEqual(['3 files attached to it were not read: "terms.txt", "plan.dwg", "prices.csv".'])
  })

  test('has every kind: a letter, a table, a mail with a PDF that has a file, and an archive', async () => {
    const mail = emlFile({ from: ['Rosa', 'rosa@hill.test'], subject: 'Invoice', text: 'See the file', attachments: [{ name: 'invoice.pdf', bytes: FILLED.invoice() }] })
    const file = await reader.readWhole(PDF, withFiles(
      'Folder 12', { name: 'letter.docx', content: docxFile(paragraph('Two pumps are missing.')) }, { name: 'order.xlsx', content: excelFile({ sheets: [{ name: 'Order', rows: [['Part', 'Came'], ['Pump', 10]] }] }) },
      { name: 'mail.eml', content: mail }, { name: 'more.zip', content: zipFile([{ name: 'in/note.txt', bytes: 'A note' }]) },
    ))
    expect(texts(file).map(([place]) => place)).toEqual(['Page 1', 'letter.docx', 'order.xlsx, Order', 'mail.eml, Invoice', 'mail.eml/invoice.pdf, Page 1', 'mail.eml/invoice.pdf/factur-x.xml, Line 1', 'more.zip/in/note.txt, Line 1'])
    expect(file.about.holds).toEqual({ pages: 1, files: 7 })
  })

  test('has a collection of files that is saved as a PDF with an empty page', async () => {
    const file = await reader.readWhole(PDF, withFiles('', { name: 'a.txt', content: 'First' }, { name: 'b.txt', content: 'Second' }))
    expect(texts(file)).toEqual([['a.txt, Line 1', 'First'], ['b.txt, Line 1', 'Second']])
    expect(notesOf(file)).toEqual([expect.stringContaining('Attached to this PDF are 2 files') as never, 'Of the PDF itself, nothing is here. There is no text in it.'])
    // and where nobody reads its files, it stays what it is
    expect(await reader.readWhole(PDF, withFiles('', { name: 'plan.dwg', content: new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x33, 0x32, 0, 1]) }))).toMatchObject({ kind: 'unreadable', why: 'empty', about: { holds: { files: 1 }, noticed: [{ code: 'files_other', count: 1 }] } })
  })

  test('hears of files that are locked, damaged, empty, or only a name', async () => {
    const file = await reader.readWhole(PDF, withFiles('See the files', { name: 'broken.docx', content: 'PK\u0003\u0004 no document' }, { name: 'empty.txt', content: '' }, { name: 'C:\\plans\\bridge.pdf', content: null }, { name: 'here.txt', content: 'Here' }))
    expect(texts(file).map(([place]) => place)).toEqual(['Page 1', 'here.txt, Line 1'])
    const codes = Object.fromEntries(file.about.noticed.map(({ code, count }) => [code, count]))
    expect(codes).toMatchObject({ files_damaged: 1, files_other: 1, files_empty: 1 })
    expect(Object.values(codes).reduce((sum, count) => sum + count, 0)).toBe(3)
    expect(notesOf(file).join(' ')).toContain('"C:-plans-bridge.pdf"')
  })

  test('loses neither the text of the PDF nor its other files to one that is made to do harm', async () => {
    const harm = { content: deflateSync(new Uint8Array(900 * 1024 * 1024)), more: '/Filter /FlateDecode' }
    const file = await reader.readWhole(PDF, withFiles('See the files', { name: 'harm.txt', ...harm }, { name: 'here.txt', content: 'Here' }))
    expect(texts(file)).toEqual([['Page 1', 'See the files'], ['here.txt, Line 1', 'Here']])
    expect(file.about.noticed).toEqual([{ code: 'files_left_out', count: 1 }])
    // also in an archive, where the files beside it are read
    const archive = await reader.readWhole(ZIP, zipFile([{ name: 'bad.pdf', bytes: withFiles('Bad', { name: 'harm.txt', ...harm }) }, { name: 'z.txt', bytes: 'Z' }]))
    expect(texts(archive)).toEqual([['bad.pdf, Page 1', 'Bad'], ['z.txt, Line 1', 'Z']])
    expect(notesOf(archive)[1]).toContain('"bad.pdf/harm.txt"')
  }, 120_000)
})

describe('the pages of a PDF with files', () => {
  const scans = filledPdf([{ words: words('Claim 4711') }, { drawn: SCAN }], [{ name: 'photo.heic', content: photo }, { name: 'note.txt', content: 'A note' }, { name: 'offer.pdf', content: filledPdf([{ drawn: SCAN }, { words: words('Offer') }]) }])

  test('come first, and those of its files after them, and each one can be opened again', async () => {
    const { papers = [] } = await reader.readWhole(PDF, scans)
    expect(papers.map(({ name, first, count, form, scans: pictures }) => [name, first, count, form, pictures])).toEqual([['', 1, 2, 'pdf', [2]], ['photo.heic', 3, 1, 'picture', [1]], ['offer.pdf', 4, 2, 'pdf', [1]]])
    expect(papers[2]!.inside).toEqual({ type: PDF, at: [2] })
    expect(paperOf(papers, 5)).toMatchObject({ paper: { name: 'offer.pdf' }, page: 2 })
    expect(papersWithPictures({ papers })).toHaveLength(3)
    // without what was read, the same pages have the same numbers
    expect((await reader.papers(PDF, scans)).map(({ name, first, count }) => [name, first, count])).toEqual([['', 1, 2], ['photo.heic', 3, 1], ['offer.pdf', 4, 2]])
  })

  test('are named where nobody recognises them', async () => {
    const any = await readAny(reader, { name: 'claim.pdf', type: PDF, bytes: scans }, true)
    expect(notesOf(any)[0]).toContain('page 2, photo.heic, offer.pdf, page 1')
  })

  test('keep their numbers in an archive, also behind a PDF in which somebody finds more now', async () => {
    const papers = await reader.papers(ZIP, zipFile([{ name: 'a.pdf', bytes: scans }, { name: 'b.pdf', bytes: pdfFile([{ lines: ['B'] }]) }]))
    expect(papers.map(({ name, first, count }) => [name, first, count])).toEqual([['a.pdf', 1, 2], ['a.pdf/photo.heic', 4, 1], ['a.pdf/offer.pdf', 5, 2], ['b.pdf', 3, 1]])
  })

  test('are looked for once, and not at all in a PDF that can have no files', async () => {
    const asked: string[] = []
    const papers = new PapersOfFiles({ papers: async (type, bytes, signal) => { asked.push(type); return reader.papers(type, bytes, signal) } })
    const of = (id: string, bytes: Uint8Array) => papers.of('claims', { id, told: null, type: PDF, name: 'a.pdf' }, async () => bytes)
    expect((await of('1', scans)).map(({ name }) => name)).toEqual(['', 'photo.heic', 'offer.pdf'])
    await of('1', scans)
    expect(asked).toEqual([PDF])
    const alone = [{ name: '', inside: null, form: 'pdf', first: 1, count: Infinity, scans: [] }]
    expect(await of('2', pdfFile([{ lines: ['Alone'] }]))).toEqual(alone as never)
    expect(asked).toEqual([PDF])
    // its files have no pages to look at
    expect(await of('3', FILLED.invoice())).toEqual(alone as never)
  })
})

describe('what stands around a text', () => {
  test('is found in the files of a PDF too, for who looks for markings', async () => {
    const marked = docxFile(paragraph('Prices'), { more: { 'word/header1.xml': '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>STRICTLY CONFIDENTIAL</w:t></w:r></w:p></w:hdr>' } })
    const edges = await reader.edges(PDF, withFiles('See the file', { name: 'prices.docx', content: marked }))
    expect(edges).toContain('STRICTLY CONFIDENTIAL')
  })
})
