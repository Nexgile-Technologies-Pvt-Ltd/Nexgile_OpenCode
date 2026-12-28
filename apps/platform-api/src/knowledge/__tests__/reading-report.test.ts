/**
 * The reading report (DRD-1, `reading-report.ts`): when a file has no text or little text, and what is kept of a
 * report that comes from outside this process.
 */
import { describe, expect, test } from 'bun:test'
import { KnowledgeReadingNote } from '@nexgile/platform-client'
import { contentCharacters } from '@nexgile/file-readers/characters'
import { KNOWLEDGE_CONVERTER_VERSION, parseConverterVersion, parsePictures, parseReadingReport, readingReport } from '../reading-report.ts'

const PDF = 'application/pdf'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const reportOf = ({ markdown, contentType, pages }: { markdown: string; contentType: string; pages?: number }) => readingReport({ characters: contentCharacters(markdown, contentType), pages })
const codes = (input: Parameters<typeof reportOf>[0]) => reportOf(input).map((n) => n.code)

describe('no_text', () => {
  test('a file without a letter or a digit has no text, whatever its type', () => {
    for (const markdown of ['', '\n\n\n', ' .,-|*# \u0000']) expect([markdown, codes({ markdown, contentType: 'text/plain' })]).toEqual([markdown, ['no_text']])
    expect(reportOf({ markdown: '\n\n', contentType: PDF, pages: 2 })).toEqual([{ code: 'no_text', count: 1, places: [] }])
  })

  test('DRD-8: a file of pictures that nobody read, or a drawing of empty pages, has no text', () => {
    expect(codes({ markdown: '[Picture 1: not read]\n\n[Picture 12: not read]', contentType: PDF, pages: 1 })).toEqual(['no_text'])
    expect(codes({ markdown: '## Slide 1\n\n[Picture 1: not read]', contentType: PPTX })).toEqual(['no_text'])
    for (const contentType of ['application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile']) {
      expect(codes({ markdown: '## Page-1\n\n## Page-2', contentType })).toEqual(['no_text'])
      expect(codes({ markdown: '## Page-1\n\n*   Router', contentType })).toEqual([])
    }
  })

  test('one letter or digit of any script is text', () => {
    for (const markdown of ['7', 'x', 'é', '合同', 'договор', 'عقد']) expect([markdown, codes({ markdown, contentType: 'text/plain' })]).toEqual([markdown, []])
  })

  test("a deck's own slide headings are the converter's, not the file's text", () => {
    expect(codes({ markdown: '## Slide 1\n\n## Slide 12 (hidden slide)\n', contentType: PPTX })).toEqual(['no_text'])
    expect(codes({ markdown: '## Slide 1: Roadmap\n', contentType: PPTX })).toEqual([])
    // the same words in a file somebody wrote are its text
    expect(contentCharacters('## Slide 1', 'text/markdown')).toBe(6)
  })
})

test('DRD-3: a workbook of empty sheets has no text; the names of its sheets are none', () => {
  expect(codes({ markdown: '## Rates\n\nThis sheet is empty.\n\n## Sheet2\n\nThis sheet is empty.', contentType: XLSX })).toEqual(['no_text'])
  expect(codes({ markdown: '## Rates\n\n4711', contentType: XLSX })).toEqual([])
})

describe('little_text', () => {
  const pages = 10
  const text = (perPage: number) => 'a1 '.repeat((perPage * pages) / 2)

  test('fewer than 40 letters and digits a page on average: 39 is little, 40 and 41 are not', () => {
    expect([39, 40, 41].map((n) => [n, codes({ markdown: text(n), contentType: PDF, pages })])).toEqual([
      [39, ['little_text']],
      [40, []],
      [41, []],
    ])
  })

  test('spaces, line breaks and punctuation do not count; one character below the limit is little', () => {
    expect(codes({ markdown: `${'x'.repeat(399)}${' .\n'.repeat(500)}`, contentType: PDF, pages })).toEqual(['little_text'])
    expect(codes({ markdown: 'x'.repeat(400), contentType: PDF, pages })).toEqual([])
  })

  test('only a file with pages can have little text', () => {
    expect(codes({ markdown: 'ok', contentType: 'text/plain' })).toEqual([])
  })
})

describe('a report from outside this process', () => {
  test('what is not a list is an empty report', () => {
    for (const value of [undefined, null, 'no_text', 3, {}, { code: 'no_text', count: 1, places: [] }]) expect(parseReadingReport(value)).toEqual([])
  })

  test('a note with an unknown code, no count or a wrong shape is left out; the others stay', () => {
    expect(parseReadingReport([null, 'x', { code: 'later_code', count: 2, places: [] }, { code: 'no_text', count: 0 }, { code: 'no_text', count: 1.5 }, { code: 'little_text', count: 3 }])).toEqual([{ code: 'little_text', count: 3, places: [] }])
  })

  test('each code once, at most 20 places of at most 200 characters, and what stays fits the schema', () => {
    const places = [...Array.from({ length: 30 }, (_, i) => `page ${i + 1}`)]
    const [note, ...more] = parseReadingReport([
      { code: 'little_text', count: 30, places: [7, '', 'z'.repeat(500), ...places] },
      { code: 'little_text', count: 1, places: [] },
    ])
    expect(more).toEqual([])
    expect(note!.count).toBe(30)
    expect(note!.places).toHaveLength(20)
    expect(note!.places[0]).toBe('z'.repeat(200))
    expect(note!.places[1]).toBe('page 1')
    expect(KnowledgeReadingNote.parse(note)).toEqual(note!)
  })

  test('a place is one line without control or direction characters, and never half a character', () => {
    const [note] = parseReadingReport([{ code: 'little_text', count: 3, places: ['Sheet "A\u0000B\nC\u202Egnp"', '\u0000 ', `${'x'.repeat(199)}😀`] }])
    expect(note!.places).toEqual(['Sheet "A B Cgnp"', `${'x'.repeat(199)}\uFFFD`])
  })

  test('DRD-8: a picture of an answer has its key and its mark in the text, or is left out', () => {
    const picture = { key: 'ab'.repeat(16), number: 1, place: 'on slide 2\u202e\n', at: 6, viewable: true }
    const markdown = 'Text: [Picture 1: not read]'
    expect(parsePictures([picture], markdown)).toEqual([{ ...picture, place: 'on slide 2' }])
    for (const wrong of [null, 'x', { ...picture, key: '../../etc' }, { ...picture, number: 2 }, { ...picture, at: 0 }, { ...picture, at: '6' }]) expect(parsePictures([wrong], markdown)).toEqual([])
    expect(parsePictures([{ ...picture, place: 7, viewable: 'yes' }], markdown)).toEqual([{ ...picture, place: '', viewable: false }])
    expect(parsePictures(Array.from({ length: 500 }, () => picture), markdown)).toHaveLength(200)
    expect(parsePictures(undefined, markdown)).toEqual([])
  })

  test("a converter's version is a whole number from 1, or not known", () => {
    expect([KNOWLEDGE_CONVERTER_VERSION, 1, 7].map(parseConverterVersion)).toEqual([KNOWLEDGE_CONVERTER_VERSION, 1, 7])
    for (const value of [undefined, null, 0, -1, 1.5, '1', 2 ** 31]) expect(parseConverterVersion(value)).toBeNull()
  })
})
