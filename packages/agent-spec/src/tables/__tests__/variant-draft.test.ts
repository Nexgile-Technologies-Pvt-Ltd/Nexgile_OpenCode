import { describe, expect, test } from 'bun:test'
import { type Rule, RuleSchema, type Table } from '../../schema/rules.ts'
import { addColumn, besideBasis, changeColumn, columnsOf, countOf, draftOf, followBasis, fromView, looked, newVariant, readDraft, removeColumn, renameRow, type TableDraft, sidesOf, viewOf, withVariant } from '../index.ts'
import { allInOne, BASIS, COUNTRIES, ruleWith } from './countries.ts'

const rule = allInOne()
const columns = columnsOf(rule)
const draft = draftOf(rule)
const [, amount, reason, result, role] = ['region', 'amount', 'reason', 'result', 'role'].map((name) => columns.findIndex((column) => column.name === name || column.name.endsWith(name)))
const variantOf = (of: TableDraft, id: string) => of.variants!.of.find((one) => one.id === id)!
/** Somebody types into a cell of a variant. */
const typed = (of: TableDraft, id: string, row: string, column: number, text: string): TableDraft => {
  const view = viewOf(of, id)
  const place = view.rows.findIndex((one) => one.id === row)
  return fromView(of, id, { ...view, rows: view.rows.with(place, { ...view.rows[place]!, cells: view.rows[place]!.cells.with(column, text) }) })
}
const inBasis = (of: TableDraft, row: string, column: number, text: string): TableDraft => {
  const place = of.rows.findIndex((one) => one.id === row)
  return { ...of, rows: of.rows.with(place, { ...of.rows[place]!, cells: of.rows[place]!.cells.with(column, text) }) }
}
/** What the file says after somebody edited the table and saved it. */
const saved = (of: TableDraft): Rule => {
  const { table, mistakes, variants } = readDraft(rule, of)
  expect([mistakes.filter(({ severity }) => severity === 'error'), variants]).toEqual([[], []])
  const { input, output } = sidesOf(rule, of)
  return RuleSchema.parse({ ...rule, input, output, table })
}

