/** Other columns and other names in a table: what follows them, and what stays letter for letter. */
import { describe, expect, test } from 'bun:test'
import type { Rule } from '../../schema/rules.ts'
import { addColumn, changeColumn, columnsIn, columnsOf, draftOf, fieldsUsed, joinDrafts, newNames, readDraft, removeColumn, renameRow, sidesOf, type TableDraft, withNewFields } from '../index.ts'

const rule: Pick<Rule, 'id' | 'input' | 'output' | 'table'> = {
  id: 'who-approves',
  input: {
    type: 'object',
    description: 'What is known.',
    properties: { country: { type: 'string', title: 'Land' }, amount: { type: 'string', format: 'decimal' }, currency: { type: 'string' } },
    required: ['country', 'amount', 'currency'],
  },
  output: { type: 'object', properties: { by: { type: 'string' }, why: { type: 'string' } }, required: ['by'] },
  table: {
    rows: [
      { id: 'small', when: { amount: { less: '1000.00' } }, then: { by: 'team', why: 'only ${input.amount} ${input.currency}' } },
      { id: 'at-home', when: { country: ['DE', 'AT'], amount: { expr: 'decimal(${input.amount}) >= 1000 and ${ input.currency } == "EUR"' } }, then: { by: 'finance' }, note: 'Since the audit.' },
      { id: 'others', when: { country: { expr: 'not one_of(${input.country}, "DE", "AT")' }, amount: { at_least: '1000.00' } }, then: { by: 'board' } },
    ],
    otherwise: { by: '${input.country}' },
  },
}
const draft = draftOf(rule)
const columns = columnsOf(rule)
const placeOf = (of: TableDraft, name: string) => columnsIn(rule, of).findIndex((column) => column.name === name)
const change = (of: TableDraft, name: string, next: Partial<Parameters<typeof changeColumn>[3]>) => {
  const all = columnsIn(rule, of)
  const { schema, isRequired } = all[placeOf(of, name)]!
  return changeColumn(all, of, placeOf(of, name), { name, schema, isRequired, ...next })
}
const errorsIn = (of: TableDraft) => readDraft(rule, of).mistakes.filter(({ severity }) => severity === 'error').map(({ row, column, message }) => `${row}:${column} ${message}`)

