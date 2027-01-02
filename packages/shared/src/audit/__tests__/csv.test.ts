import { describe, expect, test } from 'bun:test'
import { csvAmount, csvCell, csvFile, csvLines, csvName, csvNumber, csvText, csvTimeHead, csvTimes, separatorOf, csvWords } from '../csv.ts'

const text = (rows: unknown[][], separator?: 'comma' | 'semicolon' | 'semicolon_point') => csvFile(rows, separator)

describe('a table for a spreadsheet', () => {
  test('a byte order mark, a separator between the cells and CRLF after each line', () => {
    expect(text([['Größe', 'عربة'], ['a', 1]])).toBe('\uFEFFGröße,عربة\r\na,1\r\n')
    expect(text([['Größe', 'عربة'], ['a', 1]], 'semicolon')).toBe('\uFEFFGröße;عربة\r\na;1\r\n')
    expect(text([['a', 'b']], 'semicolon_point')).toBe('\uFEFFa;b\r\n')
    expect(text([])).toBe('\uFEFF')
  })

  test('a cell with the separator, a quote or a line break is quoted, its quotes doubled', () => {
    const cells = ['a,b', 'a;b', 'say "x"', 'two\r\nlines', '„Kasse“', null, undefined, '']
    expect(text([cells])).toBe('\uFEFF"a,b",a;b,"say ""x""","two\r\nlines",„Kasse“,,,\r\n')
    // with semicolons a comma stays quoted too: no program that guesses the separator can go wrong on it
    expect(text([cells], 'semicolon')).toBe('\uFEFF"a,b";"a;b";"say ""x""";"two\r\nlines";„Kasse“;;;\r\n')
  })

  test('what a spreadsheet would run as a formula is text, whatever stands between the cells', () => {
    for (const separator of ['comma', 'semicolon', 'semicolon_point'] as const) {
      const line = text([['=1+1', '+49', '-5', '@SUM(A1)', '\tx']], separator)
      expect(line).toBe(`\uFEFF'=1+1${separator === 'comma' ? ',' : ';'}'+49${separator === 'comma' ? ',' : ';'}'-5${separator === 'comma' ? ',' : ';'}'@SUM(A1)${separator === 'comma' ? ',' : ';'}'\tx\r\n`)
    }
  })

  test('values of a database keep their numbers, and nothing else that begins like a formula', () => {
    const cells = ['-12.50', '+3 %', '-5', '-1+2', '=1', '-cmd', '+49 30 123', '@x']
    expect(csvLines([cells], 'comma', { keepsNumbers: true })).toBe("-12.50,+3 %,-5,'-1+2,'=1,'-cmd,'+49 30 123,'@x\r\n")
    // names and ids are texts, also when they look like a number
    expect(csvLines([['-5']])).toBe("'-5\r\n")
  })

  test('a number is one below zero too, written as people write it there', () => {
    const cells = [-12.5, 0, -3, 1.5, 1250]
    expect(csvLines([cells])).toBe('-12.5,0,-3,1.5,1250\r\n')
    expect(csvLines([cells], 'semicolon')).toBe('"-12,5";0;-3;"1,5";1250\r\n')
    expect(csvLines([cells], 'semicolon_point')).toBe('-12.5;0;-3;1.5;1250\r\n')
    expect([csvCell(-1), csvCell('-1'), csvCell(NaN)]).toEqual(['-1', "'-1", 'null'])
  })
  test('a text that such a spreadsheet would take for a day stays a text: a control 5.1, a release 1.2.0', () => {
    const cells = ['5.1', '8.10', '1.2.0', '10.12.3', '31.12.2026', '1.2.3.4', 'v1.2.0', '2026.1', 'A.5.1']
    expect(text([cells])).toBe('\uFEFF5.1,8.10,1.2.0,10.12.3,31.12.2026,1.2.3.4,v1.2.0,2026.1,A.5.1\r\n')
    expect(text([cells], 'semicolon')).toBe("\uFEFF'5.1;'8.10;'1.2.0;'10.12.3;31.12.2026;1.2.3.4;v1.2.0;2026.1;A.5.1\r\n")
    // one point is in a number in Switzerland
    expect(text([cells], 'semicolon_point')).toBe("\uFEFF5.1;8.10;'1.2.0;'10.12.3;31.12.2026;1.2.3.4;v1.2.0;2026.1;A.5.1\r\n")
  })

  test('a name that a spreadsheet takes for a number or a day stays as somebody wrote it, in every region', () => {
    const taken = ['5.1', '5.10', '2.0', '12.3', '2026.1', '007', '1234567890123456', '12e3', '3-4', '10-12', '1/2', '1/2/3', '2027-01-04', 'MAR-1', 'DEC-12', 'dez-3', 'SEPT-2027', 'MRZ1', 'Mai 7', 'AOÛT-4', 'ENE-9', 'OUT-31', 'March 2027']
    for (const name of taken) {
      expect(csvName(name)).toBe(`'${name}`)
      for (const separator of ['comma', 'semicolon', 'semicolon_point'] as const) expect(text([[csvName(name)]], separator)).toBe(`\uFEFF'${name}\r\n`)
    }
    const names = ['', '7', '41', '0', 'A.5.1', '5.1.2', 'v1.2', 'NEX-12', 'MARKET-1', 'DECK-2', 'MAR-12345', 'MAR', 'MAR-1, MAR-2', 'Sprint 3', '1.1 Sign in', '2027-Q1', '3-4 days', 'e5', 'Größe 5.1']
    for (const name of names) expect(csvName(name)).toBe(name)
    // the same guard once, also where the name begins like a formula
    expect(text([[csvName('-5'), csvName('=1+1')]])).toBe("\uFEFF'-5,'=1+1\r\n")
  })

  test('words that somebody typed come back as they were, when the spreadsheet leaves them alone', () => {
    const changed = ['+49 30 23125 0', '-', '=1+1', '@desk', ' =1', '＋1', '5.1', '004711', '12e3', '3-4', 'MAR-1', '10:30', '1:30:10', '50 %', '3%', '$5', '5 €', '1200 CHF', '1,250', "1'250", '1 250,5', '12.50', '.5', '(5)', '12.05.2026', '5. Mai', '3 March 2027', '1234567890123456']
    for (const words of changed) {
      for (const separator of ['comma', 'semicolon', 'semicolon_point'] as const) {
        const [, cell] = /^\uFEFF"?('[^"]*)"?\r\n$/.exec(text([[csvWords(words)]], separator)) ?? []
        expect([words, cell, csvText(cell ?? '')]).toEqual([words, `'${words}`, words])
      }
    }
    for (const words of ['', '4711', '0', 'Room 3-4', 'May', '12 men', '1 or 2', '10.0.0.1', "'quoted'", "it's", "'", 'true', 'x'.repeat(50_000)]) expect([csvWords(words), csvText(words)]).toEqual([words, words])
  })

  test('an amount stays a number for the spreadsheet, and is the same one when it comes back', () => {
    expect(text([[csvAmount('-12.5'), csvAmount(1.125), csvAmount('-12.345'), csvAmount('0.125'), csvAmount('1234.567'), csvAmount(1250)]])).toBe('\uFEFF-12.5,1.1250,-12.3450,0.125,1234.567,1250\r\n')
    expect(text([[csvAmount('-12.5', 'semicolon'), csvAmount(1.125, 'semicolon')]], 'semicolon')).toBe('\uFEFF"-12,5";"1,1250"\r\n')
  })

  test('a number is written as the spreadsheet of that region reads it', () => {
    expect([csvNumber(4.5), csvNumber(4.5, 'comma'), csvNumber(4.5, 'semicolon'), csvNumber(4.5, 'semicolon_point')]).toEqual(['4.5', '4.5', '4,5', '4.5'])
    expect([csvNumber(1200, 'semicolon'), csvNumber(0, 'semicolon'), csvNumber(-0.25, 'semicolon'), csvNumber('4.50', 'semicolon')]).toEqual(['1200', '0', '-0,25', '4,50'])
    // 4,5 beside semicolons keeps its quotes, and is a number all the same
    expect(text([['x', csvNumber(4.5, 'semicolon')]], 'semicolon')).toBe('\uFEFFx;"4,5"\r\n')
  })

  test('a cell that is a number is one in every region, and never a formula or a day: an amount of 12.5 is not the 12th of May', () => {
    const cells = [12.5, 570.75, -12.5, -3, 0, 1e-7, 30.25]
    expect(text([cells])).toBe('\uFEFF12.5,570.75,-12.5,-3,0,1e-7,30.25\r\n')
    expect(text([cells], 'semicolon')).toBe('\uFEFF"12,5";"570,75";"-12,5";-3;0;1e-7;"30,25"\r\n')
    expect(text([cells], 'semicolon_point')).toBe('\uFEFF12.5;570.75;-12.5;-3;0;1e-7;30.25\r\n')
  })

  test('the language of the browser says what stands between the cells; one that nobody knows is read as English', () => {
    expect(['de-DE', 'fr-CA', 'pt-BR', 'pl'].map(separatorOf)).toEqual(Array.from({ length: 4 }, () => 'semicolon'))
    expect(['de-CH', 'it-CH', 'de-LI'].map(separatorOf)).toEqual(Array.from({ length: 3 }, () => 'semicolon_point'))
    expect(['en-US', 'en', 'ja-JP', 'ar-EG', '', '-', 'xx_YY'].map(separatorOf)).toEqual(Array.from({ length: 7 }, () => 'comma'))
  })

  test('a time is one that a spreadsheet can sort, by the clock of whoever saves the file; for a program it stays as it is', () => {
    const at = ['2027-01-01T10:17:12.721Z', '2027-07-01T22:30:00.000Z', null, undefined]
    expect(at.map(csvTimes('Europe/Berlin'))).toEqual(['2027-01-01 11:17:12', '2027-07-02 00:30:00', '', ''])
    expect(at.map(csvTimes('UTC'))).toEqual(['2027-01-01 10:17:12', '2027-07-01 22:30:00', '', ''])
    expect(at.map(csvTimes(undefined))).toEqual(['2027-01-01T10:17:12.721Z', '2027-07-01T22:30:00.000Z', '', ''])
    expect([csvTimeHead('Last heard', 'Europe/Berlin'), csvTimeHead('Last heard', undefined)]).toEqual(['Last heard (Europe/Berlin)', 'Last heard'])
  })
})
