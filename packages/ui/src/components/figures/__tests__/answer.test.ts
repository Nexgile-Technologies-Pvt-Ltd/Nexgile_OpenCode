/** What a page makes of the answer to a question about tables: how a value is written, the file, and which chart says something. */
import { describe, expect, test } from 'bun:test'
import { spreadsheetText } from '@nexgile/shared/audit/csv'
import { amountText, type AnswerColumn, type AnswerCell, cellText, type CellWords, chartFor, csvOf, readAnswer, sizeText, type TableAnswer } from '../answer'

const words = (language = 'en'): CellWords => ({ language, yes: 'yes', no: 'no', nothing: 'nothing', week: (week, year) => `week ${week} of ${year}`, quarter: (quarter) => `Q${quarter}`, text: (value) => value.replaceAll('\u202e', '[turned]') })
const EUR: AnswerColumn = { title: 'Turnover', kind: 'number', unit: 'EUR', how: 'sum' }
const column = (kind: string, title = kind): AnswerColumn => ({ title, kind })
const answer = (columns: AnswerColumn[], rows: AnswerCell[][], more = {}): TableAnswer => ({ columns, rows, ...more })
const chart = (columns: AnswerColumn[], rows: AnswerCell[][], more = {}) => chartFor(answer(columns, rows, more), words())
const pad = (value: number) => String(value).padStart(2, '0')
const months = (from: number, count: number): AnswerCell[][] => Array.from({ length: count }, (_, at) => [`${2025 + Math.floor((from + at - 1) / 12)}-${pad(((from + at - 1) % 12) + 1)}`, `${at + 1}.50`])

describe('a value', () => {
  test('has the signs of the language and every digit that came', () => {
    expect([amountText('1234567.50', 'en'), amountText('1234567.50', 'de'), amountText('-0.10', 'de'), amountText('12345678901234567890.123456789', 'en'), amountText('5', 'fr')]).toEqual(['1,234,567.50', '1.234.567,50', '-0,10', '12,345,678,901,234,567,890.123456789', '5'])
    // what is no number stays as it came
    expect([0, 640, 66_304, 1_140_000, 5e8, 2.5e9, 3e12].map((bytes) => sizeText(bytes, 'en'))).toEqual(['0 kB', '0.6 kB', '66.3 kB', '1.1 MB', '500 MB', '2.5 GB', '3 TB'])
    expect(sizeText(1_140_000, 'de')).toBe('1,1 MB')
    expect(['1e5', '', 'NaN', '5.', '+5'].map((value) => amountText(value, 'en'))).toEqual(['1e5', '', 'NaN', '5.', '+5'])
  })
  test('is written as people write money, and an average has no row of digits', () => {
    const say = (cell: string, unit?: string) => cellText(cell, { kind: 'number', ...(unit && { unit }) }, words())
    expect(['92341.2', '5', '-0.5', '1234.565', '999.999', '0.0045', '0.00001', '-12.344', '0'].map((cell) => say(cell, 'EUR'))).toEqual(['92,341.20', '5.00', '-0.50', '1,234.57', '1,000.00', '0.0045', '0.00001', '-12.34', '0.00'])
    // yen have nothing behind the point, and pieces are no money
    expect([say('1200', 'JPY'), say('1200.6', 'JPY'), say('12', 'PCS'), say('3.6666666667', 'days'), say('2.99999'), say('0.1'), say('-7.50004')]).toEqual(['1,200', '1,201', '12', '3.6667', '3', '0.1', '-7.5'])
  })
  test('of a time says it as people do, and one that it does not know as it came', () => {
    const say = (cell: string, kind: string, language = 'en', isShort = false) => cellText(cell, { kind }, words(language), { isShort })
    expect([say('2027-01', 'month'), say('2027-01', 'month', 'de'), say('2027-Q3', 'quarter'), say('2027-W05', 'week'), say('2027', 'year'), say('2027-02-09', 'day'), say('2027-02-09', 'day', 'de'), say('2027-02-09', 'day', 'en', true)]).toEqual(['Jan 2027', 'Jan. 2027', 'Q3 2027', 'week 5 of 2027', '2027', 'Feb 9, 2027', '09.02.2027', 'Feb 9'])
    expect([say('3', 'month_of_year'), say('3', 'month_of_year', 'de', true), say('1', 'weekday'), say('7', 'weekday', 'de'), say('2', 'quarter_of_year'), say('31', 'day_of_month')]).toEqual(['March', 'Mär', 'Monday', 'Sonntag', 'Q2', '31'])
    expect([say('soon', 'month'), say('13', 'month_of_year'), say('2027-06-01T09:30:00Z', 'time'), say('2027-06-01 09:30', 'time'), say('2027-06-01T09:30:00', 'time'), say('2027-13-01 09:30', 'time'), say('x', 'a kind of tomorrow')]).toEqual(['soon', '13', 'Jun 1, 2027, 9:30 AM UTC', 'Jun 1, 2027, 9:30 AM', '2027-06-01T09:30:00', '2027-13-01 09:30', 'x'])
    // no text of a database turns the others around, whatever its column should have held
    expect(['text', 'number', 'flag', 'month', 'time', 'weekday'].map((kind) => say('a\u202eb', kind))).toEqual(Array(6).fill('a[turned]b'))
    expect([cellText(null, EUR, words()), cellText('true', column('flag'), words()), cellText('false', column('flag'), words())]).toEqual(['nothing', 'yes', 'no'])
  })
})