describe('other columns', () => {
  test('a new condition says "any" in the rows that are there, so the table decides as before; a new result has to be written', () => {
    const { draft: more, place } = addColumn(columns, draft, { kind: 'input', name: 'vip', schema: { type: 'boolean', title: 'Important customer' }, isRequired: true })
    expect(place).toBe(3)
    // the two sides and nothing else of the rule, also when no column is different
    expect(sidesOf(rule, draft)).toEqual({ input: rule.input, output: rule.output })
    expect(columnsIn(rule, more).map(({ name }) => name)).toEqual(['country', 'amount', 'currency', 'vip', 'by', 'why'])
    expect(more.rows.map(({ cells }) => cells[3])).toEqual(['any', 'any', 'any'])
    expect(more.otherwise).toEqual(['', '', '', '', '${input.country}', ''])
    // every row is the one of the file, letter for letter
    expect(readDraft(rule, more).table).toEqual(rule.table!)
    expect(sidesOf(rule, more)).toEqual({ input: { ...rule.input, properties: { ...rule.input.properties, vip: { type: 'boolean', title: 'Important customer' } }, required: ['country', 'amount', 'currency', 'vip'] }, output: rule.output })

    const all = columnsIn(rule, more)
    const { draft: twice, place: last } = addColumn(all, more, { kind: 'output', name: 'days', schema: { type: 'integer' }, isRequired: true })
    expect(last).toBe(6)
    expect(errorsIn(twice)).toEqual(['0:6 Every row has to give this result.', '1:6 Every row has to give this result.', '2:6 Every row has to give this result.', 'otherwise:6 Every row has to give this result.'])
    // right behind another one, when it is of the same kind
    expect(addColumn(columns, draft, { kind: 'input', name: 'x', schema: { type: 'string' }, isRequired: false }, 0).place).toBe(1)
    expect(addColumn(columns, draft, { kind: 'output', name: 'x', schema: { type: 'string' }, isRequired: false }, 0).place).toBe(5)
  })

  test('the first columns of a table that has none', () => {
    const empty = { id: 'new', input: { type: 'object' as const, properties: {} }, output: { type: 'object' as const, properties: {} }, table: { rows: [] } }
    const none = draftOf(empty)
    expect(readDraft(empty, none).problem).toBe('no_results')
    const { draft: one } = addColumn([], none, { kind: 'output', name: 'by', schema: { type: 'string' }, isRequired: true })
    expect(readDraft(empty, one).problem).toBe('no_rows')
    const { draft: two, place } = addColumn(columnsIn(empty, one), one, { kind: 'input', name: 'country', schema: { type: 'string' }, isRequired: true })
    expect(place).toBe(0)
    expect(sidesOf(empty, two)).toEqual({ input: { type: 'object', properties: { country: { type: 'string' } }, required: ['country'] }, output: { type: 'object', properties: { by: { type: 'string' } }, required: ['by'] } })
    const { table, problem } = readDraft(empty, { ...two, rows: [{ id: 'row-1', cells: ['DE', 'team'], note: '' }] })
    expect([table, problem]).toEqual([{ rows: [{ id: 'row-1', when: { country: 'DE' }, then: { by: 'team' } }] }, null])
  })

  test('another name goes into every cell that uses the field, and nothing else is different', () => {
    const next = change(draft, 'amount', { name: 'sum' })
    expect(next.rows.map(({ cells }) => cells[1])).toEqual(['< 1000.00', 'decimal(${input.sum}) >= 1000 and ${ input.currency } == "EUR"', '>= 1000.00'])
    expect(next.rows[0]!.cells[4]).toBe('only ${input.sum} ${input.currency}')
    expect(newNames(rule, next)).toEqual({ input: new Map([['amount', 'sum']]), output: new Map(), rows: new Map() })
    const { table, mistakes } = readDraft(rule, next)
    expect(mistakes).toEqual([])
    expect(table!.rows[0]).toEqual({ id: 'small', when: { sum: { less: '1000.00' } }, then: { by: 'team', why: 'only ${input.sum} ${input.currency}' } })
    expect(Object.keys(table!.rows[1]!.when)).toEqual(['country', 'sum'])
    expect(table!.rows[2]!.when).toEqual({ country: { expr: 'not one_of(${input.country}, "DE", "AT")' }, sum: { at_least: '1000.00' } })
    expect(Object.keys(sidesOf(rule, next).input.properties)).toEqual(['country', 'sum', 'currency'])
    // and back again: nothing has another name
    expect(readDraft(rule, change(next, 'sum', { name: 'amount' })).table).toEqual(rule.table!)
    expect(newNames(rule, change(next, 'sum', { name: 'amount' })).input.size).toBe(0)
  })

  test('the field that holds the currency of an amount is found under its new name', () => {
    const money: Pick<Rule, 'id' | 'input' | 'output' | 'table'> = { ...rule, input: { type: 'object', properties: { fee: { type: 'string', format: 'decimal', currency_field: 'unit' }, unit: { type: 'string' } } }, table: { rows: [{ id: 'a', when: { unit: 'EUR' }, then: { by: 'x' } }] } }
    const next = changeColumn(columnsOf(money), draftOf(money), 1, { name: 'currency', schema: { type: 'string' }, isRequired: false })
    expect(sidesOf(money, next).input.properties).toEqual({ fee: { type: 'string', format: 'decimal', currency_field: 'currency' }, currency: { type: 'string' } })
    expect(readDraft(money, next).table).toEqual({ rows: [{ id: 'a', when: { currency: 'EUR' }, then: { by: 'x' } }] })
  })

  test('two columns change their names with each other', () => {
    const next = change(change(change(draft, 'by', { name: 'x' }), 'why', { name: 'by' }), 'x', { name: 'why' })
    expect(newNames(rule, next).output).toEqual(new Map([['by', 'why'], ['why', 'by']]))
    expect(readDraft(rule, next).table!.rows[0]!.then).toEqual({ why: 'team', by: 'only ${input.amount} ${input.currency}' })
    expect(sidesOf(rule, next).output).toEqual({ type: 'object', properties: { why: { type: 'string' }, by: { type: 'string' } }, required: ['why'] })
  })

  test('another type reads every cell again: what does not fit is a mistake at its cell', () => {
    const days: Pick<Rule, 'id' | 'input' | 'output' | 'table'> = { ...rule, input: { type: 'object', properties: { days: { type: 'string' } }, required: ['days'] }, table: { rows: [{ id: 'a', when: { days: '3' }, then: { by: 'x' } }, { id: 'b', when: { days: 'soon' }, then: { by: 'y' } }] } }
    const next = changeColumn(columnsOf(days), draftOf(days), 0, { name: 'days', schema: { type: 'integer' }, isRequired: true })
    const { mistakes } = readDraft(days, next)
    expect(mistakes.map(({ row, column, code }) => [row, column, code])).toEqual([[1, 0, 'wrong']])
    // a number and not the text "3"
    expect(readDraft(days, { ...next, rows: next.rows.slice(0, 1) }).table!.rows[0]!.when).toEqual({ days: 3 })
    // another title is no other type
    expect(readDraft(days, changeColumn(columnsOf(days), draftOf(days), 0, { name: 'days', schema: { type: 'string', title: 'Days', description: 'How many.' }, isRequired: true })).table).toEqual(days.table!)
  })

  test('without a column, its cells are gone, and an expression that uses it is a mistake', () => {
    const next = removeColumn(columns, draft, placeOf(draft, 'currency'))
    expect(columnsIn(rule, next).map(({ name }) => name)).toEqual(['country', 'amount', 'by', 'why'])
    expect(next.rows[1]!.cells).toEqual(['DE, AT', 'decimal(${input.amount}) >= 1000 and ${ input.currency } == "EUR"', 'finance', ''])
    expect(errorsIn(next).map((one) => one.slice(0, 3))).toEqual(['0:3', '1:1'])
    // the last result of the line for all other cases takes the line with it
    const alone = { ...rule, output: { type: 'object' as const, properties: { by: { type: 'string' as const }, x: { type: 'string' as const } } } }
    expect(removeColumn(columnsOf(alone), draftOf(alone), 3).otherwise).toBeNull()
    expect(readDraft(rule, columns.reduce((now) => removeColumn(columnsIn(rule, now), now, columnsIn(rule, now).length - 1), draft)).problem).toBe('no_results')
  })

  test('a new column with the name of one that went takes nothing from it', () => {
    const without = removeColumn(columns, { ...draft, otherwise: null }, 0)
    const { draft: next } = addColumn(columnsIn(rule, without), without, { kind: 'input', name: 'country', schema: { type: 'boolean' }, isRequired: false })
    const { table } = readDraft(rule, next)
    expect(table!.rows.some(({ when }) => 'country' in when)).toBe(false)
    expect(sidesOf(rule, next).input.required).toEqual(['amount', 'currency'])
  })

  test('another id for a row keeps what the row says', () => {
    const next = renameRow(draft, 1, 'neighbours')
    expect(newNames(rule, next).rows).toEqual(new Map([['at-home', 'neighbours']]))
    expect(readDraft(rule, next).table!.rows[1]).toEqual({ ...rule.table!.rows[1]!, id: 'neighbours' })
    expect(renameRow(next, 1, 'at-home')).toEqual(draft)
    expect(errorsIn(renameRow(draft, 1, 'small'))).toEqual(['1:id Row 1 has the name "small" too.'])
    expect(errorsIn(renameRow(draft, 1, 'At Home'))[0]).toContain('1:id An id has only small letters')
    // a row that takes the name of one that is gone
    const { rows } = readDraft(rule, renameRow({ ...draft, rows: draft.rows.slice(1) }, 0, 'small')).table!
    expect(rows[0]).toEqual({ ...rule.table!.rows[1]!, id: 'small' })
  })
})