describe('a variant while somebody edits it', () => {
  test('a table that nobody changed is the same file again', () => {
    expect(readDraft(rule, draft).table).toEqual(rule.table)
    expect(JSON.stringify(readDraft(rule, draft).table)).toBe(JSON.stringify(rule.table))
    // a table without variants does not know the word
    expect(draftOf(ruleWith(BASIS)).variants).toBeUndefined()
    expect(readDraft(ruleWith(BASIS), draftOf(ruleWith(BASIS))).table).not.toHaveProperty('variants')
  })

  test('its whole table is the one that the country had, and rows of the basis are the very same', () => {
    for (const [code, { title, table }] of Object.entries(COUNTRIES)) {
      const view = viewOf(draft, title.toLowerCase())
      expect([code, view.rows.map(({ cells }) => cells)]).toEqual([code, draftOf(ruleWith(table)).rows.map(({ cells }) => cells)])
      expect(view.otherwise).toEqual(draftOf(ruleWith(table)).otherwise)
      expect(view.variants).toBeUndefined()
    }
    expect(viewOf(draft, 'austria').rows[2]).toBe(draft.rows[2]!)
    expect(viewOf(draft, null).rows).toBe(draft.rows)
    expect(viewOf(draft, 'nobody').rows).toBe(draft.rows)
  })

  test('a changed cell belongs to the variant with what the basis said, and the same text as in the basis takes it out again', () => {
    const next = typed(draft, 'belgium', 'small', amount!, '<= 400.00')
    expect(variantOf(next, 'belgium').changed.small).toMatchObject({ cells: columns.map((_, index) => (index === amount ? '<= 400.00' : null)), note: null })
    expect(besideBasis(next, 'belgium').get('small')).toMatchObject({ isOwn: false, basis: columns.map((_, index) => (index === amount ? draft.rows[0]!.cells[amount!] : null)) })
    expect(next.rows).toBe(draft.rows)
    const file = saved(next).table!.variants!.of.find(({ id }) => id === 'belgium')!
    expect(file).toMatchObject({ cells: { small: { when: { amount: { at_most: '400.00' } }, basis: { when: { amount: { at_most: '500.00' } } } } }, state: 'draft' })
    // nobody else's approval is touched
    expect(saved(next).table!.variants!.of.filter(({ id }) => id !== 'belgium')).toEqual(rule.table.variants.of.filter(({ id }) => id !== 'belgium'))
    const back = typed(next, 'belgium', 'small', amount!, draft.rows[0]!.cells[amount!]!)
    expect(variantOf(back, 'belgium')).toEqual(variantOf(draft, 'belgium'))
    expect(saved(back).table).toEqual(rule.table)
  })

  test('with its columns known, the same value in another way of writing is no difference', () => {
    const view = viewOf(draft, 'belgium')
    const write = (row: number, column: number, text: string) => fromView(draft, 'belgium', { ...view, rows: view.rows.with(row, { ...view.rows[row]!, cells: view.rows[row]!.cells.with(column, text) }) }, columns)
    const [small, medium] = [draft.rows[0]!.cells[amount!]!, draft.rows[1]!.cells[amount!]!]
    expect([small, medium]).toEqual(['<= 500.00', '> 500.00 and <= 2000.00'])
    for (const [row, text] of [[0, '<= 500'], [0, '<=500.0'], [1, '> 500 and <= 2000']] as const) expect([text, variantOf(write(row, amount!, text), 'belgium').changed]).toEqual([text, {}])
    // another value, and one that nobody can read, are its own
    for (const text of ['<= 5000', '< 500.00', '<= 50', 'cheap']) expect([text, Object.keys(variantOf(write(0, amount!, text), 'belgium').changed)]).toEqual([text, ['small']])
    // what somebody wrote and left alone stays theirs, also when the basis says the same meanwhile
    const own = write(0, amount!, '<= 400.00')
    const later = inBasis(own, 'small', amount!, '<= 400')
    const next = viewOf(later, 'belgium')
    expect(Object.keys(variantOf(fromView(later, 'belgium', { ...next, rows: next.rows.with(1, { ...next.rows[1]!, note: 'x' }) }, columns), 'belgium').changed)).toEqual(['small', 'medium'])
  })

  test('rows that only it has, rows that it does not have, and what holds in all other cases', () => {
    const view = viewOf(draft, 'belgium')
    const more = fromView(draft, 'belgium', { ...view, rows: [view.rows[0]!, { id: 'row-1', cells: columns.map((_, index) => (index === result ? 'pay' : index === reason ? 'too late' : index === role ? '' : 'any')), note: 'Until 2028.' }, ...view.rows.slice(1, 3)] })
    expect(variantOf(more, 'belgium')).toMatchObject({ rows: [{ id: 'row-1', before: 'medium', note: 'Until 2028.' }], without: ['late'], changed: {} })
    expect(countOf(variantOf(more, 'belgium'))).toEqual({ cells: 0, more: 1, less: 1 })
    expect(viewOf(more, 'belgium').rows.map(({ id }) => id)).toEqual(['small', 'row-1', 'medium', 'large'])
    const others = fromView(more, 'belgium', { ...viewOf(more, 'belgium'), otherwise: columns.map((_, index) => (index === result ? 'refuse' : '')) })
    expect(saved(others).table!.variants!.of.find(({ id }) => id === 'belgium')).toMatchObject({ rows: [{ id: 'row-1', before: 'medium', when: { reason: 'too late' }, then: { result: 'pay' }, note: 'Until 2028.' }], without: ['late'], otherwise: { then: { result: 'refuse' } } })
    // the basis has something there, and this variant nothing
    const basis = { ...draft, otherwise: columns.map((_, index) => (index === result ? 'refuse' : '')) }
    const none = fromView(basis, 'belgium', { ...viewOf(basis, 'belgium'), otherwise: null })
    expect(variantOf(none, 'belgium').otherwise).toBe('none')
    expect(viewOf(none, 'belgium').otherwise).toBeNull()
  })

  test('where the first row holds, a row that was moved is one of the variant', () => {
    const byPlace: TableDraft = { ...draft, fits: 'first' }
    const { rows, otherwise } = viewOf(byPlace, 'belgium')
    const moved = fromView(byPlace, 'belgium', { rows: [rows[3]!, rows[0]!, rows[1]!, rows[2]!], otherwise })
    expect(variantOf(moved, 'belgium')).toMatchObject({ without: ['late'], rows: [{ before: 'small', cells: rows[3]!.cells }] })
    expect(viewOf(moved, 'belgium').rows.map(({ cells }) => cells)).toEqual([rows[3]!, rows[0]!, rows[1]!, rows[2]!].map(({ cells }) => cells))
    // the name is free: a row of the basis and one of the variant are never mixed up
    expect(variantOf(moved, 'belgium').rows[0]!.id).toBe('late-2')
    // where the place says nothing, nothing is different
    expect(variantOf(fromView(draft, 'belgium', { rows: [rows[3]!, rows[0]!, rows[1]!, rows[2]!], otherwise }), 'belgium')).toEqual(variantOf(draft, 'belgium'))
  })

  test('the basis changes a cell for which a variant has its own value: it is said until somebody has looked', () => {
    const next = inBasis(draft, 'small', amount!, '<= 450.00')
    // the others follow without a word
    expect(viewOf(next, 'spain').rows[0]!.cells[amount!]).toBe('<= 450.00')
    expect(viewOf(next, 'austria').rows[0]!.cells[amount!]).toBe('<= 300.00')
    expect(besideBasis(next, 'austria').get('small')).toMatchObject({ basis: { [amount!]: '<= 450.00' }, was: { [amount!]: draft.rows[0]!.cells[amount!] } })
    const cell = { row: 'small', column: amount! }
    expect(besideBasis(looked(next, 'austria', { row: 'medium', column: amount! }), 'austria').get('small')!.was[amount!]).not.toBeNull()
    for (const one of [looked(next, 'austria', cell), looked(next, 'austria')]) {
      expect(besideBasis(one, 'austria').get('small')!.was.every((was) => was === null)).toBe(true)
      expect(viewOf(one, 'austria').rows).toEqual(viewOf(next, 'austria').rows)
    }
    // the file says it too, for whoever opens the table later
    expect(saved(next).table!.variants!.of.find(({ id }) => id === 'austria')!.cells!.small!.basis).toEqual(rule.table.variants.of.find(({ id }) => id === 'austria')!.cells!.small!.basis)
    // the basis came to the value of the variant: nothing to look at, and the variant keeps its own word
    expect(besideBasis(inBasis(draft, 'small', amount!, '<= 300.00'), 'austria').get('small')!.was[amount!]).toBeNull()
  })

  test('a row goes out of the basis: whoever changed something in it keeps it, and the others lose it', () => {
    const { draft: next, kept } = followBasis(draft, { ...draft, rows: draft.rows.filter(({ id }) => id !== 'small') })
    expect(kept.map(({ variant, row }) => `${variant} ${row}`).sort()).toEqual(['austria small', 'denmark small', 'italy small'])
    expect(viewOf(next, 'austria').rows).toEqual(viewOf(draft, 'austria').rows)
    expect(viewOf(next, 'denmark').rows.map(({ id }) => id)).toEqual(viewOf(draft, 'denmark').rows.map(({ id }) => id))
    expect(viewOf(next, 'spain').rows.map(({ id }) => id)).toEqual(['medium', 'large', 'late'])
    expect(variantOf(next, 'austria').changed).not.toHaveProperty('small')
    expect(variantOf(next, 'spain')).toBe(variantOf(draft, 'spain'))
    // a variant that left the row out has nothing to leave out any more
    const { draft: other, kept: none } = followBasis(draft, { ...draft, rows: draft.rows.filter(({ id }) => id !== 'late') })
    expect(none.map(({ variant }) => variant)).toEqual(['netherlands'])
    expect(variantOf(other, 'france').without).toEqual([])
    expect(readDraft(rule, other).variants).toEqual([])
    // nothing went: nothing is done
    expect(followBasis(draft, inBasis(draft, 'small', amount!, '1')).kept).toEqual([])
  })

  test('columns and names of rows change for all variants at once', () => {
    const renamed = renameRow(draft, 0, 'tiny')
    expect(Object.keys(variantOf(renamed, 'austria').changed)).toContain('tiny')
    expect(viewOf(renamed, 'austria').rows[0]!.cells).toEqual(viewOf(draft, 'austria').rows[0]!.cells)
    expect(saved(renamed).table!.variants!.of.every(({ cells = {} }) => !Object.hasOwn(cells, 'small'))).toBe(true)

    const gone = removeColumn(columns, draft, amount!)
    expect(variantOf(gone, 'italy').changed).toEqual({})
    expect(variantOf(gone, 'switzerland').rows.every(({ cells }) => cells.length === columns.length - 1)).toBe(true)
    const other = changeColumn(columns, draft, role!, { ...columns[role!]!, name: 'who' })
    expect(saved(other).table!.variants!.of.find(({ id }) => id === 'spain')).toMatchObject({ cells: { large: { then: { who: 'head-of-spain' }, basis: { then: { who: 'board' } } } } })
    const { draft: wider, place } = addColumn(columns, draft, { kind: 'output', name: 'days', schema: { type: 'integer' }, isRequired: false })
    expect(variantOf(wider, 'austria').changed.small!.cells[place]).toBeNull()
    expect(viewOf(wider, 'switzerland').rows.every(({ cells }) => cells.length === columns.length + 1)).toBe(true)
  })

  test('a new variant is as the basis, and nobody has approved it', () => {
    const more: TableDraft = { ...draft, variants: { ...draft.variants!, of: [...draft.variants!.of, newVariant('sweden', 'Sweden', ['SE'])] } }
    expect(viewOf(more, 'sweden').rows).toEqual([...draft.rows])
    expect(saved(more).table!.variants!.of.at(-1)).toEqual({ id: 'sweden', title: 'Sweden', values: ['SE'], state: 'draft' })
    // the first one of a table
    const plain = draftOf(ruleWith(BASIS))
    const first = readDraft(ruleWith(BASIS), { ...plain, variants: { by: 'customer.region', whenNone: 'refuse', of: [newVariant('sweden', 'Sweden', ['SE'])] } })
    expect(first.table!.variants).toEqual({ by: 'customer.region', when_none: 'refuse', of: [{ id: 'sweden', title: 'Sweden', values: ['SE'], state: 'draft' }] })
    // the last one goes, and so does the word
    expect(readDraft(rule, { ...draft, variants: { ...draft.variants!, of: [] } }).table).not.toHaveProperty('variants')
  })
})

