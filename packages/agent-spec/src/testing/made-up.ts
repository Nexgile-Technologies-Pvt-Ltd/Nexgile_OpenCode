/** Made-up schemas, values that fit them, and expressions that refer to them: the same for the same seed. */
import type { ExprType, Json } from '../expr/index.ts'
import { checkData } from '../schema/data-check.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'

export interface Random {
  below(end: number): number
  pick<T>(from: readonly T[]): T
}

/** mulberry32, so that a failure can be made again. */
export function randomFrom(seed: number): Random {
  let state = seed | 0
  const below = (end: number): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * end)
  }
  return { below, pick: (from) => from[below(from.length)]! }
}

// --- Schemas and values -----------------------------------------------------------------------------------------------------------------

const NAMES = ['a', 'b', 'c', 'd', 'e'] as const
const WORDS = ['a', 'open', 'EUR', 'é', 'e\u0301', '', ' x ', '7', '12.50', '2027-03-31', 'some more words']

export function schemaOf(random: Random, depth: number): DataSchema {
  const { below, pick } = random
  const plain = (): DataSchema => pick<() => DataSchema>([
    () => ({ type: 'string', ...(below(3) === 0 && { maxLength: 3 + below(9) }) }),
    () => ({ type: 'string', enum: [...new Set([pick(WORDS.slice(0, 4)), pick(WORDS.slice(6))])] }),
    () => ({ type: 'string', format: 'decimal' }),
    () => ({ type: 'string', format: 'decimal', currency: pick(['EUR', 'USD']) }),
    () => ({ type: 'string', format: pick(['date', 'date-time']) }),
    () => ({ type: 'integer' }),
    () => ({ type: 'boolean' }),
  ])()
  const schema = depth === 0 || below(3) > 0 ? plain() : below(2) === 0 ? listOf(random, depth - 1) : groupOf(random, depth - 1)
  return below(5) === 0 ? { ...schema, nullable: true } : schema
}

const listOf = (random: Random, depth: number): DataSchema => ({
  type: 'array',
  items: schemaOf(random, depth),
  ...(random.below(3) === 0 && { maxItems: 1 + random.below(3) }),
  ...(random.below(4) === 0 && { minItems: 1 }),
})

export function groupOf(random: Random, depth: number): ObjectData {
  const properties: Record<string, DataSchema> = {}
  for (let left = 1 + random.below(4); left > 0; left--) properties[random.pick(NAMES)] = schemaOf(random, depth)
  if (random.below(3) === 0) {
    properties.total = { type: 'string', format: 'decimal', currency_field: 'currency' }
    properties.currency = { type: 'string', enum: ['EUR', 'USD'], ...(random.below(3) === 0 && { nullable: true }) }
  }
  return { type: 'object', properties, required: Object.keys(properties).filter(() => random.below(4) > 0) }
}

/** The same shape with one thing changed, as the next step of a package could want it. */
export function near(schema: DataSchema, random: Random): DataSchema {
  const { nullable, ...rest } = schema
  const same = { ...rest, ...((random.below(3) === 0 ? !nullable : nullable) && { nullable: true }) } as DataSchema
  if (same.type === 'array') return { ...same, items: random.below(2) === 0 ? near(same.items, random) : same.items }
  if (same.type !== 'object') return same
  const properties = Object.fromEntries(Object.entries(same.properties).map(([name, field]) => [name, random.below(3) === 0 ? near(field, random) : field]))
  return { ...same, properties, ...(random.below(2) === 0 && { required: Object.keys(properties).filter(() => random.below(3) > 0) }) }
}

