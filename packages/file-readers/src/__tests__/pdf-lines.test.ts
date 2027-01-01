/**
 * The lines of a PDF page: what the gaps between its pieces say (QAL, #1865). `printed/demands-table.pdf` was printed by
 * Chromium from a made-up page. It is no fixture of `texts.json`: the Runtime reads a PDF with PDFium, which has no `REQ-001` of a broken number and no `staff¹`. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { linesOf, type PdfWords } from '../pdf-lines.ts'
import { FIXTURES, markdownOf } from '../testing/fixtures.ts'

/** Words of `size` that begin at `x` and stand at `y`; a letter is half as wide as it is high. */
const at = (str: string, x: number, y = 700, size = 10): PdfWords & { end: number } => ({ str, width: str.length * size * 0.5, transform: [size, 0, 0, size, x, y], end: x + str.length * size * 0.5 })
/** The same on a page that lies on its side. */
const turned = ({ str, width, transform }: PdfWords): PdfWords => ({ str, width, transform: [0, transform[0]!, -transform[3]!, 0, 800 - transform[5]!, transform[4]!] })

describe('the lines of a PDF page', () => {
  test('a word goes on where there is no gap, another one begins behind one, and a cell behind a wide one', () => {
    const [warn, ing] = [at('warn', 0), at('ing', 20.2)]
    expect(linesOf([warn, ing])).toBe('warning')
    expect(linesOf([warn, at('them', 22.8)])).toBe('warn them')
    expect(linesOf([at('REQ-001', 0), at('The system must', 90), at('must', 300)])).toBe('REQ-001   The system must   must')
    // a space is there already
    expect(linesOf([at('warn ', 0), at('them', 27)])).toBe('warn them')
    expect(linesOf([at('2026', 0), at('12', 80), at('500', 160), at('2027', 0, 680), at('14', 80, 680), at('520', 160, 680)])).toBe('2026   12   500\n2027   14   520')
  })

  test('letters that are spaced out stay one word, also Chinese ones', () => {
    expect(linesOf([...'TENDER'].map((letter, i) => at(letter, i * 7)))).toBe('TENDER')
    expect(linesOf([...'投标文件'].map((letter, i) => ({ ...at(letter, i * 16), width: 10 })))).toBe('投标文件')
    expect(linesOf([at('投标', 0), at('文件', 60)])).toBe('投标   文件')
  })

  test('a small digit above or below the line stays in it, and is neither read as one beside it nor as a line', () => {
    expect(linesOf([at('within 10', 0), at('2', 45, 704, 7), at(' ms', 48.5)])).toBe('within 10² ms')
    expect(linesOf([at('without CO', 0), at('2', 50, 698, 7), at('.', 53.5)])).toBe('without CO₂.')
    expect(linesOf([at('the 1', 0), at('st', 25, 704, 7), at(' day', 32)])).toBe('the 1st day')
    // a line below, and a note's number at the start of its line, are no such digits
    expect(linesOf([at('The end', 0), at('2', 0, 688, 7)])).toBe('The end\n2')
    expect(linesOf([at('The end', 0), at('Next', 0, 688)])).toBe('The end\nNext')
  })

  test('a cell or a box to tick in another font stands a little higher or lower, and in its row all the same', () => {
    expect(linesOf([at('Sign', 0), at('a_b', 90, 701.2, 9), at('soft', 200, 700.4), at('Next', 0, 684)])).toBe('Sign   a_b   soft\nNext')
    expect(linesOf([at('☐', 0, 698.5, 12), at('1. ', 16, 700), at('Ask the bank', 31, 700), at('☒', 0, 682.5, 12), at('2. ', 16, 684), at('Ask the lawyers', 31, 684)])).toBe('☐ 1. Ask the bank\n☒ 2. Ask the lawyers')
    // a cell between two lines of the one before it, and a line that begins further left, are none of its row
    expect(linesOf([at('Two lines', 0), at('of a cell', 0, 688), at('must', 90, 694)])).toBe('Two lines\nof a cell\nmust')
    expect(linesOf([at('The end', 60), at('Next', 0, 697)])).toBe('The end\nNext')
  })

  test('words drawn twice at one place to look bold are there once', () => {
    expect(linesOf([at('Rules', 0), at('Rules', 0.3), at('of', 28)])).toBe('Rules of')
    expect(linesOf([at('no', 0), at('no', 13)])).toBe('no no')
  })

  test('a number that a narrow column broke is one again, and a hyphen at the end of a word stays', () => {
    expect(linesOf([at('REQ-', 0), at('001', 0, 688), at('The system must', 90)])).toBe('REQ-001\nThe system must')
    expect(linesOf([at('a well-', 0), at('known rule', 0, 688)])).toBe('a well-\nknown rule')
    expect(linesOf([at('from REQ-', 0), at('2026-04-01', 0, 688)])).toBe('from REQ-2026-04-01')
  })

  test("the bullets of Word's fonts for signs are bullets", () => {
    expect(linesOf([at('\uf0b7', 0), at('The system must', 18), at('\uf0a7', 0, 688), at('The town', 18, 688)])).toBe('• The system must\n• The town')
  })

  test('a page that lies on its side reads the same', () => {
    const page = [at('REQ-001', 0), at('within 10', 90), at('2', 135, 704, 7), at(' ms', 138.5), at('REQ-002', 0, 680), at('a warn', 90, 680), at('ing', 120, 680)]
    expect(linesOf(page)).toBe('REQ-001   within 10² ms\nREQ-002   a warning')
    expect(linesOf(page.map(turned))).toBe(linesOf(page))
  })

  test('a line of Hebrew drawn from left to right is read from right to left, and its numbers and names as they are', () => {
    const drawn = [at(' עם השעה', 0), at('ACME', 40), at(' ', 60), at('Ltd', 65), at(' של ', 80), at('123', 100), at('המערכת תרשום ', 115)]
    expect(linesOf(drawn)).toBe('המערכת תרשום 123 של ACME Ltd עם השעה')
    // one that is drawn in the order in which it is read stays
    expect(linesOf([...drawn].reverse().filter((words) => words.str !== 'ACME' && words.str !== ' ' && words.str !== 'Ltd'))).toStartWith('המערכת תרשום 123 של')
    expect(linesOf([at('The word ', 0), at('שלום', 45), at(' means peace', 65)])).toBe('The word שלום means peace')
  })

  test('more room below a line that ends a sentence ends the paragraph', () => {
    /** Lines one below the other, each with the room above it. */
    const page = (...lines: Array<[room: number, text: string]>) => { let y = 800; return linesOf(lines.map(([room, text]) => at(text, 0, (y -= room)))) }
    expect(page([0, 'The data stays in the country.'], [20, 'An export would be welcome.'], [20, 'Nobody has to visit the town.'])).toBe('The data stays in the country.\n\nAn export would be welcome.\n\nNobody has to visit the town.')
    // as much room as between the lines of a paragraph, also in a page that is typed with more of it
    expect(page([0, 'The system stores each order and'], [12, 'its time. It is fast.'], [12, 'It shows them.'])).toBe('The system stores each order and\nits time. It is fast.\nIt shows them.')
    const loose = page([0, 'The system stores each order and'], [22, 'its time and'], [22, 'the name of the clerk.'], [22, 'It shows them.'], [36, 'The town pays.'])
    expect(loose).toBe('The system stores each order and\nits time and\nthe name of the clerk.\nIt shows them.\n\nThe town pays.')
    // what goes on, a heading, a list below its sentence and what stands higher up are not cut off
    expect(page([0, 'In Dr.'], [20, 'smith’s room'], [20, 'Rules'], [20, 'The system prints:'], [20, '• a list;'], [20, '• a bill.'], [-60, 'Must'])).toBe('In Dr.\nsmith’s room\nRules\nThe system prints:\n• a list;\n• a bill.\nMust')
    expect(page([0, '系统必须打印。'], [20, '数据必须保存。'])).toBe('系统必须打印。\n\n数据必须保存。')
  })

  test('a page without words, and pieces without a size', () => {
    expect(linesOf([])).toBe('')
    expect(linesOf([{ str: 'a', width: 0, transform: [] }, { str: 'b', width: 0, transform: [] }])).toBe('ab')
  })

  test('a printed page: a table with a narrow column, powers, a list, numbers in columns and a line of Hebrew', async () => {
    expect((await markdownOf(new Uint8Array(readFileSync(join(FIXTURES, 'printed/demands-table.pdf'))), 'application/pdf')).trim().split('\n')).toEqual([
      'Demands of the town', '1 Orders   2', '2 Payments   5', '1 Orders', 'No.   Demand   Kind',
      'REQ-001', 'The system must store each order for ten years.   must',
      'REQ-002', 'The system should answer within 10² ms, also when 5·10⁶ orders', 'are stored, and show a warning before that.', 'should',
      'REQ-003', 'The room of the servers must be cooled without CO₂.   must',
      '1. The supplier must train the staff¹.', '2. The supplier must hand over the documents.', '',
      'Year   Orders   Staff', '2026   12   500', '2027   14   520',
      'המערכת תרשום כל הזמנה 123 של ACME עם השעה',
    ])
  })
})
