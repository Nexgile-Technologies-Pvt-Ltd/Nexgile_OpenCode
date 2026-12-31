import { describe, expect, test } from 'bun:test'
import type { FileTable } from '../../schema/index.ts'
import { type FileCell, type FileRow, MOST_FILE_ROWS, type OnlyRows, rowsOfFile, rowsOnly } from '../index.ts'

const cell = (is: unknown): FileCell => (typeof is === 'string' ? { kind: 'text', text: is } : typeof is === 'number' ? { kind: 'number', shown: String(is), exact: String(is) } : typeof is === 'boolean' ? { kind: 'boolean', is } : (is as FileCell))
const day = (text: string, time = '00:00:00'): FileCell => ({ kind: 'number', shown: text, exact: '46000', day: text, time })
/** Rows from the first one on. Null: the cell is empty. */
const sheet = (...rows: unknown[][]): FileRow[] => rows.map((cells, index) => ({ number: index + 1, cells: new Map(cells.flatMap((is, column): Array<[number, FileCell]> => (is === null ? [] : [[column, cell(is)]]))) }))
const read = (table: FileTable, rows: FileRow[], timeZone = 'Europe/Berlin') => {
  const got = rowsOfFile(table, timeZone, (take) => rows.forEach(take))
  return got.ok ? got.rows : `${got.code}: ${got.message}`
}
const one = (type: string, is: unknown, more: Partial<FileTable> = {}) => {
  const got = read({ columns: { it: { type: type as 'text' } }, ...more }, sheet(['it'], [is]))
  return typeof got === 'string' ? got : (got[0] as { it: unknown }).it
}
const PARTS: FileTable = { columns: { part: { heading: 'Part number' }, pieces: { heading: 'Pieces', type: 'whole' } } }

describe('the row with the headings', () => {
  test('is the first one that has all of them, below a title and a date, and the columns can stand in another order', () => {
    expect(read(PARTS, sheet(['Order 4711'], [], ['Pieces of everything', day('2027-01-04')], ['Pieces', 'Remark', ' Part  \n number '], [3, 'x', 'P-10'], [4, null, 'P-20']))).toEqual([{ part: 'P-10', pieces: 3 }, { part: 'P-20', pieces: 4 }])
  })
  test('large and small letters count only when two headings differ in nothing else', () => {
    expect(read(PARTS, sheet(['PART NUMBER', 'pieces'], ['P-10', 1]))).toEqual([{ part: 'P-10', pieces: 1 }])
    expect(read(PARTS, sheet(['Part number', 'PIECES', 'Pieces'], ['P-10', 1, 2]))).toEqual([{ part: 'P-10', pieces: 2 }])
  })
  test('without a heading, the name of the field is it', () => {
    expect(read({ columns: { part: {} } }, sheet(['part'], ['P-10']))).toEqual([{ part: 'P-10' }])
  })
  test('a heading that is a number or a day is found as it is shown', () => {
    expect(read({ columns: { a: { heading: '2027' }, b: { heading: '2027-01-04' } } }, sheet([2027, day('2027-01-04')], ['x', 'y']))).toEqual([{ a: 'x', b: 'y' }])
  })
  test('one that is missing or is there twice is named', () => {
    expect(read(PARTS, sheet(['Part number', 'Quantity'], ['P-10', 1]))).toBe('wrong_value: The heading "Pieces" is not in this table, where others of them stand.')
    expect(read(PARTS, sheet(['Part number', 'Pieces', 'Pieces'], ['P-10', 1, 2]))).toBe('wrong_value: The heading "Pieces" is there more than once in this table. Say the letter of the column instead: "column: C".')
    expect(read(PARTS, sheet(['a'], ['b']))).toBe('wrong_value: No row of this table has the headings of the columns. They are "Part number", "Pieces".')
    expect(read(PARTS, [])).toBe('wrong_value: This table is empty.')
  })
  test('it is looked for in the first 100 rows that hold something', () => {
    const above = (count: number) => sheet(...Array.from({ length: count }, () => ['title']), ['Part number', 'Pieces'], ['P-10', 1])
    expect(read(PARTS, above(99))).toEqual([{ part: 'P-10', pieces: 1 }])
    expect(read(PARTS, above(100))).toStartWith('wrong_value: No row of the first 100 rows of this table has the headings')
  })
  test('its number can be said, and then no other row counts', () => {
    const rows = sheet(['Part number', 'Pieces'], ['old', 1], ['Part number', 'Pieces'], ['new', 2])
    expect(read({ ...PARTS, header: 3 }, rows)).toEqual([{ part: 'new', pieces: 2 }])
    expect(read({ ...PARTS, header: 2 }, rows)).toBe('wrong_value: No row of row 2 of this table has the headings of the columns. They are "Part number", "Pieces".')
    expect(read({ ...PARTS, header: 9 }, rows)).toBe('wrong_value: Row 9 of this table is empty, and the headings should stand there.')
  })
})

