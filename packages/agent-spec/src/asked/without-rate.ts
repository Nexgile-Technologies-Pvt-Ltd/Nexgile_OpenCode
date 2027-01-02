/**
 * An invoice in dollars without an exchange rate (#2215): nobody has entered it yet, or the system that wrote it has lost it. Times nothing it is nothing, a sum goes on without it, and the turnover
 * looks right. So whoever asks for an amount with the rate of its row hears how many rows that rate left out. An invoice in the currency of the company is none of them: its rate is 1 (`RATE_IN_ROW`).
 */
import type { Expr } from '../expr/tree.ts'
import { mapColumns, partsOf, RATE_IN_ROW } from '../meanings/index.ts'
import type { Askable } from './askable.ts'
import type { AskedBeside } from './asked-beside.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { conditionsIn } from './forgotten-codes.ts'
import { placeOf, tablesOfSums } from './things.ts'
import { titleOf } from './unexplained.ts'

const at = { from: 0, to: 0 }
const call = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, ...at })
const not = (of: Expr): Expr => ({ kind: 'not', of, ...at })
const joined = (op: 'and' | 'or', all: readonly Expr[]): Expr | null => (all.length === 0 ? null : all.reduce((left, right) => ({ kind: 'logic', op, left, right, ...at })))
const compared = (op: '==' | '!=', left: Expr, right: Expr): Expr => ({ kind: 'compare', op, left, right, ...at })
const pathIn = (expr: Expr): string | null => (expr.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)
const sideOf = (path: string): string => path.slice(0, path.indexOf('.'))

/** In the note of an answer that left amounts out. */
export const NO_RATE = 'have no exchange rate'
type RateCall = Extract<Expr, { kind: 'call' }>
const ratesIn = (expr: Expr | null): RateCall[] => (expr === null ? [] : [...partsOf(expr)].flatMap((part) => (part.kind === 'call' && part.name === RATE_IN_ROW ? [part] : [])))

/** The rows whose amount is in another currency, and where nothing says what it is worth. Where the map names both currencies itself, that is every row without a rate. */
function withoutIt([rate, ...sides]: readonly Expr[]): Expr {
  const holders = sides.filter((side) => side.kind === 'reference')
  const isNone = joined('or', [call('is_missing', [rate!]), compared('==', rate!, { kind: 'literal', type: 'whole', value: '0', ...at })])!
  const areOther = holders.length === 0 ? [] : [...holders.map((side) => not(call('is_missing', [side]))), not(compared('==', sides[0]!, sides[1]!))]
  return joined('and', [...areOther, isNone])!
}

const hasNone = (expr: Expr): boolean => ratesIn(expr).length === 0
/** The same table without the conditions behind ON that need a rate: the rows that they leave out for want of one are looked for. */
const withoutRates = (one: CheckedTable): CheckedTable => (one.on?.only && !hasNone(one.on.only) ? { ...one, on: { ...one.on, only: joined('and', conditionsIn(one.on.only).filter(hasNone)) } } : one)

/** What is to be asked beside a question, as `mayStandForNothing` has it. `sums`: the same as there. */
export function amountsWithoutRate(question: CheckedQuestion, askable: Askable, sums: readonly CheckedQuestion[] = []): AskedBeside[] {
  const tables = question.across ? tablesOfSums(askable.tables) : askable.tables
  const seen = new Set<string>()
  return (question.across ? sums.filter(({ isFirstDay }) => !isFirstDay) : [question]).flatMap((one) => {
    const conditions = one.where === null ? [] : conditionsIn(one.where)
    const plain = conditions.filter(hasNone)
    const tablesOfAll = one.tables.map(withoutRates)
    const overRows = [...one.columns.flatMap(({ from }) => ('formula' in from ? [...partsOf(from.formula)] : []))].flatMap((part) => (part.kind === 'call' && ['sum', 'average', 'min', 'max', 'percentile'].includes(part.name) ? [part] : []))
    const uses = [
      ...overRows.flatMap(({ args: [value, only] }) => ratesIn(value!).map((rate) => ({ rate, rows: [...plain, ...(only ? conditionsIn(only).filter(hasNone) : [])] }))),
      ...[...conditions, ...one.tables.flatMap(({ on }) => (on?.only ? [on.only] : []))].flatMap((each) => ratesIn(each).map((rate) => ({ rate, rows: plain }))),
    ]
    return uses.flatMap(({ rate, rows }): AskedBeside[] => {
      const path = pathIn(rate.args[0]!)
      const [as, name] = path === null ? ['', ''] : [sideOf(path), path.slice(path.indexOf('.') + 1)]
      const table = tables.find(({ id }) => id === one.tables.find((each) => each.as === as)?.id)
      const field = table?.fields[name]
      if (!table || !field || seen.has(`${table.id} ${name}`)) return []
      seen.add(`${table.id} ${name}`)
      const made = (tablesOf: CheckedQuestion['tables'], where: Expr | null, chosen: CheckedQuestion['chosen'], isSure: boolean): Omit<AskedBeside, 'alone'> => ({
        asks: {
          tables: tablesOf, ...(chosen && { chosen }), where, keys: [], isGrouped: true, having: null, today: one.today, notes: [], limit: 1, used: { ...one.used, numbers: [], periods: [] }, order: [],
          columns: [{ title: 'rows', how: 'count', kind: 'whole', from: { formula: call('count', []) }, isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null }],
        },
        among: null,
        note: ([line]) => {
          const many = Number(line?.[0] ?? 0)
          const [has, its] = many === 1 ? [NO_RATE.replace('have', 'has'), 'its amount is'] : [NO_RATE, 'their amounts are']
          return many === 0 ? null : `${many} ${many === 1 ? 'row' : 'rows'} of "${table.title}" in another currency ${has} in "${titleOf(name, field)}", ${isSure ? `so ${its} left out here` : `and where ${many === 1 ? 'it counts' : 'they count'} here, ${its} left out`}.`
        },
      })
      const wanted = withoutIt(rate.args)
      const { object } = placeOf(table, name)
      const inTable = (expr: Expr): Expr | null => {
        const paths = [...partsOf(expr)].flatMap((part) => pathIn(part) ?? [])
        const ownOf = (each: string): string | null => { const place = sideOf(each) === as ? placeOf(table, each.slice(each.indexOf('.') + 1)) : null; return place?.object === object ? `t0.${place.field}` : null }
        return paths.length === 0 || paths.some((each) => ownOf(each) === null) ? null : mapColumns(expr, ([each]) => [ownOf(each!)!])
      }
      const alone = made([{ as: 't0', id: object, isOptional: false, on: null }], joined('and', [...rows, wanted].flatMap((each) => inTable(each) ?? [])), undefined, rows.every((each) => inTable(each) !== null) && one.tables.length === 1)
      if (one.tables.some((each) => each.once !== undefined)) return [{ ...alone, alone: null }]
      return [{ ...made(tablesOfAll, joined('and', [...rows, wanted]), one.chosen, true), alone: one.tables.length > 1 || one.chosen !== undefined || table.thing !== undefined ? alone : null }]
    })
  })
}
