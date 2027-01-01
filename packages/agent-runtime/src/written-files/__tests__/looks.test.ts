/** What a person sees of a written file without a download (FIL-4): its lines, what is different between two versions, and how much is in it. */
import { describe, expect, test } from 'bun:test'
import { countsIn, writeRows, writeText } from '@nexgile/agent-spec/file-templates'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { change, p, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { pdfFile } from '../../testing/index.ts'
import { createDocumentReader } from '../../documents/index.ts'
import type { WholeType } from '../../documents/index.ts'
import { compareLines } from '../compare.ts'

const reader = createDocumentReader()
const MOST = { lines: 100, letters: 10_000 }
const lines = (type: WholeType, bytes: Uint8Array | string, most = MOST) => reader.lines(type, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, most)
const written = (as: 'docx' | 'pptx' | 'md', text: string): Uint8Array => {
  const made = writeText(as, text, { timeZone: 'UTC' })
  if (!made.ok) throw new Error(made.message)
  return made.bytes
}
const RESULT = [{ part: 'Pump', count: 12, price: '1000.50' }, { part: '=HYPERLINK("x")', count: 3, price: '2.00' }]
const NONE = { kind: 'unknown' } as const
const FIELDS = ['part', 'count', 'price'].map((field) => ({ field, heading: field, type: NONE }))
const workbook = () => {
  const made = writeRows('xlsx', { name: 'Parts', rows: RESULT, fields: FIELDS }, { timeZone: 'UTC' })
  if (!made.ok) throw new Error(made.message)
  return made.bytes
}

describe('the lines of a file', () => {
  test('of a page say in words what is struck through, and leave signs alone that somebody has typed', async () => {
    const page = '<!DOCTYPE html><html lang="en"><head><title>Shoe</title></head><body><h1>Shoe</h1><p>79.90 EUR <del>89.90 EUR</del></p><p>~~kept~~ (never)</p></body></html>'
    expect(await lines('text/html', page)).toEqual({ ok: true, isWhole: true, lines: ['Shoe', '79.90 EUR 89.90 EUR (struck through)', '~~kept~~ (never)'] })
  })
  test('of Word are its paragraphs, its headings and the rows of its tables, without a sign that a person does not see', async () => {
    const text = '# Claim 4711\n\nDear **Ms Example**, the part `A_1` is *late* | very.\n\n- one\n- two\n\n| Part | Count |\n| --- | --- |\n| Pump \\| big | 12 |\n| | 3 |\n\nمرحبا 日本'
    expect(await lines(TYPES.docx, written('docx', text))).toEqual({
      ok: true, isWhole: true, lines: ['Claim 4711', 'Dear Ms Example, the part A_1 is late | very.', '• one', '• two', 'Part | Count', 'Pump | big | 12', ' | 3', 'مرحبا 日本'],
    })
  })

  test('of slides, of a workbook, of a table that is a text, and of a PDF', async () => {
    expect(await lines(TYPES.pptx, written('pptx', '# One\n\nText\n\n# Two'))).toMatchObject({ lines: ['Slide 1: One', '• Text', 'Slide 2: Two'] })
    expect(await lines(TYPES.xlsx, workbook())).toMatchObject({ lines: ['part | count | price', 'Pump | 12 | 1000.50', '=HYPERLINK("x") | 3 | 2.00'] })
    expect(await lines(TYPES.csv, '\ufeffpart;count\r\n"Pump; big";12\r\n\r\n"two\nlines";3\r\n')).toMatchObject({ lines: ['part | count', 'Pump; big | 12', 'two lines | 3'] })
    expect(await lines(TYPES.pdf, pdfFile([{ lines: ['Dear all'] }, { lines: ['Page two'] }]))).toMatchObject({ lines: ['Dear all', 'Page two'] })
  })

  test('of a text are those of the text, also with its signs, and in the letters of an old program', async () => {
    expect(await lines(TYPES.markdown, '\ufeff# One\r\n\r\n- **two**  \r\n    code')).toMatchObject({ lines: ['# One', '- **two**', '    code'] })
    expect(await lines(TYPES.text, new Uint8Array([0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72, 0x0a]))).toMatchObject({ lines: ['Müller'] })
    expect(await lines(TYPES.text, '')).toEqual({ ok: true, lines: [], isWhole: true })
  })

  test('are so many at most, and say that there are more', async () => {
    expect(await lines(TYPES.text, 'a\nb\nc', { lines: 2, letters: 99 })).toEqual({ ok: true, lines: ['a', 'b'], isWhole: false })
    expect(await lines(TYPES.text, 'aaaa\nbbbb\nc', { lines: 9, letters: 6 })).toEqual({ ok: true, lines: ['aaaa'], isWhole: false })
    expect(await lines(TYPES.text, 'a\nb\n\n', { lines: 2, letters: 99 })).toEqual({ ok: true, lines: ['a', 'b'], isWhole: true })
  })

  test('there are none of an archive, an email, a file of an old program and a damaged one, and the answer says why', async () => {
    for (const type of [TYPES.zip, TYPES.eml, TYPES.msg, TYPES.doc, TYPES.xls]) expect(await lines(type as WholeType, 'x')).toEqual({ ok: false, why: 'other_file' })
    for (const type of [TYPES.docx, TYPES.xlsx, TYPES.pptx]) expect(await lines(type, 'no such file')).toEqual({ ok: false, why: 'damaged' })
  })

  test('of what somebody has struck out in a contract say so', async () => {
    const read = await lines(TYPES.docx, wordFile({ body: p(`<w:r><w:t xml:space="preserve">Within </w:t></w:r>${change('del', '30')}${change('ins', '14')}<w:r><w:t xml:space="preserve"> days</w:t></w:r>`) + table([['a', 'b']]) }))
    expect(read.ok && read.lines.join('\n')).toContain('14')
    expect(read.ok && read.lines.at(-1)).toBe('a | b')
  })
})

describe('two versions', () => {
  const OPTIONS = { around: 1, most: { changes: 3, lines: 2 } }
  const compare = (before: string, after: string, options = OPTIONS) => compareLines(before.split(''), after.split(''), options)
  /** `ab[c>d]..3..e`: what is the same, what is different, and how much is left out. */
  const drawn = (before: string, after: string, options = OPTIONS) => {
    const { parts, changes, more } = compare(before, after, options)
    return [parts.map((part) => (part.kind === 'same' ? part.lines.join('') : part.kind === 'left_out' ? `..${part.count}..` : `[${part.before.join('')}>${part.after.join('')}${part.leftOut > 0 ? `+${part.leftOut}` : ''}]`)).join(''), changes, more]
  }

  test('that say the same have no difference', () => {
    expect(compare('abc', 'abc')).toEqual({ changes: 0, parts: [], more: 0, isOther: false })
    expect(compare('', '')).toEqual({ changes: 0, parts: [], more: 0, isOther: false })
  })

  test('a line that is another one, that went and that came, with what stands beside it', () => {
    expect(drawn('abcdefgh', 'abcdXfgh')).toEqual(['..3..d[e>X]f..2..', 1, 0])
    expect(drawn('abc', 'ab')).toEqual(['ab[c>]', 1, 0])
    expect(drawn('ab', 'Xab')).toEqual(['[>X]ab', 1, 0])
    expect(drawn('', 'ab')).toEqual(['[>ab]', 1, 0])
  })

  test('a single line between is told and not counted, and what is left out is counted', () => {
    expect(drawn('abcdef', 'XbcdeY')).toEqual(['[a>X]b..2..e[f>Y]', 2, 0])
    expect(drawn('abcde', 'XbcdY')).toEqual(['[a>X]bcd[e>Y]', 2, 0])
  })

  test('only the first differences and the first lines of each are told, and how many there are besides', () => {
    expect(drawn('abcdefghi', 'AbCdEfGhI')).toEqual(['[a>A]b[c>C]d[e>E]', 5, 2])
    expect(drawn('a1', 'a2345')).toEqual(['a[1>23+2]', 1, 0])
  })

  test('with nothing in common are told as two texts, and it takes no time', () => {
    const [before, after] = ['a', 'b'].map((sign) => Array.from({ length: 20_000 }, (_, n) => `${sign}${n}`)) as [string[], string[]]
    const begun = performance.now()
    expect(compareLines(before, after, OPTIONS)).toEqual({ changes: 0, parts: [], more: 0, isOther: true })
    expect(performance.now() - begun).toBeLessThan(2_000)
  })
})

test('a reader counts the same rows, sheets and slides as the list says', async () => {
  const slides = written('pptx', '# One\n\nText\n\n# Two')
  for (const [kind, bytes] of [['xlsx', workbook()], ['pptx', slides]] as const) {
    const { about } = await reader.readWhole(TYPES[kind], bytes)
    expect(about.holds as Record<string, number>).toMatchObject(Object.fromEntries(countsIn(kind, bytes).map(({ what, count }) => [what, count])))
  }
})
