/**
 * The reading report (DRD-1, `reading-report.ts`): when a file has no text or little text, and what is kept of a
 * report that comes from outside this process.
 */
import { describe, expect, test } from 'bun:test'
import { KnowledgeReadingNote } from '@nexgile/platform-client'
import { contentCharacters, KNOWLEDGE_CONVERTER_VERSION, parseConverterVersion, parseReadingReport, readingReport } from '../reading-report.ts'

const PDF = 'application/pdf'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const codes = (input: Parameters<typeof readingReport>[0]) => readingReport(input).map((n) => n.code)

describe('no_text', () => {
  test('a file without a letter or a digit has no text, whatever its type', () => {
    for (const markdown of ['', '\n\n\n', ' .,-|*# \u0000']) expect([markdown, codes({ markdown, contentType: 'text/plain' })]).toEqual([markdown, ['no_text']])
    expect(readingReport({ markdown: '\n\n', contentType: PDF, pages: 2 })).toEqual([{ code: 'no_text', count: 1, places: [] }])
  })

  test('one letter or digit of any script is text', () => {
    for (const markdown of ['7', 'x', 'é', '合同', 'договор', 'عقد']) expect([markdown, codes({ markdown, contentType: 'text/plain' })]).toEqual([markdown, []])
  })

  test("a deck's own slide headings are the converter's, not the file's text", () => {
    expect(codes({ markdown: '## slide1 - rId7\n\n## slide12 - rId18\n', contentType: PPTX })).toEqual(['no_text'])
    expect(codes({ markdown: '## slide1 - rId7\nRoadmap\n', contentType: PPTX })).toEqual([])
    // the same words in a file somebody wrote are its text
    expect(contentCharacters('## slide1 - rId7', 'text/markdown')).toBe(10)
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

  test("a converter's version is a whole number from 1, or not known", () => {
    expect([KNOWLEDGE_CONVERTER_VERSION, 1, 7].map(parseConverterVersion)).toEqual([KNOWLEDGE_CONVERTER_VERSION, 1, 7])
    for (const value of [undefined, null, 0, -1, 1.5, '1', 2 ** 31]) expect(parseConverterVersion(value)).toBeNull()
  })
})
