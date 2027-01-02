/**
 * The shape of an input, an output or a business object, in code. One field is a word (`'text'`, `'decimal'`), the result of a function
 * with more to say (`text({ maxLength: 80 })`), or an object of fields inside it. A field is needed unless `optional` stands around it.
 *
 * The types know what each field holds, so `input.amount.above('500')` compiles and `input.invoiceId.above('500')` does not.
 */
import { CHECKED_NUMBERS, type CheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { SqlDatabase } from '@nexgile/agent-spec/sql'
import { type RunPersonField, RUN_PERSON_FIELDS } from '@nexgile/agent-spec/expr'
import { DescriptionError, inWords, isGroup, only } from './entry.ts'

/** The words for a field without more to say. `text` is `type: string` of the format, the others are its formats and types. */
export type Word = 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | 'date-time' | 'time' | 'email' | 'uri' | 'file' | 'openapi' | 'iban' | 'bic' | 'routing-number' | 'vat-id' | 'gtin'

/** A decimal number as a text, so that no digit is lost: `'5000.00'`. A JavaScript number does not compile here. */
export type DecimalText = `${number}`
/** A time with its unit: seconds, minutes, hours or days. `'48h'`. */
export type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`
/**
 * Which part of the time counts for an answer: "working_days" leaves out the days on which nobody works in the area, and "working_hours" the nights too, so
 * "16h" are two days of eight hours. The area says when people work. Without it all of the time counts, also nights and weekends.
 */
export type AnswerClock = 'working_days' | 'working_hours'
/** A day: `'2027-01-31'`. */
export type Day = `${number}-${number}-${number}`
/** A currency with three capital letters. */
export type Currency = Uppercase<string>

const FIELD = Symbol('nexgile.adk.field')

/** What the types know about a field. `orNull`: it was made with `nullable: true`. `file`: the text is the number of a file. `ofPerson`: made with `fromPerson`. */
export type Holds = (
  | { kind: 'text'; of: string; file?: true; ofPerson?: true }
  | { kind: 'integer' }
  | { kind: 'decimal' }
  | { kind: 'boolean' }
  | { kind: 'date' }
  | { kind: 'time' }
  | { kind: 'list'; of: FieldSpec }
  | { kind: 'object'; of: Shape }
) & { orNull?: true }

/** For a field made with `nullable: true` the types know it, so that a function that gets its value has to look (`@nexgile/adk/worker`). */
type OrNull<IsNullable extends boolean> = IsNullable extends true ? { orNull: true } : unknown
/** The options, with `nullable` as the types see it. */
type Said<Options extends Common, IsNullable extends boolean> = Omit<Options, 'nullable'> & {
  /** The value may be null, as in a database. */
  nullable?: IsNullable
}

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
export interface SqlOptions extends TextOptions {
  /** The kind of database that has to read it. */
  database: SqlDatabase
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
export interface FileOptions extends Common {
  /** The kinds that are taken, as media types such as `application/pdf` and `image/*`. Without them, every kind that is no program. */
  types?: readonly string[]
  /** The largest file, in bytes, up to 104857600 (100 MB). An area takes 50 MB until its administrator changes that. */
  maxBytes?: number
  /**
   * How much is read on pages that are pictures: `text` is their words, `everything` also handwriting, tables, formulas, charts, stamps and signatures,
   * and `itself` that only where the words are not sure. Without it, the area says so.
   */
  reading?: 'text' | 'everything' | 'itself'
}
/** A number with a check digit has no length of its own to say, and no choices: only its name, its description and whether it may be missing. */
export type NumberOptions = Common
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
  openapi: { type: 'string', format: 'openapi' },
  ...(Object.fromEntries(CHECKED_NUMBERS.map((format) => [format, { type: 'string', format }])) as Record<CheckedNumber, DataSchema>),
}

const made = <What extends Holds>(schema: DataSchema): Field<What, false> => Object.freeze({ [FIELD]: Object.freeze({ schema, optional: false as const }) })

/** Only what was said: a field that is `undefined` is not written into the file. */
function said<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}

const COMMON = ['title', 'description', 'nullable'] as const satisfies readonly (keyof Common)[]
const TEXT = ['oneOf', 'minLength', 'maxLength', ...COMMON] as const satisfies readonly (keyof TextOptions)[]
const SQL = ['database', ...TEXT] as const satisfies readonly (keyof SqlOptions)[]
const DECIMAL = ['currency', 'currencyField', 'minimum', 'maximum', 'sentAs', ...COMMON] as const satisfies readonly (keyof DecimalOptions)[]
const INTEGER = ['oneOf', 'minimum', 'maximum', ...COMMON] as const satisfies readonly (keyof IntegerOptions)[]
const FILE = ['types', 'maxBytes', 'reading', ...COMMON] as const satisfies readonly (keyof FileOptions)[]
const LIST = ['minItems', 'maxItems', ...COMMON] as const satisfies readonly (keyof ListOptions)[]