test('the file opens in a spreadsheet, and nothing in it runs there', () => {
  expect(csvOf(answer([column('text', 'Name'), EUR], [['Müller, "Söhne"', '-12.50'], ['=HYPERLINK("http://x")', null], ['a\nb', '3']]))).toBe('\uFEFFName,Turnover (EUR)\r\n"Müller, ""Söhne""",-12.50\r\n"\'=HYPERLINK(""http://x"")",\r\n"a\nb",3\r\n')
  // what runs is the same as in every other file of the product
  for (const text of ['=1+1', ' =1+1', '+cmd', '-2+3', '@SUM(A1)', '＝1', '\t=1', '\rx', '-12.5', '+3 %', '.5', '1e5', '-1e-5', '-', '+', '', 'a=b', "'=1", '−5', '\u00a0=1', '-1,234.50']) {
    const safe = spreadsheetText(text)
    expect(csvOf(answer([column('text', 'A')], [[text]]))).toBe(`\uFEFFA\r\n${/[",\r\n]/.test(safe) ? `"${safe}"` : safe}\r\n`)
  }
})

test('the file has the signs of the region: a semicolon and a decimal comma, or in Switzerland a semicolon and a point', () => {
  const table = answer([column('text', 'Name'), EUR, column('whole', 'Letters'), column('day', 'Day')], [['Müller; Söhne, Ulm', '-12.50', '3', '2026-12-28'], ['1.5', '1234567.891', null, null]])
  expect(csvOf(table, 'semicolon')).toBe('\uFEFFName;Turnover (EUR);Letters;Day\r\n"Müller; Söhne, Ulm";-12,50;3;2026-12-28\r\n1.5;1234567,891;;\r\n')
  expect(csvOf(table, 'semicolon_point')).toBe('\uFEFFName;Turnover (EUR);Letters;Day\r\n"Müller; Söhne, Ulm";-12.50;3;2026-12-28\r\n1.5;1234567.891;;\r\n')
  // no number stays as it came, and no formula runs there either
  expect(csvOf(answer([EUR, column('text', 'A')], [['1.5e3', '=1;2']]), 'semicolon')).toBe('\uFEFFTurnover (EUR);A\r\n1.5e3;"\'=1;2"\r\n')
})

test('an answer of the record is read as it is, and anything else is none', () => {
  expect(readAnswer({ columns: [{ title: 'a', kind: 'text', later: 1 }], rows: [['x'], [null]], more: true, facts: ['It is so.', 5] })).toEqual({ columns: [{ title: 'a', kind: 'text' }], rows: [['x'], [null]], more: true, facts: ['It is so.'] })
  for (const other of [null, 'text', [], { columns: [], rows: [] }, { columns: [{ title: 'a' }], rows: [] }, { columns: [{ title: 'a', kind: 'text' }], rows: [['x', 'y']] }, { columns: [{ title: 'a', kind: 'text' }], rows: [[5]] }, { columns: [{ title: 'a', kind: 'text' }] }]) expect(readAnswer(other)).toBeNull()
})

