/** Parts of an input as a person reads them: as the cell of a row, and as one value that stands for all of them. */
import { quoted } from '../make-tests/expect.ts'
import { example } from '../make-tests/points.ts'
import type { Json } from '../expr/index.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { Cell, Range } from '../schema/rules.ts'
import type { Axis, Line, Part } from './axes.ts'

interface Span {
  from: bigint
  to: bigint
}

/** Ranges that touch each other are one. The parts are in their order. */
function spansOf(parts: readonly Part[]): Span[] {
  const spans: Span[] = []
  for (const part of parts) {
    if (part.kind !== 'range') continue
    const last = spans.at(-1)
    if (last && last.to + 1n === part.from) last.to = part.to
    else spans.push({ from: part.from, to: part.to })
  }
  return spans
}

const isRound = (units: bigint, line: Line): number => line.round.findIndex((step) => units % step === 0n)

/** `[1000.00, 4999.999999]` is "at least 1000.00 and less than 5000.00": of the two ways to name an end the rounder number is taken. */
function rangeOf({ from, to }: Span, line: Line): Cell | null {
  if (from === to) return line.write(from) as Cell
  const range: Record<string, Json> = {}
  if (from !== line.first) {
    if (isRound(from - 1n, line) < isRound(from, line)) range.more = line.write(from - 1n)
    else range.at_least = line.write(from)
  }
  if (to !== line.last) {
    if (isRound(to + 1n, line) < isRound(to, line)) range.less = line.write(to + 1n)
    else range.at_most = line.write(to)
  }
  return Object.keys(range).length === 0 ? null : (range as Range)
}

const RANGE_SIGNS = [['more', '>'], ['at_least', '>='], ['less', '<'], ['at_most', '<=']] as const

function literal(value: string | number | boolean, { schema, line }: Axis): string | null {
  if (typeof value !== 'string') return String(value)
  return line && schema.type === 'string' && schema.format !== undefined ? value : quoted(value)
}

/** A list of values as an expression. Null when one of them cannot stand in one. */
function anyOf(values: readonly (string | number | boolean)[], axis: Axis): string | null {
  const all = values.map((value) => literal(value, axis))
  if (all.includes(null)) return null
  if (all.length === 1) return typeof values[0] === 'boolean' ? (values[0] ? axis.reference : `not ${axis.reference}`) : `${axis.reference} == ${all[0]}`
  return `one_of(${[axis.reference, ...all].join(', ')})`
}

function expressionOf(cell: Exclude<Cell, { expr: string }>, axis: Axis): string | null {
  if (Array.isArray(cell)) return anyOf(cell, axis)
  if (typeof cell !== 'object') return anyOf([cell], axis)
  const range = cell as Range
  return RANGE_SIGNS.flatMap(([word, sign]) => (range[word] === undefined ? [] : [`${axis.reference} ${sign} ${literal(range[word], axis)}`])).join(' and ')
}

/** The parts of one axis as a cell, or as an expression when no cell can say it. Null when only an example can say it. */
function cellOf(parts: readonly Part[], axis: Axis): Cell | null {
  const missing = `is_missing(${axis.reference})`
  const others = parts.filter(({ kind }) => kind !== 'missing')
  if (others.length === 0) return { expr: missing }
  const present = axis.parts.filter(({ kind }) => kind !== 'missing')
  if (parts.length === present.length && others.length === present.length) return { expr: `not ${missing}` }
  const cell = cellOfValues(others, present, axis)
  if (present.length === axis.parts.length || cell === null) return cell
  // a row that compares a field without asking first whether it is missing makes the whole table fail when it is
  const expr = conditionOf(cell, axis)
  if (expr === null) return null
  return { expr: others.length < parts.length ? `${missing} or (${expr})` : `not ${missing} and ${expr.includes(' or ') ? `(${expr})` : expr}` }
}

const conditionOf = (cell: Cell, axis: Axis): string | null => (typeof cell === 'object' && !Array.isArray(cell) && 'expr' in cell ? cell.expr : expressionOf(cell as Exclude<Cell, { expr: string }>, axis))

/** The same for values alone. `present`: every value that the axis has. */
function cellOfValues(parts: readonly Part[], present: readonly Part[], axis: Axis): Cell | null {
  const { line } = axis
  if (line && present[0]?.kind === 'range') {
    const spans = spansOf(parts)
    if (spans.length === 1) return rangeOf(spans[0]!, line)
    const left = spansOf(present.filter((part) => !parts.includes(part)))
    if (left.length === 1 && left[0]!.from === left[0]!.to) return { expr: `${axis.reference} != ${literal(line.write(left[0]!.from) as string | number, axis)}` }
    const all = spans.map((span) => expressionOf(rangeOf(span, line)! as Exclude<Cell, { expr: string }>, axis))
    return { expr: all.map((one) => `(${one})`).join(' or ') }
  }
  const values = (all: readonly Part[]) => all.flatMap((part) => (part.kind === 'value' ? [part.value] : []))
  if (parts.some(({ kind }) => kind === 'other')) {
    const except = values(present.filter((part) => !parts.includes(part)))
    if (except.length === 1) {
      const one = literal(except[0]!, axis)
      return one === null ? null : { expr: `${axis.reference} != ${one}` }
    }
    const expr = anyOf(except, axis)
    return expr === null ? null : { expr: `not ${expr}` }
  }
  const all = values(parts)
  return all.length === 1 ? all[0]! : all
}