/**
 * What every field can say. An option that this word does not know is refused here, at the line that wrote it: a "maxLenght" that nobody
 * reads would be a field without its limit.
 */
function common(word: string, options: Common, names: readonly string[], example: string) {
  if (!isGroup(options)) throw new DescriptionError(`The options of ${word}() are an object: ${example}. This is ${inWords(options)}.`)
  only(options, `${word}()`, names)
  const { title, description, nullable }: Common = options
  return { title, description, nullable }
}

function textWith<Value extends string, IsNullable extends boolean = false>(word: string, format: Extract<DataSchema, { type: 'string' }>['format'], options: Said<TextOptions<Value>, IsNullable> = {}): Field<{ kind: 'text'; of: Value } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common(word, options, TEXT, `${word}({ maxLength: 80 })`), format, enum: options.oneOf && [...options.oneOf], minLength: options.minLength, maxLength: options.maxLength }))
}

/**
 * A text.
 *
 * @example
 * input: { invoiceId: text({ minLength: 1, maxLength: 80 }), reason: text({ oneOf: ['broken', 'late'] }) }
 */
export function text<const Value extends string = string, const IsNullable extends boolean = false>(options?: Said<TextOptions<Value>, IsNullable>): Field<{ kind: 'text'; of: Value } & OrNull<IsNullable>, false> {
  return textWith('text', undefined, options)
}

/**
 * A text that is one of these values, and nothing else.
 *
 * @example
 * output: { status: oneOf('open', 'paid', 'cancelled') }
 */
export function oneOf<const Value extends string>(...values: Value[]): Field<{ kind: 'text'; of: Value }, false> {
  const other = values.find((value) => typeof value !== 'string')
  if (values.length === 0 || other !== undefined || values.includes(undefined as never)) throw new DescriptionError(`oneOf() takes the texts that are possible: oneOf('open', 'paid'). ${values.length === 0 ? 'Here is none' : `One of these is ${inWords(other)}`}. For a title, or for null as a possible value, write text({ oneOf: ['open', 'paid'], title: 'State' }).`)
  return textWith('oneOf', undefined, { oneOf: values })
}

/**
 * An exact number with digits after the point, such as an amount of money. In a run it is a text, so that no digit is lost.
 *
 * @example
 * input: { amount: decimal({ currency: 'EUR', minimum: '0.01' }) }
 */
export function decimal<const IsNullable extends boolean = false>(options: Said<DecimalOptions, IsNullable> = {}): Field<{ kind: 'decimal' } & OrNull<IsNullable>, false> {
  const about = common('decimal', options, DECIMAL, "decimal({ currency: 'EUR', minimum: '0.01' })")
  const { minimum, maximum, currency, currencyField, sentAs } = options
  return made(said({ type: 'string' as const, ...about, format: 'decimal' as const, minimum, maximum, currency, currency_field: currencyField, sent_as: sentAs }))
}

/**
 * A whole number.
 *
 * @example
 * input: { count: integer({ minimum: 1, maximum: 100 }) }
 */
export function integer<const IsNullable extends boolean = false>(options: Said<IntegerOptions, IsNullable> = {}): Field<{ kind: 'integer' } & OrNull<IsNullable>, false> {
  return made(said({ type: 'integer' as const, ...common('integer', options, INTEGER, 'integer({ minimum: 1, maximum: 100 })'), enum: options.oneOf && [...options.oneOf], minimum: options.minimum, maximum: options.maximum }))
}

/**
 * True or false.
 *
 * @example
 * output: { allowed: boolean({ title: 'May it be paid back?' }) }
 */
export function boolean<const IsNullable extends boolean = false>(options: Said<Common, IsNullable> = {}): Field<{ kind: 'boolean' } & OrNull<IsNullable>, false> {
  return made(said({ type: 'boolean' as const, ...common('boolean', options, COMMON, "boolean({ title: 'May it be paid back?' })") }))
}

/**
 * A day of the calendar, such as 2027-01-31.
 *
 * @example
 * input: { invoiceDate: date() }
 */
export function date<const IsNullable extends boolean = false>(options: Said<Common, IsNullable> = {}): Field<{ kind: 'date' } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('date', options, COMMON, "date({ title: 'Day of the invoice' })"), format: 'date' as const }))
}

/**
 * A moment: a day, a time and a time zone, such as 2027-01-31T14:30:00Z.
 *
 * @example
 * output: { paidAt: dateTime({ nullable: true }) }
 */
export function dateTime<const IsNullable extends boolean = false>(options: Said<Common, IsNullable> = {}): Field<{ kind: 'time' } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('dateTime', options, COMMON, "dateTime({ title: 'Paid at' })"), format: 'date-time' as const }))
}

