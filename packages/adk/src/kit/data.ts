/**
 * The shape of an input, an output or a business object, in code. One field is a word (`'text'`, `'decimal'`), the result of a function
 * with more to say (`text({ maxLength: 80 })`), or an object of fields inside it. A field is needed unless `optional` stands around it.
 *
 * The types know what each field holds, so `input.amount.above('500')` compiles and `input.invoiceId.above('500')` does not.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'

/** The words for a field without more to say. `text` is `type: string` of the format, the others are its formats and types. */
export type Word = 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | 'date-time' | 'time' | 'email' | 'uri' | 'file'

/** A decimal number as a text, so that no digit is lost: `'5000.00'`. A JavaScript number does not compile here. */
export type DecimalText = `${number}`
/** A time with its unit: seconds, minutes, hours or days. `'48h'`. */
export type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`
/** A day: `'2027-01-31'`. */
export type Day = `${number}-${number}-${number}`
/** A currency with three capital letters. */
export type Currency = Uppercase<string>

const FIELD = Symbol('nexgile.adk.field')

/** What the types know about a field. */
export type Holds =
  | { kind: 'text'; of: string }
  | { kind: 'integer' }
  | { kind: 'decimal' }
  | { kind: 'boolean' }
  | { kind: 'date' }
  | { kind: 'time' }
  | { kind: 'list'; of: FieldSpec }
  | { kind: 'object'; of: Shape }

/** A field with more to say than one word. Made by `text`, `decimal`, `list` and the others, never by hand. */
export interface Field<What extends Holds = Holds, IsOptional extends boolean = boolean> {
  readonly [FIELD]: { readonly schema: DataSchema; readonly optional: IsOptional; readonly holds?: What }
}

export type FieldSpec = Word | Field | Shape
/** The fields of an object by name. */
export interface Shape {
  readonly [name: string]: FieldSpec
}

interface Common {
  /** A short name for people. */
  title?: string
  /** What it is for. */
  description?: string
  /** The value may be null, as in a database. */
  nullable?: boolean
}

export interface TextOptions<Value extends string = string> extends Common {
  /** The only values that are possible. */
  oneOf?: readonly Value[]
  minLength?: number
  maxLength?: number
}
export interface DecimalOptions extends Common {
  /** The smallest amount, in quotes. */
  minimum?: DecimalText
  /** The largest amount, in quotes. */
  maximum?: DecimalText
  /** The amount is money in this currency. */
  currency?: Currency
  /** The amount is money, and this field beside it names the currency. */
  currencyField?: string
  /** The business system wants and gives this amount as a JSON number. Inside a run it stays a text. */
  sentAs?: 'number'
}
export interface IntegerOptions extends Common {
  oneOf?: readonly number[]
  minimum?: number
  maximum?: number
}
export interface ListOptions extends Common {
  minItems?: number
  maxItems?: number
}

const WORDS: Readonly<Record<Word, DataSchema>> = {
  text: { type: 'string' },
  integer: { type: 'integer' },
  decimal: { type: 'string', format: 'decimal' },
  boolean: { type: 'boolean' },
  date: { type: 'string', format: 'date' },
  'date-time': { type: 'string', format: 'date-time' },
  time: { type: 'string', format: 'time' },
  email: { type: 'string', format: 'email' },
  uri: { type: 'string', format: 'uri' },
  file: { type: 'string', format: 'file' },
}

const made = <What extends Holds>(schema: DataSchema): Field<What, false> => Object.freeze({ [FIELD]: Object.freeze({ schema, optional: false as const }) })

/** Only what was said: a field that is `undefined` is not written into the file. */
function said<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}

const common = ({ title, description, nullable }: Common) => ({ title, description, nullable })

function textWith<Value extends string>(format: Extract<DataSchema, { type: 'string' }>['format'], options: TextOptions<Value> = {}): Field<{ kind: 'text'; of: Value }, false> {
  return made(said({ type: 'string' as const, ...common(options), format, enum: options.oneOf && [...options.oneOf], minLength: options.minLength, maxLength: options.maxLength }))
}

/**
 * A text.
 *
 * @example
 * input: { invoiceId: text({ minLength: 1, maxLength: 80 }), reason: text({ oneOf: ['broken', 'late'] }) }
 */
export function text<const Value extends string = string>(options?: TextOptions<Value>): Field<{ kind: 'text'; of: Value }, false> {
  return textWith(undefined, options)
}

/**
 * A text that is one of these values, and nothing else.
 *
 * @example
 * output: { status: oneOf('open', 'paid', 'cancelled') }
 */
export function oneOf<const Value extends string>(...values: Value[]): Field<{ kind: 'text'; of: Value }, false> {
  return textWith(undefined, { oneOf: values })
}

/**
 * An exact number with digits after the point, such as an amount of money. In a run it is a text, so that no digit is lost.
 *
 * @example
 * input: { amount: decimal({ currency: 'EUR', minimum: '0.01' }) }
 */
export function decimal(options: DecimalOptions = {}): Field<{ kind: 'decimal' }, false> {
  const { minimum, maximum, currency, currencyField, sentAs } = options
  return made(said({ type: 'string' as const, ...common(options), format: 'decimal' as const, minimum, maximum, currency, currency_field: currencyField, sent_as: sentAs }))
}

/**
 * A whole number.
 *
 * @example
 * input: { count: integer({ minimum: 1, maximum: 100 }) }
 */
export function integer(options: IntegerOptions = {}): Field<{ kind: 'integer' }, false> {
  return made(said({ type: 'integer' as const, ...common(options), enum: options.oneOf && [...options.oneOf], minimum: options.minimum, maximum: options.maximum }))
}

/**
 * True or false.
 *
 * @example
 * output: { allowed: boolean({ title: 'May it be paid back?' }) }
 */
export function boolean(options: Common = {}): Field<{ kind: 'boolean' }, false> {
  return made(said({ type: 'boolean' as const, ...common(options) }))
}

/**
 * A day of the calendar, such as 2027-01-31.
 *
 * @example
 * input: { invoiceDate: date() }
 */
export function date(options: Common = {}): Field<{ kind: 'date' }, false> {
  return made(said({ type: 'string' as const, ...common(options), format: 'date' as const }))
}

/**
 * A moment: a day, a time and a time zone, such as 2027-01-31T14:30:00Z.
 *
 * @example
 * output: { paidAt: dateTime({ nullable: true }) }
 */
export function dateTime(options: Common = {}): Field<{ kind: 'time' }, false> {
  return made(said({ type: 'string' as const, ...common(options), format: 'date-time' as const }))
}

/** A time of day, such as 14:30. For expressions it is a text. */
export function time(options: TextOptions = {}): Field<{ kind: 'text'; of: string }, false> {
  return textWith('time', options)
}
/** An address for email. For expressions it is a text. */
export function email(options: TextOptions = {}): Field<{ kind: 'text'; of: string }, false> {
  return textWith('email', options)
}
/** An address of the web. For expressions it is a text. */
export function uri(options: TextOptions = {}): Field<{ kind: 'text'; of: string }, false> {
  return textWith('uri', options)
}
/** A file that a person gave as an answer. For expressions it is a text. */
export function file(options: Common = {}): Field<{ kind: 'text'; of: string }, false> {
  return textWith('file', options)
}

/**
 * A list of items that all have the same shape.
 *
 * @example
 * output: { invoices: list({ id: 'text', total: 'decimal' }, { maxItems: 50 }) }
 */
export function list<const Item extends FieldSpec>(items: Item, options: ListOptions = {}): Field<{ kind: 'list'; of: Item }, false> {
  return made(said({ type: 'array' as const, ...common(options), items: dataOf(items), minItems: options.minItems, maxItems: options.maxItems }))
}

/**
 * An object of fields with a title, a description, or null as a possible value. Without those, write the fields alone: `{ id: 'text' }`.
 *
 * @example
 * output: { customer: fields({ id: 'text', country: 'text' }, { nullable: true }) }
 */
export function fields<const Inside extends Shape>(inside: Inside, options: Common = {}): Field<{ kind: 'object'; of: Inside }, false> {
  return made({ ...objectOf(inside), ...said(common(options)) })
}

/**
 * A field that may be missing. Every other field is needed.
 *
 * @example
 * input: { invoiceId: 'text', note: optional('text') }
 */
export function optional<const Spec extends FieldSpec>(spec: Spec): Field<HoldsOf<Spec>, true> {
  return Object.freeze({ [FIELD]: Object.freeze({ schema: dataOf(spec), optional: true as const }) }) as Field<HoldsOf<Spec>, true>
}

/** What the types know about a field, however it is written. */
export type HoldsOf<Spec> = Spec extends Field<infer What>
  ? What
  : Spec extends 'integer'
    ? { kind: 'integer' }
    : Spec extends 'decimal'
      ? { kind: 'decimal' }
      : Spec extends 'boolean'
        ? { kind: 'boolean' }
        : Spec extends 'date'
          ? { kind: 'date' }
          : Spec extends 'date-time'
            ? { kind: 'time' }
            : Spec extends Word
              ? { kind: 'text'; of: string }
              : Spec extends Shape
                ? { kind: 'object'; of: Spec }
                : never

/** The names of the fields of a shape that may be missing. */
export type OptionalNames<S extends Shape> = { [Name in keyof S]: S[Name] extends Field<Holds, true> ? Name : never }[keyof S]

const isField = (spec: unknown): spec is Field => typeof spec === 'object' && spec !== null && FIELD in spec

export class ShapeError extends Error {}

const WORD_HINTS: Readonly<Record<string, string>> = {
  string: "'text'",
  number: "'integer' for a whole number, or 'decimal' for an amount",
  int: "'integer'",
  bool: "'boolean'",
  datetime: "'date-time'",
  money: "decimal({ currency: 'EUR' })",
}

/** The schema of the format for one field. */
export function dataOf(spec: FieldSpec): DataSchema {
  if (typeof spec === 'string') {
    if (Object.hasOwn(WORDS, spec)) return { ...WORDS[spec] }
    const hint = Object.hasOwn(WORD_HINTS, spec) ? ` Write ${WORD_HINTS[spec]}.` : ''
    throw new ShapeError(`'${String(spec).slice(0, 40)}' is no kind of field.${hint} The words are: ${Object.keys(WORDS).map((word) => `'${word}'`).join(', ')}.`)
  }
  if (isField(spec)) return structuredClone(spec[FIELD].schema)
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) throw new ShapeError(`A field is a word such as 'text', the result of text(), decimal(), list() and the like, or an object of fields. This is ${spec === null ? 'null' : Array.isArray(spec) ? 'a list: write list(...)' : typeof spec}.`)
  return objectOf(spec)
}

/** The schema of the format for the fields of an input or an output: an object that takes no other field. */
export function objectOf(shape: Shape): ObjectData {
  if (typeof shape !== 'object' || shape === null || Array.isArray(shape) || isField(shape)) throw new ShapeError('The fields of an input or an output are written as an object: { invoiceId: \'text\', amount: \'decimal\' }.')
  const properties: Record<string, DataSchema> = {}
  const required: string[] = []
  for (const [name, spec] of Object.entries(shape)) {
    try {
      properties[name] = dataOf(spec)
    } catch (error) {
      throw error instanceof ShapeError ? new ShapeError(`${name}: ${error.message}`) : error
    }
    if (!(isField(spec) && spec[FIELD].optional)) required.push(name)
  }
  return required.length > 0 ? { type: 'object', properties, required } : { type: 'object', properties }
}

/** True for the fields of a shape that may be missing. */
export function isOptional(spec: FieldSpec): boolean {
  return isField(spec) && spec[FIELD].optional
}
