/** A table in which several rows may fit, while somebody edits it: another way to read it, the order of what is more important, the name of the list, and two people. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { FITS, type Fits, type Rule, RuleSchema } from '../../schema/index.ts'
import { addColumn, changeColumn, changeFits, changeWhole, checkRule, columnsIn, draftOf, hasNewNames, joinDrafts, newNames, readDraft, sidesOf, type TableDraft, wholeIn } from '../index.ts'

const { rules } = fixture('delays')
const [points, level, reasons, people, credit, signs] = ['points', 'level', 'reasons', 'people', 'credit', 'signs'].map((name) => rules[`delay-${name}`]!) as [Rule, Rule, Rule, Rule, Rule, Rule]
/** The rule as it is after somebody saved the draft, read by the format as every file is. */
const saved = (rule: Rule, draft: TableDraft): Rule => {
  const { table, mistakes, problem } = readDraft(rule, draft)
  if (!table) throw new Error(problem ?? JSON.stringify(mistakes))
  return RuleSchema.parse({ ...rule, ...sidesOf(rule, draft), table })
}
const wrong = (rule: Rule, draft: TableDraft) => readDraft(rule, draft).problem
const outputOf = ({ output }: Pick<Rule, 'output'>) => output as unknown
/** One result gets another description. */
const setColumn = (rule: Rule, draft: TableDraft, name: string, next: Partial<Parameters<typeof changeColumn>[3]>): TableDraft => {
  const columns = columnsIn(rule, draft)
  const place = columns.findIndex((one) => one.name === name && one.kind === 'output')
  const { schema, isRequired, order } = columns[place]!
  return changeColumn(columns, draft, place, { name, schema, isRequired, ...(order && { order }), ...next })
}

describe('a table that nobody changed', () => {
  test('is the same rule again, with its list, its order and its number', () => {
    for (const rule of Object.values(rules)) expect(saved(rule, draftOf(rule))).toEqual(rule)
  })
  test('shows what one row gives, and never the list around it', () => {
    const results = (rule: Rule) => columnsIn(rule, draftOf(rule)).filter(({ kind }) => kind === 'output').map(({ name }) => name)
    expect([points, level, reasons, people, credit, signs].map(results)).toEqual([['points'], ['level'], ['weight', 'reason'], ['people'], ['credit', 'currency'], []])
    expect([reasons, people, signs, points].map((rule) => wholeIn(rule, draftOf(rule))?.name ?? null)).toEqual(['reasons', 'people', 'signs', null])
  })
})

describe('another way to read the table', () => {
  test('one row at a time becomes each of the other ways, and back it is the same rule', () => {
    const first = saved(points, changeFits(points, draftOf(points), 'first'))
    expect(first.output).toEqual(points.output)
    for (const fits of FITS) {
      const draft = changeFits(first, draftOf(first), fits)
      const rule = saved(first, draft)
      expect([rule.table!.fits, checkRule(rule).errors]).toEqual([fits, []])
      // counted rows give nothing, so what they gave is gone, and it says so by being empty
      if (fits !== 'count') expect(saved(first, changeFits(first, draft, 'first'))).toEqual(first)
    }
  })
  test('one result becomes a list of values under its own name, and several a list of objects', () => {
    expect(outputOf(saved(points, changeFits(points, draftOf(points), 'list')))).toEqual({ type: 'object', properties: { points: { type: 'array', items: { type: 'integer', title: 'Points' } } }, required: ['points'] })
    const both = { ...credit, table: { ...credit.table!, fits: 'first' as const } }
    const list = saved(both, changeFits(both, draftOf(both), 'list_by_row'))
    expect(outputOf(list)).toEqual({ type: 'object', properties: { results: { type: 'array', items: { type: 'object', properties: credit.output.properties, required: credit.output.required } } }, required: ['results'] })
  })
  test('from one list to another one, the name of the list stays', () => {
    const next = saved(reasons, changeFits(reasons, draftOf(reasons), 'list_by_row'))
    expect([next.output, next.table!.order]).toEqual([reasons.output, undefined])
  })
  test('what is more important begins in the order of the choices, or of the rows', () => {
    const orderOf = (rule: Rule, fits: Fits) => saved(rule, changeFits(rule, draftOf(rule), fits)).table!.order
    expect(orderOf({ ...level, table: { ...level.table!, fits: 'first', order: undefined } } as Rule, 'priority')).toEqual({ level: ['later', 'today', 'now'] })
    expect(orderOf(points, 'list_by_priority')).toEqual({ points: [10, 30, 20, 25] })
  })
  test('texts, two numbers and a number that may be nothing cannot become one number', () => {
    expect(wrong(level, changeFits(level, draftOf(level), 'sum'))).toBe('not_one_number')
    const two = addColumn(columnsIn(points, draftOf(points)), draftOf(points), { kind: 'output', name: 'days', schema: { type: 'integer' }, isRequired: false }).draft
    expect(wrong(points, two)).toBe('not_one_number')
    const nothing = setColumn(points, draftOf(points), 'points', { schema: { type: 'integer', nullable: true } })
    expect([wrong(points, nothing), wrong(points, changeFits(points, nothing, 'first'))]).toEqual(['may_be_nothing', null])
  })
  test('without an order nobody knows what is more important, and a value that has no place in it is a mistake at its row', () => {
    const { order: _order, ...column } = columnsIn(level, draftOf(level)).at(-1)!
    const none = { ...draftOf(level), columns: columnsIn(level, draftOf(level)).with(-1, column) }
    expect(wrong(level, none)).toBe('no_order')
    const short = readDraft(level, setColumn(level, draftOf(level), 'level', { order: ['now'] }))
    expect([short.table, short.mistakes.length > 0, short.mistakes.every(({ row, column: at }) => typeof row === 'number' && at === columnsIn(level, draftOf(level)).length - 1)]).toEqual([null, true, true])
  })
})

