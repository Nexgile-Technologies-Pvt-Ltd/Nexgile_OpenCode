/** A table while somebody edits it, and its way to a spreadsheet and back. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { Rule, Table } from '../../schema/rules.ts'
import { clarified, columnsOf, draftOf, emptyRow, newRowIds, paste, readDraft, readSheet, sheetOf, type TableDraft, tidied, writeSheet, writeSheetHtml } from '../index.ts'

const rule: Pick<Rule, 'id' | 'input' | 'output' | 'table'> = {
  id: 'who-approves',
  input: {
    type: 'object',
    properties: { country: { type: 'string', title: 'Land' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, day: { type: 'string', format: 'date' } },
    required: ['country', 'amount', 'day'],
  },
  output: { type: 'object', properties: { approvers: { type: 'array', items: { type: 'string' } }, days: { type: 'integer' } }, required: ['approvers'] },
  table: {
    rows: [
      { id: 'small', when: { amount: { less: '1000.00' } }, then: { approvers: ['team lead'], days: 2 } },
      { id: 'row-7', when: { country: ['DE', 'AT'], amount: { at_least: '1000.00' } }, then: { approvers: ['finance', 'legal'] }, note: 'Since the audit of 2026.' },
      { id: 'others', when: { country: { expr: 'not one_of(${input.country}, "DE", "AT")' }, amount: { at_least: '1000.00' } }, then: { approvers: ['board'] } },
    ],
  },
}
const columns = columnsOf(rule)
const draft = draftOf(rule)
/** The draft with another text in one cell. */
const typed = (from: TableDraft, row: number, column: number, text: string): TableDraft => ({ ...from, rows: from.rows.map((one, index) => (index === row ? { ...one, cells: one.cells.map((cell, at) => (at === column ? text : cell)) } : one)) })