const isTooLong = (cell: Cell): boolean => (Array.isArray(cell) ? cell.length > PACKAGE_LIMITS.choices : typeof cell === 'object' && 'expr' in cell && cell.expr.length > PACKAGE_LIMITS.expression)

/** A value that a person would write: a round number near an end of the range, one of the texts. `undefined`: no value. */
function valueOf(parts: readonly Part[], axis: Axis): Json | undefined {
  const part = parts.find(({ kind }) => kind !== 'missing')
  if (!part) return undefined
  if (part.kind === 'value') return part.value
  if (part.kind === 'other') return part.example
  const line = axis.line!
  const [{ from, to }] = spansOf(parts) as [Span]
  if (from === line.first && to === line.last) return example(axis.schema, EXAMPLE_DAY)
  for (const step of line.round) {
    const [up, down] = [ceil(from, step), floor(to, step)]
    if (up > to || down < from) continue
    // an end that no row named lies at the edge of what is possible, and the other one is nearer to life
    return line.write(from === line.first ? down : up)
  }
  return line.write(from)
}

/** One value as a cell. */
function valueCell(value: Json, axis: Axis): Cell {
  const expr = axis.parts.at(-1)?.kind === 'missing' ? anyOf([value as string], axis) : null
  return expr === null ? (value as Cell) : { expr: `not is_missing(${axis.reference}) and ${expr}` }
}

const floor = (units: bigint, step: bigint): bigint => units - (((units % step) + step) % step)
const ceil = (units: bigint, step: bigint): bigint => -floor(-units, step)

/** The day of an example when the table asks nothing about a day. */
const EXAMPLE_DAY = '2027-01-15T12:00:00Z'

/** Cases that belong together, written as the conditions of a row, so that a row for them can be made with one click. */
export interface Cases {
  /** An input that is not in it can be anything. */
  when: Record<string, Cell>
  /** One of the cases, as a whole input for the rule. */
  example: Record<string, Json>
}

/**
 * For each axis the parts that a box has, or null for all of them. In the example a field is missing only when it has to be, and then
 * everything is that is missing with it: so it is a case that an input can have, when the box has one.
 */
export function casesOf(input: ObjectData, axes: readonly Axis[], box: ReadonlyArray<readonly number[] | null>): Cases {
  const cells = new Map<string, { axis: Axis; cell: Cell }[]>()
  const values = example(input, EXAMPLE_DAY) as Record<string, Json>
  const gone: Axis[] = []
  axes.forEach((axis, index) => {
    const places = box[index]
    const isAnything = !places || places.length === axis.parts.length
    const parts = isAnything ? axis.parts : places.map((place) => axis.parts[place]!)
    const value = valueOf(parts, axis)
    if (value === undefined) gone.push(axis)
    else if (!isAnything || !hasValue(values, axis.path)) put(values, axis.path, value, input)
    if (isAnything) return
    const cell = cellOf(parts, axis)
    // what no cell can hold is said with one value: it is one of these cases too
    const said = cell === null || isTooLong(cell) ? valueCell(value!, axis) : cell
    const field = axis.path[0]!
    cells.set(field, [...(cells.get(field) ?? []), { axis, cell: said }])
  })
  const when = [...cells].map(([field, all]): [string, Cell] => {
    const [first] = all as [{ axis: Axis; cell: Cell }]
    if (all.length === 1 && first.axis.path.length === 1) return [field, first.cell]
    const expr = all.map(({ axis, cell }) => conditionOf(cell, axis)).map((one) => (one?.includes(' or ') ? `(${one})` : one))
    return [field, { expr: expr.join(' and ') }]
  })
  // last, so that nothing puts a group back that is missing as a whole
  for (const { path, isOptional, group } of gone) takeOut(values, isOptional || !group ? path : group, input)
  return { when: Object.fromEntries(when), example: values }
}

function hasValue(values: Record<string, Json>, path: readonly string[]): boolean {
  let at: Json | undefined = values
  for (const name of path) {
    if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, name)) return false
    at = at[name]
  }
  return at !== null
}

function put(values: Record<string, Json>, path: readonly string[], value: Json, input: ObjectData): void {
  let [at, schema] = [values, input as DataSchema]
  path.forEach((name, index) => {
    schema = (schema as ObjectData).properties[name]!
    if (index === path.length - 1) return void (at[name] = value)
    const inner = Object.hasOwn(at, name) ? at[name] : null
    at = (at[name] = typeof inner === 'object' && inner !== null && !Array.isArray(inner) ? inner : (example(schema, EXAMPLE_DAY) as Record<string, Json>)) as Record<string, Json>
  })
}

/** Makes a field or a group missing: nothing stands there, or `null` where something has to stand. */
function takeOut(values: Record<string, Json>, path: readonly string[], input: ObjectData): void {
  if (!hasValue(values, path)) return
  let [at, schema] = [values, input]
  for (const name of path.slice(0, -1)) [at, schema] = [at[name] as Record<string, Json>, schema.properties[name] as ObjectData]
  const name = path.at(-1)!
  if (schema.required?.includes(name)) at[name] = null
  else delete at[name]
}
