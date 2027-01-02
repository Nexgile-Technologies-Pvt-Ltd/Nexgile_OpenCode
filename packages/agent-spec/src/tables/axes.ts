/**
 * The inputs of a decision table, each cut into the parts that its rows tell apart: `amount` into "less than 1000", "exactly 1000", "more
 * than 1000 and less than 5000" and so on, `country` into each country that a row names and "every other text". Inside one part every
 * value is the same to every row, so a table with any number of possible cases becomes one with a few parts for each input.
 *
 * Every value with an order has a smallest step: an amount six digits after the point, a day, a billionth of a second. So a range is
 * always from one whole number of steps to another, and an edge that belongs to nobody, or to two rows, is found exactly.
 */
import { OTHER_NUMBERS } from '../checked-numbers/index.ts'
import { parseDay, parseMoment, writeDay } from '../expr/dates.ts'
import { evaluateCondition, writeReference } from '../expr/index.ts'
import type { CheckedExpression, Expr } from '../expr/index.ts'
import type { CompareOp } from '../expr/tree.ts'
import { type Exact, negate, parseExact, wholeNumber } from '../expr/number.ts'
import { type Json, normal } from '../expr/values.ts'
import type { DataSchema, ObjectData, TextData } from '../schema/data.ts'
import { checkData } from '../schema/data-check.ts'
import { allOf, bitsFor, type Bits, setBit } from './bits.ts'

/** A field whose values have an order, counted in whole steps. */
export interface Line {
  /** The steps per one of the unit in which a value is written. */
  scale: bigint
  first: bigint
  last: bigint
  /** From the largest to the smallest: a value that is divided by a larger one is nicer to read. */
  round: readonly bigint[]
  unitsOf(value: Json): bigint | null
  write(units: bigint): Json
}

export type Part =
  | { kind: 'range'; from: bigint; to: bigint }
  | { kind: 'value'; value: string | number | boolean }
  /** Every text that no row names. `example` is one of them. */
  | { kind: 'other'; example: string }
  | { kind: 'missing' }

export interface Axis {
  /** The names of the fields from the outside to the inside: `['customer', 'group']`. Nearly always one. */
  path: readonly string[]
  /** `${input.customer.group}` */
  reference: string
  schema: DataSchema
  /** The field can be missing by itself, and not only together with `group`. */
  isOptional: boolean
  /** The nearest group around the field that can be missing, by its names. */
  group: readonly string[] | null
  line: Line | null
  parts: readonly Part[]
  /** For each row the parts that it allows. Null when it does not ask about this input. */
  allows: ReadonlyArray<Bits | null>
}

/** The conditions of a table as boxes over the axes. */
export interface Boxes {
  axes: Axis[]
  /** For each row its conditions that nothing is known about: an expression that calculates, or one with a mistake. */
  unknown: ReadonlyArray<readonly string[]>
  /**
   * For each axis the others that are missing whenever it is: a field that has to be in its group is missing exactly when the group is, and
   * then everything in the group is missing.
   */
  together: ReadonlyArray<readonly number[]>
  /** The cases that no input can have because of that, as boxes over the axes: for each axis the parts, or null for all of them. */
  barred: ReadonlyArray<ReadonlyArray<Bits | null>>
}

export interface ConditionOf {
  /** The input in whose column the condition stands. */
  field: string
  /** Null when it has a mistake. */
  condition: CheckedExpression | null
}

type Reference = Extract<Expr, { kind: 'reference' }>
type Known = { kind: 'number'; value: Exact } | { kind: 'text'; value: string } | { kind: 'boolean'; value: boolean } | { kind: 'units'; value: bigint }

