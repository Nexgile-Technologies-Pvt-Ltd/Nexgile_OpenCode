/**
 * The values that are worth a test, for each field of an input: the edges that its shape and its expressions name, one step to each side
 * of them, one value between them, each choice, and no value at all.
 */
import { NUMBER_EXAMPLES } from '../checked-numbers/index.ts'
import type { CheckedExpression } from '../expr/index.ts'
import type { Expr } from '../expr/tree.ts'
import { parseDay, parseMoment, writeDay } from '../expr/dates.ts'
import { parseExact } from '../expr/number.ts'
import type { DataSchema, ObjectData, TextData } from '../schema/data.ts'
import { checkData } from '../schema/data-check.ts'
import { characterCount } from '../schema/text.ts'
import type { Json } from '../schema/values.ts'

/** One field that gets a value: `amount`, or `customer.group` inside a group of fields. */
export interface Field {
  path: readonly string[]
  /** The path as people write it. */
  name: string
  schema: DataSchema
  isRequired: boolean
}

export const MISSING = Symbol('no value')

export interface Point {
  value: Json | typeof MISSING
  /**
   * `usual`: a value away from every edge. `shape`: the longest or shortest text, which no expression asks about. `wrong`: the shape of the
   * input refuses it.
   */
  kind: 'usual' | 'edge' | 'choice' | 'shape' | 'missing' | 'wrong'
  /** Why this value, for a person: "one step above 5000.00". */
  note: string
}

/** The fields of an input. A list is one field, and so is a group that may be missing, together with what stands in it. */
export function fieldsOf(input: ObjectData, path: readonly string[] = []): Field[] {
  return Object.entries(input.properties).flatMap(([name, schema]): Field[] => {
    const at = [...path, name]
    const isRequired = input.required?.includes(name) ?? false
    return schema.type === 'object' ? fieldsOf(schema, at) : [{ path: at, name: at.join('.'), schema, isRequired }]
  })
}

// --- What the expressions name ----------------------------------------------------------------------------------------------------------

/** A fixed value that an expression compares with something that holds the field. `field`: it is compared with another field. */
interface Named {
  type: 'text' | 'number' | 'date' | 'time' | 'length' | 'days' | 'field'
  value: string
}

/** For each field, by its name, the fixed values that stand beside it. */
function namedIn(expressions: readonly CheckedExpression[]): Map<string, Named[]> {
  const found = new Map<string, Named[]>()
  const add = (fields: ReadonlySet<string>, named: Named) => {
    for (const field of fields) {
      const all = found.get(field) ?? []
      if (!all.some(({ type, value }) => type === named.type && value === named.value)) all.push(named)
      found.set(field, all)
    }
  }
  const together = (part: Expr) => {
    const [fields, calls] = [new Set<string>(), new Set<string>()]
    const literals: Extract<Expr, { kind: 'literal' }>[] = []
    walk(part, (one) => {
      if (one.kind === 'reference' && one.reference.root === 'input') fields.add(one.reference.path.join('.'))
      if (one.kind === 'call') calls.add(one.name)
      if (one.kind === 'literal') literals.push(one)
    })
    if (part.kind === 'compare' && fields.size > 1) add(fields, { type: 'field', value: '' })
    for (const literal of literals) {
      if (literal.type === 'boolean') continue
      const { type, value } = literal
      if (type === 'text' || type === 'date' || type === 'time') add(fields, { type, value })
      else if (calls.has('len')) add(fields, { type: 'length', value })
      else if (calls.has('days_between')) add(fields, { type: 'days', value })
      else add(fields, { type: 'number', value })
    }
  }
  const look = (expr: Expr): void => {
    if (expr.kind === 'logic') return void [expr.left, expr.right].forEach(look)
    if (expr.kind === 'not') return look(expr.of)
    together(expr)
  }
  for (const { expr } of expressions) look(expr)
  return found
}

function walk(expr: Expr, visit: (expr: Expr) => void): void {
  visit(expr)
  switch (expr.kind) {
    case 'not':
    case 'minus': return walk(expr.of, visit)
    case 'compare':
    case 'math':
    case 'logic':
      walk(expr.left, visit)
      return walk(expr.right, visit)
    case 'call': return expr.args.forEach((arg) => walk(arg, visit))
  }
}

// --- Values with an order ---------------------------------------------------------------------------------------------------------------

/** A field whose values stand in an order with a smallest step: amounts, whole numbers, days and moments. */
export interface Line {
  /** Null when the text or the number is none of this line. */
  unitsOf(value: Json): bigint | null
  at(units: bigint): Json
  /** How far a usual value stands from an edge when nothing says more. */
  far: bigint
  /** What the shape of the field allows. */
  smallest: bigint | null
  largest: bigint | null
  /** What can be written at all. */
  first: bigint
  last: bigint
}

