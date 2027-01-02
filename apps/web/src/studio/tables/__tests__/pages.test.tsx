/** The pieces of the page of a decision table (STU-9) as HTML: the grid, what the check found in words, and "Try it". In the browser: apps/web/e2e/studio/tables.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { ObjectData, Rule } from '@nexgile/agent-spec/schema'
import { columnsOf, draftOf, type TableDraft } from '@nexgile/agent-spec/tables'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { answerTable } from '../checking'
import { insertRow, write } from '../edits'
import { BothChangedList, Findings } from '../Findings'
import { Grid, paperColumnsOf, widthsOf, type GridProps } from '../Grid'
import { at } from '../keys'
import type { TableRule } from '../rule-file'
import { caseOf, isSameDecision } from '../tries'
import { madeUp } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => {
  const plain = text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
  // Every text of the page is a text, and none is the name of one
  expect(plain).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return plain
}
const { rule } = madeUp()
const columns = columnsOf(rule)
const draft = draftOf(rule)
const nothing = () => {}

describe('the grid', () => {
  const show = (over: Partial<GridProps> = {}) => html(
    <Grid
      label="Who approves" describedBy="x" columns={columns} widths={widthsOf(columns, draft)} draft={draft} marks={new Map()} flagged={new Set()} decided={new Set()} mayEdit area={at(0, 0)}
      onArea={nothing} onWrite={nothing} onTyping={nothing} onPaste={nothing} onHead={nothing} onCommand={nothing} initialRect={{ width: 1000, height: 400 }} {...over}
    />,
  )

  test('it has every row, an empty line and the line for all other cases, and one text field: the cell with the focus', () => {
    const page = show()
    expect([...page.matchAll(/data-table-row="([^"]+)"/g)].map(([, row]) => row)).toEqual(['small', 'large', 'swiss', 'new', 'otherwise'])
    expect(page.match(/<textarea/g)).toHaveLength(1)
    expect(page).toContain('aria-label="country, Row 1"')
    expect(words(page)).toContain('When country DE, AT, or CH When amount a number or an amount in EUR Then by team, finance, or board Then days a whole number Note')
    expect(words(page)).toContain('2 large DE, AT >= 1000.00 finance 3')
  })

  test('on paper each column has room for its longest word, and the widest give way first where the sheet is full', () => {
    const least = (texts: string[][], letter = 7.5) => [...paperColumnsOf(texts.map(() => 186), texts, (word) => letter * word.length).matchAll(/minmax\((\d+)px, 186fr\)/g)].map(([, width]) => Number(width))
    expect(least([['any', ''], ['The contract holds.', 'no'], ['not-covered']])).toEqual([44, 70, 63])
    // a browser without our typeface writes wider letters, and the columns follow them
    expect(least([['any', ''], ['The contract holds.', 'no'], ['not-covered']], 9)).toEqual([44, 82, 73])
    const full = least(Array.from({ length: 10 }, (_, index) => [index < 5 ? 'paid' : 'extraordinarily']))
    expect(full.slice(0, 5)).toEqual([44, 44, 44, 44, 44])
    expect(new Set(full.slice(5)).size).toBe(1)
    expect(full.reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(690)
    expect(full[9]).toBeGreaterThan(90)
    // so many that no sheet holds them: each keeps the least that can be read, and a text without an end does not take the sheet
    expect(new Set(least(Array.from({ length: 30 }, () => ['x'.repeat(5_000)])))).toEqual(new Set([44]))
    expect(least([['x'.repeat(5_000)], []])).toEqual([100, 44])
  })

  test('of 500 rows only those in sight are drawn, and the row with the focus also when it is far away', () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({ id: `row-${index + 1}`, cells: ['DE', `>= ${index}`, 'team', ''], note: '' }))
    const page = show({ draft: { ...draft, rows }, area: at(480, 1) })
    const drawn = [...page.matchAll(/data-table-row="([^"]+)"/g)].map(([, row]) => row)
    expect(drawn.length).toBeLessThan(40)
    expect([drawn[0], drawn.at(-1)]).toEqual(['row-1', 'row-481'])
    expect(page).toContain('aria-rowcount="503"')
  })

  test('an empty condition is marked as empty, and a mistake, a finding and the row that decides are named', () => {
    const next = write({ columns, draft }, [{ row: 3, column: 2, text: 'team' }], [])
    const page = show({ draft: next, marks: new Map([['row-1', { 0: 'error', 1: 'error' }]]), flagged: new Set(['large']), decided: new Set(['small']), area: at(3, 1) })
    expect(page.match(/>empty</g)).toHaveLength(2)
    expect(page.match(/data-row-mark/g)).toHaveLength(2)
    expect(page.match(/data-cell-mark="error"/g)).toHaveLength(2)
    expect(page).toMatch(/aria-invalid="true"[^>]*data-active-cell="3:1"/)
    expect(page).toMatch(/data-table-row="small" data-decides/)
  })

  test('who may not change the table can read and copy every cell, and is offered no new row', () => {
    const page = show({ mayEdit: false })
    expect(page).toContain('aria-readonly="true"')
    expect(page).toMatch(/<textarea[^>]* readOnly/i)
    expect(words(page)).not.toContain('New row')
    // the conditions of the line for all other cases are closed for everybody
    expect(show({ area: at(4, 1) })).toMatch(/<textarea[^>]* readOnly/i)
    expect(show({ area: at(4, 2) })).not.toMatch(/<textarea[^>]* readOnly/i)
  })
})

describe('what the check found', () => {
  const found = (changed: TableDraft, of: Pick<Rule, 'id' | 'input' | 'output'> & Pick<TableRule, 'table'> = rule, mayEdit = true) => {
    const { findings } = answerTable({ rule: of, draft: changed, cases: null })
    return html(<Findings columns={columnsOf(of)} draft={changed} findings={findings} mayEdit={mayEdit} onGo={nothing} onAddRow={nothing} onAny={nothing} onWriting={nothing} />)
  }
  const typed = (row: number, column: number, text: string, from = draft) => write({ columns, draft: from }, [{ row, column, text }], [])

  test('a table without a hole says so, and says no more than it knows', () => {
    expect(words(found(draft))).toBe(' Exactly one row decides every case that can come. ')
    expect(words(found({ ...draft, fits: 'first' }))).toBe(' Every case that can come is decided. ')
  })

  test('a hole, with an example and a way to close it; only who may change the table is offered that', () => {
    const page = found({ ...draft, rows: draft.rows.slice(0, 2) })
    expect(words(page)).toBe(' No row fits these cases When country is CH and amount is ≥ 1,000.00. For example: country CH, amount 1000.00. Add a row for it ')
    expect(found({ ...draft, rows: draft.rows.slice(0, 2) }, rule, false)).not.toContain('data-add-row-for')
    // a field that can be anything is no part of the example
    expect(words(found({ ...draft, rows: draft.rows.slice(1) }))).toContain('When amount is < 1,000.00. For example: amount 999.00. Add')
  })

  test('two rows that overlap, and the same result twice', () => {
    expect(words(found(typed(0, 1, '<= 1000')))).toContain('These rows overlap Row 1 (small) and Row 2 (large) both fit when country is one of DE or AT and amount is 1,000.00. For example: country DE, amount 1000.00. Go to Row 1 (small) Go to Row 2 (large)')
    const twice = insertRow({ columns, draft }, 3, [], { cells: ['CH', '>= 9000', 'board', ''] })
    expect(words(found(twice))).toContain('Both give the same result, so one of them is enough.')
  })

  test('rows that never decide', () => {
    const above = { ...insertRow({ columns, draft }, 3, [], { cells: ['any', '< 500', 'board', ''] }), fits: 'first' as const }
    expect(words(found(above))).toContain('Row 4 (row-1) never decides: all its cases are decided before, by Row 1 (small).')
    // the smallest amount of this field is 0.00
    expect(words(found(typed(0, 1, '< 0')))).toContain('Row 1 (small)')
  })

  test('cells that are not right, with one press for all empty conditions and one for how numbers are written', () => {
    const page = found(typed(2, 1, '> 1.234', typed(3, 2, 'team')))
    expect(words(page)).toContain('3 cells are not right yet 2 conditions are empty. Can their values be anything? Write “any” into them How are the numbers in this table written? 1,234.56 1.234,56 Row 3, amount')
    expect(page.match(/data-mistake=/g)).toHaveLength(1)
    // who only reads sees the same mistakes, and nothing to press but the way to the cell
    expect(found(typed(3, 2, 'team'), rule, false)).not.toMatch(/data-any-everywhere/)
  })

  test('a table without rows, a country in two spellings, and a condition that calculates', () => {
    // and it is not said a second time that no case has a row
    expect(words(found({ ...draft, rows: [] }))).toBe(' The table has no rows. Type into the empty line to make the first one. ')
    const bare = { ...rule, input: { type: 'object' as const, properties: {} }, output: { type: 'object' as const, properties: {} }, table: { rows: [] } }
    expect(words(found(draftOf(bare), bare))).toBe(' The table has no results yet. Add a column for what it decides. ')
    const open = madeUp(1, madeUp().text.replace('country: { type: string, enum: [DE, AT, CH] }', 'country: { type: string }')).rule
    const both = write({ columns: columnsOf(open), draft: draftOf(open) }, [{ row: 2, column: 0, text: 'Germany' }], [])
    expect(words(found(both, open))).toContain('Written in two ways “DE” and “Germany” in country may be the same country. Write it in one way everywhere.')
    const calculates = found(typed(2, 1, '${input.amount} > decimal("5") * 200'))
    expect(words(calculates)).toContain('One condition calculates with other fields.')
    expect(words(calculates)).not.toContain('Exactly one row decides')
  })

  test('many mistakes are listed a few at a time', () => {
    const many = { ...draft, rows: Array.from({ length: 60 }, (_, index) => ({ id: `row-${index + 1}`, cells: ['any', 'about 5', 'team', ''], note: '' })) }
    const page = found(many)
    expect(page.match(/data-mistake=/g)).toHaveLength(20)
    expect(words(page)).toContain('Show 40 more')
  })

  test('what two people changed: a cell, and a row that one of them took out', () => {
    const show = (row: string, column: number | null, theirs: string | null) => words(html(<BothChangedList both={[{ row, column, theirs }]} columns={columns} draft={draft} onTheirs={nothing} onMine={nothing} onGo={nothing} />))
    expect(show('large', 3, '8')).toBe(' Row 2 (large), days: you wrote “3”, and somebody else wrote “8”. Take theirs Keep mine Show it ')
    expect(show('large', null, null)).toContain('You changed Row 2 (large), and somebody else took it out. Take it out Keep it')
    expect(show('large', null, 'DE | any | team')).toContain('You took out Row 2 (large), and somebody else changed it since then.')
  })
})

describe('trying a table', () => {
  test('typed texts become the values of the fields, and what is no value is named', () => {
    const shape: ObjectData = { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, isNew: { type: 'boolean' }, customer: { type: 'object', properties: { country: { type: 'string' }, orders: { type: 'integer' } } } } }
    const read = (typed: Record<string, string>, from = shape) => caseOf(from, fieldPlaces(from), typed)
    expect(read({ amount: '12.50', isNew: 'false', 'customer.country': 'DE', 'customer.orders': '' })).toEqual({ input: { amount: '12.50', isNew: false, customer: { country: 'DE' } }, wrong: new Set() })
    expect(read({ amount: 'much', 'customer.orders': '1.5' })).toEqual({ input: {}, wrong: new Set(['amount', 'customer.orders']) })
    // the input has to have a manager, and nobody is one
    const withManager: ObjectData = { type: 'object', properties: { manager: { type: 'string', nullable: true }, amount: { type: 'string', format: 'decimal' } }, required: ['manager', 'amount'] }
    expect(read({ amount: '12.50' }, withManager).input).toEqual({ amount: '12.50', manager: null })
    expect(read({ manager: 'Ada' }, withManager).input).toEqual({ manager: 'Ada' })
  })

  test('the table on the page decides, and not the one that was saved', () => {
    const ask = (country: string, amount: string, changed = draft) => answerTable({ rule, draft: changed, cases: [{ input: { country, amount }, at: '2027-03-01T12:00:00Z' }] }).results?.[0]
    expect(ask('CH', '1000.00')).toEqual({ ok: true, row: 'swiss', output: { by: 'board' } })
    expect(ask('CH', '1000.00', write({ columns, draft }, [{ row: 2, column: 2, text: 'team' }], []))).toMatchObject({ output: { by: 'team' } })
    expect(ask('CH', '1000.00', { ...draft, rows: draft.rows.slice(0, 2) })).toMatchObject({ ok: false, code: 'no_row' })
    expect(ask('CH', '1000.00', write({ columns, draft }, [{ row: 2, column: 2, text: 'nobody' }], []))).toBeUndefined()
  })

  test('the same decision: an amount with other digits is the same, and what nobody decided then is not judged', () => {
    expect(isSameDecision({ limit: '5000', by: 'team' }, { limit: '5000.00', by: 'team', days: 3 })).toBe(true)
    expect(isSameDecision({ limit: '5000' }, { limit: '500' })).toBe(false)
    expect(isSameDecision({ limit: '5000.10' }, { limit: '5000.1' })).toBe(true)
    expect(isSameDecision({ approvers: ['a', 'b'] }, { approvers: ['b', 'a'] })).toBe(false)
    expect(isSameDecision({ days: 3 }, {})).toBe(false)
  })
})