/**
 * A time of day, such as 14:30. For expressions it is a text.
 *
 * @example
 * output: { opensAt: time() }
 */
export function time<const IsNullable extends boolean = false>(options: Said<TextOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return textWith('time', 'time', options)
}
/**
 * An address for email. For expressions it is a text.
 *
 * @example
 * input: { replyTo: email({ maxLength: 200 }) }
 */
export function email<const IsNullable extends boolean = false>(options: Said<TextOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return textWith('email', 'email', options)
}
/**
 * An address of the web. For expressions it is a text.
 *
 * @example
 * output: { receipt: uri() }
 */
export function uri<const IsNullable extends boolean = false>(options: Said<TextOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return textWith('uri', 'uri', options)
}
/**
 * The number of a bank account with its two check digits. One wrong digit is found before an agent's answer is taken, before an action runs, and while
 * somebody types it. How it is written does not matter: spaces, small letters. That it is the account of the right one, nobody can see in it. A text for expressions.
 *
 * @example
 * input: { account: iban({ title: 'Account of the supplier' }) }
 */
export function iban<const IsNullable extends boolean = false>(options: Said<NumberOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('iban', options, COMMON, "iban({ title: 'Account' })"), format: 'iban' as const }))
}
/**
 * The code of a bank (BIC, also called SWIFT code). It has no check digit, so only its form is looked at. For expressions it is a text.
 *
 * @example
 * input: { bank: bic({ nullable: true }) }
 */
export function bic<const IsNullable extends boolean = false>(options: Said<NumberOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('bic', options, COMMON, "bic({ title: 'Bank' })"), format: 'bic' as const }))
}
/**
 * The routing number of a bank in the USA, with its check digit. For expressions it is a text.
 *
 * @example
 * input: { bank: routingNumber({ title: 'Routing number' }) }
 */
export function routingNumber<const IsNullable extends boolean = false>(options: Said<NumberOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('routingNumber', options, COMMON, "routingNumber({ title: 'Bank' })"), format: 'routing-number' as const }))
}
/**
 * A VAT number of the European Union, Great Britain, Switzerland or Norway, each checked by the rule of its country. For expressions it is a text.
 *
 * @example
 * input: { supplierVat: vatId({ title: 'VAT number of the supplier' }) }
 */
export function vatId<const IsNullable extends boolean = false>(options: Said<NumberOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('vatId', options, COMMON, "vatId({ title: 'VAT number' })"), format: 'vat-id' as const }))
}
/**
 * The number under a bar code (GTIN, EAN or UPC), with its check digit. For expressions it is a text.
 *
 * @example
 * input: { article: gtin({ title: 'Number under the bar code' }) }
 */
export function gtin<const IsNullable extends boolean = false>(options: Said<NumberOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('gtin', options, COMMON, "gtin({ title: 'Article' })"), format: 'gtin' as const }))
}
/**
 * SQL for one kind of database. An agent whose answer the database could not read hears what is wrong with it, and answers again. Nothing runs
 * the SQL, and whether its tables exist nobody looks up. For expressions it is a text.
 *
 * @example
 * output: { query: sql({ database: 'postgres', maxLength: 4000 }) }
 */
export function sql<const IsNullable extends boolean = false>(options: Said<SqlOptions, IsNullable>): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  const about = common('sql', options, SQL, "sql({ database: 'postgres' })")
  if (options.database === undefined) throw new DescriptionError("Say which kind of database has to read it: sql({ database: 'postgres' }).")
  return made(said({ type: 'string' as const, ...about, format: 'sql' as const, database: options.database, enum: options.oneOf && [...options.oneOf], minLength: options.minLength, maxLength: options.maxLength }))
}
/**
 * An OpenAPI document (3.0, 3.1 or 3.2) as YAML or JSON. An agent whose document is wrong hears where, and answers again. For expressions it is a text.
 *
 * @example
 * output: { contract: openapi({ maxLength: 100_000 }) }
 */
export function openapi<const IsNullable extends boolean = false>(options: Said<TextOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string } & OrNull<IsNullable>, false> {
  return textWith('openapi', 'openapi', options)
}
/**
 * A file of the case: one with which a run begins, or one that a person gave as an answer. For expressions it is a text.
 *
 * @example
 * input: { invoice: file({ title: 'Invoice', types: ['application/pdf', 'image/*'], maxBytes: 10_000_000 }) }
 */
export function file<const IsNullable extends boolean = false>(options: Said<FileOptions, IsNullable> = {}): Field<{ kind: 'text'; of: string; file: true } & OrNull<IsNullable>, false> {
  return made(said({ type: 'string' as const, ...common('file', options, FILE, "file({ title: 'A photo of the damage' })"), format: 'file' as const, types: options.types && [...options.types], max_bytes: options.maxBytes, reading: options.reading }))
}