describe('columns by their letters', () => {
  test('need no row with headings, and "header" says where the rows begin', () => {
    const table: FileTable = { columns: { part: { column: 'A' }, last: { column: 'AB', type: 'whole' } } }
    const row = (part: unknown, last: unknown) => [part, ...Array<null>(26).fill(null), last]
    expect(read(table, sheet(row('P-10', 1), row('P-20', 2)))).toEqual([{ part: 'P-10', last: 1 }, { part: 'P-20', last: 2 }])
    expect(read({ ...table, header: 1 }, sheet(row('Part', 'Last'), row('P-20', 2)))).toEqual([{ part: 'P-20', last: 2 }])
    expect(read(table, sheet(row('Part', 'Last')))).toBe('wrong_value: In row 1 the cell of "last" (AB1) is not a whole number. It is a text there, and "language" says how its numbers are written.')
  })
  test('go together with headings', () => {
    expect(read({ columns: { part: {}, second: { column: 'C' } } }, sheet(['part', 'price', 'price'], ['P-10', 1, 2]))).toEqual([{ part: 'P-10', second: '2' }])
  })
})

describe('what stands in a cell', () => {
  test('a text is as the person sees it, also a number with its zeros', () => {
    expect(one('text', '  P-10 ')).toBe('  P-10 ')
    expect(one('text', { kind: 'number', shown: '00471', exact: '471' })).toBe('00471')
    expect(one('text', true)).toBe('TRUE')
    expect(one('text', 'x'.repeat(32_000))).toHaveLength(32_000)
    // a formula in a text stays a text
    expect(one('text', '=1+1')).toBe('=1+1')
  })
  test('a number has all its digits, and not those that are shown', () => {
    expect(one('decimal', { kind: 'number', shown: '5%', exact: '0.0512' })).toBe('0.0512')
    expect(one('whole', 12)).toBe(12)
    expect(one('whole', 12.5)).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a whole number.')
    expect(one('whole', '9007199254740993')).toStartWith('wrong_value')
  })
  test('a number that is written as a text is read as the language writes it', () => {
    expect(one('decimal', ' 12.50 ')).toBe('12.50')
    expect(one('decimal', '1.234,50', { language: 'de' })).toBe('1234.50')
    expect(one('whole', '1.234', { language: 'de' })).toBe(1234)
    expect(one('decimal', '1.234,50')).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a number. It is a text there, and "language" says how its numbers are written.')
    expect(one('decimal', 'about 5', { language: 'de' })).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a number. It is a text there that is not written as in the language "de".')
    // a real number is the same in every language
    expect(one('decimal', 1234.5, { language: 'de' })).toBe('1234.5')
  })
  test('a day comes from a cell with a day, or from a text that says it as 2027-01-04', () => {
    expect(one('date', day('2027-01-04', '14:30:00'))).toBe('2027-01-04')
    expect(one('date', '2027-01-04')).toBe('2027-01-04')
    expect(one('date', '04.01.2027')).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a day. It is a text there. Take the column as "text", and read it with parse_date.')
    expect(one('date', 46_000)).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a day.')
    // Excel counts one that never was
    expect(one('date', day('1900-02-29'))).toBe('wrong_value: In row 2 the cell of "it" (A2) is not a day.')
    expect(one('date', { kind: 'number', shown: '14:30', exact: '0.6', day: null, time: '14:30:00' })).toStartWith('wrong_value')
    // nobody counts pieces with a day
    expect(one('whole', day('2027-01-04'))).toStartWith('wrong_value')
  })
  test('a day with a time is meant by the clock of the workflow', () => {
    expect(one('time', day('2027-01-04', '14:30:00'))).toBe('2027-01-04T14:30:00+01:00')
    expect(one('time', '2027-07-04 14:30')).toBe('2027-07-04T14:30:00+02:00')
    expect(one('time', day('2027-01-04'))).toBe('2027-01-04T00:00:00+01:00')
    // the clocks went forward: this time was not there
    expect(one('time', '2027-03-28 02:30')).toStartWith('wrong_value')
    expect(one('time', '2027-01-04 25:30')).toStartWith('wrong_value')
  })
  test('true and false', () => {
    expect([one('boolean', true), one('boolean', 'False'), one('boolean', 'TRUE')]).toEqual([true, false, true])
    expect(one('boolean', 1)).toBe('wrong_value: In row 2 the cell of "it" (A2) is not TRUE or FALSE.')
  })
  test('an error and a formula without a result are never passed over, not even where a cell may be empty', () => {
    const table: FileTable = { columns: { it: { optional: true } } }
    expect(read(table, sheet(['it'], [{ kind: 'error', name: '#N/A' }]))).toBe('wrong_value: In row 2 the cell of "it" (A2) holds the error #N/A. Repair it in the file.')
    expect(read(table, sheet(['it'], [{ kind: 'not_calculated' }]))).toBe('wrong_value: In row 2 the cell of "it" (A2) holds a formula whose result is not in the file. Open the file in Excel, save it and give it again.')
  })
  test('no message says what stands in the file', () => {
    for (const type of ['whole', 'decimal', 'date', 'time', 'boolean']) expect(one(type, 'Ada Example')).not.toContain('Ada')
  })
})