describe('a table as texts', () => {
  test('its columns are the inputs and then the results, with their titles', () => {
    expect(columns.map(({ kind, name, title, isRequired }) => [kind, name, title, isRequired])).toEqual([['input', 'country', 'Land', true], ['input', 'amount', 'amount', true], ['input', 'day', 'day', true], ['output', 'approvers', 'approvers', true], ['output', 'days', 'days', false]])
    expect(draft).toEqual({
      fits: 'one', otherwise: null,
      rows: [
        { id: 'small', cells: ['any', '< 1000.00', 'any', 'team lead', '2'], note: '' },
        { id: 'row-7', cells: ['DE, AT', '>= 1000.00', 'any', 'finance, legal', ''], note: 'Since the audit of 2026.' },
        { id: 'others', cells: ['not (DE, AT)', '>= 1000.00', 'any', 'board', ''], note: '' },
      ],
    })
  })

  test('what nobody touched is the same table again, letter for letter, in every package of the fixtures', () => {
    const { table, mistakes, checked, problem } = readDraft(rule, draft)
    expect([table, mistakes, problem]).toEqual([rule.table!, [], null])
    expect(checked).not.toBeNull()
    let count = 0
    for (const name of ['refund', 'complaints', 'credit', 'everything'] as const) {
      for (const one of Object.values(fixture(name).rules)) {
        if (!one.table) continue
        expect(JSON.stringify(readDraft(one, draftOf(one)).table)).toBe(JSON.stringify(one.table))
        count++
      }
    }
    expect(count).toBeGreaterThan(3)
  })

  test('a changed cell changes its row and nothing else', () => {
    const { table } = readDraft(rule, typed(draft, 1, 1, '[1000; 5000)'))
    expect(table!.rows[1]).toEqual({ ...rule.table!.rows[1]!, when: { country: ['DE', 'AT'], amount: { at_least: '1000', less: '5000' } } })
    expect([table!.rows[0], table!.rows[2]]).toEqual([rule.table!.rows[0], rule.table!.rows[2]])
  })

  test('an empty condition is a mistake until the person says "any"', () => {
    const empty = readDraft(rule, typed(draft, 0, 2, ''))
    expect(empty.table).toBeNull()
    expect(empty.mistakes).toEqual([{ row: 0, column: 2, severity: 'error', code: 'empty', message: 'Write a condition, or "any" when this input can be anything.' }])
    expect(readDraft(rule, typed(draft, 0, 2, 'any')).table).toEqual(rule.table!)
    // a new row begins with empty cells, so nobody forgets one of them
    const added = readDraft(rule, { ...draft, rows: [...draft.rows, emptyRow(columns, 'row-8')] })
    expect(added.mistakes.map(({ row, column, code }) => [row, column, code])).toEqual([[3, 0, 'empty'], [3, 1, 'empty'], [3, 2, 'empty'], [3, 3, 'empty']])
  })

  test('mistakes stand at their cells, and the rest of the table is judged all the same', () => {
    const wrong = typed(typed(typed(draft, 0, 1, '< 1.000'), 1, 4, 'soon'), 2, 0, '${input.countri} == "DE"')
    const { table, mistakes, check, checked } = readDraft(rule, wrong)
    expect([table, checked]).toEqual([null, null])
    expect(mistakes.map(({ row, column, code }) => [row, column, code])).toEqual([[0, 1, 'unclear'], [1, 4, 'wrong'], [2, 0, 'wrong']])
    expect(mistakes[2]!.message).toContain('countri')
    expect(check.unknown).toEqual([])
    expect(check.gaps).toEqual([])
  })

  test('two rows with one name, a name that is none, a text that is too long', () => {
    const [first, second, third] = draft.rows as [TableDraft['rows'][number], TableDraft['rows'][number], TableDraft['rows'][number]]
    const { mistakes } = readDraft(rule, { ...draft, rows: [first, { ...second, id: 'small' }, { ...third, id: 'Row 7!', note: 'x'.repeat(1_001) }] })
    expect(mistakes.map(({ row, column }) => [row, column])).toEqual([[1, 'id'], [2, 'id'], [2, 'note']])
    expect(mistakes[0]!.message).toBe('Row 1 has the name "small" too.')
    expect(readDraft(rule, typed(draft, 0, 0, 'x'.repeat(1_001))).mistakes).toHaveLength(1)
  })

  test('a table without rows, and one with too many', () => {
    const none = readDraft(rule, { ...draft, rows: [] })
    expect([none.table, none.problem, none.check.gaps.map(({ when }) => when)]).toEqual([null, 'no_rows', [{}]])
    const many = readDraft(rule, { ...draft, rows: Array.from({ length: 1_001 }, (_, index) => ({ ...draft.rows[0]!, id: `row-${index}` })) })
    expect([many.table, many.problem]).toEqual([null, 'too_many_rows'])
    // a rule that has no table yet
    expect(draftOf({ ...rule, table: undefined })).toEqual({ fits: 'one', rows: [], otherwise: null })
  })

  test('the first row that fits, and what holds in all other cases', () => {
    const { table } = readDraft(rule, { ...draft, fits: 'first', otherwise: ['', '', '', 'board', ''] })
    expect([table!.fits, table!.otherwise]).toEqual(['first', { approvers: ['board'] }])
    expect(readDraft(rule, { ...draft, otherwise: ['', '', '', '', ''] }).mistakes).toEqual([{ row: 'otherwise', column: 3, severity: 'error', code: 'empty', message: 'Every row has to give this result.' }])
    const with_ = { ...rule, table: { ...(rule.table as Table), fits: 'first' as const, otherwise: { approvers: ['board'], days: 3 } } }
    expect(readDraft(with_, draftOf(with_)).table).toEqual(with_.table)
  })

  test('a typed cell is kept in the one way that all cells have, and a mistake stays as it was typed', () => {
    expect(tidied(columns[1]!, ' [1000,5000) ')).toBe('>= 1000 and < 5000')
    expect(tidied(columns[1]!, '1.234,50')).toBe('1234.50')
    expect(tidied(columns[1]!, '1.234')).toBe('1.234')
    expect(tidied(columns[0]!, 'DE;AT')).toBe('DE, AT')
    expect(tidied(columns[3]!, 'a;b')).toBe('a, b')
    expect(tidied(columns[4]!, 'two')).toBe('two')
  })

  test('a new row gets a number that no row has had', () => {
    expect(newRowIds(['small', 'row-7', 'row-2'], 2)).toEqual(['row-8', 'row-9'])
    expect(newRowIds([], 1)).toEqual(['row-1'])
  })
})

