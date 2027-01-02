/**
 * The pages of a file with scans (DRD-5.2, file-pages.ts and file-readers/pdf-scans.ts): which pages of a PDF are scans, where
 * each page starts in the text, and the text and the notes that are put together from pages in every state.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chunkMarkdown } from '../chunker.ts'
import { ScanFinder } from '@nexgile/file-readers/pdf-scans'
import { parseExtractAnswer } from '../extractor.ts'
import { FILE_PAGES_MAX, ownPages, parseFilePages, readPages, recognisedText, reportOfPages, textOfPages, type KnowledgePage } from '../file-pages.ts'
import { convertFile } from '../ingest-worker.ts'
import { describePages } from '../pictures/text.ts'
import { readingNoteTexts } from '../reading-report.ts'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { convertPdf } from './convert-pdf.ts'

const PDF = 'application/pdf'
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', name)))
/** The scans among the first pages of a file, which have this many letters and digits each. */
async function scannedPages(bytes: Uint8Array, characters: readonly number[]): Promise<number[]> {
  const finder = new ScanFinder(async () => bytes, null)
  const scans: number[] = []
  for (const [i, count] of characters.entries()) if (await finder.isScan(i + 1, count)) scans.push(i + 1)
  await finder.close()
  return scans
}
const page = (n: number, over: Partial<KnowledgePage> = {}): KnowledgePage => ({ page: n, state: 'text', text: '', readText: null, confidence: null, correctedText: null, ...over })
const read = (n: number, readText: string, confidence = 95): KnowledgePage => page(n, { state: 'read', readText, confidence })
const corrected = (n: number, correctedText: string, confidence = 95): KnowledgePage => ({ ...read(n, 'Reed', confidence), correctedText })