export function boxesOf(input: ObjectData, rows: ReadonlyArray<readonly ConditionOf[]>): Boxes {
  const drafts = new Map<string, Draft>()
  const unknown = rows.map((conditions, row) => {
    const fields: string[] = []
    for (const { field, condition } of conditions) {
      for (const part of condition ? partsOfAnd(condition.expr) : [null]) {
        const draft = part && draftFor(part, input, drafts)
        if (draft) draft.ask(row, part)
        else if (!fields.includes(field)) fields.push(field)
      }
    }
    return fields
  })
  const all = [...drafts.values()]
  /** The fields that say with their absence that a group is missing which has this field in it too. */
  const missingWith = all.map((draft) => all.filter((one) => one !== draft && one.asksWhetherMissing() && !one.isOptional && one.group !== null && isInside(draft.path, one.group)))
  const axes = all.map((draft, index) => draft.axis(rows.length, missingWith[index]!.length > 0))
  const together = axes.map(({ parts, isOptional, group }, index) =>
    parts.at(-1)?.kind !== 'missing' || isOptional ? [] : axes.flatMap(({ path }, other) => (other !== index && isInside(path, group!) ? [other] : [])))
  return { axes, unknown, together, barred: barredCases(axes, together, all.map((draft, index) => (draft.asksWhetherMissing() ? [] : missingWith[index]!.map((one) => all.indexOf(one))))) }
}

const isInside = (path: readonly string[], group: readonly string[]): boolean => group.every((name, index) => path[index] === name)

/** `only`: about this field nobody asks, so only the cases count in which it is missing because one of these is. */
function barredCases(axes: readonly Axis[], together: Boxes['together'], only: ReadonlyArray<readonly number[]>): (Bits | null)[][] {
  const barred: (Bits | null)[][] = []
  const bar = (missing: number, present: readonly number[]): void => {
    barred.push(axes.map(({ parts }, index) => {
      if (index !== missing && !present.includes(index)) return null
      const bits = bitsFor(parts.length)
      parts.forEach(({ kind }, part) => {
        if ((kind === 'missing') === (index === missing)) setBit(bits, part)
      })
      return bits
    }))
  }
  axes.forEach((_, index) => {
    for (const other of together[index]!) bar(index, [other])
    if (only[index]!.length > 0) bar(index, only[index]!)
  })
  return barred
}

const partsOfAnd = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...partsOfAnd(expr.left), ...partsOfAnd(expr.right)] : [expr])

/** The axis that a condition asks about, when it asks about one input only and compares it with fixed values only. */
function draftFor(expr: Expr, input: ObjectData, drafts: Map<string, Draft>): Draft | null {
  const about = new Map<string, Reference>()
  if (!isSimple(expr, about) || about.size !== 1) return null
  const [[name, { reference }]] = [...about] as [[string, Reference]]
  if (reference.root !== 'input') return null
  let draft = drafts.get(name)
  if (!draft) {
    const field = fieldAt(input, reference.path)
    if (!field) return null
    drafts.set(name, (draft = new Draft(reference.path, name, field)))
  }
  return draft.canAsk(expr) ? draft : null
}

type Field = Pick<Axis, 'schema' | 'isOptional' | 'group'>

function fieldAt(input: ObjectData, path: readonly string[]): Field | null {
  let schema: DataSchema = input
  let [isOptional, group]: [boolean, Field['group']] = [false, null]
  for (const [index, name] of path.entries()) {
    if (schema.type !== 'object' || !Object.hasOwn(schema.properties, name)) return null
    const field: DataSchema = schema.properties[name]!
    if (isOptional) group = path.slice(0, index)
    isOptional = !(schema.required?.includes(name) ?? false) || field.nullable === true
    schema = field
  }
  return schema.type === 'object' || schema.type === 'array' ? null : { schema, isOptional, group }
}

/** `decimal(${input.amount})` is the amount itself. */
const inside = (expr: Expr): Expr => (expr.kind === 'call' && expr.name === 'decimal' && expr.args.length === 1 && expr.args[0]!.kind === 'reference' ? expr.args[0]! : expr)

