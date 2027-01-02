/**
 * DRD-3: Excel files to Markdown (`xlsx.ts`), on workbooks `excel-file.ts` makes: blank cells, headings, several
 * tables on a sheet, merged headings, empty and hidden sheets, notes, values as Excel shows them, the limits, and other
 * ways to write the same file.
 * `ingest-worker.test.ts` and `extract-service.test.ts` convert the fixtures in the child process and the service.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { convertXlsx } from '../xlsx.ts'
import { shownNumber } from '@nexgile/sheet-cells'
import { arrayFormula, error, EXCEL_FIXTURES, excelFile, formatted, formula, inline, shared, type ExcelParts, type SheetParts, type Value } from '../testing/excel-file.ts'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const NO_LIMIT = { maxChars: 2_000_000 }
/** The text of a workbook with one sheet, without the sheet's name. */
const textOf = (rows: Value[][], more: Partial<SheetParts> & Pick<ExcelParts, 'files'> = {}) => {
  const { files, ...sheet } = more
  return convertXlsx(excelFile({ sheets: [{ name: 'S', rows, ...sheet }], ...(files ? { files } : {}) }), NO_LIMIT).markdown.replace(/^## S\n\n/, '')
}
/** A Markdown table, written with one space around each cell. */
const table = (...rows: string[]) => [rows[0]!, `|${' --- |'.repeat(rows[0]!.split(/(?<!\\)\|/).length - 2)}`, ...rows.slice(1)].join('\n')

test('the fixtures are what excel-file.ts writes', () => {
  for (const [name, make] of Object.entries(EXCEL_FIXTURES)) expect([name, Buffer.from(make()).equals(readFileSync(join(import.meta.dir, 'fixtures', name)))]).toEqual([name, true])
})

describe('each value under its heading', () => {
  test('a blank cell stays blank, in the first row of data, in the last column and in a heading', () => {
    expect(textOf([['Country', 'Limit', 'Days', 'Rate'], ['France', null, 14, 0.1], ['Germany', 500, 30], ['Spain', 700, null, 0.2]])).toBe(
      table('| Row | Country | Limit | Days | Rate |', '| 2 | France |  | 14 | 0.1 |', '| 3 | Germany | 500 | 30 |  |', '| 4 | Spain | 700 |  | 0.2 |'),
    )
    expect(textOf([[null, 'Name', null, 'Owner'], ['1', 'a', null, 'b'], [null, 'c', 'late', null]])).toBe(
      table('| Row | (column A) | Name | (column C) | Owner |', '| 2 | 1 | a |  | b |', '| 3 |  | c | late |  |'),
    )
  })

  test('columns without any value are left out, far ones too; the row numbers are the sheet\'s', () => {
    const file = { 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1048575"><c r="A1048575" t="str"><v>Name</v></c><c r="XFD1048575" t="str"><v>Last</v></c></row><row r="1048576"><c r="B1048576"><v>1</v></c><c r="XFD1048576"><v>2</v></c></row></sheetData></worksheet>' }
    expect(textOf([], { files: file })).toBe(table('| Row | Name | (column B) | Last |', '| 1048576 |  | 1 | 2 |'))
  })

  test('lines above the heading are text, and no Markdown of their own; a sheet with one column has its letter as heading', () => {
    expect(textOf([['# Prices of 2026'], ['- without tax'], ['Plan', 'Price'], ['Team', 19]])).toBe(`\\# Prices of 2026\n\n\\- without tax\n\n${table('| Row | Plan | Price |', '| 4 | Team | 19 |')}`)
    expect(textOf([[null, 'one'], [null, 'two']])).toBe(table('| Row | B |', '| 1 | one |', '| 2 | two |'))
    expect(textOf([['A note alone']])).toBe('A note alone')
  })

  test('a pipe, line breaks, spaces and characters Excel writes as codes', () => {
    expect(textOf([['a | b', 'c'], ['first\nsecond\r\n\n third', '  two   spaces '], [' ', 'x_x000D_\ny']])).toBe(table('| Row | a \\| b | c |', '| 2 | first / second / third | two spaces |', '| 3 |  | x / y |'))
  })

  test('truth values, errors, and formulas with and without a stored result', () => {
    expect(textOf([['A', 'B', 'C', 'D', 'E'], [true, false, error('#N/A'), formula('SUM(A1:A2)', 7), formula('A1&"x"')]])).toStartWith(table('| Row | A | B | C | D | E |', '| 2 | TRUE | FALSE | #N/A | 7 | (not calculated) |'))
    expect(textOf([['Sum', 'Of'], [{ attributes: 't="str"', inside: '<f>A1</f><v>two &amp; three</v>' }, 0]])).toContain('| 2 | two & three | 0 |')
  })

  test('right-to-left text', () => {
    expect(textOf([['البلد', 'الحد'], ['فرنسا', 14]])).toBe(table('| Row | البلد | الحد |', '| 2 | فرنسا | 14 |'))
  })
})

describe('several tables on a sheet', () => {
  test('cells after an empty row are a table of their own', () => {
    expect(textOf([['Plan', 'Seats'], ['Team', 50], [], ['Port', 'Opens', 'Note'], ['Oslo', '08:00', 'Closed']])).toBe(
      `${table('| Row | Plan | Seats |', '| 2 | Team | 50 |')}\n\n${table('| Row | Port | Opens | Note |', '| 5 | Oslo | 08:00 | Closed |')}`,
    )
  })

  test('rows after an empty one that go on with the table have its headings; years, other columns and other kinds of values begin a new one', () => {
    const head = ['Country', 'Limit', 'Days']
    expect(textOf([head, ['France', 100, 14], [], ['Spain', 700, 10], [], ['Total', 800]])).toBe(
      [table('| Row | Country | Limit | Days |', '| 2 | France | 100 | 14 |'), table('| Row | Country | Limit | Days |', '| 4 | Spain | 700 | 10 |'), table('| Row | Country | Limit | Days |', '| 6 | Total | 800 |  |')].join('\n\n'),
    )
    expect(textOf([head, ['France', 100, 14], [], ['Growth', 2025, 2026], ['France', 1, 2]])).toContain('| Row | Growth | 2025 | 2026 |')
    expect(textOf([head, ['France', 100, 14], [], ['Port', 5, 'Note'], ['Oslo', 6, 'x']])).toContain('| Row | Port | 5 | Note |')
    expect(textOf([head, ['France', 100, 14], [], ['Port', 5, 7, 9], ['Oslo', 6, 8, 1]])).toContain('| Row | Port | 5 | 7 | 9 |')
  })
})

describe('an empty row between two groups of rows', () => {
  const head = ['No.', 'Requirement', 'Kind']
  const demand = (n: number, kind = 'must') => [`REQ-00${n}`, `The system must do ${n}.`, kind]
  /** The first cell of each heading row and row, and the lines between the tables. */
  const readOf = (rows: Value[][], more: Partial<SheetParts> = {}) =>
    textOf(rows, more)
      .split('\n')
      .filter((line) => line !== '' && !/^\|(?: --- \|)+$/.test(line))
      .map((line) => (line.startsWith('|') ? line.split(' | ').slice(0, 2).join(' ').slice(2) : line))

  test('the row behind it is no heading: its number, its sentence or its word is as those above', () => {
    expect(readOf([head, demand(1), demand(2), [], demand(3), demand(4), [], [], demand(5)])).toEqual(['Row No.', '2 REQ-001', '3 REQ-002', 'Row No.', '5 REQ-003', '6 REQ-004', 'Row No.', '9 REQ-005'])
    expect(readOf([head, ['1.1.1', 'Sign in', 'must'], [], ['2.1.1', 'Sign out', 'must']])).toEqual(['Row No.', '2 1.1.1', 'Row No.', '4 2.1.1'])
    expect(readOf([['Requirement', 'Kind'], ['The door must be blue.', 'must'], [], ['The roof must be green.', 'agreed']])).toEqual(['Row Requirement', '2 The door must be blue.', 'Row Requirement', '4 The roof must be green.'])
    expect(readOf([['Name', 'Kind'], ['Sign in', 'must'], ['Print', 'must'], [], ['Sign out', 'must'], ['Copy', 'should'], ['Paste', 'must']])).toEqual(['Row Name', '2 Sign in', '3 Print', 'Row Name', '5 Sign out', '6 Copy', '7 Paste'])
  })

  test('the name of the group stays a line above its rows', () => {
    expect(readOf([head, demand(1), demand(2), [], ['Part two'], demand(3), [], ['Part three'], [], demand(4)])).toEqual(['Row No.', '2 REQ-001', '3 REQ-002', 'Part two', 'Row No.', '6 REQ-003', 'Part three', 'Row No.', '10 REQ-004'])
  })

  test('a count goes on, and a column that nobody filled before has no heading', () => {
    expect(readOf([head, [1, 'Sign in', 'must'], [], ['Part two'], [2, 'Sign out', 'must']])).toEqual(['Row No.', '2 1', 'Part two', 'Row No.', '5 2'])
    expect(textOf([['No.', 'Requirement'], ['A.1', 'Sign in'], [], ['B.1', 'Sign out', 'agreed']])).toContain(table('| Row | No. | Requirement | (column C) |', '| 4 | B.1 | Sign out | agreed |'))
    expect(textOf([['A.1', 'Sign in'], [], ['B.1', 'Sign out', 'agreed']])).toContain(table('| Row | A | B | C |', '| 3 | B.1 | Sign out | agreed |'))
  })

  test('a day in the first column goes on with the days above', () => {
    const { markdown } = convertXlsx(excelFile({ sheets: [{ name: 'S', rows: [['Day', 'What'], [formatted(46204, 14), 'Kick-off'], [], [formatted(46235, 14), 'Test']] }] }), NO_LIMIT)
    expect(markdown.match(/\| Row \| Day \| What \|/g)).toHaveLength(2)
  })

  test('a table with headings of its own keeps them', () => {
    expect(readOf([head, demand(1), [], head, demand(2)])).toEqual(['Row No.', '2 REQ-001', 'Row No.', '5 REQ-002'])
    expect(readOf([['Person', 'Role'], ['Ann', 'Owner'], ['Ben', 'Owner'], [], ['System', 'Owner'], ['Shop', 'Ann'], ['Stock', 'Ben']])).toContain('Row System')
    expect(readOf([['Task', 'Phase'], ['Sign in', 'Phase 1'], [], ['Team', 'Phase 2'], ['A', 'May'], ['B', 'June']])).toContain('Row Team')
    expect(readOf([['Name', 'Text'], ['Ann', 'Is it to be there at night?'], [], ['Limit', 'What was agreed at the meeting'], [19, 'Rome keeps the list for a year.'], [20, 'Oslo keeps the list for a year.']])).toContain('Row Limit')
    expect(readOf([['Quarter', 'Sales'], ['Q1 2025', 5], [], ['Q1 2026', 'Q2 2026'], [6, 7]])).toContain('Row Q1 2026')
  })

  test('a row that looks as the rows above, under headings that look different, goes on with them', () => {
    const styled = (style: number) => (text: string) => ({ attributes: `s="${style}" t="str"`, inside: `<v>${text}</v>` })
    const [bold, body] = [styled(2), styled(1)]
    const cities = [[bold('Country'), bold('City')], [body('France'), body('Paris')], []]
    expect(readOf([...cities, [body('Spain'), body('Madrid')]])).toEqual(['Row Country', '2 France', 'Row Country', '4 Spain'])
    expect(readOf([...cities, [bold('Port'), bold('Sea')], [body('Oslo'), body('North')]])).toEqual(['Row Country', '2 France', 'Row Port', '5 Oslo'])
  })

  test('rows that only cells from above reach into are not empty', () => {
    expect(readOf([head, demand(1), [], demand(2)], { merged: ['A2:A3', 'B2:B3', 'C2:C3'] })).toEqual(['Row No.', '2 REQ-001', '4 REQ-002'])
    expect(readOf([head, [], demand(1), demand(2)], { merged: ['A1:A2', 'B1:B2', 'C1:C2'] })).toEqual(['Row No.', '3 REQ-001', '4 REQ-002'])
  })
})

describe('a table without headings', () => {
  test('has the letters of its columns, so that its first row is a row', () => {
    expect(textOf([['REQ-001', 'Sign in'], ['REQ-002', 'Sign out']])).toBe(table('| Row | A | B |', '| 1 | REQ-001 | Sign in |', '| 2 | REQ-002 | Sign out |'))
    expect(textOf([['Demands'], [1, 'The door must be blue'], [null, 'and new'], [2, 'The roof must be green']])).toBe(`Demands\n\n${table('| Row | A | B |', '| 2 | 1 | The door must be blue |', '| 3 |  | and new |', '| 4 | 2 | The roof must be green |')}`)
  })

  test('numbers over numbers, years and names are headings', () => {
    expect(textOf([[1, 2, 3], [2, 4, 6]])).toContain('| Row | 1 | 2 | 3 |')
    expect(textOf([[2025, 'Sales of the year'], [2026, 'Sales of the year']])).toContain('| Row | 2025 |')
    expect(textOf([['Q2', 'Goal'], ['Q1', 'Open']])).toContain('| Row | Q2 | Goal |')
  })
})

describe('a title with several cells above a table', () => {
  const ROWS: Value[][] = [['A1', 'Northtown', 94.2, 27, 173.3], ['A2', 'Southtown', 198.1, 51, 418.3], ['A3', 'Westtown', 241, 66, 393.3]]
  const BODY = ['| 4 | A1 | Northtown | 94.2 | 27 | 173.3 |', '| 5 | A2 | Southtown | 198.1 | 51 | 418.3 |', '| 6 | A3 | Westtown | 241 | 66 | 393.3 |']

  test('is text, with everything that stands in it, and the row over the values has the headings', () => {
    expect(textOf([['Use of electricity', null, null, 'Corrected 5 April'], ['Back to contents', 'See notes'], ['Code', 'Area', 'Sales', 'Meters', 'Trade'], ...ROWS])).toBe(
      `Use of electricity | Corrected 5 April\n\nBack to contents | See notes\n\n${table('| Row | Code | Area | Sales | Meters | Trade |', ...BODY)}`,
    )
  })

  test('the row that groups the headings stays with them: merged over its columns, or over the first of them alone', () => {
    const rows = [['Use of electricity', null, null, 'Corrected 5 April'], [null, null, 'Homes', null, 'Trade'], ['Code', 'Area', 'Sales', 'Meters', 'Sales'], ...ROWS]
    expect(textOf(rows, { merged: ['C2:D2'] })).toBe(`Use of electricity | Corrected 5 April\n\n${table('| Row | Code | Area | Homes / Sales | Homes / Meters | Trade / Sales |', ...BODY)}`)
    expect(textOf(rows)).toBe(`Use of electricity | Corrected 5 April\n\n${table('| Row | Code | Area | Homes / Sales | Meters | Trade / Sales |', ...BODY)}`)
  })

  test('a group alone in its row, over some of the headings, and a title alone in its row, over all of them', () => {
    const [head, ...rows] = [['Year', 'All', 'Women', 'Men'], [2025, 10, 6, 4], [2026, 12, 7, 5]] as Value[][]
    expect(textOf([[null, null, 'By gender'], head!, ...rows], { merged: ['C1:D1'] })).toBe(table('| Row | Year | All | By gender / Women | By gender / Men |', '| 3 | 2025 | 10 | 6 | 4 |', '| 4 | 2026 | 12 | 7 | 5 |'))
    expect(textOf([['People who care'], head!, ...rows], { merged: ['A1:D1'] })).toStartWith('People who care\n\n| Row | Year | All | Women | Men |')
    // nobody says what a word beside a title stands over
    expect(textOf([[null, null, 'thousands'], head!, ...rows])).toStartWith('thousands\n\n| Row | Year | All | Women | Men |')
  })

  test('a table with few headings and rows that are fuller keeps them', () => {
    expect(textOf([['Name', 'Role'], ['Ann', 'clerk'], ['Ben', 'cook', 'since May', 'in Oslo', 'half days'], ['Cleo', 'cook']])).toStartWith('| Row | Name | Role | (column C) | (column D) | (column E) |')
    expect(textOf([['Name', 'Days'], ['Ann', 5], ['Ben', 6, 7, 8, 9], ['Cleo', 4]])).toStartWith('| Row | Name | Days | (column C) | (column D) | (column E) |')
  })

  test('a row alone with an amount in it names nothing, also when the one below it has other cells', () => {
    expect(textOf([['Relief', 'Paid', 'Due'], ['Rural', 'none', 'none'], [], ['37. Amount due', null, -143_745, 39]])).toEndWith(`\n\n${table('| Row | A | C | D |', '| 4 | 37. Amount due | -143745 | 39 |')}`)
    expect(textOf([['Total', 5]])).toBe(table('| Row | A | B |', '| 1 | Total | 5 |'))
    // words alone may be the headings of what somebody still writes below them
    expect(textOf([['Name', 'Days']])).toBe(table('| Row | Name | Days |'))
  })
})

describe('merged cells', () => {
  test('a heading over several columns stands over each, with the headings below it', () => {
    const rows = [['Country', '2025', null, '2026', null], [null, 'Q1', 'Q2', 'Q1', 'Q2'], ['France', 1, 2, 3, 4]]
    expect(textOf(rows, { merged: ['A1:A2', 'B1:C1', 'D1:E1'] })).toBe(table('| Row | Country | 2025 / Q1 | 2025 / Q2 | 2026 / Q1 | 2026 / Q2 |', '| 3 | France | 1 | 2 | 3 | 4 |'))
    // a year as a number is a heading too
    expect(textOf([['Country', 'Revenue', null], [null, 2025, 2026], ['France', 1, 2]], { merged: ['B1:C1'] })).toBe(table('| Row | Country | Revenue / 2025 | Revenue / 2026 |', '| 3 | France | 1 | 2 |'))
  })

  test('a row of values under a merged heading is no heading', () => {
    expect(textOf([['Name', 'Address', null], ['Ann', 'Main Street 1', 'Oslo']], { merged: ['B1:C1'] })).toBe(table('| Row | Name | Address | Address |', '| 2 | Ann | Main Street 1 | Oslo |'))
    expect(textOf([['Name', 'Sizes', null], [null, 10, 20]], { merged: ['B1:C1'] })).toBe(table('| Row | Name | Sizes | Sizes |', '| 2 |  | 10 | 20 |'))
  })

  test('elsewhere the value stands in the first cell only', () => {
    expect(textOf([['Region', 'Country'], ['North', 'Norway'], [null, 'Sweden']], { merged: ['A2:A3'] })).toBe(table('| Row | Region | Country |', '| 2 | North | Norway |', '| 3 |  | Sweden |'))
    expect(textOf([['Prices of 2026', null], ['Plan', 'Price'], ['Team', 19]], { merged: ['A1:B1'] })).toBe(`Prices of 2026\n\n${table('| Row | Plan | Price |', '| 3 | Team | 19 |')}`)
  })
})

describe('sheets', () => {
  test('an empty sheet is named and fails nothing; one with a style and no value is empty too; a name may hold a pipe', () => {
    const { markdown, notes } = convertXlsx(excelFile({ sheets: [{ name: 'Draft | old', rows: [] }, { name: 'Styled', rows: [[{ attributes: 's="0"', inside: '' }, ' ']] }, { name: 'Fees', rows: [['Port', 'Fee'], ['Oslo', 1]] }] }), NO_LIMIT)
    expect(markdown).toBe(`## Draft | old\n\nThis sheet is empty.\n\n## Styled\n\nThis sheet is empty.\n\n## Fees\n\n${table('| Row | Port | Fee |', '| 2 | Oslo | 1 |')}`)
    expect(notes).toEqual([])
  })

  test('a sheet that holds only a chart is left out', () => {
    const file = excelFile({ sheets: [{ name: 'Fees', rows: [['Port', 'Fee']] }, { name: 'Chart', rows: [] }] })
    const parts = unzipSync(file)
    parts['xl/_rels/workbook.xml.rels'] = strToU8(strFromU8(parts['xl/_rels/workbook.xml.rels']!).replace('/worksheet" Target="worksheets/sheet2.xml"', '/chartsheet" Target="chartsheets/sheet1.xml"'))
    expect(convertXlsx(zipSync(parts), NO_LIMIT).markdown).not.toContain('Chart')
  })
})

describe('what Excel hides', () => {
  const rows = [['Port', 'Fee'], ['Oslo', 1]]

  test('hidden and very hidden sheets come last, say so, and are named in the report; an empty one too', () => {
    const { markdown, notes } = convertXlsx(excelFile({ sheets: [{ name: 'Old', state: 'hidden', rows }, { name: 'Now', rows }, { name: 'None', state: 'veryHidden', rows: [] }] }), NO_LIMIT)
    const hidden = 'This sheet is hidden in Excel and may be out of date.'
    const text = table('| Row | Port | Fee |', '| 2 | Oslo | 1 |')
    expect(markdown).toBe(`## Now\n\n${text}\n\n## Hidden sheet: Old\n\n${hidden}\n\n${text}\n\n## Hidden sheet: None\n\n${hidden}\n\nThis sheet is empty.`)
    expect(notes).toEqual([{ code: 'hidden_sheets', count: 2, places: ['Old', 'None'] }])
  })

  test('a hidden sheet is the first to be left out of a workbook that is too large', () => {
    const { notes } = convertXlsx(excelFile({ sheets: [{ name: 'Old', state: 'hidden', rows }, { name: 'Now', rows }] }), { ...NO_LIMIT, maxCells: 4 })
    expect(notes).toEqual([{ code: 'cells_left_out', count: 1, places: ['Sheet "Old" from row 1 (4 cells)'] }, { code: 'hidden_sheets', count: 1, places: ['Old'] }])
  })

  test('hidden rows and columns stay, marked, and are named by their place; empty ones are not', () => {
    const many = [['Title', null, null, null], ['Port', 'Fee', 'Old fee', 'Note'], ...Array.from({ length: 6 }, (_, i) => [`p${i}`, i, i, 'n']), []]
    const { markdown, notes } = convertXlsx(excelFile({ sheets: [{ name: 'S', rows: many, hiddenRows: [1, 4, 5, 6, 8, 9], hiddenColumns: [[3, 4], [9, 20]] }] }), NO_LIMIT)
    expect(markdown).toContain('Title (hidden)\n\n| Row | Port | Fee | Old fee (hidden) | Note (hidden) |')
    expect(markdown).toContain('| 3 | p0 | 0 | 0 | n |\n| 4 (hidden) | p1 | 1 | 1 | n |')
    expect(notes).toEqual([{ code: 'hidden_cells', count: 1, places: ['Sheet "S": rows 1, 4-6, 8; columns C-D'] }])
    expect(textOf(rows, { hiddenRows: [1] })).toBe(table('| Row (the headings are hidden) | Port | Fee |', '| 2 | Oslo | 1 |'))
  })
})

describe('notes and comments on cells', () => {
  const rows = [['Port', 'Fee'], ['Oslo', 1], [], ['Plan', 'Seats', null], ['Team', 'many']]

  test("each follows the table of its cell, by the cell's address and heading, with replies and without names", () => {
    const { markdown, notes } = convertXlsx(
      excelFile({
        sheets: [
          {
            name: 'S',
            rows,
            notes: { B2: 'first line\nsecond line', A4: 'about the heading', D9: 'far away' },
            threads: [
              { id: '1', ref: 'B5', text: 'How many, @Ben Sample?', mentions: [[10, 11]] },
              { id: '2', ref: 'B5', text: 'Fifty', answers: '1' },
              { id: '3', ref: 'B5', text: 'Done', answers: '1' },
              { id: '4', ref: 'A5', text: 'Settled', resolved: true },
            ],
          },
        ],
      }),
      NO_LIMIT,
    )
    expect(markdown).toBe(
      [
        '## S',
        table('| Row | Port | Fee |', '| 2 | Oslo | 1 |'),
        'Note on B2 (Fee): first line / second line',
        table('| Row | Plan | Seats |', '| 5 | Team | many |'),
        'Note on B5 (Seats): How many, @someone? [Reply: Fifty] [Reply: Done]',
        'Note on A5 (Plan): Settled (resolved)',
        'Note on A4: about the heading',
        'Note on D9: far away',
      ].join('\n\n'),
    )
    expect(notes).toEqual([{ code: 'comments', count: 5, places: [] }])
  })

  test('a note on a sheet without any value is not lost', () => {
    expect(textOf([], { notes: { A1: 'Fill this in' } })).toBe('This sheet is empty.\n\nNote on A1: Fill this in')
  })
})

describe('values as Excel shows them', () => {
  /** The text of a number under a format: a code, or Excel's number of one. */
  const shown = (value: number, format: string | number) => shownNumber(value, typeof format === 'number' ? { id: format, code: undefined } : { id: 164, code: format }).text

  test('dates and times, however the format writes them', () => {
    for (const format of [14, 15, 30, 'dd/mm/yyyy;@', '[$-409]mmmm\\ d\\,\\ yyyy;@', 'yyyy"年"m"月"d"日"', 'dddd']) expect([format, shown(46204, format)]).toEqual([format, '2026-07-01'])
    expect([shown(46204.604166666664, 22), shown(46204.604166666664, 'd.m.yy hh:mm:ss')]).toEqual(['2026-07-01 14:30', '2026-07-01 14:30:00'])
    expect([shown(46204, 17), shown(46204, 'yyyy')]).toEqual(['2026-07', '2026'])
    expect([shown(0.604166666666667, 20), shown(0.604166666666667, 'h:mm AM/PM'), shown(0.00072, 45)]).toEqual(['14:30', '14:30', '00:01:02'])
    // longer than a day
    expect([shown(1.5208333333, '[h]:mm'), shown(1.5208333333, 46), shown(0.0625, '[mm]:ss')]).toEqual(['36:30', '36:30:00', '90:00'])
    // the 29 February 1900 that Excel counts, and numbers that are no day
    expect([1, 59, 60, 61, 2_958_465, 0, -1, 2_958_466].map((n) => shown(n, 14))).toEqual(['1900-01-01', '1900-02-28', '1900-02-29', '1900-03-01', '9999-12-31', '0', '-1', '2958466'])
  })

  test('both date systems, and a date that is stored as text', () => {
    const file = (since1904: boolean) => convertXlsx(excelFile({ formats: [14], since1904, sheets: [{ name: 'S', rows: [['A', 'B'], [formatted(44742, 0), { attributes: 't="d"', inside: '<v>2026-07-01T00:00:00</v>' }], ['x', { attributes: 't="d"', inside: '<v>2026-07-01T14:30:00</v>' }]] }] }), NO_LIMIT).markdown
    expect(file(true)).toContain('| 2 | 2026-07-01 | 2026-07-01 |')
    expect(file(false)).toContain('| 2 | 2022-06-30 | 2026-07-01 |')
    expect(file(false)).toContain('| 3 | x | 2026-07-01 14:30:00 |')
  })

  test('percentages, currencies, decimals and thousands', () => {
    expect([shown(0.05, 9), shown(0.1234, 10), shown(0.999999, '0%')]).toEqual(['5%', '12.34%', '100%'])
    expect([shown(1234.5, '"€"#,##0.00'), shown(1234.5, '[$€-407]\\ #,##0.00'), shown(1234.5, '#,##0.00\\ [$€-407]'), shown(1234.5, 44)]).toEqual(['€1,234.50', '€ 1,234.50', '1,234.50 €', '$1,234.50'])
    expect([shown(0.5, '#.##'), shown(5, '#.##'), shown(1234567.891, '#,##0.0##'), shown(2.005, '0.00')]).toEqual(['0.5', '5', '1,234,567.891', '2.01'])
    expect([shown(1234567, '#,##0,'), shown(1234567, '0.0,,"M"'), shown(42, '0 "days"'), shown(12, 'General" pcs"')]).toEqual(['1,235', '1.2M', '42 days', '12 pcs'])
  })

  test('a negative number always has its sign, also where Excel shows brackets or a colour', () => {
    expect([shown(-1234.5, '#,##0.00_);[Red]\\(#,##0.00\\)'), shown(-5, '0.00;[Red]0.00'), shown(-5, '$#,##0;-$#,##0'), shown(-1234.5, 44), shown(-5, 0)]).toEqual(['-1,234.50', '-5.00', '-$5', '-$1,234.50', '-5'])
    expect([shown(-680, '00-000'), shown(-0.001, '0.00')]).toEqual(['-00-680', '0.00'])
  })

  test('sections for zero and by a condition; a value whose format hides it is there, marked', () => {
    const accounting = '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-'
    expect([shown(0, accounting), shown(5, accounting), shown(1, '"yes";"no";"none"'), shown(0, '"yes";"no";"none"')]).toEqual(['-', '5.00', 'yes', 'none'])
    expect([shown(1500, '[>=1000]#,##0.0,"K";0'), shown(500, '[>=1000]#,##0.0,"K";0')]).toEqual(['1.5K', '500'])
    expect(shown(5, ';;;')).toBe('5 (hidden)')
  })

  test('long numbers have no exponent and keep their digits; leading zeros stay', () => {
    expect([shown(1_200_000_000_000, 0), shown(1_200_000_000_000, 11), shown(1.2e25, 0), shown(0.0000001, 0), shown(0.1 + 0.2, 0), shown(0.25, 12)]).toEqual(['1200000000000', '1200000000000', '12000000000000000000000000', '0.0000001', '0.3', '0.25'])
    expect([shown(7, '000'), shown(5_551_234_567, '(000) 000-0000'), shown(3, '@')]).toEqual(['007', '(555) 123-4567', '3'])
    expect(textOf([['Code', 'Number'], ['007', 1_200_000_000_000]])).toContain('| 007 | 1200000000000 |')
  })

  test('a row of dates after an empty row is a new table, not more rows of the one above', () => {
    const { markdown } = convertXlsx(excelFile({ formats: [17], sheets: [{ name: 'S', rows: [['Country', 'Limit', 'Days'], ['France', 1, 2], [], ['Growth', formatted(46204, 0), formatted(46235, 0)], ['France', 3, 4]] }] }), NO_LIMIT)
    expect(markdown).toContain('| Row | Growth | 2026-07 | 2026-08 |')
  })
})

describe('formulas (DRD-6)', () => {
  /** What follows the tables of the first sheet. */
  const rulesOf = (parts: ExcelParts) => {
    const text = convertXlsx(excelFile(parts), NO_LIMIT).markdown
    return text.slice(text.search(/^##[^\n]*(Formulas on|What can be|Named ranges)/m)).split('\n\n## ')[0]!
  }
  const linesOf = (rows: Value[][], more: Partial<ExcelParts & SheetParts> = {}) =>
    rulesOf({ sheets: [{ name: 'S', rows, ...more }], ...more }).split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
  const head = ['Order', 'Order value', 'Fee']
  const orders = (fee: (row: number) => Value) => [head, ...Array.from({ length: 40 }, (_, i): Value[] => [`A-${i}`, i * 100, fee(i + 2)])]

  test('40 equal formulas are one line, with the headings of what they work with, however the file stores them', () => {
    const line = 'C2:C41 (Fee) = `IF(B2>1000,B2*0.02,15)`, with B (Order value)'
    expect(linesOf(orders((row) => formula(`IF(B${row}>1000,B${row}*0.02,15)`, 15)))).toEqual([line])
    expect(linesOf(orders((row) => shared(0, 15, ...(row === 2 ? ['IF(B2>1000,B2*0.02,15)', 'C2:C41'] : []))))).toEqual([line])
    // half typed, half shared
    expect(linesOf(orders((row) => (row < 20 ? formula(`IF(B${row}>1000,B${row}*0.02,15)`, 15) : shared(3, 15, ...(row === 20 ? ['IF(B20>1000,B20*0.02,15)', 'C20:C41'] : [])))))).toEqual([line])
  })

  test('the same formula in several places, beside each other, and one that stands apart', () => {
    const gross = (row: number) => formula(`C${row}*1.19`, 1)
    const rows = [['Plan', 'Net'], ['Team', 10, 11, gross(2)], ['All', 10, 11, gross(3)], [], ['Port', 'Net'], ['Oslo', 5, 6, gross(6)], ['Total', formula('SUM(B2:B6)', 1), formula('SUM(C2:C6)', 1), formula('SUM($B2:$B6)', 1)]]
    expect(linesOf(rows)).toEqual(['D2:D3, D6 = `C2*1.19`', 'B7:C7 (Total) = `SUM(B2:B6)`, with B (Net)', 'D7 (Total) = `SUM($B2:$B6)`, with B (Net)'])
    const many = Array.from({ length: 40 }, (_, i): Value[] => [i, i % 2 ? formula(`A${i + 2}`, 1) : 'x'])
    expect(linesOf([['No', 'Copy'], ...many])).toEqual(['B3, B5, B7, B9, B11, B13, B15, B17, B19, B21, B23, B25 and 8 more (Copy) = `A3`, with A (No)'])
  })

  test('a fixed cell and one on another sheet are named by the words beside them and their heading', () => {
    const parts = (code: string): ExcelParts => ({ sheets: [{ name: 'S', rows: [head, ['A-1', 500, formula(code, 1)], ['A-2', 600, formula(code.replaceAll('B2', 'B3'), 1)]] }, { name: 'Our rates', rows: [['Rule', 'Value'], ['Refund fee', 0.02]] }] })
    expect(rulesOf(parts("B2*'Our rates'!$B$2"))).toBe("### Formulas on this sheet\n\n- C2:C3 (Fee) = `B2*'Our rates'!$B$2`, with B (Order value), 'Our rates'!B2 (Refund fee / Value)")
    expect(rulesOf(parts("VLOOKUP(B2,'Our rates'!A:B,2,FALSE)*Gone!$A$1"))).toContain("`, with B (Order value), 'Our rates'!A (Rule), 'Our rates'!B (Value)")
    expect(linesOf([['Fee', 0.02], ['Orders', 40], ['Due', formula('B1*B2', 0.8)]])).toEqual(['B3 (Due) = `B1*B2`, with B1 (Fee), B2 (Orders)'])
  })

  test('an array formula, quotes, pipes, backticks and lines in a formula, another file, and functions that older versions do not know', () => {
    expect(linesOf([[arrayFormula('A3:A4*2', 'B1:B2', 4)], [], [1], [2]])).toEqual(['B1:B2 = `A3:A4*2` (one formula for all of these cells)'])
    expect(linesOf([[1, arrayFormula('SUM(A1*{1,2})', 'B1', 3)]])).toEqual(['B1 = `SUM(A1*{1,2})`'])
    expect(linesOf([[formula('IF(B1="say ""A1"" | no",\n  "`",_xlfn.XLOOKUP(B1,C:C,D:D))', 1)]])).toEqual(['A1 = `` IF(B1="say ""A1"" | no", "`",XLOOKUP(B1,C:C,D:D)) ``'])
    const otherFiles = ['file:///C:\\Users\\ada.example\\Price%20list.xlsx']
    expect(linesOf([[formula("[1]Rates!$B$2*'[1]Old rates'!B2&\"[1]Rates\"", 1)]], { otherFiles })).toEqual(["A1 = `[Price list.xlsx]Rates!$B$2*'[Price list.xlsx]Old rates'!B2&\"[1]Rates\"`"])
  })

  test('the 0 that a library writes for each formula is no result, and a 0 of Excel is one', () => {
    const fees = (calculates?: 'library' | 'excel') => convertXlsx(excelFile({ calculates, sheets: [{ name: 'S', rows: [head, ['A-1', 0, formula('B2*0.02', 0)], ['A-2', 600, formula('B3*0.02', 12)]] }] }), NO_LIMIT).markdown
    expect(fees('library')).toStartWith('## S\n\n| Row | Order | Order value | Fee |\n| --- | --- | --- | --- |\n| 2 | A-1 | 0 | (not calculated) |\n| 3 | A-2 | 600 | 12 |')
    expect(fees('library')).toContain('(not calculated in 1 of 2 cells)')
    for (const markdown of [fees('excel'), fees()]) {
      expect(markdown).toContain('| 2 | A-1 | 0 | 0 |')
      expect(markdown).not.toContain('not calculated')
    }
  })

  test('a formula that nobody calculated shows itself and says so; one whose result is an empty text is calculated', () => {
    const { markdown } = convertXlsx(excelFile({ sheets: [{ name: 'S', rows: [head, ['A-1', 500, formula('B2*0.02')], ['A-2', 600, { attributes: 't="str"', inside: '<f>IF(B3&gt;0,"","?")</f><v></v>' }]] }] }), NO_LIMIT)
    expect(markdown).toBe('## S\n\n| Row | Order | Order value | Fee |\n| --- | --- | --- | --- |\n| 2 | A-1 | 500 | (not calculated) |\n| 3 | A-2 | 600 |  |\n\n### Formulas on this sheet\n\n- C2 (A-1 / Fee) = `B2*0.02` (not calculated), with B2 (A-1 / Order value)\n- C3 (A-2 / Fee) = `IF(B3>0,"","?")`, with B3 (A-2 / Order value)')
    expect(linesOf([[1, formula('A1*2', 2)], [2, formula('A2*2')], [3, formula('A3*2')]])).toEqual(['B1:B3 = `A1*2` (not calculated in 2 of 3 cells)'])
    // a sheet whose formulas show nothing is not empty
    expect(convertXlsx(excelFile({ sheets: [{ name: 'S', rows: [[{ attributes: 't="str"', inside: '<f>IF(1&gt;2,"a","")</f><v></v>' }]] }] }), NO_LIMIT).markdown).toBe('## S\n\n### Formulas on this sheet\n\n- A1 = `IF(1>2,"a","")`')
  })

  test('named ranges come once, last, with what they point to; not the ones that Excel or a program made, or that are gone', () => {
    const names = {
      FeeRate: 'Rates!$B$2',
      'Vat" comment="Set by Finance': '0.19',
      'Ports" localSheetId="1': 'Rates!$A$2:$A$3',
      '_xlnm.Print_Area" localSheetId="0': 'S!$A$1:$C$9',
      'Internal" hidden="1': 'S!$A$1',
      Gone: 'S!#REF!',
    }
    const parts: ExcelParts = { sheets: [{ name: 'S', rows: [['x']] }, { name: 'Rates', rows: [['Rule', 'Value'], ['Refund fee', 0.02], ['Card fee', 0.03]], tables: { AllRates: 'A1:B3' } }], names }
    const { markdown } = convertXlsx(excelFile(parts), NO_LIMIT)
    expect(markdown.slice(markdown.indexOf('## Named ranges'))).toBe(
      ['## Named ranges', '', '- FeeRate = `Rates!$B$2`, now 0.02, with Rates!B2 (Refund fee / Value)', '- Vat = `0.19` (comment: Set by Finance)', '- Ports (on the sheet "Rates" only) = `Rates!$A$2:$A$3`, with Rates!A (Rule)', '- AllRates (a table) = `Rates!A1:B3`, with Rates!A (Rule), Rates!B (Value)'].join('\n'),
    )
  })

  test('what may be entered: choices, bounds, conditions and what Excel says; one that points to nothing is left out', () => {
    const rule = (attributes: string, ...formulas: string[]) => `<dataValidation showErrorMessage="1" ${attributes}>${formulas.map((f, i) => `<formula${i + 1}>${f}</formula${i + 1}>`).join('')}</dataValidation>`
    const entryRules = [
      rule('type="list" sqref="C2:C3 C9"', '"Open, Paid,Closed"'),
      rule('type="list" sqref="A2"', 'Ports'),
      rule('type="whole" sqref="B2:B3" error="Ask Legal above 1000"', '0', '1000'),
      rule('type="decimal" operator="greaterThanOrEqual" errorStyle="warning" sqref="B4"', '$B$2'),
      rule('type="date" operator="lessThan" sqref="B5"', '46204'),
      rule('type="time" operator="notBetween" sqref="B6"', '0.75', '0.875'),
      rule('type="textLength" operator="lessThanOrEqual" sqref="B7"', '20'),
      rule('type="custom" sqref="B8"', 'COUNTIF(A:A,A8)=1'),
      rule('sqref="B9" prompt="Leave it blank"'),
      rule('type="list" sqref="B10"', '#REF!'),
      '<x14:dataValidation xmlns:x14="n" xmlns:xm="m" type="list" showErrorMessage="1"><x14:formula1><xm:f>Lists!$A$1:$A$2</xm:f></x14:formula1><xm:sqref>B11</xm:sqref></x14:dataValidation>',
    ]
    const parts: ExcelParts = { sheets: [{ name: 'S', rows: [['Port', 'Order value', 'Status'], ['Oslo', 500, 'Open']], entryRules }, { name: 'Lists', rows: [['Oslo'], ['Kiel']] }], names: { Ports: 'Lists!$A$1:$A$2' } }
    expect(rulesOf(parts)).toBe(
      [
        '### What can be entered on this sheet',
        '',
        '- C2:C3, C9 (Status): one of Open, Paid, Closed',
        '- A2 (Port): one of `Ports`: Oslo, Kiel',
        '- B2:B3 (Order value): a whole number from 0 to 1000. Excel says: "Ask Legal above 1000"',
        '- B4 (Order value): a number of `$B$2` or more (Excel does not refuse anything else)',
        '- B5 (Order value): a date less than 2026-07-01',
        '- B6 (Order value): a time not from 18:00 to 21:00',
        '- B7 (Order value): a text with a length of 20 or less',
        '- B8 (Order value): only when `COUNTIF(A:A,A8)=1` is true',
        '- B9 (Order value): Excel says: "Leave it blank"',
        '- B11 (Order value): one of `Lists!$A$1:$A$2`: Oslo, Kiel',
      ].join('\n'),
    )
  })

  describe('a hidden sheet that hides nothing: whoever opens the file sees it all in its cells', () => {
    const list = (formula: string, cells = 'A2:A9') => `<dataValidation type="list" sqref="${cells}"><formula1>${formula}</formula1></dataValidation>`
    type Given = [name: string, rows: Value[][], rules: string[], more?: Partial<ExcelParts>, hidden?: Partial<SheetParts>]
    const anyway = ([, rows, entryRules, more = {}, hidden = {}]: Given) =>
      convertXlsx(excelFile({ sheets: [{ name: 'Order', rows: [['Port']], entryRules }, { name: "Port's list", state: 'hidden', rows, ...hidden }], ...more }), NO_LIMIT).seenAnyway
    const PORTS = [['Ports'], ['Oslo'], ['Kiel']]

    test.each<Given>([
      ['the choices of a list, with their heading', PORTS, [list("'Port''s list'!$A$2:$A$3")]],
      ['a whole column', PORTS, [list("'Port''s list'!$A:$A")]],
      ['a name for them', PORTS, [list('Ports')], { names: { Ports: "'Port''s list'!$A$2:$A$3" } }],
      ['two lists beside each other', [['Oslo', 'Ship'], ['Kiel', 'Train']], [list("'Port''s list'!$A$1:$A$2"), list("'Port''s list'!$B$1:$B$2", 'B2')]],
      ['a list that hangs on the one before it', [['Oslo', 'Pier 1'], ['Kiel', 'Pier 2']], [list("'Port''s list'!$A$1:$A$2"), list('INDIRECT($A2)', 'B2')], { names: { Piers: "'Port''s list'!$B$1:$B$2" } }],
      ['it is empty', [], []],
    ])('%s', (...given) => expect(anyway(given as unknown as Given)).toEqual(["Port's list"]))

    test.each<Given>([
      ['a price beside the choices', [['Oslo', 12.5], ['Kiel', 11]], [list("'Port''s list'!$A$1:$A$2")]],
      ['a remark on one of them', PORTS, [list("'Port''s list'!$A$2:$A$3")], {}, { notes: { A2: 'Never again' } }],
      ['something else may be entered there, such as a whole number up to this cell', [[12]], [`<dataValidation type="whole" sqref="A2"><formula1>0</formula1><formula2>'Port''s list'!$A$1</formula2></dataValidation>`]],
      ['nothing points to it', PORTS, []],
      ['a name of it that no cell uses', PORTS, [list('"Oslo,Kiel"')], { names: { Ports: "'Port''s list'!$A$2:$A$3" } }],
      ['a formula that shows nothing here', [[{ attributes: 't="str"', inside: '<f>IF(1&gt;2,"a","")</f><v></v>' }]], []],
    ])('but not: %s', (...given) => expect(anyway(given as unknown as Given)).toBeUndefined())

    test('the report names it all the same, and a list on a sheet that everybody sees is none of them', () => {
      const read = convertXlsx(excelFile({ sheets: [{ name: 'Order', rows: [['Port']], entryRules: [list('Lists!$A$1:$A$2')] }, { name: 'Lists', rows: [['Oslo'], ['Kiel']] }, { name: 'Old', state: 'veryHidden', rows: [] }] }), NO_LIMIT)
      expect([read.seenAnyway, read.notes]).toEqual([['Old'], [{ code: 'hidden_sheets', count: 1, places: ['Old'] }]])
    })
  })

  test('more formulas than a workbook may have: the first 2,000 are written, and the note names the sheets where some are missing', () => {
    const different = (from: number) => Array.from({ length: 1_500 }, (_, i): Value[] => [formula(`SUM(1,${from + i})`, 1)])
    const { markdown, notes } = convertXlsx(excelFile({ sheets: [{ name: 'One', rows: different(0) }, { name: 'Two', rows: different(5_000) }, { name: 'Three', rows: [['x', 1]] }] }), NO_LIMIT)
    expect(markdown.match(/^- A\d+ = /gm)).toHaveLength(2_000)
    expect(notes).toEqual([{ code: 'formulas_left_out', count: 1, places: ['Sheet "Two"'] }])
    // the text is full before the formulas are written
    const full = convertXlsx(excelFile({ sheets: [{ name: 'One', rows: different(0) }], names: { Rate: '1' } }), { maxChars: 30_000 })
    expect(full.markdown.length).toBeLessThanOrEqual(30_000)
    expect(full.notes.find((n) => n.code === 'formulas_left_out')).toEqual({ code: 'formulas_left_out', count: 2, places: ['Sheet "One"', 'Named ranges'] })
  })

  test('100,000 cells with formulas are read in a few seconds, however they are stored', () => {
    const cells = (make: (row: number, column: string) => string) => ({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${Array.from({ length: 5_000 }, (_, r) => `<row r="${r + 1}">${Array.from({ length: 20 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}"><f>${make(r + 1, String.fromCharCode(65 + c))}</f><v>1</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>` })
    const started = performance.now()
    expect(linesOf([], { files: cells((row) => `IF(X${row}&gt;1000,X${row}*Rates!$B$2,SUM(Y$1:Y${row}))`) })).toHaveLength(20)
    expect(linesOf([], { files: cells((row, column) => `A${(row * 7 + column.charCodeAt(0) * 13) % 1000 + 1}+${row}`) })).toHaveLength(2_000)
    expect(performance.now() - started).toBeLessThan(15_000)
  })
})

describe('other ways to write the same workbook', () => {
  const rows = [['Port', 'Fee'], ['Oslo', 1]]
  const expected = table('| Row | Port | Fee |', '| 2 | Oslo | 1 |')

  test('texts in the cells instead of a shared list, in runs, or with a reading aid that is not part of them', () => {
    expect(textOf([[inline('Port'), inline('Fee')], [inline('Oslo'), 1]], { files: { 'xl/sharedStrings.xml': null } })).toBe(expected)
    expect(textOf(rows, { files: { 'xl/sharedStrings.xml': '<sst><si><r><t>Po</t></r><r><rPr><b/></rPr><t>rt</t></r></si><si><t>Fee</t><rPh sb="0" eb="1"><t>aid</t></rPh></si><si><t>Oslo</t></si></sst>' } })).toBe(expected)
  })

  test('rows and cells without their addresses, and names with a prefix', () => {
    const plain = '<worksheet><sheetData><row><c t="inlineStr"><is><t>Port</t></is></c><c t="inlineStr"><is><t>Fee</t></is></c></row><row><c t="inlineStr"><is><t>Oslo</t></is></c><c><v>1</v></c></row></sheetData></worksheet>'
    expect(textOf([], { files: { 'xl/worksheets/sheet1.xml': plain } })).toBe(expected)
    expect(textOf([], { files: { 'xl/worksheets/sheet1.xml': plain.replaceAll(/<(\/?)/g, '<$1x:').replace('<x:worksheet>', '<x:worksheet xmlns:x="m">') } })).toBe(expected)
  })

  test('a workbook in UTF-16, not packed, or written as a stream with sizes of 64 bits', () => {
    const parts = unzipSync(excelFile({ sheets: [{ name: 'S', rows }] }))
    const utf16 = { ...parts, 'xl/sharedStrings.xml': new Uint8Array(Buffer.from(`\ufeff${strFromU8(parts['xl/sharedStrings.xml']!)}`, 'utf16le')) }
    expect(convertXlsx(zipSync(utf16), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
    expect(convertXlsx(zipSync(parts, { level: 0 }), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
    // ZIP64 sizes in the directory's extra field, as writers do that do not know a size in advance
    expect(convertXlsx(withWideSizes(zipSync(parts), 'xl/worksheets/sheet1.xml'), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
  })

  test('parts named with a backslash, or in small letters', () => {
    const parts = Object.entries(unzipSync(excelFile({ sheets: [{ name: 'S', rows }] })))
    expect(parts.some(([name]) => /[A-Z]/.test(name))).toBe(true)
    expect(convertXlsx(zipSync(Object.fromEntries(parts.map(([name, part]) => [name.toLowerCase().replaceAll('/', '\\'), part]))), NO_LIMIT).markdown).toBe(`## S\n\n${expected}`)
  })

  test('a long row that arrives in many pieces, and characters cut between two pieces', () => {
    const wide = Array.from({ length: 16_000 }, (_, i) => inline(`${i} é 漢 ${Math.sin(i)}`))
    const line = textOf([wide, wide]).split('\n').at(-1)!
    expect(line.split(' | ')).toHaveLength(16_001)
    expect(line).toContain(`| 15999 é 漢 ${Math.sin(15_999)} |`)
    expect(line).not.toContain('\ufffd')
  })
})

describe('the limits', () => {
  const rows = (count: number): Value[][] => [['Name', 'Number'], ...Array.from({ length: count }, (_, i) => [`n${i}`, i])]
  const sheets: SheetParts[] = [{ name: 'One', rows: rows(9) }, { name: 'Two', rows: rows(3) }, { name: 'None', rows: [] }]

  test('above the number of cells the text ends with the row where reading stopped, and the note names each sheet that is not whole', () => {
    const file = excelFile({ sheets })
    expect(convertXlsx(file, { ...NO_LIMIT, maxCells: 28 }).notes).toEqual([])
    const { markdown, notes } = convertXlsx(file, { ...NO_LIMIT, maxCells: 13 })
    expect(markdown).toContain('| 6 | n4 | 4 |')
    expect(markdown).not.toContain('n5')
    expect(markdown).toEndWith('Reading stopped at row 7 of the sheet "One": the workbook holds more than can be read. Nothing was read of these sheets: "Two".')
    expect(markdown).toContain('## None\n\nThis sheet is empty.')
    expect(notes).toEqual([{ code: 'cells_left_out', count: 2, places: ['Sheet "One" from row 7 (8 cells)', 'Sheet "Two" from row 1 (8 cells)'] }])
  })

  test('a text longer than the file may have is cut the same way', () => {
    const file = excelFile({ sheets: [{ name: 'Long', rows: [['Name', 'Text'], ...Array.from({ length: 100 }, (_, i) => [`n${i}`, 'x'.repeat(200)])] }, { name: 'Next', rows: rows(1) }] })
    const { markdown, notes } = convertXlsx(file, { maxChars: 15_000 })
    expect(markdown.length).toBeLessThanOrEqual(15_000)
    expect(markdown.length).toBeGreaterThan(9_000)
    const last = markdown.split('\n').findLast((line) => line.startsWith('| '))!.split(' ')[1]!
    expect(notes).toEqual([{ code: 'cells_left_out', count: 2, places: [`Sheet "Long" from row ${Number(last) + 1} (${(101 - Number(last)) * 2} cells)`, 'Sheet "Next" from row 1 (4 cells)'] }])
  })

  test('100,000 filled cells are read whole in time; a million rows are cut, not failed', () => {
    const many = (count: number) => {
      const cells = Array.from({ length: 10 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}ROW"><v>${c}</v></c>`).join('')
      return excelFile({ sheets: [{ name: 'S', rows: [] }], files: { 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${Array.from({ length: count }, (_, r) => `<row r="${r + 1}">${cells.replaceAll('ROW', String(r + 1))}</row>`).join('')}</sheetData></worksheet>` } })
    }
    const whole = convertXlsx(many(10_000), NO_LIMIT)
    expect(whole.notes).toEqual([])
    expect(whole.markdown).toContain('| 10000 | 0 | 1 |')
    const started = performance.now()
    expect(convertXlsx(many(200_000), NO_LIMIT).notes).toEqual([{ code: 'cells_left_out', count: 1, places: ['Sheet "S" from row 10001 (1900000 cells)'] }])
    expect(performance.now() - started).toBeLessThan(60_000)
  }, 90_000)
})

test('files that are no workbook, or damaged', () => {
  const file = excelFile({ sheets: [{ name: 'S', rows: [['a', 'b']] }] })
  const without = (path: string) => zipSync(Object.fromEntries(Object.entries(unzipSync(file)).filter(([name]) => name !== path)))
  expect(() => convertXlsx(strToU8('no zip at all'), NO_LIMIT)).toThrow()
  expect(() => convertXlsx(file.slice(0, file.length - 200), NO_LIMIT)).toThrow()
  expect(() => convertXlsx(without('xl/workbook.xml'), NO_LIMIT)).toThrow('the file holds no workbook')
  expect(() => convertXlsx(excelFile({ sheets: [] }), NO_LIMIT)).toThrow('the workbook has no sheets')
  // a workbook that names a sheet it does not hold: the sheet cannot be read, so the file cannot
  expect(() => convertXlsx(without('xl/worksheets/sheet1.xml'), NO_LIMIT)).toThrow('a sheet is missing')
  // without styles or a list of strings the numbers are still there
  expect(convertXlsx(without('xl/styles.xml'), NO_LIMIT).markdown).toContain('| Row | a | b |')
})

/** Moves a part's packed and unpacked size in the zip's directory into a ZIP64 extra field. */
function withWideSizes(zip: Uint8Array, path: string): Uint8Array {
  const buffer = Buffer.from(zip)
  const name = Buffer.from(path)
  const at = buffer.lastIndexOf(name) - 46
  expect(buffer.readUInt32LE(at)).toBe(0x02014b50)
  const extra = Buffer.alloc(20)
  extra.writeUInt16LE(1, 0)
  extra.writeUInt16LE(16, 2)
  extra.writeBigUInt64LE(BigInt(buffer.readUInt32LE(at + 24)), 4)
  extra.writeBigUInt64LE(BigInt(buffer.readUInt32LE(at + 20)), 12)
  buffer.writeUInt32LE(0xffffffff, at + 20)
  buffer.writeUInt32LE(0xffffffff, at + 24)
  buffer.writeUInt16LE(20, at + 30)
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  buffer.writeUInt32LE(buffer.readUInt32LE(end + 12) + 20, end + 12)
  const after = at + 46 + name.length
  return new Uint8Array(Buffer.concat([buffer.subarray(0, after), extra, buffer.subarray(after)]))
}
