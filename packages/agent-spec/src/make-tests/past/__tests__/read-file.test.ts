/** Files as other programs write them. */
import { describe, expect, test } from 'bun:test'
import { isDeepStrictEqual } from 'node:util'
import { randomFrom } from '../../../files/__tests__/random.ts'
import { LARGEST_PAST_FILE, MOST_PAST_ROWS, type PastFile, readPastFile, type ReadFileOptions, SEPARATORS } from '../../index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const read = (from: string | Uint8Array, options?: ReadFileOptions): PastFile => {
  const result = readPastFile(typeof from === 'string' ? bytes(from) : from, options)
  if (!result.file) throw new Error(result.message)
  return result.file
}
const why = (from: string | Uint8Array): string => {
  const result = readPastFile(typeof from === 'string' ? bytes(from) : from)
  return result.file ? 'it was read' : result.message
}
const rows = (file: PastFile) => file.rows.map(({ place, cells }) => [place, ...cells])
/** The text in a character set in which each letter is one byte. */
const oneByte = (text: string, table: Record<string, number>) => Uint8Array.from([...text].map((letter) => table[letter] ?? letter.charCodeAt(0)))
const utf16 = (text: string, big: boolean, mark: boolean) => {
  const units = [...(mark ? '\ufeff' : ''), ...text].flatMap((letter) => Array.from({ length: letter.length }, (_, index) => letter.charCodeAt(index)))
  return Uint8Array.from(units.flatMap((unit) => (big ? [unit >> 8, unit & 255] : [unit & 255, unit >> 8])))
}

describe('CSV', () => {
  test.each([[',', ','], ['a semicolon', ';'], ['a tab', '\t'], ['a bar', '|']] as const)('with %s between the cells, found by itself', (_name, separator) => {
    const text = [['id', 'amount', 'said'], ['1', '1.234', 'yes'], ['2', '5', 'a, b; c'.replaceAll(separator, ' ')]].map((cells) => cells.join(separator)).join('\n')
    const file = read(text)
    expect([file.separator, file.columns, file.rows.length]).toEqual([separator, ['id', 'amount', 'said'], 2])
  })

  test('amounts with a comma do not make a comma the separator', () => {
    expect(rows(read('id;amount;said\n1;1.234,56;ja\n2;7,00;nein\n3;0,50;ja\n'))).toEqual([[2, '1', '1.234,56', 'ja'], [3, '2', '7,00', 'nein'], [4, '3', '0,50', 'ja']])
  })

  test('the line of Excel that names the separator, and one that a person names', () => {
    const said = read('sep=;\r\na;b\r\n1,2;3\r\n')
    expect([said.separator, said.columns, rows(said)]).toEqual([';', ['a', 'b'], [[3, '1,2', '3']]])
    expect(read('a;b,c\n1;2,3\n', { separator: ',' }).columns).toEqual(['a;b', 'c'])
  })

  test('quotation marks, separators and line breaks inside a cell; the place is the line of the file', () => {
    const file = read('id,letter,said\r\n1,"Dear ""team"",\r\nthe lamp, broken.\r\n",yes\r\n2,"",no\r\n3,5" pipe,yes\r\n')
    expect(rows(file)).toEqual([[2, '1', 'Dear "team",\r\nthe lamp, broken.\r\n', 'yes'], [5, '2', '', 'no'], [6, '3', '5" pipe', 'yes']])
    expect(file.unusable).toEqual([])
  })

  test('a mark that is never closed costs its own line and not the rest of the file', () => {
    const file = read('id,said\n1,yes\n2,"no\n3,yes\n4,no\n')
    expect(rows(file)).toEqual([[2, '1', 'yes'], [4, '3', 'yes'], [5, '4', 'no']])
    expect(file.unusable).toEqual([{ place: 3, code: 'broken', message: 'A quotation mark in this line is never closed.' }])
    // in the first cell, where nothing of the line is read
    expect(read('id,said\n1,yes\n"2,no').unusable).toMatchObject([{ place: 3, code: 'broken' }])
    expect(why('id,"said\n1,yes\n')).toBe('The head of the table has a quotation mark that is never closed.')
  })

  test('a row with too many cells has a reason; empty cells behind the last column and missing ones at the end are normal', () => {
    const file = read('id,said,,\n1,yes,,\n2,no\n3,yes, because,he paid,twice\n\n , , ,\n4,no,,,,\n')
    expect(file.columns).toEqual(['id', 'said'])
    expect(rows(file)).toEqual([[2, '1', 'yes'], [3, '2', 'no'], [7, '4', 'no']])
    expect(file.unusable).toMatchObject([{ place: 4, code: 'broken', message: 'This row has 5 cells, and the table has 4 columns. Text with a "," in it needs quotation marks.' }])
  })

  test('columns without a name and with the same name', () => {
    expect(read('amount,,amount, the  note \n1,2,3,4\n').columns).toEqual(['amount', 'Column 2', 'amount (2)', 'the note'])
    // names that every object of JavaScript has
    expect(rows(read('__proto__,constructor\n1,2\n'))).toEqual([[2, '1', '2']])
  })

  test('the line ends of old programs', () => {
    expect(rows(read('a,b\r1,2\r3,4\r'))).toEqual([[2, '1', '2'], [3, '3', '4']])
    // Excel for the Mac ends a row with one sign and breaks a line inside a cell with the other
    expect(rows(read('a,b\r"1\n1",2\r3,"4\n"\r'))).toEqual([[2, '1\n1', '2'], [4, '3', '4\n']])
    expect(rows(read('sep=;\ra;"b\n"\r1;2\r'))).toEqual([[4, '1', '2']])
    expect(read('a,b\r"1\n1",2\r"3,4\r5,6\r')).toMatchObject({ rows: [{ place: 2 }, { place: 5, cells: ['5', '6'] }], unusable: [{ place: 4, code: 'broken' }] })
    // a program that writes the end of a line twice
    expect(rows(read('a,b\r\r\n1,2\r\r\n'))).toEqual([[2, '1', '2\r']])
  })
})

