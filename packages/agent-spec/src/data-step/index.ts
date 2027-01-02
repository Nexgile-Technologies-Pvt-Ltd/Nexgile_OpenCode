/**
 * The step `data`: several named results that are calculated out of what is there. It joins lists, groups them and writes days and numbers
 * in another form, and it reads and changes nothing outside. The check of a package, the Runtime and the form of Studio use this one file, so
 * that a result is the same in all of them.
 *
 * A result can use another one of its step through the output of the step itself: `${steps.lines.output.priced}`. The order in which they
 * stand in the file says nothing: each one is calculated when those that it uses are there.
 */
import { evaluate, evaluatorOfItems, parseExpression, sizeOf, writeInto, type CheckedExpression, type Expr, type ExprProblem, type ExprValues, type Json } from '../expr/index.ts'
import { fitData } from '../schema/data-check.ts'
import { VALUE_LIMIT } from '../schema/limits.ts'
import type { DataResult, DataStep, FileTable } from '../schema/workflows.ts'
import { MOST_FILE_ROWS, type OnlyRows, type RowsRead } from './rows.ts'

export { lettersOf, MOST_FILE_ROWS, noSheet, type OnlyRows, rowsOfFile, rowsOnly, type FileCell, type FileRow, type RowsRead } from './rows.ts'

/** Where an expression of the step stands in it: `['results', 'priced', 'fields', 'total']`. */
export type ResultPath = readonly string[]

export interface ResultPart {
  path: ResultPath
  text: string
}

/** The expressions of one result, with their places. */
export function partsOfResult(name: string, result: DataResult): ResultPart[] {
  if (typeof result === 'string') return [{ path: ['results', name], text: result }]
  if ('value' in result) return [{ path: ['results', name, 'value'], text: result.value }]
  if ('rows_of' in result) return [{ path: ['results', name, 'rows_of'], text: result.rows_of }, ...Object.entries(result.where ?? {}).map(([field, text]) => ({ path: ['results', name, 'where', field], text }))]
  return [{ path: ['results', name, 'each'], text: result.each }, ...Object.entries(result.fields).map(([field, text]) => ({ path: ['results', name, 'fields', field], text }))]
}

/** The places of all expressions of a step. */
export const resultPlaces = ({ results }: Pick<DataStep, 'results'>): ResultPath[] => Object.entries(results).flatMap(([name, result]) => partsOfResult(name, result).map(({ path }) => path))

/** The results that are the rows of a file. Nobody has looked at what stands in it before. */
export const resultsOfFiles = ({ results }: Pick<DataStep, 'results'>): string[] => Object.entries(results).flatMap(([name, result]) => (typeof result === 'object' && 'rows_of' in result ? [name] : []))

/** The other results of its own step that an expression uses. Null: the whole output of the step, so all of them. */
function usedIn(expr: Expr, step: string, names: Set<string | null>): void {
  switch (expr.kind) {
    case 'literal': return
    case 'reference': {
      const { reference } = expr
      if (reference.root === 'steps' && reference.step === step) names.add(reference.path[0] ?? null)
      return
    }
    case 'not':
    case 'minus': return usedIn(expr.of, step, names)
    case 'logic':
    case 'compare':
    case 'math':
      usedIn(expr.left, step, names)
      return usedIn(expr.right, step, names)
    case 'call': for (const arg of expr.args) usedIn(arg, step, names)
  }
}

export interface ResultOrder {
  /** The results, each one behind those that it uses. */
  order: string[]
  /** One way round a circle, such as `['a', 'b', 'a']`, or null. Results in a circle, and those behind it, are not in `order`. */
  circle: string[] | null
}

/** The other results of the step that each one uses. A name that is not there is a mistake of its own, and the check of the expression says it. */
function usesIn({ id, results }: Pick<DataStep, 'id' | 'results'>): ReadonlyMap<string, readonly string[]> {
  const names = Object.keys(results)
  return new Map(names.map((name) => {
    const used = new Set<string | null>()
    for (const { text } of partsOfResult(name, results[name]!)) {
      const parsed = parseExpression(text)
      if (parsed.ok) usedIn(parsed.expr, id, used)
    }
    return [name, used.has(null) ? names : names.filter((other) => used.has(other))] as const
  }))
}

