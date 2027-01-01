/** A table that a person fills in, in every form that a program saves it. */
import { describe, expect, test } from 'bun:test'
import { csvRows } from '../csv.ts'
import { decodeText } from '../encoding.ts'
import { tableAsText, type TableAsText } from '../table-as-text.ts'
import { readTableSheets, TableFileFault } from '../table-file.ts'
import { encodeDos, encodeText } from '../testing/encode-text.ts'
import { error, excelFile, formatted, formula, type SheetParts, type Value } from '../testing/excel-file.ts'
import { fixture } from '../testing/fixtures.ts'
import { NO_TABLES, savedTables } from '../testing/saved-tables.ts'

const wanted = (over: Partial<TableAsText> = {}): TableAsText => ({ columns: [['name', 'value']], rows: 100, partBytes: 1_000_000, ...over })
const read = (bytes: Uint8Array, over: Partial<TableAsText> = {}) => [...csvRows(tableAsText(bytes, wanted(over)))!]
const filled = (rows: string[][]) => rows.filter((row) => row.some((cell) => cell !== ''))
const bookOf = (rows: Value[][], formats: string[] = [], more: Partial<SheetParts> = {}) => excelFile({ sheets: [{ name: 'S', rows, ...more }], formats })
const fault = (run: () => unknown): string => {
  try {
    run()
  } catch (err) {
    if (err instanceof TableFileFault) return err.fault
    throw err
  }
  return 'none'
}

describe('one table as the programs of people save it', () => {
  const TABLE = [['Name', 'Value', 'Größe'], ['Käufer prüfen; "alt"', '4.5', 'für später'], ['Zurück, dann\nweiter', '-1200', '']]
  for (const [form, bytes] of Object.entries(savedTables(TABLE))) {
    test(form, () => {
      expect(filled(read(bytes))).toEqual(TABLE)
    })
  }
  test('a decimal comma is written where the reader expects one, and only into numbers', () => {
    const rows = read(bookOf([['Name', 'Value'], ['4.5', 4.5], ['a', 1234567.25], ['b', 12]]), { decimal: 'comma' })
    expect(rows).toEqual([['Name', 'Value'], ['4.5', '4,5'], ['a', '1234567,25'], ['b', '12']])
  })
})

describe('a cell of a workbook is what was meant, not what is shown', () => {
  test('but a number that is a name, such as a version, is what is shown', () => {
    const book = bookOf([['Name', 'Value', 'Version'], ['a', formatted(1.1, 0), formatted(1.1, 0)], ['b', formatted(2, 0), formatted(2, 0)], ['c', formatted(2, 0), '2.0']], ['0.00'])
    expect(read(book, { asShown: ['version', 'revision'] }).slice(1)).toEqual([['a', '1.1', '1.10'], ['b', '2', '2.00'], ['c', '2', '2.0']])
    expect(read(book).slice(1)).toEqual([['a', '1.1', '1.1'], ['b', '2', '2'], ['c', '2', '2.0']])
  })
  const one = (value: Value, format = 'General', decimal: 'point' | 'comma' = 'point') => read(bookOf([['Name', 'Value'], ['a', typeof value === 'number' ? formatted(value, 0) : value]], [format]), { decimal })[1]![1]
  test('a number with all its digits, a key with its zeros, a share with its sign', () => {
    expect(one(1234.5678, '#,##0.00')).toBe('1234.5678')
    expect(one(1234.5, '#,##0.00 [$€-407]', 'comma')).toBe('1234,5')
    expect(one(471, '00000')).toBe('00471')
    expect([one(0.0512, '0%'), one(0.0512, '0%', 'comma'), one(0.07, '0.0%')]).toEqual(['5.12%', '5,12%', '7%'])
    expect(one(0.1 + 0.2)).toBe('0.3')
  })
  test('a day, a month, a day with a time, a time and a length of time', () => {
    expect([one(46_391, 'dd.mm.yyyy'), one(46_391, 'm/d/yyyy'), one(46_357, 'mmm yy'), one(46_391.5, 'dd.mm.yyyy hh:mm'), one(0.916666666666667, 'h:mm'), one(0.916666666666667, 'h:mm AM/PM'), one(1.5, '[h]:mm')]).toEqual(['2027-01-04', '2027-01-04', '2026-12', '2027-01-04 12:00', '22:00', '22:00', '36:00'])
  })
  test('yes and no, a fault of the sheet, a formula with and without its result', () => {
    expect([one(true), one(false), one(error('#N/A')), one(formula('1+1', 2)), one(formula('1+1'))]).toEqual(['true', 'false', '#N/A', '2', '#NOT CALCULATED'])
  })
  test('a cell that was made one over several rows counts for each of them', () => {
    expect(read(bookOf([['Name', 'Value'], ['a', 1], [null, 2]], [], { merged: ['A2:A3'] }))).toEqual([['Name', 'Value'], ['a', '1'], ['a', '2']])
  })
})