describe('which pages are scans', () => {
  test('every page of a scan, the scanned one between pages of text, and none of a file that is all text', async () => {
    expect((await convertPdf(fixture('scans/contract-en.pdf'))).filePages?.scanned).toEqual([1, 2, 3, 4, 5])
    expect((await convertPdf(fixture('scan-2-pages.pdf'))).filePages?.scanned).toEqual([1, 2])
    expect((await convertPdf(fixture('scans/mixed-10-pages.pdf'))).filePages?.scanned).toEqual([6])
    // the pages are told all the same: a later converter may take one for a scan, or one that a person corrected not any more
    expect((await convertPdf(fixture('handbook-80-pages.pdf'))).filePages).toMatchObject({ scanned: [], starts: { length: 80 } })
    // drawn outlines without one letter, such as signatures and letters turned into curves, are looked at too
    expect((await convertPdf(fixture('one-line-10-pages.pdf'))).filePages?.scanned).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  test('an empty page is none; a page with a few words is one only when pictures cover it', async () => {
    expect((await convertPdf(pdfFile([{ lines: ['Chapter 1'] }, { lines: [] }, { lines: ['The end'] }]))).filePages?.scanned).toEqual([])
    const scan = fixture('scans/stamped-en.pdf')
    expect(await scannedPages(scan, [0])).toEqual([1])
    // the stamp of a signing service, as text over the picture
    expect(await scannedPages(scan, [60])).toEqual([1])
    expect(await scannedPages(scan, [201])).toEqual([])
    // the small picture on a page of few words is not the page
    expect(await scannedPages(fixture('pictures.pdf'), [30, 30])).toEqual([])
  })

  test('a file PDFium cannot open has none', async () => {
    expect(await scannedPages(new TextEncoder().encode('%PDF-1.4 and nothing more'), [0, 0])).toEqual([])
  })
})

describe('where each page starts', () => {
  test('the pages put together are the text, and the picture marks are where they were', async () => {
    const { markdown, filePages, pictures } = await convertPdf(fixture('scans/mixed-10-pages.pdf'))
    const pages = ownPages(markdown, filePages!)
    expect(pages).toHaveLength(10)
    expect(pages.map((p) => p.text).join('')).toBe(markdown)
    expect(pages.map((p) => p.scanned)).toEqual([false, false, false, false, false, true, false, false, false, false])
    expect(pages[4]!.text).toContain('Chapter 5')
    expect(pages[5]!.text.trim()).toBe('')
    expect(pages[6]!.text).toContain('Chapter 7')
    expect(pictures).toEqual([])
    const withPictures = await convertPdf(fixture('pictures.pdf'))
    expect(withPictures.pictures.length).toBeGreaterThan(0)
    for (const p of withPictures.pictures) expect(withPictures.markdown.startsWith(`[Picture ${p.number}: not read]`, p.at)).toBe(true)
  })

  test('the converter answers them, and the answer is checked', async () => {
    const answer = await convertFile(fixture('scans/mixed-10-pages.pdf'), PDF)
    expect(answer.report).toEqual([])
    expect(parseExtractAnswer(JSON.parse(JSON.stringify(answer)))?.filePages).toEqual(answer.filePages!)
    const good = { starts: [0, 3, 3, 9], scanned: [3, 2, 3] }
    expect(parseFilePages(good, 'ten chars.')).toEqual({ starts: [0, 3, 3, 9], scanned: [2, 3] })
    expect(parseFilePages({ ...good, scanned: [] }, 'ten chars.')).toEqual({ starts: [0, 3, 3, 9], scanned: [] })
    const wrong = [null, [], {}, { ...good, scanned: [5] }, { ...good, scanned: [0] }, { ...good, scanned: ['1'] }, { ...good, starts: [1, 3] }, { ...good, starts: [0, 9, 3] }, { ...good, starts: [0, 3, 3, 11] }, { ...good, starts: [0, 1.5, 2] }, { starts: Array.from({ length: FILE_PAGES_MAX + 1 }, () => 0), scanned: [1] }]
    for (const value of wrong) expect(parseFilePages(value, 'ten chars.')).toBeNull()
  })

  test('a character PostgreSQL does not store goes, and the pages start where they did', () => {
    const markdown = 'a\u0000b\n\nsecond\u0000\n\nthird'
    const answer = parseExtractAnswer({ markdown, report: [], converterVersion: 13, filePages: { starts: [0, 5, 14], scanned: [2] } })!
    expect(ownPages(answer.markdown, answer.filePages!)).toEqual([{ text: 'ab\n\n', scanned: false, hidden: [] }, { text: 'second\n\n', scanned: true, hidden: [] }, { text: 'third', scanned: false, hidden: [] }])
  })
})

describe('the text', () => {
  test('until a page was read it is the converter\'s own; then every page has its heading, in order', () => {
    const own = '\n\nFirst page.\n\n\n\nThird page.'
    const pages = [page(1, { text: '\n\nFirst page.' }), page(2, { text: '\n\n', state: 'waiting' }), page(3, { text: '\n\nThird page.' })]
    expect(textOfPages(own, PDF, pages)).toBe(own)
    pages[1] = read(2, 'Second page,\nread.')
    expect(textOfPages(own, PDF, pages)).toBe('## Page 1\n\nFirst page.\n\n## Page 2 (read from a scan)\n\nSecond page,\nread.\n\n## Page 3\n\nThird page.')
    pages[1] = read(2, 'Sekond paqe', 59.9)
    expect(textOfPages(own, PDF, pages)).toContain('## Page 2 (read from a scan, hard to read)\n\nSekond paqe')
    expect(chunkMarkdown(textOfPages(own, PDF, pages)).map((c) => c.headingText)).toEqual(['Page 1', 'Page 2 (read from a scan, hard to read)', 'Page 3'])
    // nothing on it, or nothing but specks: no heading, and the file has no other text
    expect(textOfPages(own, PDF, [read(1, ''), read(2, '- .'), page(3, { state: 'failed' })])).toBe(own)
  })

  test('a scan keeps its own few words until it was read, and the marks of pictures on it after', () => {
    const own = page(1, { state: 'waiting', text: '\n\nEnvelope 7F3A\n\n[Picture 1: not read]' })
    expect(textOfPages('x', PDF, [{ ...own, state: 'failed' }, read(2, 'Terms')])).toBe('## Page 1\n\nEnvelope 7F3A\n\n[Picture 1: not read]\n\n## Page 2 (read from a scan)\n\nTerms')
    // the answers of a form over the scan stay too: the recognition of a picture does not know what a tick is about
    const form = { ...own, text: 'Envelope 7F3A\nName [filled in: Rosa\nWinter] ☐ express\n[Picture 1: not read]\n[signed: Hugo]' }
    expect(textOfPages('x', PDF, [{ ...form, state: 'read', readText: 'Name Rosa Winter', confidence: 90 }])).toBe('## Page 1 (read from a scan)\n\nName Rosa Winter\n\n[Picture 1: not read]\n\nName [filled in: Rosa\nWinter] ☐ express\n[signed: Hugo]')
    expect(textOfPages('x', PDF, [{ ...own, state: 'read', readText: 'Envelope 7F3A\nThe contract', confidence: 90 }])).toBe('## Page 1 (read from a scan)\n\nEnvelope 7F3A\nThe contract\n\n[Picture 1: not read]')
  })

  test('a picture that was described keeps its words, on a scan too (DRD-8)', () => {
    const pages = [page(1, { text: 'Way\n\n[Picture 1: not read]' }), { ...read(2, 'Terms'), text: '\n\n[Picture 2: not read]\n\n[Picture 3: not read]' }]
    const pictures = [1, 2, 3].map((number) => ({ key: String(number), number }))
    const confirmed = new Map([['1', { text: 'Clerk -> Till', byAgent: true }], ['2', { text: 'A seal', byAgent: false }]])
    expect(textOfPages('x', PDF, describePages(pages, pictures, confirmed))).toBe(
      '## Page 1\n\nWay\n\n[Picture 1, described by the agent, confirmed by a person: Clerk -> Till]\n\n## Page 2 (read from a scan)\n\nTerms\n\n[Picture 2, described by a person: A seal]\n\n[Picture 3: not read]',
    )
    expect(describePages(pages, pictures, new Map())).toEqual(pages)
    // a scan with nothing but a described picture is a file with text
    const noText = { code: 'no_text' as const, count: 1, places: [] }
    expect(reportOfPages([noText], PDF, describePages([{ ...read(1, ''), text: '[Picture 1: not read]' }], pictures, confirmed))).toEqual([])
    expect(reportOfPages([noText], PDF, [{ ...read(1, ''), text: '[Picture 1: not read]' }])).toEqual([noText])
  })

  test('recognised lines are never a heading, a rule or code', () => {
    const text = textOfPages('', PDF, [read(1, '# 4 Main Street\n## Page 9\nTotal\n=====\nNet\n--\n```\nrest\n#hash 7')])
    expect(chunkMarkdown(text).map((c) => c.headingPath)).toEqual([['Page 1 (read from a scan)']])
    expect(text).toContain('\\# 4 Main Street')
    expect(text).toContain('\n#hash 7')
  })

  test("a person's text stands in place of what was read, and says so; an empty one leaves nothing of it", () => {
    expect(textOfPages('x', PDF, [corrected(1, 'Fee: 40 euros\n# 7', 40), corrected(2, ''), page(3, { state: 'left_out', correctedText: 'Typed' })])).toBe(
      '## Page 1 (read from a scan, corrected by a person)\n\nFee: 40 euros\n\\# 7\n\n## Page 3 (read from a scan, corrected by a person)\n\nTyped',
    )
    expect(textOfPages('own', PDF, [corrected(1, '')])).toBe('own')
    expect(textOfPages('Image a.png (PNG)', 'image/png', [corrected(1, 'Card number', 30)])).toBe('Image a.png (PNG)\n\n## Text in this image (read by text recognition, corrected by a person)\n\nCard number')
  })

  test('an image: its line about itself, then the text in it', () => {
    expect(textOfPages('Image a.png (PNG)', 'image/png', [page(1, { state: 'waiting' })])).toBe('Image a.png (PNG)')
    expect(textOfPages('Image a.png (PNG)', 'image/png', [read(1, 'Card number')])).toBe('Image a.png (PNG)\n\n## Text in this image (read by text recognition)\n\nCard number')
  })
})

describe('the notes', () => {
  const noText = { code: 'no_text' as const, count: 1, places: [] }
  const pictures = { code: 'pictures' as const, count: 2, places: ['picture 1 on page 3'] }

  test('a scan keeps its warning until the first page was read, and says that its pages are being read', () => {
    expect(reportOfPages([noText], PDF, [page(1, { state: 'waiting' }), page(2, { state: 'waiting' })])).toEqual([{ code: 'waiting_pages', count: 2, places: ['page 1', 'page 2'] }, noText])
    expect(reportOfPages([noText], PDF, [read(1, 'One'), page(2, { state: 'waiting' })])).toEqual([
      { code: 'waiting_pages', count: 1, places: ['page 2'] },
      { code: 'recognised_pages', count: 1, places: ['page 1'] },
    ])
    expect(reportOfPages([noText], PDF, [read(1, 'One'), read(2, 'Tvv0', 40)])).toEqual([
      { code: 'unsure_pages', count: 1, places: ['page 2'] },
      { code: 'recognised_pages', count: 2, places: ['page 1', 'page 2'] },
    ])
  })

  test('nothing on any page: there is no text, and that is said', () => {
    expect(reportOfPages([noText], PDF, [read(1, ''), read(2, '')])).toEqual([noText])
    expect(reportOfPages([noText], PDF, [page(1, { state: 'failed' })])).toEqual([noText, { code: 'unread_pages', count: 1, places: ['page 1'] }])
  })

  test('a page with something on it and no word that was read is named; a blank one, and one whose picture was described, are not', () => {
    expect(reportOfPages([noText], PDF, [read(1, 'One'), read(2, '', 0), read(3, '', 100), { ...read(4, '', 0), text: '[Picture 1, described by a person: A seal]' }])).toEqual([
      { code: 'unread_pages', count: 1, places: ['page 2'] },
      { code: 'recognised_pages', count: 1, places: ['page 1'] },
    ])
    expect(reportOfPages([noText], PDF, [read(1, '', 0), read(2, '', 100)])).toEqual([noText])
    expect(reportOfPages([noText], PDF, [read(1, 'One'), { ...corrected(2, 'Signed by K. Weber', 0), readText: '' }])).toEqual([
      { code: 'recognised_pages', count: 1, places: ['page 1'] },
      { code: 'corrected_pages', count: 1, places: ['page 2'] },
    ])
  })

  test('a scan between pages of text is named before it was read; other notes stay, and a second look changes nothing', () => {
    const pages = [page(1, { text: 'Text' }), page(2, { state: 'waiting' })]
    const first = reportOfPages([pictures], PDF, pages)
    expect(first).toEqual([{ code: 'waiting_pages', count: 1, places: ['page 2'] }, pictures])
    expect(reportOfPages(first, PDF, pages)).toEqual(first)
    expect(reportOfPages(first, PDF, [pages[0]!, read(2, 'Two')])).toEqual([{ code: 'recognised_pages', count: 1, places: ['page 2'] }, pictures])
  })

  test('past the limit: 100 pages, 20 of them by number', () => {
    const pages = Array.from({ length: 400 }, (_, i) => (i < 300 ? read(i + 1, 'Words') : page(i + 1, { state: 'left_out' })))
    const [unread, recognised] = reportOfPages([noText], PDF, pages)
    expect(unread).toEqual({ code: 'unread_pages', count: 100, places: Array.from({ length: 20 }, (_, i) => `page ${301 + i}`) })
    expect(recognised).toMatchObject({ code: 'recognised_pages', count: 300 })
    expect(readingNoteTexts([unread!])[0]).toMatch(/not in the file\. \(page 301, .*page 320, and 80 more\)$/)
  })

  test('an image has no page to name, and no note when nothing was found in it', () => {
    const waiting = reportOfPages([], 'image/png', [page(1, { state: 'waiting' })])
    expect(waiting).toEqual([{ code: 'waiting_pages', count: 1, places: [] }])
    expect(reportOfPages(waiting, 'image/png', [read(1, '')])).toEqual([])
    expect(reportOfPages(waiting, 'image/png', [page(1, { state: 'failed' })])).toEqual([])
    expect(reportOfPages([], 'image/png', [read(1, 'Card number', 50)])).toEqual([{ code: 'unsure_pages', count: 1, places: [] }, { code: 'recognised_pages', count: 1, places: [] }])
  })

  test('a corrected page counts as nothing else; corrections of the version before are named until the page has a new one', () => {
    const pages = [read(1, 'One'), corrected(2, 'Two', 40), page(3, { state: 'failed', correctedText: 'Three' }), page(4, { state: 'left_out', correctedText: '' }), page(5, { state: 'waiting', correctedText: 'Five' })]
    const report = reportOfPages([noText], PDF, pages, [1, 7])
    expect(report).toEqual([
      { code: 'corrections_dropped', count: 2, places: ['page 1', 'page 7'] },
      { code: 'recognised_pages', count: 1, places: ['page 1'] },
      { code: 'corrected_pages', count: 4, places: ['page 2', 'page 3', 'page 4', 'page 5'] },
    ])
    expect(reportOfPages(report, PDF, pages)).toEqual(report.slice(1))
    expect(reportOfPages([], 'image/png', [corrected(1, 'Card number', 50)])).toEqual([{ code: 'corrected_pages', count: 1, places: [] }])
    // a person took everything out of a scan: it has no text
    expect(reportOfPages([], PDF, [corrected(1, '')])).toEqual([noText, { code: 'corrected_pages', count: 1, places: ['page 1'] }])
    expect(readingNoteTexts(report).join(' ')).toContain('without the corrections')
  })

  test('what the checks look at is the recognised text alone, as it was corrected', () => {
    expect(recognisedText([read(1, 'one'), corrected(2, 'two'), corrected(3, '')])).toBe('one\n\ntwo')
    const pages = [page(1, { text: 'own' }), read(2, 'two'), read(3, ''), read(4, 'four')]
    expect(readPages(pages).map((p) => p.page)).toEqual([2, 4])
    expect(recognisedText(pages)).toBe('two\n\nfour')
  })
})