// what a program writes is what is read, whatever stands in the cells
test('random tables, written and read again', () => {
  const random = randomFrom(20261226)
  const signs = ['"', '""', '\t', '\n', '\r\n', '\r', ',', ';', '|', ' ', 'a', 'ä', '=', "'", '-', '1', '.', '\u00a0', 'sep=', '€', '[', '{', '#N/A', '漢']
  const cell = () => Array.from({ length: random(5) }, () => signs[random(signs.length)]!).join('')
  for (let round = 0; round < 5_000; round++) {
    const [separator, end, width] = [SEPARATORS[random(4)]!, ['\n', '\r\n', '\r'][random(3)]!, 2 + random(3)]
    const cells = Array.from({ length: 1 + random(4) }, () => Array.from({ length: width }, cell)).filter((row) => row.some((one) => one.trim() !== ''))
    if (cells.length === 0) continue
    const written = (one: string) => (/["\r\n]/.test(one) || one.includes(separator) || random(5) === 0 ? `"${one.replaceAll('"', '""')}"` : one)
    const text = [cells[0]!.map((_, index) => `c${index}`), ...cells].map((row) => row.map(written).join(separator)).join(end) + (random(2) === 0 ? end : '')
    const sets = [() => text, () => Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes(text)]), () => utf16(text, false, true), () => utf16(text, true, true)]
    const file = read(sets[random(4)]!(), { separator })
    if (!isDeepStrictEqual(file.rows.map((row) => row.cells), cells)) expect({ text, cells: file.rows.map((row) => row.cells) }).toEqual({ text, cells })
    expect(file.unusable).toEqual([])
  }
})

