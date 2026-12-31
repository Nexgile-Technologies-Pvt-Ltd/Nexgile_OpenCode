/**
 * The results of a step `data` while somebody writes them on a page (FLW-3): what the check says about each one, and what comes out of it with
 * the values of a try. It is the calculation of the Runtime (`../data-step`), so the page never shows something else than a run would give.
 */
import { calculateResults, ONLY_A_RUN, partsOfResult, resultsAtOnce, type ResultPath, type OnlyRows, rowsOnly, type RowsRead, type RowsWanted } from '../data-step/index.ts'
import { evaluate, hashKeysIn, type CheckedExpression, type Expr, type ExprType, type ExprValues, type Json } from '../expr/index.ts'
import type { PackageFiles } from '../files/read.ts'
import { workflowOf } from '../hints/half-written.ts'
import { Here } from '../hints/here.ts'
import { isFields } from '../hints/json-schema.ts'
import { checkPlace, placesOfWorkflow, type PlaceCheck } from '../places/index.ts'
import type { ColumnType, DataResult, DataStep, FileTable, StepPath } from '../schema/workflows.ts'
import { hereIn } from './form.ts'

export interface ResultNow {
  /** What the check says about it. It is calculated only when there is nothing. */
  errors: { path: ResultPath; message: string }[]
  /** Null while there is a mistake in it. */
  type: ExprType | null
  /** Null without values, or with a mistake. A result without a value is left out of what the step gives. */
  outcome: { ok: true; value: Json | undefined } | { ok: false; message: string } | null
}

export interface ResultsOptions {
  /** The input, what the steps before gave, and the run. The values of a loop around the step are those of its first round. */
  values?: ExprValues | null
  /** One that is not written into the file yet, or stands there otherwise. */
  draft?: { name: string; result: DataResult }
  /** Files that the page has, by the text of the expression that names the file: `${input.order}`. They go before those of the values. */
  examples?: Examples
}
/** Reads the rows of an example. Undefined: it is still on its way, and nothing is said about what needs it. */
export type ExampleRows = (table: FileTable, timeZone: string, only?: OnlyRows) => RowsRead | undefined
export type Examples = ReadonlyMap<string, ExampleRows>

/** Stands for a file that no value names. */
const NAMELESS = 'example'
/** The values with something at the place of a file, so that whoever reads the example can go on. */
function withFile(values: ExprValues, expr: Expr): ExprValues {
  if (expr.kind !== 'reference') return values
  const { reference } = expr
  if (reference.root === 'item') return { ...values, item: filled(values.item, reference.path) }
  if (reference.root === 'input') return { ...values, input: filled(values.input, reference.path) }
  if (reference.root !== 'steps') return values
  return { ...values, steps: { ...values.steps, [reference.step]: filled(values.steps?.[reference.step], ['output', ...reference.path]) as { output: unknown } } }
}
const filled = (value: unknown, [name, ...rest]: readonly string[]): unknown => (name === undefined ? (value ?? NAMELESS) : { ...(isFields(value) && value), [name]: filled(isFields(value) ? value[name] : undefined, rest) })

/** The rows that a run took out of the file. Its columns may be others by now, and then these are not the rows of this result. */
function rowsBefore(before: unknown, { result, table, only }: RowsWanted): RowsRead | undefined {
  const output = isFields(before) ? before.output : undefined
  const rows = isFields(output) && Object.hasOwn(output, result) ? output[result] : undefined
  const columns = Object.entries(table.columns)
  const fits = (row: unknown) => isFields(row) && Object.keys(row).every((name) => Object.hasOwn(table.columns, name)) && columns.every(([name, { optional, type = 'text' }]) => (Object.hasOwn(row, name) ? typeof row[name] === (HELD_AS[type] ?? 'string') : optional === true))
  return Array.isArray(rows) && rows.every(fits) ? { ok: true, rows: only ? rowsOnly(rows as Json[], table, only) : rows as Json[] } : undefined
}
const HELD_AS: Partial<Record<ColumnType, string>> = { whole: 'number', boolean: 'boolean' }

const setAt = (file: unknown, path: StepPath, value: unknown): unknown => {
  const [name, ...rest] = path
  if (name === undefined) return value
  if (Array.isArray(file)) return file.map((item, index) => (index === name ? setAt(item, rest, value) : item))
  return { ...(isFields(file) && file), [name]: setAt(isFields(file) ? file[name as string] : undefined, rest, value) }
}