function fixed(expr: Expr): Known | null {
  if (expr.kind === 'minus') {
    const of = fixed(expr.of)
    return of?.kind === 'number' ? { kind: 'number', value: negate(of.value) } : null
  }
  if (expr.kind !== 'literal') return null
  switch (expr.type) {
    case 'boolean': return { kind: 'boolean', value: expr.value }
    case 'text': return { kind: 'text', value: normal(expr.value) }
    case 'whole':
    case 'decimal': {
      const value = parseExact(expr.value)
      return value && { kind: 'number', value }
    }
    case 'date': {
      const day = parseDay(expr.value)
      return day === null ? null : { kind: 'units', value: BigInt(day) }
    }
    case 'time': {
      const moment = parseMoment(expr.value)
      return moment === null ? null : { kind: 'units', value: moment }
    }
  }
}

function isSimple(expr: Expr, about: Map<string, Reference>): boolean {
  const names = (one: Expr): boolean => {
    const reference = inside(one)
    if (reference.kind !== 'reference') return false
    about.set(writeReference(reference.reference), reference)
    return true
  }
  switch (expr.kind) {
    case 'reference': return names(expr)
    case 'not': return isSimple(expr.of, about)
    case 'logic': return isSimple(expr.left, about) && isSimple(expr.right, about)
    case 'compare': return (names(expr.left) && fixed(expr.right) !== null) || (fixed(expr.left) !== null && names(expr.right))
    case 'call':
      if (expr.name === 'is_missing') return names(expr.args[0]!)
      return expr.name === 'one_of' && names(expr.args[0]!) && expr.args.slice(1).every((arg) => fixed(arg) !== null)
    default: return false
  }
}

const TURNED: Record<CompareOp, CompareOp> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }

/** The comparison with the input on the left side. */
function compared(expr: Extract<Expr, { kind: 'compare' }>): { op: CompareOp; with: Known } {
  const right = fixed(expr.right)
  return right ? { op: expr.op, with: right } : { op: TURNED[expr.op], with: fixed(expr.left)! }
}

/** An axis while the conditions are read. The parts are known only after the last one. */
class Draft {
  private readonly line: Line | null
  private readonly asked: { row: number; expr: Expr }[] = []
  readonly path: readonly string[]
  private readonly reference: string
  private readonly schema: DataSchema
  readonly isOptional: boolean
  readonly group: Field['group']

  constructor(path: readonly string[], reference: string, { schema, isOptional, group }: Field) {
    this.path = path
    this.reference = reference
    this.schema = schema
    this.isOptional = isOptional
    this.group = group
    this.line = lineOf(schema)
  }

  /** Whether each fixed value has the type of the input. `decimal(…)` of a free text is a number in a text: nothing is known about it. */
  canAsk(expr: Expr): boolean {
    let can = true
    visit(expr, (one) => {
      if (one.kind === 'call' && one.name === 'decimal' && this.schema.type === 'string' && this.schema.format !== 'decimal') can = false
      if (one.kind === 'compare' || one.kind === 'call') for (const value of valuesIn(one)) if (this.unitsOf(value) === null && !this.isNamed(value)) can = false
    })
    return can
  }

  private isNamed(value: Known): boolean {
    return this.line === null && value.kind === (this.schema.type === 'boolean' ? 'boolean' : 'text')
  }

  private unitsOf(value: Known): { floor: bigint; isExact: boolean } | null {
    if (!this.line) return null
    if (value.kind === 'units') return { floor: value.value, isExact: true }
    if (value.kind !== 'number') return null
    const steps = value.value.num * this.line.scale
    const isExact = steps % value.value.den === 0n
    return { floor: steps / value.value.den - (isExact || steps >= 0n ? 0n : 1n), isExact }
  }

  ask(row: number, expr: Expr): void {
    this.asked.push({ row, expr })
  }

  /** Whether a row asks if the field is missing, and it can be. */
  asksWhetherMissing(): boolean {
    return (this.isOptional || this.group !== null) && this.asked.some(({ expr }) => asksWhetherMissing(expr))
  }