describe('from a spreadsheet and back', () => {
  test('cells with tabs, line breaks and quotation marks', () => {
    expect(readSheet('a\tb\r\n"x\ty"\t"two\nlines"\r\n"say ""yes"""\t5" pipe\r\n')).toEqual([['a', 'b'], ['x\ty', 'two\nlines'], ['say "yes"', '5" pipe']])
    expect(readSheet('one')).toEqual([['one']])
    expect(readSheet('')).toEqual([['']])
    expect(readSheet('\t\n\t\n')).toEqual([['', ''], ['', '']])
    // a mark that is never closed is a mark
    expect(readSheet('"open\tb\nc\td')).toEqual([['"open', 'b'], ['c', 'd']])
    const rows = [['', 'a "b"', 'x\ty'], ['=1+1', '-5', '- a'], ['@x', '+49 30', 'two\nlines']]
    expect(writeSheet(rows).split('\n')[1]).toBe("'=1+1\t-5\t'- a")
    expect(readSheet(writeSheet(rows))).toEqual(rows)
    // an apostrophe of a person stays
    expect(readSheet("'s-Hertogenbosch\t'\t''\t'5")).toEqual([["'s-Hertogenbosch", "'", "''", "'5"]])
  })

  test('for a spreadsheet, each cell says whether it is a number or a text, so that nothing becomes a day or loses its zeros', () => {
    const html = (cell: string, isNumber = false) => /<tr>(.*)<\/tr>/.exec(writeSheetHtml([[cell]], () => isNumber))![1]!
    const text = (shown: string) => `<td x:str style='mso-number-format:"\\@"' sdnum="1033;0;@">${shown}</td>`
    for (const cell of ['00123', '3/4', '1E5', '2027-04-03', 'any', '4.5']) expect(html(cell)).toBe(text(cell))
    expect(html('<b> & "c"')).toBe(text('&lt;b&gt; &amp; &quot;c&quot;'))
    expect(html('a  b')).toBe(text('a &nbsp;b'))
    expect(tidied({ kind: 'input', name: 'x', title: 'x', schema: { type: 'string' }, isRequired: false }, 'a \u00a0b')).toBe('a  b')
    expect(html('=1+1\na')).toBe(text('\'=1+1<br style="mso-data-placement:same-cell">a'))
    expect(html('4.50', true)).toBe(`<td x:num="4.50" style='mso-number-format:"0\\.00"' sdval="4.50" sdnum="1033;0;0.00">4.50</td>`)
    expect(html('-1200', true)).toBe(`<td x:num="-1200" style='mso-number-format:"0"' sdval="-1200" sdnum="1033;0;0">-1200</td>`)
    // three digits behind the point could be a part of the number when they come back
    expect(html('1.234', true)).toContain('sdnum="1033;0;0.0000"')
    // what is no plain number, or has more digits than a spreadsheet keeps, stays as it is
    for (const cell of ['any', '>= 1000.00', '00123', '1,5', '1e5', '-', '', '.', '1.', '1234567890123456', '0.1234567890123456']) expect(html(cell, true)).toBe(text(cell.replace('>', '&gt;')))
    expect(html('999999999999999', true)).toContain('x:num="999999999999999"')
    expect(writeSheetHtml([['1', '1']], (column) => column === 1).match(/x:(?:num|str)/g)).toEqual(['x:str', 'x:num'])
  })

  test('the whole table goes out and comes back as the same', () => {
    const text = writeSheet(sheetOf(columns, draft))
    expect(text.split('\n')[0]).toBe('id\tcountry\tamount\tday\tapprovers\tdays\tnote')
    const back = paste(columns, draftOf({ ...rule, table: undefined }), { row: 0, column: 0 }, readSheet(text))
    expect(back.hadHead).toBe(true)
    expect(back.draft.rows).toEqual(draft.rows as never)
    // into the table it came from, it changes nothing
    expect(paste(columns, draft, { row: 2, column: 1 }, readSheet(text)).draft).toEqual(draft)
  })

  test('amounts from a German spreadsheet, and days in the American form', () => {
    const german = paste(columns, draft, { row: 3, column: 0 }, readSheet('DE\t1.000,00 - 2.500,50\tany\tfinance\t3\nCH\t> 1.234\tany\tfinance\t'))
    expect(german.draft.rows.slice(3)).toEqual([
      { id: 'row-8', cells: ['DE', '>= 1000.00 and <= 2500.50', 'any', 'finance', '3'], note: '' },
      // the first amount says how the second is meant
      { id: 'row-9', cells: ['CH', '> 1234', 'any', 'finance', ''], note: '' },
    ])
    expect([german.writing, german.unclear, german.rows, german.leftOut]).toEqual([{ decimal: ',' }, 0, ['row-8', 'row-9'], 0])
    const american = paste(columns, draft, { row: 0, column: 2 }, readSheet('< 03/04/2027\n12/31/2027'))
    expect(american.draft.rows.map(({ cells }) => cells[2])).toEqual(['< 2027-03-04', '2027-12-31', 'any'])
    expect(american.writing).toEqual({ days: 'mdy' })
  })

  test('what the cells do not say is a mistake until the person says it', () => {
    const sheet = readSheet('1.234\t03/04/2027')
    const asked = paste(columns, draft, { row: 0, column: 1 }, sheet)
    expect([asked.unclear, asked.writing, asked.draft.rows[0]!.cells.slice(1, 3)]).toEqual([2, {}, ['1.234', '03/04/2027']])
    expect(readDraft(rule, asked.draft).mistakes.map(({ column, code }) => [column, code])).toEqual([[1, 'unclear'], [2, 'unclear']])
    const said = paste(columns, draft, { row: 0, column: 1 }, sheet, { writing: { decimal: ',', days: 'mdy' } })
    expect([said.unclear, said.draft.rows[0]!.cells.slice(1, 3)]).toEqual([0, ['1234', '2027-03-04']])
    // or says it afterwards: only what was open changes
    expect(clarified(columns, asked.draft, { decimal: ',', days: 'mdy' })).toEqual(said.draft)
    const half = clarified(columns, asked.draft, { decimal: '.' })
    expect(readDraft(rule, half).mistakes.map(({ column, code }) => [column, code])).toEqual([[2, 'unclear']])
    expect(readDraft(rule, half).table).toBeNull()
    // what is not readable is no condition that calculates
    expect(readDraft(rule, half).check.unknown).toEqual([])
    expect(clarified(columns, draft, { decimal: ',', days: 'mdy' })).toEqual(draft)
  })

  test('a column goes to its own place by its name or title, and a row to the one with its id', () => {
    const { draft: after, rows, leftOut, hadHead } = paste(columns, draft, { row: 0, column: 0 }, readSheet('Amount\tLand\tId\tRegion\n< 500\tFR\tsmall\tSouth\n> 9\tIT\tnew-one\t'))
    expect([hadHead, rows, leftOut]).toEqual([true, ['small', 'new-one'], 1])
    expect(after.rows[0]).toEqual({ id: 'small', cells: ['FR', '< 500', 'any', 'team lead', '2'], note: '' })
    expect(after.rows[3]).toEqual({ id: 'new-one', cells: ['IT', '> 9', '', '', ''], note: '' })
    // a first row that only looks a little like names is a row
    expect(paste(columns, draft, { row: 0, column: 0 }, [['amount', 'DE', 'x']]).hadHead).toBe(false)
    // from a table in Word: the names of the columns and of the rows have signs that nobody sees too
    const word = paste(columns, draft, { row: 0, column: 0 }, readSheet('Amo\u00adunt\u200b\tLand\u00a0\tId\tNote\n<\u00a01\u2009500,00\t„FR“\u200b\tsmall\u200b\tas\u00a0agreed\u200b\n> 9\tIT\t\u200bnew-one\tx'))
    expect([word.hadHead, word.rows]).toEqual([true, ['small', 'new-one']])
    const small = word.draft.rows.find(({ id }) => id === 'small')!
    expect([small.cells[0], small.cells[1], small.note].sort()).toEqual(['< 1500.00', 'FR', 'as agreed'].sort())
  })

  test('an empty cell of the paste is a mistake too, a formula stays text, and cells beside the table are counted', () => {
    const { draft: after, leftOut } = paste(columns, draft, { row: 3, column: 0 }, readSheet('=1+1\t\tany\tfinance\t1\ta note\tmore\tand more'))
    expect(after.rows[3]).toEqual({ id: 'row-8', cells: ['=1+1', '', 'any', 'finance', '1'], note: 'a note' })
    expect(leftOut).toBe(2)
    expect(readDraft(rule, after).mistakes.map(({ row, column, code }) => [row, column, code])).toEqual([[3, 1, 'empty']])
    const right = readDraft(rule, typed(after, 3, 1, '5')).table!
    expect(right.rows[3]!.when.country).toBe('=1+1')
  })

  test('500 rows are pasted and read in less than a second', () => {
    const lines = Array.from({ length: 500 }, (_, index) => `L${index}\t>= ${index}.000,00 and < ${index + 1}.000,00\t31.12.2027\tfinance; legal\t${index}`).join('\n')
    const start = performance.now()
    const { draft: after, unclear } = paste(columns, { ...draft, rows: [] }, { row: 0, column: 0 }, readSheet(lines))
    const { table } = readDraft(rule, after)
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(unclear).toBe(0)
    expect(table!.rows[499]).toEqual({ id: 'row-500', when: { country: 'L499', amount: { at_least: '499000.00', less: '500000.00' }, day: '2027-12-31' }, then: { approvers: ['finance', 'legal'], days: 499 } })
  })
})