/** A value of this shape, often one at its edge. */
export function valueOf(schema: DataSchema, random: Random): Json {
  const { below, pick } = random
  if (schema.nullable && below(3) === 0) return null
  switch (schema.type) {
    case 'integer': return pick([0, 1, -1, 7, Number.MAX_SAFE_INTEGER])
    case 'boolean': return below(2) === 0
    case 'array': return Array.from({ length: Math.max(schema.minItems ?? 0, below((schema.maxItems ?? 3) + 1)) }, () => valueOf(schema.items, random))
    case 'object': return Object.fromEntries(Object.entries(schema.properties).flatMap(([name, field]) => (schema.required?.includes(name) || below(2) === 0 ? [[name, valueOf(field, random)]] : [])))
    case 'string':
      if (schema.enum) return pick(schema.enum)
      if (schema.format === 'decimal') return pick(['0', '0.00', '12.50', '-3.1', '99.999999', '999999999999999999.999999'])
      if (schema.format === 'date') return pick(['2027-03-31', '2028-02-29', '0001-01-01'])
      if (schema.format === 'date-time') return pick(['2027-03-31T09:30:00+02:00', '2027-10-31T00:30:00Z'])
      return pick(WORDS.filter((word) => word.length <= (schema.maxLength ?? 99)))
  }
}

export const isValid = (schema: DataSchema, value: Json): boolean => checkData(schema, value).length === 0

// --- Expressions ------------------------------------------------------------------------------------------------------------------------

export interface Named {
  text: string
  type: ExprType
}

/** Every reference to a value of this type, and to what is in it. */
export const referencesTo = (text: string, type: ExprType): Named[] => [
  { text: `\${${text}}`, type },
  ...(type.kind === 'object' ? Object.entries(type.fields).flatMap(([name, field]) => referencesTo(`${text}.${name}`, field.type)) : []),
]

/** Writes expressions. Most of them pass the check, because each part is of the kind that its place needs. */
export class Writer {
  private readonly random: Random
  private readonly all: readonly Named[]

  constructor(random: Random, all: readonly Named[]) {
    this.random = random
    this.all = all
  }

  any(): string {
    return this.random.pick(this.all).text
  }

  private of(kinds: ReadonlyArray<ExprType['kind']>, other: string): string {
    const fit = this.all.filter(({ type }) => kinds.includes(type.kind))
    return fit.length === 0 ? other : this.random.pick(fit).text
  }

  private one(...ways: ReadonlyArray<() => string>): string {
    return this.random.pick(ways)()
  }

  text(depth: number): string {
    const plain = () => this.of(['text'], '"open"')
    return depth === 0 ? plain() : this.one(plain, plain, () => JSON.stringify(this.random.pick(WORDS)), () => `lower(${this.text(depth - 1)})`, () => `trim(${this.text(depth - 1)})`)
  }

  number(depth: number): string {
    const plain = () => this.of([this.random.pick(['whole', 'decimal', 'money'] as const)], '3')
    const inner = () => this.number(depth - 1)
    return depth === 0 ? plain() : this.one(
      plain, plain, plain, () => '2.5',
      () => `(${inner()} ${this.random.pick(['+', '-', '*'])} ${inner()})`,
      () => `len(${this.of(['list', 'text'], '"a"')})`,
      () => `round(${inner()}, 2)`,
      () => `${this.random.pick(['min', 'max'])}(${this.of(['list'], '1, 2')})`,
      () => `${this.random.pick(['min', 'max'])}(${inner()}, ${inner()})`,
      () => `decimal(${inner()})`,
      () => `days_between(${this.day()}, ${this.day()})`,
      () => `len(${this.list(depth).text})`,
      () => this.sum(depth),
      () => this.extreme(depth),
    )
  }