describe('the sheet and its rows', () => {
  test('every row stays on its line, so that a fault names the row that Excel counts', () => {
    const rows = read(bookOf([['Results of the night'], [], ['Value', 'Name'], [1, 'a'], [], [2, 'b', 'a note beside']]))
    expect(rows.map((row) => row.join('|'))).toEqual(['', '', 'Value|Name', '1|a', '', '2|b|a note beside'])
  })
  test('the first sheet that has the columns is taken; without one the first that holds something, so that the missing column is named', () => {
    const sheets: SheetParts[] = [{ name: 'Empty', rows: [] }, { name: 'Notes', rows: [['Name', 'Remark'], ['a', 'x']] }, { name: 'One', rows: [['VALUE ', ' name'], [1, 'a']] }, { name: 'Two', rows: [['Name', 'Value'], ['b', 2]] }]
    expect(read(excelFile({ sheets }))).toEqual([['VALUE', ' name'], ['1', 'a']])
    expect(read(excelFile({ sheets: sheets.slice(0, 2) }))).toEqual([['Name', 'Remark'], ['a', 'x']])
    expect(read(excelFile({ sheets }), { columns: [['x', 'y'], ['remark']] })).toEqual([['Name', 'Remark'], ['a', 'x']])
  })
  test('a hidden sheet is not read, whatever it holds: the person who sends the file does not see it', () => {
    const hidden: SheetParts = { name: 'Data', state: 'hidden', rows: [['Name', 'Value'], ...Array.from({ length: 500 }, (_, i): Value[] => [i, i])] }
    const shown: SheetParts = { name: 'Results', rows: [['Name', 'Value'], ['a', 1]] }
    // its size does not count either
    expect(read(excelFile({ sheets: [hidden, shown] }), { partBytes: 5_000 })).toEqual([['Name', 'Value'], ['a', '1']])
    expect(read(excelFile({ sheets: [{ ...shown, rows: [['Name', 'Remark'], ['a', 'x']] }, hidden] }))).toEqual([['Name', 'Remark'], ['a', 'x']])
    expect(fault(() => read(excelFile({ sheets: [{ name: 'Empty', rows: [] }, { ...hidden, state: 'veryHidden' }] })))).toBe('empty')
  })
  test('no more rows are read than are needed to say that there are too many', () => {
    const rows = read(bookOf([['Name', 'Value'], ...Array.from({ length: 50 }, (_, i): Value[] => [`n${i}`, i])]), { rows: 10 })
    expect(rows).toHaveLength(12)
  })
})

describe('what is no table', () => {
  for (const [reason, files] of Object.entries(NO_TABLES)) {
    test(reason, () => {
      for (const bytes of files) {
        expect(fault(() => tableAsText(bytes, wanted()))).toBe(reason)
        expect(fault(() => readTableSheets(bytes, { cells: 100, csvRows: 100, partBytes: 1_000_000 }))).toBe(reason)
      }
    })
  }
  test('a workbook without anything, and one that holds more than is read', () => {
    expect(fault(() => tableAsText(bookOf([]), wanted()))).toBe('empty')
    expect(fault(() => tableAsText(bookOf([['Name', 'Value']]), wanted({ partBytes: 50 })))).toBe('too_large')
  })
  test('real files: a workbook with a password, old ones with and without, and one of LibreOffice', () => {
    for (const [name, reason] of [['locked/pricing.xlsx', 'locked'], ['locked/protected-against-changes.xlsx', 'locked'], ['locked/pricing.xls', 'old_excel'], ['old-office/rates.xls', 'old_excel'], ['old-office/rates.ods', 'unreadable'], ['letter.docx', 'unreadable'], ['checkout-screen.png', 'unreadable']] as const) {
      expect([name, fault(() => tableAsText(fixture(name), wanted()))]).toEqual([name, reason])
      expect([name, fault(() => readTableSheets(fixture(name), { cells: 100, csvRows: 100, partBytes: 1_000_000 }))]).toEqual([name, reason])
    }
  })
})

describe('the characters of an old Mac and of DOS', () => {
  const said = (text: string, encode: (text: string) => Uint8Array) => decodeText(encode(text))
  const mac = (text: string) => encodeText(text, 'macintosh')
  test('are told from capitals and signs in the middle of words', () => {
    for (const text of ['Größe;4,5\n', 'Käse\n', 'prüfen, Übergabe „neu“ – später\n', 'élève, français, à côté\n', 'después, mañana está\n', 'Zeigt 4,90 €; nicht „frei“\n', '12 €\n', 'payé\n', 'c’est écrit “ici”, là\n']) expect(said(text, mac)).toEqual({ text, guessed: 'Macintosh' })
    for (const text of ['Größe;4,5\n', 'Käse\n', 'prüfen, Übergabe\n', 'Köln\n', 'Büro\n']) expect(said(text, encodeDos)).toEqual({ text, guessed: 'CP850' })
  })
  test('and no other text is taken for them', () => {
    for (const [encoding, text] of [
      ['windows-1252', 'Größe – „alt“, größeÄndern 4,50 €, l’été, 20 °C, m², naïve\n'],
      ['windows-1252', 'Škoda, Žižka, O’Šea, DBÄnderung, XÖffnen, ENTWÜRFE und Entwürfe\n'],
      ['windows-1252', 'TypÖ, TypÜ, TypÉ, colÄ; Û, Ûber 4, 12 Ûa\n'],
      ['windows-1252', 'OPÇÕES, NÃO, AÇÃO, ÀÉÎÕÜ, Ação e opções; DÛ\n'],
      ['windows-1250', 'Škoda, žlutý kůň, příliš žluťoučký, źdźbło, świąteczny, dziś późno\n'],
      ['windows-1250', 'reševalna služba, že, šola, čas\n'],
      ['windows-1251', 'Проверка заказов в системе IBM и отчёт за ноябрь\n'],
      ['windows-1253', 'Έλεγχος παραγγελιών και τιμολογίων\n'],
      ['Shift_JIS', 'これは注文の確認です。Tシャツの在庫を確認する。\n'],
      ['GB18030', '检查订单和发票，然后发送确认邮件给客户。\n'],
    ] as const) expect([encoding, decodeText(encodeText(text, encoding)).text]).toEqual([encoding, text])
  })
})
