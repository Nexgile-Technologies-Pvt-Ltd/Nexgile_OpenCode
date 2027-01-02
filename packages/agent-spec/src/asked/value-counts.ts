/**
 * "On average we answer within three days", and half of the customers had their answer after four hours: one case that lay for eight weeks makes an average wrong, and whoever wants to know how it is for
 * most of them asks for the one in the middle, or for how long nine of ten wait (#2215).
 *
 * MySQL has no function for it, others have it under five names, and of two sources none sees all rows. So each of them is asked for what all can say: how often each value is there in each group. A year
 * of orders has a few hundred different numbers of days. A program then finds the place among them (`share-of-values.ts`), and makes of the same lines what else the query asks for: a sum is the sum of
 * these sums, and an average what they come to for each row. `inGroups` does it before anything else, so what comes out of it is the answer as a database would have given it.
 *
 * Amounts are not like days: 5,000 orders have nearly 5,000 different ones, and that are more lines than an agent may read. So the question also says around which places the lines are needed (`near`), and
 * a source that can find them by itself puts all others of a group together in one line below them and one above. Each of them says from which value up to which it goes, so nobody takes one of its ends
 * for the value at a place.
 */
import { parseExact } from '../expr/number.ts'
import type { Expr, Share } from '../expr/tree.ts'
import { columnsIn, isInWorkingDays, partsOf } from '../meanings/index.ts'
import type { Askable } from './askable.ts'
import type { CheckedColumn, CheckedKey, CheckedQuestion } from './check.ts'
import { fieldAt, type LineFormula, type LineTest } from './over-lines.ts'
import { QueryError } from './problem.ts'
import { both, call, not } from './rows.ts'
import { MIDDLE } from './share-of-values.ts'

type Call = Extract<Expr, { kind: 'call' }>
/** So that nothing of a number is lost on the way. */
const EVERY_DIGIT = 30
/** A source counts with whole numbers up to which place it has to go: a share is so many of so many. */
const FINEST_SHARE = 1_000_000n
const isShare = (expr: Expr): boolean => [...partsOf(expr)].some((part) => part.kind === 'call' && part.name === 'percentile')
const shapeOf = (value: unknown): string => JSON.stringify(value, (key, one: unknown) => (key === 'from' || key === 'to' ? undefined : one))
const cell = (at: number): LineFormula => ({ is: 'cell', at })
const ofLines = (how: Extract<LineFormula, { is: 'over' }>['how'], of: LineFormula, by: number[], more: Partial<Extract<LineFormula, { is: 'over' }>> = {}): LineFormula => ({ is: 'over', how, of, by, upTo: null, ...more })