  /** A list that is cut, put in order or filtered, with the field to take from its items when they are objects. */
  private list(depth: number, isNumber = false): { text: string; field: string } {
    const lists = this.all.filter(({ type }) => type.kind === 'list')
    if (lists.length === 0) return { text: '"a"', field: '' }
    const { text, type } = this.random.pick(lists)
    const of = type.kind === 'list' ? type.of : type
    const names = of.kind === 'object' ? Object.keys(of.fields) : []
    const numbers = of.kind === 'object' ? names.filter((name) => ['whole', 'decimal', 'money'].includes(of.fields[name]!.type.kind)) : []
    const name = names.length === 0 ? null : this.random.pick(isNumber && numbers.length > 0 ? numbers : names)
    const field = name === null ? '' : `, "${name}"`
    const cell = of.kind === 'object' ? of.fields[name!]!.type : of
    const value = () => (cell.kind === 'text' ? this.text(0) : cell.kind === 'boolean' ? 'true' : cell.kind === 'date' || cell.kind === 'time' ? this.day() : this.number(0))
    let written = text
    for (let step = 0; step < depth; step++) {
      written = this.one(
        () => `where(${written}${field}, "${this.random.pick(cell.kind === 'text' || cell.kind === 'boolean' ? ['==', '!='] : ['==', '!=', '<', '>='])}", ${value()})`,
        () => (name === null ? written : `where(${written}${field})`),
        () => `sort(${written}${field}${this.random.pick(['', ', "down"'])})`,
        () => `first(${written}, ${this.random.pick(['1', '2'])})`,
        () => `unique(${written}${field})`,
      )
    }
    return { text: written, field }
  }

  private sum(depth: number): string {
    const { text, field } = this.list(depth, true)
    return `sum(${text}${field})`
  }

  private extreme(depth: number): string {
    const { text, field } = this.list(depth, true)
    return `${this.random.pick(['min', 'max'])}(${field === '' ? text : `pick(${text}${field})`})`
  }

  private day(): string {
    return this.one(() => this.of(['date'], 'today()'), () => this.of(['time'], '2027-03-31'))
  }

  condition(depth: number): string {
    const inner = () => this.condition(depth - 1)
    const plain = [
      () => `${this.number(1)} ${this.random.pick(['<', '<=', '>', '>=', '==', '!='])} ${this.number(1)}`,
      () => `${this.text(1)} ${this.random.pick(['==', '!='])} ${this.text(1)}`,
      () => `${this.day()} < ${this.day()}`,
      () => this.of(['boolean'], 'true'),
      () => `is_missing(${this.any()})`,
      () => `not is_missing(${this.any()})`,
      () => `len(${this.of(['list'], '"a"')}) ${this.random.pick(['>', '==', '!=', '<'])} ${this.random.pick(['0', '1'])}`,
      () => `contains(${this.of(['list'], '"a"')}, ${this.random.below(2) === 0 ? this.text(0) : this.number(0)})`,
    ]
    return depth === 0 ? this.one(...plain) : this.one(...plain, () => `(${inner()}) and (${inner()})`, () => `(${inner()}) or (${inner()})`, () => `(${inner()}) and (${inner()})`, () => `not (${inner()})`)
  }
}

/** What is not as the type says, or null. */
export function whyOther(json: Json | undefined, type: ExprType): string | null {
  switch (type.kind) {
    case 'unknown': return null
    case 'text': return typeof json !== 'string' ? 'no text' : type.oneOf && !type.oneOf.includes(json) ? 'none of its texts' : type.most !== undefined && [...json].length > type.most ? 'too long' : null
    case 'whole': return Number.isSafeInteger(json) ? null : 'no whole number'
    case 'boolean': return typeof json === 'boolean' ? null : 'neither true nor false'
    case 'decimal':
    case 'money': return typeof json === 'string' && /^-?\d+(\.\d+)?$/.test(json) ? null : 'no amount'
    case 'date': return typeof json === 'string' && /^\d{4}-\d\d-\d\d$/.test(json) ? null : 'no day'
    case 'time': return typeof json === 'string' && json.includes('T') ? null : 'no time'
    case 'list':
      if (!Array.isArray(json)) return 'no list'
      if (json.length > (type.most ?? Infinity) || json.length < (type.least ?? 0)) return 'a list of another length'
      return json.map((item) => (item === null && type.gaps ? null : whyOther(item, type.of))).find((why) => why !== null) ?? null
    case 'object':
      if (typeof json !== 'object' || json === null || Array.isArray(json)) return 'no group'
      return Object.entries(type.fields).map(([name, field]) => {
        const value = Object.hasOwn(json, name) ? json[name] : null
        return value === null ? (field.optional ? null : `"${name}" is missing`) : whyOther(value, field.type)
      }).find((why) => why !== null) ?? null
  }
}