/**
 * Only in the input of an action: the person for whom the run works. The Runtime writes the field from its own list of people. The model does not
 * see it, no step gives it, and nothing that anybody writes can change it. A run that works for nobody cannot do the action, unless the field is `optional`.
 *
 * @example
 * input: { deviceId: 'text', askedBy: fromPerson('email', { title: 'For' }) }
 */
export function fromPerson(of: RunPersonField, options: Pick<TextOptions, 'title' | 'description' | 'maxLength'> = {}): Field<{ kind: 'text'; of: string; ofPerson: true }, false> {
  if (!RUN_PERSON_FIELDS.includes(of)) throw new DescriptionError(`fromPerson() takes what the field is of the person: ${RUN_PERSON_FIELDS.map((one) => `fromPerson('${one}')`).join(', ')}.`)
  const { title, description } = common('fromPerson', options, ['title', 'description', 'maxLength'], "{ title: 'For' }")
  return made(said({ type: 'string' as const, title, description, from_person: of, maxLength: options.maxLength }))
}

/**
 * A list of items that all have the same shape.
 *
 * @example
 * output: { invoices: list({ id: 'text', total: 'decimal' }, { maxItems: 50 }) }
 */
export function list<const Item extends FieldSpec, const IsNullable extends boolean = false>(items: Item, options: Said<ListOptions, IsNullable> = {}): Field<{ kind: 'list'; of: Item } & OrNull<IsNullable>, false> {
  return made(said({ type: 'array' as const, ...common('list', options, LIST, "list('text', { maxItems: 50 })"), items: dataOf(items), minItems: options.minItems, maxItems: options.maxItems }))
}

/**
 * An object of fields with a title, a description, or null as a possible value. Without those, write the fields alone: `{ id: 'text' }`.
 *
 * @example
 * output: { customer: fields({ id: 'text', country: 'text' }, { nullable: true }) }
 */
export function fields<const Inside extends Shape, const IsNullable extends boolean = false>(inside: Inside, options: Said<Common, IsNullable> = {}): Field<{ kind: 'object'; of: Inside } & OrNull<IsNullable>, false> {
  return made({ ...objectOf(inside), ...said(common('fields', options, COMMON, "fields({ id: 'text' }, { title: 'The customer' })")) })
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
            : Spec extends 'file'
              ? { kind: 'text'; of: string; file: true }
              : Spec extends Word
                ? { kind: 'text'; of: string }
                : Spec extends Shape
                  ? { kind: 'object'; of: Spec }
                  : never

/** The names of the fields of a shape that may be missing. */
export type OptionalNames<S extends Shape> = { [Name in keyof S]: S[Name] extends Field<Holds, true> ? Name : never }[keyof S]

/** The names of the fields that the Runtime writes itself (`fromPerson`), and nobody else. */
export type PersonNames<S extends Shape> = { [Name in keyof S]: HoldsOf<S[Name]> extends { ofPerson: true } ? Name : never }[keyof S]

const isField = (spec: unknown): spec is Field => typeof spec === 'object' && spec !== null && FIELD in spec

export class ShapeError extends Error {}

const WORD_HINTS: Readonly<Record<string, string>> = {
  string: "'text'",
  number: "'integer' for a whole number, or 'decimal' for an amount",
  int: "'integer'",
  bool: "'boolean'",
  datetime: "'date-time'",
  money: "decimal({ currency: 'EUR' })",
  sql: "sql({ database: 'postgres' })",
  swift: "'bic'",
  vat: "'vat-id'",
  ean: "'gtin'",
  upc: "'gtin'",
  'routing number': "'routing-number'",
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

/**
 * The fields of an input or an output: the fields alone, or `fields({ … }, { title, description, nullable })` when the whole has something
 * to say about itself.
 */
export type Described<S extends Shape> = S | Field<{ kind: 'object'; of: S }, false>
/** The same for the code of the kit, which does not ask which fields there are. */
export type Fields = Shape | Field<{ kind: 'object'; of: Shape }>

/** The schema of the format for the fields of an input or an output: an object that takes no other field. */
export function objectOf(shape: Fields): ObjectData {
  if (isField(shape)) {
    const schema = shape[FIELD].schema
    if (schema.type === 'object') return structuredClone(schema)
    throw new ShapeError(`The fields of an input or an output are an object of fields: { invoiceId: 'text' }, or fields({ invoiceId: 'text' }, { title: 'One invoice' }). This is one field of the kind ${schema.type === 'string' ? 'text' : schema.type}.`)
  }
  if (typeof shape !== 'object' || shape === null || Array.isArray(shape)) throw new ShapeError('The fields of an input or an output are written as an object: { invoiceId: \'text\', amount: \'decimal\' }.')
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