/** What a result cannot use: itself, and each one that needs it, also through others. */
export function behindResult(step: Pick<DataStep, 'id' | 'results'>): (name: string) => ReadonlySet<string> {
  const uses = usesIn(step)
  return (name) => {
    const behind = new Set([name])
    for (const one of behind) for (const [other, used] of uses) if (used.includes(one)) behind.add(other)
    return behind
  }
}

/** In which order the results of a step are calculated. */
export function orderOfResults(step: Pick<DataStep, 'id' | 'results'>): ResultOrder {
  const uses = usesIn(step)
  const names = Object.keys(step.results)
  const order: string[] = []
  const state = new Map<string, 'open' | 'done' | 'broken'>()
  let circle: string[] | null = null
  const visit = (name: string, way: readonly string[]): boolean => {
    const is = state.get(name)
    if (is === 'open') circle ??= [...way.slice(way.indexOf(name)), name]
    if (is !== undefined) return is === 'done'
    state.set(name, 'open')
    let isRight = true
    for (const other of uses.get(name)!) if (!visit(other, [...way, name])) isRight = false
    state.set(name, isRight ? 'done' : 'broken')
    if (isRight) order.push(name)
    return isRight
  }
  // those that need no other one come first: an amount finds its currency beside it then, wherever the two stand in the file
  for (const name of names) if (uses.get(name)!.length === 0) visit(name, [])
  for (const name of names) visit(name, [])
  return { order, circle }
}

export type Calculated = { ok: true; value: Record<string, Json> } | { ok: false; problem: ExprProblem & { path: ResultPath } }

/** A list of results holds at most so many items: as many as a file can bring. */
export const MOST_RESULT_ITEMS = MOST_FILE_ROWS

/** Of the rows of a file, where nobody is there who could read it. */
export const ONLY_A_RUN = 'Only a run reads the file. Try the workflow with a file, and its rows stand here.'
/** What a calculation asks for on its way: the rows of a file, which only the caller can read. It goes on with them. */
export interface RowsWanted {
  /** The name of the result. */
  result: string
  file: string
  table: FileTable
  only?: OnlyRows
}
export type Calculation = Generator<RowsWanted | void, Calculated, RowsRead | void>

type Wrong = Extract<Calculated, { ok: false }>
const wrong = (path: ResultPath, problem: Pick<ExprProblem, 'code' | 'message'> & Partial<ExprProblem>): Wrong => ({ ok: false, problem: { from: 0, to: 0, ...problem, path } })
/** Undefined: it is left out, because there is no value. */
type One = { ok: true; value: Json | undefined } | Wrong

/**
 * Calculates the results. `checked` gives the checked expression at a place. It stops after each piece of a long list with `yield`, so that
 * whoever runs it can let others go on, or stop it: nothing else depends on how it is stopped. Where it yields a file, it goes on with its rows.
 *
 * `goOn` is for a page on which somebody still writes: it hears of a result that cannot be calculated, and the others are calculated all the same.
 */
export function* calculateResults(step: Pick<DataStep, 'id' | 'results'>, checked: (path: ResultPath) => CheckedExpression, values: ExprValues, goOn?: (name: string, problem: Wrong['problem']) => void): Calculation {
  const done: Record<string, Json> = {}
  const withDone: ExprValues = { ...values, steps: { ...values.steps, [step.id]: { output: done } } }
  const room = { left: VALUE_LIMIT }
  for (const name of orderOfResults(step).order) {
    yield
    const one = yield* calculateOne(name, step.results[name]!, checked, withDone, room)
    if (one.ok) {
      if (one.value !== undefined) done[name] = one.value
    } else if (goOn) goOn(name, one.problem)
    else return one
  }
  // as they stand in the file, and not as they were calculated
  return { ok: true, value: Object.fromEntries(Object.keys(step.results).flatMap((name) => (Object.hasOwn(done, name) ? [[name, done[name]!]] : []))) }
}