/** The question for the sources, where one has such a place in it. Otherwise it stays as it is. `most`: so many different values may come. */
export function byValues(question: CheckedQuestion, { tables }: Pick<Askable, 'tables'>, most: number): CheckedQuestion {
  const formulas = [...question.columns, ...question.order.map(({ by }) => ({ from: by }))].flatMap(({ from }) => ('formula' in from ? [from.formula] : []))
  if (question.across || ![...formulas, ...(question.having ? [question.having] : [])].some(isShare)) return question
  const by = question.keys.map((_, at) => at)
  const keys: CheckedKey[] = [...question.keys]
  const isPersonal = question.columns.some((column) => column.isPersonal)
  // each key of a group is a column of its own already
  const columns: CheckedColumn[] = by.map((key) => question.columns.find(({ from }) => 'key' in from && from.key === key)!)
  const nothing: Array<string | null> = by.map(() => null)
  const known = new Map<string, number>()
  const add = (from: CheckedColumn['from'], kind: CheckedColumn['kind'], ofNothing: string | null): number => {
    const shape = shapeOf([from, kind])
    const at = known.get(shape) ?? columns.push({ title: 'value', isOwnTitle: false, how: null, kind, unit: null, digits: kind === 'number' ? EVERY_DIGIT : null, isPersonal, number: null, from }) - 1
    known.set(shape, at)
    nothing[at] = ofNothing
    return at
  }
  const keyOf = (key: CheckedKey): CheckedColumn['from'] => {
    const shape = shapeOf(key)
    const at = keys.findIndex((one, index) => index >= by.length && shapeOf(one) === shape)
    return { key: at < 0 ? keys.push(key) - 1 : at }
  }
  /** Where the lines are needed. */
  const places: Array<{ of: Extract<LineFormula, { is: 'over' }>; many: number; share: Share }> = []
  /** Something else than a place is found among the values, and it takes all of them. */
  let needsEach = false
  /** Each of its values has a line of its own. */
  const valueOf = (expr: Expr): LineFormula => cell(add(keyOf({ kind: 'number', expr }), 'number', null))
  const count = (when: Expr | undefined): number => add({ formula: call('count', when ? [when] : [], NOWHERE) }, 'whole', '0')
  const callOf = (one: Call): LineFormula => {
    const [value, when] = one.name === 'count' ? [undefined, one.args[0]] : one.args
    switch (one.name) {
      case 'count': return ofLines('sum', cell(count(when)), by)
      case 'sum': return ofLines('sum', cell(add({ formula: one }, 'number', '0')), by)
      case 'min':
      case 'max': return ofLines(one.name, cell(add({ formula: one }, 'number', null)), by)
      case 'average': {
        if (isAddedUp(value!)) return { is: 'math', op: '/', left: ofLines('sum', cell(add({ formula: { ...one, name: 'sum' } }, 'number', '0')), by), right: ofLines('sum', cell(count(both([...(when ? [when] : []), ...[...new Set(columnsIn(value!))].map((path) => not(call('is_missing', [refAt(path)], NOWHERE)))])!)), by) }
        needsEach = true
        const [of, many] = [valueOf(value!), cell(count(when))]
        return { is: 'math', op: '/', left: ofLines('sum', { is: 'math', op: '*', left: of, right: many }, by), right: ofLines('sum', many, by, { only: { is: 'not', of: { is: 'missing', of } } }) }
      }
      case 'count_different': needsEach = true; return ofLines('count_different', different(value!), by, { only: isThere(count(when)) })
      // whoever makes a formula anew and forgets the share gets no number in place of a wrong one
      case 'percentile': {
        const { share } = one
        if (!share) throw new Error('A percentile has lost its share.')
        const [of, many] = [valueOf(value!), count(when)]
        const place = { is: 'over' as const, how: 'percentile' as const, of, by, upTo: null, share, many }
        places.push({ of: place, many, share })
        return place
      }
      default: throw new Error(`Nothing is made of the lines with "${one.name}".`)
    }
  }
  const different = (value: Expr): LineFormula => {
    const [path, ...more] = columnsIn(value)
    const field = path === undefined || more.length > 0 || value.kind !== 'reference' ? undefined : fieldAt(path, question.tables, tables)
    if (field?.type === 'integer' || (field?.type === 'string' && field.format === 'decimal')) return valueOf(value)
    if (field?.type === 'string' && field.format !== 'date-time') return cell(add(keyOf({ kind: 'field', field: path! }), field.format === 'date' ? 'day' : 'text', null))
    throw new QueryError('not_allowed', `How many different ones there are of "${field?.title ?? path ?? 'this'}" does not stand beside a median. Ask for it in a query of its own.`, value.from, value.to)
  }
  const formulaOf = (expr: Expr): LineFormula => {
    switch (expr.kind) {
      case 'literal': return { is: 'number', value: String(expr.value) }
      case 'minus': return { is: 'minus', of: formulaOf(expr.of) }
      case 'math': return { is: 'math', op: expr.op, left: formulaOf(expr.left), right: formulaOf(expr.right) }
      case 'call': return callOf(expr)
      default: throw new Error(`A formula has functions and numbers, and no "${expr.kind}".`)
    }
  }
  const testOf = (expr: Expr): LineTest => {
    if (expr.kind === 'logic') return { is: expr.op, left: testOf(expr.left), right: testOf(expr.right) }
    if (expr.kind === 'not') return { is: 'not', of: testOf(expr.of) }
    if (expr.kind !== 'compare') throw new Error('HAVING compares.')
    return { is: 'compare', op: expr.op === '==' ? '=' : expr.op === '!=' ? '<>' : expr.op, left: formulaOf(expr.left), right: formulaOf(expr.right) }
  }
  const ofAsked = (from: CheckedColumn['from']): LineFormula => ('key' in from ? cell(from.key) : formulaOf(from.formula))
  const made = question.columns.map((column) => ({ column, from: ofAsked(column.from) }))
  const having = question.having === null ? undefined : testOf(question.having)
  const order = question.order.map(({ by: what, isDescending }) => ({ by: ofAsked(what), isDescending }))
  const [key, ...others] = keys.slice(by.length)
  const isNear = !needsEach && others.length === 0 && key?.kind === 'number' && !isInWorkingDays(key.expr) && places.every(({ share }) => parseExact(share.at)!.den <= FINEST_SHARE)
  if (isNear) {
    const last = add({ formula: call('max', [key.expr], NOWHERE) }, 'number', null)
    for (const { of } of places) of.last = last
  }
  const asked = { keys: question.keys, columns: question.columns, having: question.having, order: question.order, limit: question.limit, ...(question.over && { over: question.over }) }
  return {
    ...question, keys, columns, having: null, order: [], limit: most,
    ...(isNear && { near: { key: by.length, places: places.map(({ many, share }) => ({ many, share })).filter((one, at, all) => all.findIndex((other) => shapeOf(other) === shapeOf(one)) === at) } }),
    over: { isOfAll: true, each: null, one: null, groups: { by, columns: made, ...(having && { kept: having }), order, asked, nothing } },
  }
}
/** The same question with a line for each value, as a source gives them that cannot put any together. */
export const withEveryValue = ({ near: _, ...question }: CheckedQuestion): CheckedQuestion => question
const NOWHERE = { from: 0, to: 0 }
const refAt = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...NOWHERE })
const isThere = (at: number): LineTest => ({ is: 'compare', op: '>', left: cell(at), right: { is: 'number', value: '0' } })
/** It is empty where one of its columns is, and nowhere else. Of everything else each value has a line of its own. */
const isAddedUp = (value: Expr): boolean => !isInWorkingDays(value) && [...partsOf(value)].every((part) => part.kind === 'reference' || part.kind === 'literal' || part.kind === 'minus' || (part.kind === 'math' && part.op !== '/') || (part.kind === 'call' && part.name === 'days_between'))