describe('character sets', () => {
  const text = 'Name;Betrag\nJürgen Groß;5,00 €\n'
  const inside = [[2, 'Jürgen Groß', '5,00 €']]
  test.each([
    ['UTF-8', bytes(text), 'utf-8'],
    ['UTF-8 with its mark', Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes(text)]), 'utf-8'],
    ['Windows, as Excel saves "CSV"', oneByte(text, { '€': 0x80 }), 'windows-1252'],
    ['UTF-16 with its mark', utf16(text, false, true), 'utf-16le'],
    ['UTF-16 the other way round', utf16(text, true, true), 'utf-16be'],
    ['UTF-16 without its mark', utf16(text, false, false), 'utf-16le'],
  ] as const)('%s', (_name, content, characters) => {
    const file = read(content)
    expect([file.characters, file.columns, rows(file)]).toEqual([characters, ['Name', 'Betrag'], inside])
  })

  test('one that nobody can guess is named by a person', () => {
    // "Иван" in Windows-1251
    const cyrillic = Uint8Array.from([...bytes('name,said\n'), 0xc8, 0xe2, 0xe0, 0xed, ...bytes(',yes\n')])
    expect(rows(read(cyrillic))).toEqual([[2, 'Èâàí', 'yes']])
    expect(rows(read(cyrillic, { characters: 'windows-1251' }))).toEqual([[2, 'Иван', 'yes']])
    expect(readPastFile(cyrillic, { characters: 'utf-8' })).toEqual({ file: null, message: 'The file is not written in this character set.' })
  })
})

describe('JSON', () => {
  test('a list, an object that holds one, and one case in each line', () => {
    const cases = [{ id: 1, customer: { country: 'DE', tags: ['new'] }, said: true }, { id: 2, customer: { country: null }, note: 'x' }]
    const expected = { kind: 'json', separator: null, columns: ['id', 'customer.country', 'customer.tags', 'said', 'note'], rows: [{ place: 1, cells: [1, 'DE', ['new'], true, undefined] }, { place: 2, cells: [2, null, undefined, undefined, 'x'] }], unusable: [] }
    for (const text of [JSON.stringify(cases), JSON.stringify({ total: 2, cases }), cases.map((one) => JSON.stringify(one)).join('\n')]) expect(read(text)).toMatchObject(expected as object)
  })

  test('an entry without fields has a reason', () => {
    expect(read('[{"a":1}, 5, null, [1]]').unusable.map(({ place, code }) => [place, code])).toEqual([[2, 'broken'], [3, 'broken'], [4, 'broken']])
  })
})

describe('no file of cases', () => {
  test.each([
    ['nothing', '', 'The file is empty.'],
    ['a spreadsheet', Uint8Array.from([0x50, 0x4b, 3, 4]), 'This is a file of a spreadsheet program or an archive. Save the table as CSV, best with UTF-8.'],
    ['a picture', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 1, 2, 3, 0xff]), 'This is no text. Save the cases as CSV or JSON.'],
    ['a head alone', 'id,amount\n', 'The table has a head and no rows.'],
    ['blank lines', '\n\n , \n', 'The file holds no table.'],
    ['half of a JSON file', '[{"a": 1}, {"a"', 'This looks like JSON, and it cannot be read. It has to be a list of cases, or one case in each line.'],
    ['an empty list', '[]', 'The file holds no cases.'],
    ['one row too many', `a,b\n${'1,2\n'.repeat(MOST_PAST_ROWS + 1)}`, `The file has more than ${MOST_PAST_ROWS} rows. Take a part of them.`],
    ['one byte too many', new Uint8Array(LARGEST_PAST_FILE + 1).fill(65), 'The file is larger than 20 MB. Take a part of the cases.'],
  ])('%s', (_name, content, message) => expect(why(content)).toBe(message))

  test('the most rows are read', () => expect(read(`a,b\n${'1,2\n'.repeat(MOST_PAST_ROWS)}`).rows).toHaveLength(MOST_PAST_ROWS))
})

test('a file that somebody made to be slow is read in a few seconds', () => {
  const started = performance.now()
  // every line begins a mark that is never closed
  const open = readPastFile(bytes(`a,b\n${`"${'x'.repeat(1900)}\n`.repeat(9_999).replaceAll('"', () => '"')}`))
  expect(open.file === null || open.file.unusable.length + open.file.rows.length > 0).toBe(true)
  readPastFile(bytes(`a,b\n${'"'.repeat(5_000_000)}`))
  readPastFile(bytes(`${','.repeat(5_000_000)}\n1`))
  readPastFile(bytes(`[${'['.repeat(100_000)}`))
  expect(performance.now() - started).toBeLessThan(10_000)
}, 30_000)