function* calculateOne(name: string, result: DataResult, checked: (path: ResultPath) => CheckedExpression, values: ExprValues, room: { left: number }): Generator<RowsWanted | void, One, RowsRead | void> {
  const isFull = (value: Json): boolean => (room.left -= sizeOf(value, room.left)) < 0
  const tooLarge = (path: ResultPath) => wrong(path, { code: 'value_too_large', message: `The results would hold more than ${VALUE_LIMIT / 1_000_000} million characters, and no value of a run may be larger. Take only the fields that are needed.` })
  if (typeof result === 'string') {
    const path = ['results', name]
    const expression = checked(path)
    const outcome = evaluate(expression, values)
    if (!outcome.ok) return isLeftOut(expression, outcome.problem) ? { ok: true, value: undefined } : wrong(path, outcome.problem)
    return isFull(outcome.value) ? tooLarge(path) : { ok: true, value: outcome.value }
  }
  if ('value' in result) {
    const path = ['results', name, 'value']
    const outcome = evaluate(checked(path), values)
    if (!outcome.ok) return wrong(path, outcome.problem)
    const fitting = fitData(result.schema, writeInto(outcome.value, result.schema))
    if (!fitting.ok) {
      const [{ message, path: at }] = fitting.problems as [(typeof fitting.problems)[number]]
      return wrong(path, { code: 'wrong_value', message: `${at.length === 0 ? 'The value' : `At "${at.join('.')}" the value`} has another shape than "schema" says. ${message}` })
    }
    return isFull(fitting.value) ? tooLarge(path) : { ok: true, value: fitting.value }
  }
  if ('rows_of' in result) {
    const path = ['results', name, 'rows_of']
    const file = evaluate(checked(path), values)
    if (!file.ok) return wrong(path, file.problem)
    const { rows_of: _, where, ...table } = result
    const only: Record<string, Json[]> = {}
    for (const field of Object.keys(where ?? {})) {
      const at = ['results', name, 'where', field]
      const said = evaluate(checked(at), values)
      if (!said.ok) return wrong(at, said.problem)
      only[field] = Array.isArray(said.value) ? said.value : [said.value]
      if (only[field].length > MOST_RESULT_ITEMS) return wrong(at, { code: 'too_much_work', message: `This list has ${only[field].length} items. At most ${MOST_RESULT_ITEMS} are possible.` })
    }
    const read = yield { result: name, file: file.value as string, table, ...(where && { only }) }
    if (!read) return wrong(path, { code: 'missing', message: ONLY_A_RUN })
    if (!read.ok) return wrong(path, { code: read.code === 'too_large' ? 'value_too_large' : read.code, message: read.message })
    return isFull(read.rows) ? tooLarge(path) : { ok: true, value: read.rows }
  }
  const path = ['results', name, 'each']
  const list = evaluate(checked(path), values)
  if (!list.ok) return wrong(path, list.problem)
  const items = list.value as Json[]
  if (items.length > MOST_RESULT_ITEMS) return wrong(path, { code: 'too_much_work', message: `This list has ${items.length} items. At most ${MOST_RESULT_ITEMS} are possible.` })
  const fields = Object.keys(result.fields).map((field) => {
    const at = ['results', name, 'fields', field]
    const expression = checked(at)
    return { field, at, expression, of: evaluatorOfItems(expression, values) }
  })
  const made: Json[] = []
  for (const [index, item] of items.entries()) {
    const isGroup = typeof item === 'object' && item !== null && !Array.isArray(item)
    const row: Record<string, Json> = result.only || !isGroup ? {} : { ...item }
    for (const { field, at, expression, of } of fields) {
      const outcome = of(item, index)
      if (outcome.ok) row[field] = outcome.value
      else if (isLeftOut(expression, outcome.problem)) delete row[field]
      else return wrong(at, { ...outcome.problem, message: `At item ${index + 1} of ${items.length}: ${outcome.problem.message}` })
    }
    if (isFull(row)) return tooLarge(path)
    made.push(row)
    if (index % 100 === 99) yield
  }
  return { ok: true, value: made }
}

/** A result or a field that is one reference and nothing else is left out when there is no value, as in the `with` of a step. */
const isLeftOut = (expression: CheckedExpression, problem: ExprProblem): boolean => problem.code === 'missing' && expression.expr.kind === 'reference'

/** Runs a calculation to its end at once, for small lists and for tests. Without `rowsOf`, the rows of a file are missing. */
export function resultsAtOnce(work: Calculation, rowsOf?: (wanted: RowsWanted) => RowsRead | undefined): Calculated {
  for (let given: RowsRead | undefined; ;) {
    const next = work.next(given)
    if (next.done) return next.value
    given = next.value ? rowsOf?.(next.value) : undefined
  }
}