describe('another name', () => {
  test('for a list of values goes to its rows, and for a list of objects only the list has it', () => {
    const plain = changeWhole(people, draftOf(people), { name: 'who', schema: { type: 'array', items: { type: 'string' }, title: 'Who hears of it' } })
    const rule = saved(people, plain)
    expect([Object.keys(rule.output.properties), Object.keys(rule.table!.rows[0]!.then), rule.output.properties.who!.title]).toEqual([['who'], ['who'], 'Who hears of it'])
    expect([...newNames(people, plain).output]).toEqual([['people', 'who']])
    const objects = changeWhole(reasons, draftOf(reasons), { ...wholeIn(reasons, draftOf(reasons))!, name: 'why' })
    const other = saved(reasons, objects)
    expect([Object.keys(other.output.properties), other.table]).toEqual([['why'], reasons.table])
    expect([hasNewNames(newNames(reasons, objects)), hasNewNames(newNames(reasons, draftOf(reasons)))]).toEqual([true, false])
  })
  test('for a result goes into the order too', () => {
    const { table } = saved(reasons, setColumn(reasons, draftOf(reasons), 'weight', { name: 'how_bad' }))
    expect([table!.order, table!.rows[0]!.then.how_bad]).toEqual([{ how_bad: ['high', 'middle', 'low'] }, 'middle'])
  })
})

describe('two people change one table', () => {
  /** What the other person wrote is saved, and mine goes on from there. */
  const join = (rule: Rule, mine: TableDraft, theirs: TableDraft) => {
    const next = saved(rule, theirs)
    const side = (of: Rule) => ({ columns: columnsIn(of, draftOf(of)), draft: draftOf(of) })
    const joined = joinDrafts(side(rule), mine, side(next))
    return { ...joined, table: saved(next, joined.draft).table! }
  }
  test('one changed the way and the other a cell: both are there', () => {
    const draft = draftOf(points)
    const cell = { ...draft, rows: draft.rows.with(0, { ...draft.rows[0]!, cells: draft.rows[0]!.cells.with(-1, '15') }) }
    for (const [mine, theirs] of [[changeFits(points, draft, 'largest'), cell], [cell, changeFits(points, draft, 'largest')]] as const) {
      const { table, both } = join(points, mine, theirs)
      expect([both, table.fits, table.rows[0]!.then]).toEqual([[], 'largest', { points: 15 }])
    }
  })
  test('both chose another way: what I chose stays, and it is said', () => {
    const { draft, both } = join(points, changeFits(points, draftOf(points), 'largest'), changeFits(points, draftOf(points), 'smallest'))
    expect([draft.fits, both.length, both[0]?.row]).toEqual(['largest', 1, null])
  })
  test('the order of the other person comes along', () => {
    const other = setColumn(level, draftOf(level), 'level', { order: ['now', 'later', 'today'] })
    expect(join(level, draftOf(level), other).table.order).toEqual({ level: ['now', 'later', 'today'] })
    // and mine is there when only I changed it, also beside a cell of theirs
    const cell = { ...draftOf(level), rows: draftOf(level).rows.with(0, { ...draftOf(level).rows[0]!, note: 'Look at once.' }) }
    const { table } = join(level, other, cell)
    expect([table.order, table.rows[0]!.note]).toEqual([{ level: ['now', 'later', 'today'] }, 'Look at once.'])
  })
})