  /** `isMissingWith`: another field of its group can say that the whole group is missing. */
  axis(rows: number, isMissingWith: boolean): Axis {
    const { path, reference, schema, line, isOptional, group } = this
    const parts = this.parts()
    if (isMissingWith || this.asksWhetherMissing()) parts.push({ kind: 'missing' })
    const look = this.reader(parts)
    const allows: (Bits | null)[] = Array.from({ length: rows }, () => null)
    for (const { row, expr } of this.asked) {
      const bits = look(expr)
      const before = allows[row]
      allows[row] = before ? before.map((word, index) => word & bits[index]!) : bits
    }
    return { path, reference, schema, isOptional, group, line, parts, allows }
  }

  private parts(): Part[] {
    const { schema, line } = this
    if (schema.type === 'boolean') return [{ kind: 'value', value: true }, { kind: 'value', value: false }]
    const choices = 'enum' in schema ? schema.enum : undefined
    if (choices) return choices.filter((value) => checkData({ ...schema, nullable: false } as DataSchema, value).length === 0).map((value) => ({ kind: 'value', value }))
    if (line) {
      const cuts = new Set([line.first])
      this.eachValue((value) => {
        const units = this.unitsOf(value)
        if (units) for (const cut of [units.floor, units.floor + 1n]) if (cut > line.first && cut <= line.last) cuts.add(cut)
      })
      const from = [...cuts].sort((a, b) => (a < b ? -1 : 1))
      return line.first > line.last ? [] : from.map((start, index) => ({ kind: 'range', from: start, to: index + 1 < from.length ? from[index + 1]! - 1n : line.last }))
    }
    const named = new Set<string>()
    this.eachValue((value) => {
      if (value.kind === 'text') named.add(value.value)
    })
    const possible = [...named].filter((value) => checkData(schema, value).length === 0)
    const example = anotherText(schema as TextData, named)
    return [...possible.map((value): Part => ({ kind: 'value', value })), ...(example === null ? [] : [{ kind: 'other', example } as const])]
  }

  private eachValue(visitor: (value: Known) => void): void {
    for (const { expr } of this.asked) {
      visit(expr, (one) => {
        if (one.kind === 'compare' || one.kind === 'call') valuesIn(one).forEach(visitor)
      })
    }
  }