/** By their names. Nothing when no step `data` stands at this place, or nobody can read the file. */
export function resultsNow(files: PackageFiles, file: string, path: StepPath, { values = null, draft, examples }: ResultsOptions = {}): ReadonlyMap<string, ResultNow> {
  const found = new Map<string, ResultNow>()
  const now = hereIn(files, file)
  if (now?.part !== 'workflows') return found
  const here = draft ? new Here(files, now.part, now.id, setAt(now.file, [...path, 'results', draft.name], draft.result)) : now
  const workflow = workflowOf(here.file)
  const around = path.reduce<{ at: unknown; each: StepPath[] }>(({ at, each }, name, index) => {
    const inner = (at as Record<string | number, unknown> | undefined)?.[name]
    return { at: inner, each: isFields(inner) && inner.kind === 'each' && index < path.length - 1 ? [...each, path.slice(0, index + 1)] : each }
  }, { at: workflow, each: [] })
  const step = around.at as DataStep | undefined
  if (step?.kind !== 'data') return found

  const places = new Map(placesOfWorkflow(workflow, here.known).map((place) => [place.path.join('\n'), place]))
  const checks = new Map<string, PlaceCheck | null>()
  const checkOf = (at: StepPath): PlaceCheck | null => {
    const key = at.join('\n')
    let check = checks.get(key)
    if (check === undefined) checks.set(key, (check = places.has(key) ? checkPlace(places.get(key)!) : null))
    return check
  }
  const expressionAt = (at: StepPath): CheckedExpression | null => {
    const checked = checkOf(at)?.checked
    return checked?.form === 'expression' ? checked.checked : null
  }

  // a result can use another one, so those with a mistake are no part of what is calculated
  const right: Record<string, DataResult> = {}
  for (const [name, result] of Object.entries(step.results)) {
    const parts = partsOfResult(name, result).map(({ path: at }) => ({ at, check: checkOf([...path, ...at]) }))
    const errors = parts.flatMap(({ at, check }) => (check ? check.errors.map(({ message }) => ({ path: at, message })) : []))
    const isRight = parts.every(({ check }) => check?.checked)
    found.set(name, { errors, type: isRight ? (places.get([...path, ...parts[0]!.at].join('\n'))?.gives ?? null) : null, outcome: null })
    if (isRight) right[name] = result
  }
  const exampleOf = (name: string): ExampleRows | undefined => {
    const result = right[name]
    return typeof result === 'object' && 'rows_of' in result ? examples?.get(result.rows_of.trim()) : undefined
  }
  const withExample = Object.keys(right).filter((name) => exampleOf(name) !== undefined)
  if (values === null && withExample.length === 0) return found

  const tell = (name: string, outcome: ResultNow['outcome']) => found.set(name, { ...found.get(name)!, outcome })
  for (const [name, result] of Object.entries(right)) {
    if (!partsOfResult(name, result).some(({ path: at }) => hashKeysIn(expressionAt([...path, ...at])!.expr).length > 0)) continue
    delete right[name]
    tell(name, { ok: false, message: 'This result is signed with a key of the area. Only a run knows the key, so nothing can be shown here.' })
  }
  const timeZone = values?.run?.timeZone ?? (typeof workflow.time_zone === 'string' ? workflow.time_zone : 'UTC')
  let known: ExprValues = values ?? { run: { id: NAMELESS, caseId: null, startedAt: new Date().toISOString(), timeZone } }
  for (const loop of around.each) {
    const items = expressionAt([...loop, 'items'])
    const list = items && evaluate(items, known)
    if (!list?.ok) {
      if (values === null) continue
      const why = list ? list.problem.message : null
      if (why !== null) for (const name of Object.keys(right)) tell(name, { ok: false, message: why })
      return found
    }
    const [item] = list.value as Json[]
    // the list was empty, so the step was never done
    if (item === undefined) return found
    known = { ...known, item, index: 0 }
  }
  for (const name of withExample) known = withFile(known, expressionAt([...path, 'results', name, 'rows_of'])!.expr)
  // with nothing but an example, only what comes out of it is known: that all else is missing is no news
  let isSaid = values !== null
  const failed = (name: string, message: string) => { if (isSaid || exampleOf(name) !== undefined) tell(name, { ok: false, message }) }
  const rowsOf = (wanted: RowsWanted): RowsRead | undefined => {
    const example = exampleOf(wanted.result)
    if (!example) return rowsBefore(values?.steps?.[step.id], wanted)
    const rows = example(wanted.table, timeZone, wanted.only)
    if (rows === undefined) {
      isSaid = false
      onItsWay.add(wanted.result)
    }
    return rows
  }
  const onItsWay = new Set<string>()
  // which rows are wanted hangs on others that only a run has (`where`), so the same holds for these
  const whyNot = (name: string, { code, message }: { code: string; message: string }): string => {
    const result = right[name]!
    return code === 'missing' && typeof result === 'object' && 'rows_of' in result && !exampleOf(name) ? ONLY_A_RUN : message
  }
  const outcome = resultsAtOnce(calculateResults({ id: step.id, results: right }, (at) => expressionAt([...path, ...at])!, known, (name, problem) => { if (!onItsWay.has(name)) failed(name, whyNot(name, problem)) }), rowsOf)
  if (!outcome.ok) return found
  for (const name of Object.keys(right)) {
    const value = outcome.value[name]
    if (found.get(name)!.outcome === null && (isSaid || value !== undefined)) tell(name, { ok: true, value })
  }
  return found
}