describe('names in a text', () => {
  test('only the first name after the root is one', () => {
    const names = new Map([['a', 'b']])
    expect(withNewFields('${input.a} ${ input.a.x } ${input.ab} ${steps.a.output.a} ${output.a} input.a', 'input', names)).toBe('${input.b} ${ input.b.x } ${input.ab} ${steps.a.output.a} ${output.a} input.a')
    expect(withNewFields('${steps.a.output.a.a} ${steps.a-1.output.a}', 'steps.a.output', names)).toBe('${steps.a.output.b.a} ${steps.a-1.output.a}')
    expect(fieldsUsed('${steps.a.output.x} > ${steps.a.output.y.z} and ${steps.axoutput.q}', 'steps.a.output')).toEqual(['x', 'y'])
  })
})

describe('two people, and one of them changes the columns', () => {
  const side = (of: TableDraft) => {
    const { table, mistakes } = readDraft(rule, of)
    if (!table) throw new Error(JSON.stringify(mistakes))
    const next = { ...rule, ...sidesOf(rule, of), table }
    return { rule: next, columns: columnsOf(next), draft: draftOf(next) }
  }
  const before = { columns, draft }
  const typed = (of: TableDraft, row: number, column: number, text: string): TableDraft => ({ ...of, rows: of.rows.map((one, index) => (index === row ? { ...one, cells: one.cells.with(column, text) } : one)) })

  test('new names, a new column and a row go together with cells that somebody else wrote', () => {
    const mine = renameRow(addColumn(columnsIn(rule, change(draft, 'amount', { name: 'sum' })), change(draft, 'amount', { name: 'sum' }), { kind: 'input', name: 'vip', schema: { type: 'boolean' }, isRequired: true }).draft, 2, 'abroad')
    const theirs = side({ ...typed(typed(draft, 0, 1, '< 2000.00'), 2, 4, '${input.amount}'), rows: [...typed(typed(draft, 0, 1, '< 2000.00'), 2, 4, '${input.amount}').rows, { id: 'row-1', cells: ['CH', 'decimal(${input.amount}) == 1', 'any', 'board', ''], note: '' }] })
    const { draft: joined, both, gaveWay } = joinDrafts(before, mine, theirs)
    expect([both, gaveWay]).toEqual([[], []])
    expect(joined.columns!.map(({ name, was }) => [name, was])).toEqual([['country', 'country'], ['sum', 'amount'], ['currency', 'currency'], ['vip', undefined], ['by', 'by'], ['why', 'why']])
    expect(joined.rows.map(({ id, was }) => [id, was])).toEqual([['small', undefined], ['at-home', undefined], ['abroad', 'others'], ['row-1', undefined]])
    expect(joined.rows.map(({ cells }) => cells.join(' | '))).toEqual([
      'any | < 2000.00 | any | any | team | only ${input.sum} ${input.currency}',
      'DE, AT | decimal(${input.sum}) >= 1000 and ${ input.currency } == "EUR" | any | any | finance | ',
      'not (DE, AT) | >= 1000.00 | any | any | board | ${input.sum}',
      // somebody has to say what the new row does with a column that its writer did not know
      'CH | decimal(${input.sum}) == 1 | any |  | board | ',
    ])
    expect(newNames(theirs.rule, joined)).toEqual({ input: new Map([['amount', 'sum']]), output: new Map(), rows: new Map([['others', 'abroad']]) })
  })

  test('the columns of the other person come, also when I wrote cells', () => {
    const theirs = side(change(removeColumn(columns, draft, 4), 'amount', { name: 'sum' }))
    const { draft: joined, both, gaveWay } = joinDrafts(before, typed(draft, 0, 0, 'FR'), theirs)
    expect([both, gaveWay, joined.columns]).toEqual([[], [], undefined])
    expect(joined.rows[0]!.cells).toEqual(['FR', '< 1000.00', 'any', 'team'])
  })

  test('both changed the same column: what the other person wrote holds, and it is said', () => {
    const theirs = side(change(draft, 'country', { schema: { type: 'string', title: 'Country' } }))
    const { draft: joined, gaveWay } = joinDrafts(before, change(draft, 'country', { schema: { type: 'string', title: 'State' } }), theirs)
    expect([gaveWay, joined.columns]).toEqual([['Country'], undefined])
    // the same change twice is one
    expect(joinDrafts(before, change(draft, 'country', { schema: { type: 'string', title: 'Country' } }), theirs).gaveWay).toEqual([])
  })

  test('both gave the same new name', () => {
    const mine = renameRow(change(draft, 'amount', { name: 'sum' }), 1, 'home')
    const { draft: joined, both, gaveWay } = joinDrafts(before, mine, side(mine))
    expect([both, gaveWay, joined.columns, joined.rows.map(({ id, was }) => [id, was])]).toEqual([[], [], undefined, [['small', undefined], ['home', undefined], ['others', undefined]]])
  })

  test('a new name that somebody else has given to something else goes back to the old one', () => {
    const theirs = side({ ...addColumn(columns, draft, { kind: 'input', name: 'sum', schema: { type: 'integer' }, isRequired: false }).draft, rows: [...addColumn(columns, draft, { kind: 'input', name: 'sum', schema: { type: 'integer' }, isRequired: false }).draft.rows, { id: 'home', cells: ['any', 'any', 'any', '3', 'x', ''], note: '' }] })
    const { draft: joined, both, gaveWay } = joinDrafts(before, renameRow(change(draft, 'amount', { name: 'sum' }), 1, 'home'), theirs)
    expect([both, gaveWay]).toEqual([[], ['home', 'sum']])
    expect(joined.rows.map(({ id }) => id)).toEqual(['small', 'at-home', 'others', 'home'])
    expect((joined.columns ?? theirs.columns).map(({ name }) => name)).toEqual(['country', 'amount', 'currency', 'sum', 'by', 'why'])
    expect(joined.rows[1]!.cells[1]).toBe('decimal(${input.amount}) >= 1000 and ${ input.currency } == "EUR"')
  })

  test('I took a column out, and the other person wrote cells into it: it goes; they changed what it is: it stays', () => {
    const mine = removeColumn(columns, draft, 4)
    expect(joinDrafts(before, mine, side(typed(draft, 1, 4, 'because'))).draft.columns!.map(({ name }) => name)).toEqual(['country', 'amount', 'currency', 'by'])
    const { draft: joined, gaveWay } = joinDrafts(before, mine, side(typed(change(draft, 'why', { isRequired: false, schema: { type: 'string', title: 'Reason' } }), 1, 4, 'because')))
    expect([gaveWay, joined.columns, joined.rows[1]!.cells[4]]).toEqual([['Reason'], undefined, 'because'])
  })
})