  /** Gives for a condition the parts that it allows. */
  private reader(parts: readonly Part[]): (expr: Expr) => Bits {
    const { line } = this
    const present = parts.at(-1)?.kind === 'missing' ? parts.length - 1 : parts.length
    const all = allOf(parts.length)
    /** Where each part begins and ends. Null for the parts of an input without an order. */
    const spans = line && parts.slice(0, present).map((part) => (part.kind === 'range' ? part : { from: line.unitsOf((part as { value: Json }).value)!, to: line.unitsOf((part as { value: Json }).value)! }))
    const isInOrder = spans?.every((span, index) => index === 0 || spans[index - 1]!.to < span.from) ?? false
    const placeOf = new Map(parts.map((part, index) => [part.kind === 'value' ? (typeof part.value === 'string' ? normal(part.value) : part.value) : part.kind === 'other' ? null : undefined, index]))

    const where = (fits: (from: bigint, to: bigint) => boolean): Bits => {
      const bits = bitsFor(parts.length)
      spans!.forEach(({ from, to }, index) => {
        if (fits(from, to)) setBit(bits, index)
      })
      return bits
    }
    /** The parts from one place up to another, without looking at each of them for the place. */
    const upTo = (units: bigint): number => {
      let [low, high] = [0, spans!.length]
      while (low < high) {
        const middle = (low + high) >>> 1
        if (spans![middle]!.to <= units) low = middle + 1
        else high = middle
      }
      return low
    }
    const below = (units: bigint): Bits => {
      if (!isInOrder) return where((_, to) => to <= units)
      const bits = bitsFor(parts.length)
      for (let index = 0, end = upTo(units); index < end; index++) setBit(bits, index)
      return bits
    }
    const exactly = ({ floor, isExact }: { floor: bigint; isExact: boolean }): Bits => {
      if (!isExact) return bitsFor(parts.length)
      if (!isInOrder) return where((from, to) => from === floor && to === floor)
      const [bits, index] = [bitsFor(parts.length), upTo(floor - 1n)]
      if (spans![index]?.from === floor) setBit(bits, index)
      return bits
    }
    const not = (bits: Bits): Bits => {
      const result = bits.map((word, index) => all[index]! & ~word)
      // whoever compares a value that is missing gets an error, also inside "not"
      if (present < parts.length) result[present >>> 5]! &= ~(1 << (present & 31))
      return result
    }
    const compare = (op: CompareOp, value: Known): Bits => {
      const units = this.unitsOf(value)
      if (!units) {
        const bits = bitsFor(parts.length)
        const place = placeOf.get((value as { value: string | boolean }).value)
        if (place !== undefined) setBit(bits, place)
        return op === '==' ? bits : not(bits)
      }
      const { floor, isExact } = units
      switch (op) {
        case '==': return exactly(units)
        case '!=': return not(exactly(units))
        case '<=': return below(floor)
        case '<': return below(isExact ? floor - 1n : floor)
        case '>': return not(below(floor))
        case '>=': return not(below(isExact ? floor - 1n : floor))
      }
    }
    const look = (expr: Expr): Bits => {
      switch (expr.kind) {
        case 'reference': return compare('==', { kind: 'boolean', value: true })
        case 'not': return not(look(expr.of))
        case 'logic': {
          const [left, right] = [look(expr.left), look(expr.right)]
          return left.map((word, index) => (expr.op === 'and' ? word & right[index]! : word | right[index]!))
        }
        case 'compare': {
          const { op, with: value } = compared(expr)
          return compare(op, value)
        }
        case 'call': {
          if (expr.name === 'is_missing') return bitsFor(parts.length)
          return valuesIn(expr).map((value) => compare('==', value)).reduce((a, b) => a.map((word, index) => word | b[index]!), bitsFor(parts.length))
        }
        default: throw new Error(`This is no comparison: ${expr.kind}`)
      }
    }
    if (present === parts.length) return look
    return (expr) => {
      const bits = look(expr)
      const result = evaluateCondition({ text: '', expr, type: { kind: 'boolean' }, types: new Map() }, { input: {} })
      if (result.ok && result.value) setBit(bits, present)
      return bits
    }
  }
}

const valuesIn = (expr: Extract<Expr, { kind: 'compare' | 'call' }>): Known[] => (expr.kind === 'compare' ? [compared(expr).with] : expr.name === 'one_of' ? expr.args.slice(1).map((arg) => fixed(arg)!) : [])

function visit(expr: Expr, visitor: (expr: Expr) => void): void {
  visitor(expr)
  if (expr.kind === 'not') visit(expr.of, visitor)
  if (expr.kind === 'logic' || expr.kind === 'compare') for (const side of [expr.left, expr.right]) visit(side, visitor)
  if (expr.kind === 'call') expr.args.forEach((arg) => visit(arg, visitor))
}

function asksWhetherMissing(expr: Expr): boolean {
  let asks = false
  visit(expr, (one) => {
    if (one.kind === 'call' && one.name === 'is_missing') asks = true
  })
  return asks
}

// --- Values with an order ---------------------------------------------------------------------------------------------------------------

const AMOUNT = 1_000_000n
const LARGEST_AMOUNT = 10n ** 24n - 1n
const [SECOND, DAY] = [1_000_000_000n, 86_400n * 1_000_000_000n]
const [FIRST_DAY, LAST_DAY] = [BigInt(parseDay('0001-01-01')!), BigInt(parseDay('9999-12-31')!)]

const larger = (a: bigint, b: bigint) => (a > b ? a : b)
const smaller = (a: bigint, b: bigint) => (a < b ? a : b)