describe('which rows count', () => {
  test('one without a word in the wanted columns is none, and one with a part of them says what is missing', () => {
    expect(read(PARTS, sheet(['Part number', 'Pieces', 'x'], ['P-10', 1, null], [], [' ', null, 'printed yesterday'], ['P-20', 2, null]))).toEqual([{ part: 'P-10', pieces: 1 }, { part: 'P-20', pieces: 2 }])
    expect(read(PARTS, sheet(['Part number', 'Pieces'], ['P-10', 1], ['Sum', null]))).toBe('wrong_value: In row 3 the cell of "Pieces" (B3) is empty. Say "optional: true" for this column when it may be.')
    expect(read({ columns: { ...PARTS.columns, pieces: { heading: 'Pieces', type: 'whole', optional: true } } }, sheet(['Part number', 'Pieces'], ['P-10', '  ']))).toEqual([{ part: 'P-10' }])
  })
  test('in a text, a row with more cells than headings has a sign too many', () => {
    const rows = sheet(['Part number', 'Pieces'], ['Screw', 5]).map((row) => ({ ...row, width: 2 }))
    expect(read(PARTS, rows)).toEqual([{ part: 'Screw', pieces: 5 }])
    expect(read(PARTS, [rows[0]!, { number: 2, cells: new Map([[0, cell('Screw')], [1, cell(' long')], [2, cell('5')]]), width: 3 }])).toStartWith('wrong_value: Row 2 has more cells than there are headings (2)')
  })
  test('so many rows and not one more', () => {
    const many = (count: number) => rowsOfFile({ columns: { a: { type: 'whole' } } }, 'UTC', (take) => {
      take({ number: 1, cells: new Map([[0, cell('a')]]) })
      for (let i = 0; i < count; i++) take({ number: i + 2, cells: new Map([[0, cell(1)]]) })
    })
    const all = many(MOST_FILE_ROWS)
    expect(all.ok && all.rows.length).toBe(200_000)
    expect(many(MOST_FILE_ROWS + 1)).toEqual({ ok: false, code: 'too_large', message: 'This table has more than 200,000 rows. Say with "where" which of them are needed, split the file, or let the system behind it be read directly.' })
  })
  test('only those with a value, or with one of a list, and a table may have many more', () => {
    const TABLE: FileTable = { columns: { part: {}, pieces: { type: 'whole' }, price: { type: 'decimal', optional: true }, day: { type: 'date', optional: true }, at: { type: 'time', optional: true }, open: { type: 'boolean', optional: true } } }
    const rows = sheet(
      ['part', 'pieces', 'price', 'day', 'at', 'open'],
      ['P-10', 1, '12.50', day('2027-01-04'), day('2027-01-04', '09:30:00'), true], ['P-20', 2, 12.5, null, null, false], ['p-10', 3, null, null, null, null], ['Müller', 4, null, null, null, null], [null, null, null], ['P-30', 5, 7, null, null, null],
    )
    const those = (only: OnlyRows) => {
      const got = rowsOfFile(TABLE, 'Europe/Berlin', (take) => rows.forEach(take), only)
      return got.ok ? got.rows.map((row) => (row as { pieces: number }).pieces) : got.message
    }
    expect(those({ part: ['P-10'] })).toEqual([1])
    expect(those({ part: ['P-10', 'P-30', 'P-99'] })).toEqual([1, 5])
    // two ways to write one letter
    expect(those({ part: ['Mu\u0308ller'] })).toEqual([4])
    // 12.5 and 12.50 are one number, whoever wrote it
    expect(those({ price: ['12.50'] })).toEqual([1, 2])
    expect(those({ price: [12.5], part: ['P-20'] })).toEqual([2])
    expect(those({ pieces: ['3'] })).toEqual([3])
    expect(those({ day: ['2027-01-04'] })).toEqual([1])
    expect(those({ at: ['2027-01-04T08:30:00Z'] })).toEqual([1])
    expect(those({ open: [false] })).toEqual([2])
    expect(those({ part: [] })).toEqual([])
    expect(those({ part: ['P-1', 'P-2'] })).toEqual([])
  })
  test('a cell that has to be looked at says what is wrong with it, and one of a row that nobody wants does not', () => {
    const rows = sheet(['part', 'pieces'], ['P-10', 1], ['P-20', 'many'], [null, 3])
    const those = (only: OnlyRows, end = 4) => {
      const got = rowsOfFile({ columns: { part: {}, pieces: { type: 'whole' } } }, 'UTC', (take) => rows.slice(0, end).forEach(take), only)
      return got.ok ? got.rows : got.message
    }
    expect(those({ part: ['P-10'] }, 3)).toEqual([{ part: 'P-10', pieces: 1 }])
    expect(those({ part: ['P-20'] }, 3)).toContain('In row 3 the cell of "pieces" (B3) is not a whole number.')
    expect(those({ pieces: [1] })).toContain('(B3) is not a whole number.')
    expect(those({ part: ['P-10'] })).toContain('In row 4 the cell of "part" (A4) is empty.')
  })
  test('of a million rows, those that fit, and not more of them than a list may have', () => {
    const many = (only: OnlyRows) => rowsOfFile({ columns: { a: { type: 'whole' }, b: {} } }, 'UTC', (take) => {
      take({ number: 1, cells: new Map([[0, cell('a')], [1, cell('b')]]) })
      for (let i = 1; i <= 1_000_000; i++) take({ number: i + 1, cells: new Map([[0, cell(i)], [1, cell(i % 3 === 0 ? 'x' : 'y')]]) })
    }, only)
    expect(many({ a: [1, 999_999, 2_000_000] })).toEqual({ ok: true, rows: [{ a: 1, b: 'y' }, { a: 999_999, b: 'x' }] })
    expect(many({ b: ['x'] })).toEqual({ ok: false, code: 'too_large', message: 'This table has more than 200,000 rows that fit. Ask for fewer with "where", split the file, or let the system behind it be read directly.' })
  }, 30_000)
  test('rows that are there already are chosen in the same way', () => {
    const columns = { part: {}, price: { type: 'decimal' as const, optional: true as const } }
    expect(rowsOnly([{ part: 'a', price: '1.50' }, { part: 'b', price: '1.5' }, { part: 'a' }], { columns }, { price: ['1.5'] })).toEqual([{ part: 'a', price: '1.50' }, { part: 'b', price: '1.5' }])
  })
  test('more characters than a value may have are refused while they are read', () => {
    const text = 'x'.repeat(32_000)
    let taken = 0
    expect(rowsOfFile({ columns: { a: {} } }, 'UTC', (take) => {
      take({ number: 1, cells: new Map([[0, cell('a')]]) })
      for (; taken < 5_000; taken++) take({ number: taken + 2, cells: new Map([[0, cell(text)]]) })
    })).toMatchObject({ ok: false, code: 'too_large', message: expect.stringContaining('20 million characters') })
    expect(taken).toBeLessThan(700)
  })
  test('an error of the file itself goes on to the reader', () => {
    expect(() => rowsOfFile(PARTS, 'UTC', () => { throw new RangeError('broken') })).toThrow(RangeError)
  })
})