const abs = (n: bigint) => (n < 0n ? -n : n)
const MOST_DIGITS = 6
/** 1 January of the year 1 to 31 December 9999, in days since 1970. */
const [FIRST_DAY, LAST_DAY] = [-719_162n, 2_932_896n]
const DAY_SECONDS = 86_400n
const SECOND = 1_000_000_000n

/** The digits after the point that this money has: 2 for EUR, 0 for JPY. */
function digitsOfCurrency(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

const digitsOf = (decimal: string): number => (decimal.split('.')[1] ?? '').replace(/0+$/, '').length

function decimalLine(schema: TextData, named: readonly string[]): Line {
  const least = schema.currency === undefined ? 2 : digitsOfCurrency(schema.currency)
  const digits = Math.min(MOST_DIGITS, Math.max(least, ...[...named, ...[schema.minimum, schema.maximum].filter((one) => one !== undefined)].map(digitsOf)))
  const scale = 10n ** BigInt(digits)
  const unitsOf = (value: Json): bigint | null => {
    const exact = typeof value === 'string' || typeof value === 'number' ? parseExact(String(value)) : null
    // more digits than a step has: the edge lies between two values, and the lower one stands for it
    return exact && floor(exact.num * scale, exact.den)
  }
  return {
    unitsOf,
    at: (units) => {
      const text = abs(units).toString().padStart(digits + 1, '0')
      return `${units < 0n ? '-' : ''}${text.slice(0, text.length - digits)}${digits === 0 ? '' : `.${text.slice(-digits)}`}`
    },
    far: 100n * scale,
    first: 1n - 10n ** BigInt(18 + digits),
    last: 10n ** BigInt(18 + digits) - 1n,
    smallest: schema.minimum === undefined ? null : unitsOf(schema.minimum),
    largest: schema.maximum === undefined ? null : unitsOf(schema.maximum),
  }
}

const floor = (num: bigint, den: bigint): bigint => (num >= 0n || num % den === 0n ? num / den : num / den - 1n)

export function lineOf(schema: DataSchema, named: readonly string[] = []): Line | null {
  if ((schema.type !== 'integer' && schema.type !== 'string') || schema.enum) return null
  if (schema.type === 'integer') {
    return {
      unitsOf: (value) => (/^-?\d+$/.test(String(value)) ? BigInt(String(value)) : null),
      at: Number,
      far: 10n,
      smallest: schema.minimum === undefined ? null : BigInt(schema.minimum),
      largest: schema.maximum === undefined ? null : BigInt(schema.maximum),
      first: BigInt(Number.MIN_SAFE_INTEGER),
      last: BigInt(Number.MAX_SAFE_INTEGER),
    }
  }
  const none = { smallest: null, largest: null }
  switch (schema.format) {
    case 'decimal': return decimalLine(schema, named)
    case 'date': return { ...none, unitsOf: (value) => (typeof value === 'string' && parseDay(value) !== null ? BigInt(parseDay(value)!) : null), at: (units) => writeDay(Number(units)), far: 30n, first: FIRST_DAY, last: LAST_DAY }
    case 'date-time': return {
      ...none,
      unitsOf: (value) => {
        const moment = typeof value === 'string' ? parseMoment(value) : null
        return moment && floor(moment, SECOND)
      },
      at: (units) => new Date(Number(units) * 1000).toISOString().replace('.000Z', 'Z'),
      far: 30n * DAY_SECONDS,
      first: FIRST_DAY * DAY_SECONDS,
      last: LAST_DAY * DAY_SECONDS,
    }
    default: return null
  }
}

// --- The points of each field -----------------------------------------------------------------------------------------------------------

const SOME_TEXT = 'something else'
const ANOTHER_TEXT = 'another one'
/** More choices than this get no case each. The ones that an expression names are always there. */
const MOST_CHOICES = 60

/** The points of each field. `at`: the moment at which the cases are tested, for everything that is counted from "today". */
export function pointsOf(fields: readonly Field[], expressions: readonly CheckedExpression[], at: string): Point[][] {
  const named = namedIn(expressions)
  return fields.map((field) => pointsOfField(field, named.get(field.name) ?? [], at))
}

function pointsOfField({ schema, isRequired }: Field, named: readonly Named[], at: string): Point[] {
  const points = distinct(valuesFor(schema, named, at)).map((point) => (point.kind !== 'wrong' && point.value !== MISSING && checkData(schema, point.value).length > 0 ? { ...point, kind: 'wrong' as const } : point))
  if (schema.nullable) points.push({ value: null, kind: 'missing', note: 'nothing (null)' })
  // one that is needed and may be null cannot be left out: whoever hands it on has null in its place (`writeInto`)
  if (!(schema.nullable && isRequired)) points.push({ value: MISSING, kind: isRequired ? 'wrong' : 'missing', note: 'missing' })
  return points
}

const distinct = (points: readonly Point[]): Point[] => {
  const seen = new Set<string>()
  return points.filter(({ value }) => {
    const key = JSON.stringify(value)
    return seen.has(key) ? false : seen.add(key)
  })
}

function valuesFor(schema: DataSchema, named: readonly Named[], at: string): Point[] {
  const texts = named.filter(({ type }) => type === 'text').map(({ value }) => value)
  switch (schema.type) {
    case 'boolean': return [true, false].map((value) => ({ value, kind: 'choice', note: String(value) }))
    case 'object': return [{ value: example(schema, at), kind: 'usual', note: 'an example' }]
    case 'array': {
      const item = example(schema.items, at)
      const of = (count: number) => Array.from({ length: Math.min(count, 1_000) }, () => item)
      const lengths = named.filter(({ type }) => type === 'length').flatMap(({ value }) => [-1, 0, 1].map((step) => Number(value) + step)).filter((count) => count >= 0)
      const usual = Math.max(1, schema.minItems ?? 0)
      return [
        { value: of(usual), kind: 'usual', note: `${usual === 1 ? 'one item' : `${usual} items`}` },
        ...(schema.items.type === 'string' ? texts.map((text): Point => ({ value: [text], kind: 'choice', note: `with "${text}"` })) : []),
        { value: [], kind: 'edge', note: 'no item' },
        ...[...lengths, ...(schema.maxItems === undefined ? [] : [schema.maxItems, schema.maxItems + 1])].map((count): Point => ({ value: of(count), kind: 'edge', note: `${count} items` })),
      ]
    }
    case 'integer':
    case 'string': {
      if (schema.enum) return choices(schema.enum, named.map(({ value }) => value), schema.type)
      const line = lineOf(schema, named.filter(({ type }) => type === 'number').map(({ value }) => value))
      return line ? alongLine(line, schema, named, at) : freeTexts(schema as TextData, texts, named, at)
    }
  }
}

function choices(all: readonly (string | number)[], named: readonly string[], type: 'string' | 'integer'): Point[] {
  const first = all.filter((one) => named.includes(String(one)))
  const taken = [...new Set([...first, ...all])].slice(0, Math.max(MOST_CHOICES, first.length)).sort((a, b) => all.indexOf(a) - all.indexOf(b))
  let other: string | number = type === 'string' ? SOME_TEXT : Math.max(...(all as number[])) + 1
  if (all.includes(other)) other = `${SOME_TEXT} again`
  return [...taken.map((value): Point => ({ value, kind: 'choice', note: String(value) })), { value: other, kind: 'wrong', note: 'not one of the choices' }]
}

/** The edges in their order, one step to each side of them, and a value between two of them. */
function alongLine(line: Line, schema: DataSchema, named: readonly Named[], at: string): Point[] {
  const today = line.unitsOf(schema.type === 'string' && schema.format === 'date' ? at.slice(0, 10) : at)
  const day = schema.type === 'string' && schema.format === 'date-time' ? DAY_SECONDS : 1n
  const edges = new Map<bigint, string>()
  const edge = (units: bigint | null, note?: string) => {
    if (units !== null && !edges.has(units)) edges.set(units, note ?? say(line.at(units)))
  }
  edge(line.smallest)
  edge(line.largest)
  for (const { type, value } of named) {
    // both fields get the same values, so they are the same in one case and one step apart in others
    if (type === 'field') edge(line.unitsOf(example(schema, at)))
    if (type === 'number' || type === 'date' || type === 'time') edge(line.unitsOf(schema.type === 'string' && schema.format === 'date-time' && type === 'date' ? `${value}T00:00:00Z` : value))
    if (type === 'days' && today !== null && /^\d+$/.test(value)) for (const sign of [-1n, 1n]) edge(today + sign * BigInt(value) * day, `${value} days ${sign < 0n ? 'before' : 'after'} the day of the test`)
  }
  const isAmount = today === null
  // an amount below zero is often forgotten
  if (isAmount && line.smallest === null) edge(0n)
  else if (!isAmount && edges.size === 0) return [{ value: line.at(today), kind: 'usual', note: 'the day of the test' }]
  const sorted = [...edges.keys()].sort((a, b) => (a < b ? -1 : 1))
  const points: Point[] = []
  const add = (units: bigint, kind: Point['kind'], note: string) => {
    if (units >= line.first && units <= line.last) points.push({ value: line.at(units), kind, note })
  }
  const [low, high] = [sorted[0]!, sorted.at(-1)!]
  if (line.smallest === null && !(isAmount && low === 0n)) add(low - line.far, 'usual', `below ${edges.get(low)}`)
  sorted.forEach((units, index) => {
    const name = edges.get(units)!
    add(units - 1n, 'edge', `one step below ${name}`)
    add(units, 'edge', `exactly ${name}`)
    add(units + 1n, 'edge', `one step above ${name}`)
    const next = sorted[index + 1]
    if (next !== undefined && next - units > 4n) add(units + (next - units) / 2n, 'usual', `between ${name} and ${edges.get(next)}`)
  })
  if (line.largest === null) add(high > line.far ? high + high / 2n : high + line.far, 'usual', `above ${edges.get(high)}`)
  return points
}

const say = (value: Json): string => String(value)

function freeTexts(schema: TextData, texts: readonly string[], named: readonly Named[], at: string): Point[] {
  const usual = example(schema, at) as string
  const ofLength = (count: number) => (schema.format === undefined ? 'x'.repeat(count) : null)
  const lengths = new Map<number, { note: string; kind: 'edge' | 'shape' }>()
  const length = (count: number, note: string, kind: 'edge' | 'shape' = 'shape') => {
    if (count >= 0 && count <= 100_000 && !lengths.has(count)) lengths.set(count, { note, kind })
  }
  for (const { type, value } of named) if (type === 'length') for (const step of [-1, 0, 1]) length(Number(value) + step, `${Number(value) + step} characters`, 'edge')
  if (schema.minLength !== undefined) {
    length(schema.minLength - 1, `${schema.minLength - 1} characters, one too few`)
    length(schema.minLength, `${schema.minLength} characters, the fewest`)
  }
  if (schema.maxLength !== undefined && schema.maxLength <= 1_000) {
    length(schema.maxLength, `${schema.maxLength} characters, the most`)
    length(schema.maxLength + 1, `${schema.maxLength + 1} characters, one too many`)
  }
  const numbers = named.filter(({ type }) => type === 'number' || type === 'date' || type === 'time').map(({ value }): Point => ({ value, kind: 'edge', note: `exactly ${value}` }))
  return [
    ...texts.map((value): Point => ({ value, kind: 'choice', note: `"${value}"` })),
    { value: usual, kind: 'usual', note: texts.length > 0 ? 'another text' : 'a text' },
    ...(named.some(({ type }) => type === 'field') ? [{ value: ANOTHER_TEXT, kind: 'choice' as const, note: 'another text' }] : []),
    ...numbers,
    ...[...lengths].flatMap(([count, { note, kind }]): Point[] => {
      const value = ofLength(count)
      return value === null ? [] : [{ value, kind, note }]
    }),
  ]
}

/** One value that fits a shape. */
export function example(schema: DataSchema, at: string): Json {
  switch (schema.type) {
    case 'boolean': return true
    case 'integer': return schema.enum?.[0] ?? Math.min(schema.maximum ?? Infinity, Math.max(schema.minimum ?? 1, 1))
    case 'array': return Array.from({ length: Math.min(schema.minItems ?? 1, 1_000) }, () => example(schema.items, at))
    case 'object': return Object.fromEntries((schema.required ?? []).map((name) => [name, example(schema.properties[name]!, at)]))
    case 'string': return schema.enum?.[0] ?? exampleText(schema, at)
  }
}

function exampleText(schema: TextData, at: string): string {
  const line = lineOf(schema)
  switch (schema.format) {
    case 'decimal': {
      const { smallest, largest, far } = line!
      return line!.at(smallest !== null && far < smallest ? smallest : largest !== null && far > largest ? largest : far) as string
    }
    case 'date': return at.slice(0, 10)
    case 'date-time': return at
    case 'time': return '09:30'
    case 'email': return 'person@example.test'
    case 'uri': return 'https://example.test/'
    case 'sql': return schema.database === 'oracle' ? 'select 1 from dual' : 'select 1'
    case 'openapi': return '{"openapi":"3.1.0","info":{"title":"Example","version":"1"},"paths":{}}'
    case 'iban': case 'bic': case 'routing-number': case 'vat-id': case 'gtin': return NUMBER_EXAMPLES[schema.format]
    default: {
      const count = characterCount(SOME_TEXT)
      const [least, most] = [schema.minLength ?? 0, schema.maxLength ?? Infinity]
      return count < least ? SOME_TEXT.padEnd(least, '.') : count > most ? SOME_TEXT.slice(0, most) : SOME_TEXT
    }
  }
}