export function lineOf(schema: DataSchema): Line | null {
  if (schema.type === 'integer') {
    return {
      scale: 1n,
      first: BigInt(schema.minimum ?? Number.MIN_SAFE_INTEGER),
      last: BigInt(schema.maximum ?? Number.MAX_SAFE_INTEGER),
      round: [1n],
      unitsOf: (value) => (typeof value === 'number' && Number.isSafeInteger(value) ? BigInt(value) : null),
      write: Number,
    }
  }
  if (schema.type !== 'string') return null
  switch (schema.format) {
    case 'decimal': {
      const unitsOf = (value: Json): bigint | null => {
        const exact = typeof value === 'string' ? parseExact(value) : typeof value === 'number' && Number.isSafeInteger(value) ? wholeNumber(value) : null
        return exact && (exact.num * AMOUNT) / exact.den
      }
      return {
        scale: AMOUNT,
        first: larger(-LARGEST_AMOUNT, schema.minimum === undefined ? -LARGEST_AMOUNT : unitsOf(schema.minimum)!),
        last: smaller(LARGEST_AMOUNT, schema.maximum === undefined ? LARGEST_AMOUNT : unitsOf(schema.maximum)!),
        round: [AMOUNT, 100_000n, 10_000n, 1_000n, 100n, 10n, 1n],
        unitsOf,
        write: writeAmount,
      }
    }
    case 'date': return {
      scale: 1n,
      first: FIRST_DAY,
      last: LAST_DAY,
      round: [1n],
      unitsOf: (value) => {
        const day = typeof value === 'string' ? parseDay(value) : null
        return day === null ? null : BigInt(day)
      },
      write: (units) => writeDay(Number(units)),
    }
    case 'date-time': return {
      scale: 1n,
      first: FIRST_DAY * DAY,
      last: (LAST_DAY + 1n) * DAY - 1n,
      round: [DAY, 3600n * SECOND, 60n * SECOND, SECOND, SECOND / 1_000n, 1n],
      unitsOf: (value) => (typeof value === 'string' ? parseMoment(value) : null),
      write: writeMoment,
    }
    default: return null
  }
}

/** With two digits after the point, and with more only when they are not zero. */
function writeAmount(units: bigint): string {
  const digits = (units < 0n ? -units : units).toString().padStart(7, '0')
  return `${units < 0n ? '-' : ''}${digits.slice(0, -6)}.${digits.slice(-6, -4)}${digits.slice(-4).replace(/0+$/, '')}`
}

function writeMoment(units: bigint): string {
  const inDay = ((units % DAY) + DAY) % DAY
  const two = (value: bigint) => value.toString().padStart(2, '0')
  const seconds = inDay / SECOND
  const rest = (inDay % SECOND).toString().padStart(9, '0').replace(/0+$/, '')
  return `${writeDay(Number((units - inDay) / DAY))}T${two(seconds / 3600n)}:${two((seconds / 60n) % 60n)}:${two(seconds % 60n)}${rest === '' ? '' : `.${rest}`}Z`
}

// --- A text that no row names -----------------------------------------------------------------------------------------------------------

const OTHER_TEXTS = ['something else', 'another text', 'other']
const OTHER_OF: Partial<Record<NonNullable<TextData['format']>, readonly string[]>> = {
  email: ['somebody@other.test', 'somebody@another.test'],
  uri: ['https://other.test/', 'https://another.test/'],
  time: ['12:00', '13:00', '12:34', '23:59'],
  ...OTHER_NUMBERS,
}

/** A text that fits the field and that no row names, or null when there is none to be found. */
function anotherText(schema: TextData, named: ReadonlySet<string>): string | null {
  const fits = (text: string) => !named.has(text) && checkData(schema, text).length === 0
  for (const text of (schema.format && OTHER_OF[schema.format]) ?? OTHER_TEXTS) if (fits(text)) return text
  if (schema.format !== undefined && schema.format !== 'file') return null
  // the shortest texts that the field takes: ZZ, ZY, ZX …
  const length = Math.min(Math.max(schema.minLength ?? 1, 1), schema.maxLength ?? Infinity)
  if (length < 1 || length > 1_000) return null
  for (let count = 0; count <= named.size; count++) {
    let [text, rest] = ['', count]
    while (text.length < length) {
      text = String.fromCharCode(90 - (rest % 26)) + text
      rest = Math.floor(rest / 26)
    }
    if (rest > 0) return null
    if (fits(text)) return text
  }
  return null
}