describe('the chart', () => {
  test('puts the same months of two years beside each other, the older one first', () => {
    const made = chart([column('month'), EUR], months(1, 24))!
    expect([made.form, made.labels.map(({ short }) => short).join(' '), made.lines.map(({ name, role }) => [name, role])]).toEqual(['columns', 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec', [['2025', 'before'], ['2026', 'now']]])
    expect([made.lines[0]!.values[0], made.lines[1]!.values[11], made.lines[1]!.cells[11]]).toEqual([1.5, 24.5, '24.50'])
    // the year that runs has no months of tomorrow, and they are no zeros
    expect(chart([column('month'), EUR], months(1, 17))!.lines[1]!.values).toEqual([13.5, 14.5, 15.5, 16.5, 17.5, null, null, null, null, null, null, null])
    // a year and a month in two columns are the same
    const two = chart([column('month_of_year'), column('year'), EUR], [['2', '2026', '5'], ['1', '2027', '6'], ['1', '2026', '7'], ['2', '2027', '8']])!
    expect([two.labels.map(({ whole }) => whole), two.lines.map(({ name, values }) => [name, values])]).toEqual([['January', 'February'], [['2026', [7, 5]], ['2027', [6, 8]]]])
    // the same month of two years
    expect(chart([column('month'), EUR], [['2026-01', '1'], ['2027-01', '2']])!.lines.map(({ name }) => name)).toEqual(['2026', '2027'])
  })
  test('goes through the time when the years do not lie over each other', () => {
    const made = chart([column('month'), EUR], months(6, 13))!
    expect([made.form, made.labels.length, made.labels[0]!.whole, made.lines.map(({ name, role }) => [name, role])]).toEqual(['columns', 13, 'Jun 2025', [[null, 'one']]])
    expect(chart([column('month'), EUR], months(1, 60))!.form).toBe('line')
    expect(chart([column('quarter'), EUR], [['2026-Q1', '1'], ['2026-Q2', '2']])!.labels.map(({ short }) => short)).toEqual(['Q1 2026', 'Q2 2026'])
  })
  test('shows a time without a line as a gap', () => {
    const made = chart([column('month'), EUR], [['2027-04', '3'], ['2027-01', '1']])!
    expect([made.labels.map(({ whole }) => whole), made.lines[0]!.values]).toEqual([['Jan 2027', 'Feb 2027', 'Mar 2027', 'Apr 2027'], [1, null, null, 3]])
    const days = chart([column('day'), EUR], [['2027-02-27', '1'], ['2027-03-02', '2']])!
    expect(days.labels.map(({ short }) => short)).toEqual(['Feb 27', 'Feb 28', 'Mar 1', 'Mar 2'])
    // the last week of 2026 is the 53rd, and the next one the first of 2027
    expect(chart([column('week'), EUR], [['2026-W52', '1'], ['2027-W02', '2']])!.labels.map(({ whole }) => whole)).toEqual(['week 52 of 2026', 'week 53 of 2026', 'week 1 of 2027', 'week 2 of 2027'])
    expect(chart([column('year'), EUR], [['2024', '1'], ['2026', '2']])!.labels.map(({ whole }) => whole)).toEqual(['2024', '2025', '2026'])
    // of ten years by day nobody sees anything
    expect(chart([column('day'), EUR], [['2017-01-01', '1'], ['2027-01-01', '2']])).toBeNull()
  })
  test('has a line for each group over time, and none for more than can be told apart', () => {
    const rows = (groups: number) => Array.from({ length: groups }, (_, group) => ['2027-01', '2027-02', '2027-03'].map((month, at) => [month, `R${group}`, String(group * 10 + at)])).flat()
    const made = chart([column('month'), column('text', 'Region'), EUR], rows(3))!
    expect([made.form, made.lines.map(({ name, role, values }) => [name, role, values])]).toEqual(['line', [['R0', 'other', [0, 1, 2]], ['R1', 'other', [10, 11, 12]], ['R2', 'other', [20, 21, 22]]]])
    expect(chart([column('month'), column('text', 'Region'), EUR], rows(7))).toBeNull()
  })
  test('has bars for names, in the order of the answer, and says how many are not in it', () => {
    const made = chart([column('text', 'Customer'), EUR], Array.from({ length: 45 }, (_, at) => [at === 1 ? null : `C${at}`, String(100 - at)]))!
    expect([made.form, made.labels.length, made.labels[1]!.whole, made.lines[0]!.values[0], made.leftOut]).toEqual(['bars', 20, 'nothing', 100, 25])
    expect(chart([column('weekday'), EUR], [['7', '1'], ['1', '2']])!.labels.map(({ short }) => short)).toEqual(['Mon', 'Sun'])
  })
  test('takes two amounts of one kind together, and otherwise the first one', () => {
    const before = { ...EUR, title: 'Before' }
    const rows = [['1', '10', '20'], ['2', '30', '40']]
    expect(chart([column('month_of_year'), EUR, before], rows)!.lines.map(({ name }) => name)).toEqual(['Turnover', 'Before'])
    // two different things have no common axis
    const orders = { title: 'Orders', kind: 'whole', how: 'count' }
    expect(chart([column('month_of_year'), EUR, orders], rows)!.lines).toEqual([{ name: null, role: 'one', values: [10, 30], cells: ['10', '30'] }])
  })
  test('is not there where it would say nothing, or something wrong', () => {
    const [by, one] = [column('text', 'Region'), [['DE', '1'], ['AT', '2']]]
    expect(chart([by, EUR], one)).not.toBeNull()
    // a single line, nothing but numbers, only a part of the lines, no value at all
    expect([chart([by, EUR], [['DE', '1']]), chart([EUR], [['1'], ['2']]), chart([by, EUR], one, { more: true }), chart([by, EUR], [['DE', null], ['AT', null]])]).toEqual([null, null, null, null])
    // amounts in several currencies, which have neither a unit nor a function that made them
    expect(chart([by, { title: 'Turnover', kind: 'number' }], one)).toBeNull()
    // the same name twice: whoever reads it takes one of them
    expect(chart([by, EUR], [['DE', '1'], ['DE', '2']])).toBeNull()
    expect([chart([by, column('text', 'State'), EUR], [['DE', 'a', '1'], ['AT', 'b', '2']]), chart([column('month'), EUR], [['2027-01', '1'], [null, '2']]), chart([column('month'), EUR], [['2027-01', '1'], ['soon', '2']])]).toEqual([null, null, null])
  })
})