describe('what is wrong with a variant is said where it stands', () => {
  test('a cell that nobody can read, in the place that it has in the whole table of the variant', () => {
    const next = typed(typed(draft, 'switzerland', 'mind', reason!, 'too, laet'), 'austria', 'small', amount!, 'about 300')
    const { table, mistakes } = readDraft(rule, next)
    expect(table).toBeNull()
    expect(mistakes.map(({ variant, row, column, severity }) => [variant, row, column, severity])).toEqual(expect.arrayContaining([
      ['austria', 0, amount, 'error'],
      ['switzerland', viewOf(next, 'switzerland').rows.findIndex(({ id }) => id === 'mind'), reason, 'error'],
    ]))
    // the basis has none
    expect(mistakes.every(({ variant }) => variant !== undefined)).toBe(true)
  })

  test('names, values, and the field that chooses', () => {
    const wrong = (of: TableDraft) => readDraft(rule, of).variants.map(({ variant, about }) => `${variant} ${about}`)
    const austria = variantOf(draft, 'austria')
    expect(wrong(withVariant(draft, { ...austria, title: ' ' }))).toEqual(['austria title'])
    expect(wrong(withVariant(draft, { ...austria, values: [' '] }))).toEqual(['austria values'])
    // two of them hold for the same value: it is said at one of them, with the name of the other one
    const twice = readDraft(rule, withVariant(draft, { ...austria, values: ['AT', 'ch'] })).variants
    expect(twice).toEqual([{ variant: 'switzerland', about: 'values', message: 'The variants "Austria" and "Switzerland" both hold for the value "CH". Large and small letters are the same. Leave it to one of them.' }])
    expect(wrong({ ...draft, variants: { ...draft.variants!, by: '' } })).toEqual(['null by'])
    expect(wrong({ ...draft, variants: { ...draft.variants!, by: 'customer.town' } })).toEqual(['null by'])
    expect(wrong(withVariant(draft, { ...austria, note: 'x'.repeat(5_000) }))).toEqual(['austria note'])
  })

  test('values are of the kind of the field: numbers for a number, yes and no for a yes or no', () => {
    const table: Table = { rows: [{ id: 'all', when: {}, then: { days: 3 } }] }
    const by = (type: 'integer' | 'boolean') => ({ ...rule, input: { type: 'object' as const, properties: { tier: { type } }, required: ['tier'] }, output: { type: 'object' as const, properties: { days: { type: 'integer' as const } }, required: ['days'] }, table })
    const of = (type: 'integer' | 'boolean', values: string[]) => readDraft(by(type), { ...draftOf(by(type)), variants: { by: 'tier', whenNone: 'basis', of: [newVariant('one', 'One', values)] } })
    expect(of('integer', ['1', ' 20 ']).table!.variants!.of[0]!.values).toEqual([1, 20])
    expect(of('integer', ['1', 'two']).variants).toMatchObject([{ variant: 'one', about: 'values', message: '"two" is no whole number.' }])
    expect(of('boolean', ['yes']).table!.variants!.of[0]!.values).toEqual([true])
    expect(of('boolean', ['maybe']).variants).toMatchObject([{ about: 'values' }])
  })

  test('the check looks at the part that is shown', () => {
    // Austria has a gap from 300 to 350 that the basis does not have
    const next = typed(draft, 'austria', 'medium', amount!, '> 350.00 and <= 2000.00')
    expect(readDraft(rule, next).check.gaps).toEqual([])
    expect(readDraft(rule, next, { variant: 'austria' }).check.gaps).toHaveLength(1)
    expect(readDraft(rule, next, { variant: 'italy' }).check.gaps).toEqual([])
    const over = typed(draft, 'austria', 'small', amount!, '<= 400.00')
    expect(readDraft(rule, over, { variant: 'austria' }).check.overlaps).toHaveLength(1)
    expect(readDraft(rule, over).check.overlaps).toEqual([])
  })
})
