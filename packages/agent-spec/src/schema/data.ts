/**
 * The shape of an input, an output or a business object: a small part of JSON Schema, with the same words.
 *
 * Small on purpose. A person has to read it, a form is made from it, and the expression language (PKG-3) needs one clear type for each
 * field: text, whole number, decimal, true or false, day, moment, list, object. So there is no `number` (it loses digits), no `$ref`
 * and no `oneOf`. An object is always closed: a field that is not named is refused in an input and left out of an output.
 *
 * Six words are ours: `nullable`, `currency`, `currency_field`, `sent_as`, `database`, and `from_person` in the input of an action. `jsonSchemaOf` in data-check.ts gives plain JSON Schema.
 */
import { z } from 'zod'
import type { RunPersonField } from '../expr/tree.ts'
import { CHECKED_NUMBERS } from '../checked-numbers/index.ts'
import { nameWritten } from '../signs/index.ts'
import { SQL_DATABASES, type SqlDatabase } from '../sql/words.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, FieldNameSchema, TitleSchema, text } from './text.ts'
import { didYouMean, shorten } from './unknown-field.ts'
import { CurrencySchema, DECIMAL_PATTERN, DecimalSchema } from './values.ts'

/**
 * What a text holds. `decimal` is an exact number, `file` is a file of the case: one with which a run begins, or one that a person gave as an answer.
 * `sql` is one or more statements that the database named in `database` can read, and `openapi` an OpenAPI document as YAML or JSON.
 * The last five are numbers with check digits, so a wrong digit is found (docs/agents/checked-numbers.md).
 */
export const TEXT_FORMATS = ['decimal', 'date', 'date-time', 'time', 'email', 'uri', 'file', 'sql', 'openapi', ...CHECKED_NUMBERS] as const
export type TextFormat = (typeof TEXT_FORMATS)[number]

interface DataBase {
  title?: string
  description?: string
  /** The value may be null, as in a database. Without it, null is refused. */
  nullable?: boolean
}

export interface TextData extends DataBase {
  type: 'string'
  format?: TextFormat
  /** The only values that are possible. */
  enum?: string[]
  minLength?: number
  maxLength?: number
  /** For a decimal. */
  minimum?: string
  maximum?: string
  /** The amount is money in this currency. */
  currency?: string
  /** The amount is money, and this field beside it names the currency. */
  currency_field?: string
  /** For a decimal: the business system wants and gives a JSON number. Inside a run it stays a text. */
  sent_as?: 'number'
  /** For a file: the kinds that are taken, as media types such as `application/pdf` and `image/*`. Without them, every kind that is no program. */
  types?: string[]
  /** For a file: the largest one, in bytes. */
  max_bytes?: number
  /** For a file: how much is read on its pages that are pictures. Without it, as the area says. */
  reading?: ReadingLevel
  /** For SQL: whose words it has. */
  database?: SqlDatabase
  /** Only for a field right in the input of an action: the Runtime writes this of the person for whom the run works into it, and nobody else can. */
  from_person?: RunPersonField
}

export interface IntegerData extends DataBase {
  type: 'integer'
  enum?: number[]
  minimum?: number
  maximum?: number
}

export interface BooleanData extends DataBase {
  type: 'boolean'
}

export interface ListData extends DataBase {
  type: 'array'
  items: DataSchema
  minItems?: number
  maxItems?: number
}

export interface ObjectData extends DataBase {
  type: 'object'
  properties: Record<string, DataSchema>
  /** The fields that must be there. A field that is not named here may be missing. */
  required?: string[]
}

export type DataSchema = TextData | IntegerData | BooleanData | ListData | ObjectData

const base = {
  title: TitleSchema.optional(),
  description: DescriptionSchema.optional(),
  nullable: z.boolean().describe('The value may be null.').optional(),
}
const length = z.int().min(0).max(PACKAGE_LIMITS.fileBytes)
/** In other programs 0 means "as long as it likes", and here it would mean "always empty". */
const atMost = (field: string, what: string, otherwise: string) =>
  z.int().min(1, { error: ({ input }) => (input === 0 ? `With 0 this ${what} would always be empty. Take "${field}" out when it may have ${otherwise}, or write at least 1.` : undefined) }).max(PACKAGE_LIMITS.fileBytes)
const whole = z.int()

/** How much is read on a page that is a picture: its words, everything on it, or everything where the words are not sure or something else stands there too. */
export const READING_LEVELS = ['text', 'everything', 'itself'] as const
export type ReadingLevel = (typeof READING_LEVELS)[number]

/** The same fields say in the form of a question which files a person may give, and how they are read. */
export const FILE_FIELDS = {
  max_bytes: z.int().min(1).max(PACKAGE_LIMITS.fieldFileBytes).describe('The largest file, in bytes, up to 104857600 (100 MB). An area takes 50 MB until its administrator changes that.').optional(),
  types: z
    .array(z.string().regex(/^[a-z0-9.+-]{1,60}\/[a-z0-9.+*-]{1,80}$/, { error: 'Write a kind of file as its media type, such as "application/pdf" or "image/*".' }))
    .min(1)
    .max(PACKAGE_LIMITS.conditions)
    .describe('The kinds of files that are possible.')
    .optional(),
  reading: z
    .enum(READING_LEVELS)
    .describe('How much is read on pages that are pictures: "text" is their words, "everything" also handwriting, tables, formulas, charts, stamps and signatures, and "itself" that only where the words are not sure. Without it, the area says so.')
    .optional(),
}

const textData = {
  type: z.literal('string'),
  ...base,
  format: z.enum(TEXT_FORMATS).describe('What the text holds. "decimal" is an exact number, such as an amount.').optional(),
  database: z.enum(SQL_DATABASES).describe('The kind of database that has to read it, for the format "sql".').optional(),
  enum: z.array(text({ max: PACKAGE_LIMITS.value })).min(1).max(PACKAGE_LIMITS.choices).describe('The only values that are possible.').optional(),
  minLength: length.optional(),
  maxLength: atMost('maxLength', 'text', 'any length').optional(),
  minimum: DecimalSchema.describe('The smallest amount, for the format "decimal".').optional(),
  maximum: DecimalSchema.describe('The largest amount, for the format "decimal".').optional(),
  currency: CurrencySchema.optional(),
  currency_field: FieldNameSchema.describe('The field beside this one that names the currency.').optional(),
  sent_as: z.literal('number').describe('The business system wants and gives this amount as a JSON number.').optional(),
  ...FILE_FIELDS,
}

const integerData = {
  type: z.literal('integer'),
  ...base,
  enum: z.array(whole).min(1).max(PACKAGE_LIMITS.choices).describe('The only values that are possible.').optional(),
  minimum: whole.optional(),
  maximum: whole.optional(),
}

const booleanData = { type: z.literal('boolean'), ...base }

const listData = {
  type: z.literal('array'),
  ...base,
  items: z.lazy(() => DataSchemaSchema).describe('The shape of one item.'),
  minItems: length.optional(),
  maxItems: atMost('maxItems', 'list', 'any number of items').optional(),
}

const objectData = {
  type: z.literal('object'),
  ...base,
  properties: z.record(FieldNameSchema, z.lazy(() => DataSchemaSchema)).describe('The fields by name.'),
  required: z.array(FieldNameSchema).max(PACKAGE_LIMITS.fields).describe('The fields that must be there.').optional(),
}

export const ObjectDataSchema: z.ZodType<ObjectData> = z
  .strictObject(objectData)
  .superRefine((value, ctx) => {
    objectProblems(value, ctx)
  })
  .meta({ id: 'ObjectData' })

/** An object whose fields can say more than a value of another place can. What lies deeper in them is as everywhere. */
export const objectDataWith = (field: z.ZodType<DataSchema>): z.ZodType<ObjectData> =>
  z.strictObject({ ...objectData, properties: z.record(FieldNameSchema, field).describe('The fields by name.') }).superRefine((value, ctx) => objectProblems(value, ctx))

type Report = { addIssue(issue: { code: 'custom'; message: string; path: (string | number)[] }): void }

function objectProblems(value: ObjectData, ctx: Report): void {
  const names = Object.keys(value.properties)
  if (names.length > PACKAGE_LIMITS.fields) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.fields} fields are possible. There are ${names.length}.`, path: ['properties'] })
  const seen = new Set<string>()
  value.required?.forEach((name, index) => {
    if (seen.has(name)) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: ['required', index] })
    else if (!Object.hasOwn(value.properties, name)) ctx.addIssue({ code: 'custom', message: `"${name}" is required, but there is no such field in "properties".${didYouMean(name, names.filter((other) => !value.required!.includes(other)))}`, path: ['required', index] })
    seen.add(name)
  })
  for (const [name, field] of Object.entries(value.properties)) {
    if (field.type !== 'string' || field.currency_field === undefined) continue
    const other = Object.hasOwn(value.properties, field.currency_field) ? value.properties[field.currency_field] : undefined
    if (other?.type !== 'string' || field.currency_field === name) {
      ctx.addIssue({ code: 'custom', message: `"${field.currency_field}" has to be a field of the type "string" beside this one. It holds the currency.`, path: ['properties', name, 'currency_field'] })
    }
  }
}

function textDataProblems(value: TextData, ctx: Report): void {
  const only = (field: 'minimum' | 'maximum' | 'currency' | 'currency_field' | 'sent_as') => {
    if (value[field] !== undefined && value.format !== 'decimal') ctx.addIssue({ code: 'custom', message: `"${field}" belongs to an amount. Add "format: decimal", or take "${field}" out.`, path: [field] })
  }
  for (const field of ['minimum', 'maximum', 'currency', 'currency_field', 'sent_as'] as const) only(field)
  for (const field of ['types', 'max_bytes', 'reading'] as const) {
    if (value[field] !== undefined && value.format !== 'file') ctx.addIssue({ code: 'custom', message: `"${field}" belongs to a file. Add "format: file", or take "${field}" out.`, path: [field] })
  }
  if (value.format === 'sql' && value.database === undefined) ctx.addIssue({ code: 'custom', message: `Say which kind of database has to read this SQL: "database" is one of ${SQL_DATABASES.join(', ')}.`, path: ['database'] })
  if (value.format !== 'sql' && value.database !== undefined) ctx.addIssue({ code: 'custom', message: '"database" belongs to SQL. Add "format: sql", or take "database" out.', path: ['database'] })
  if (value.currency !== undefined && value.currency_field !== undefined) {
    ctx.addIssue({ code: 'custom', message: 'Say either the currency or the field that holds it, not both.', path: ['currency_field'] })
  }
  if (value.minLength !== undefined && value.maxLength !== undefined && value.minLength > value.maxLength) {
    ctx.addIssue({ code: 'custom', message: 'The shortest length is larger than the longest.', path: ['minLength'] })
  }
  if (value.minimum !== undefined && value.maximum !== undefined && compareDecimals(value.minimum, value.maximum) > 0) {
    ctx.addIssue({ code: 'custom', message: 'The smallest amount is larger than the largest.', path: ['minimum'] })
  }
  if (value.enum) twice(value.enum, ctx)
}

function twice(values: readonly (string | number)[], ctx: Report): void {
  const seen = new Set<string | number>()
  values.forEach((value, index) => {
    if (seen.has(value)) ctx.addIssue({ code: 'custom', message: `"${value}" stands here twice.`, path: ['enum', index] })
    seen.add(value)
  })
}

/**
 * The same fields with the same types, but nothing is required and nothing is too small, too long or not one of the choices. For a place
 * that gets a value which may be wrong on purpose, such as the input of a test.
 */
export function withoutLimits(schema: ObjectData): ObjectData {
  return { type: 'object', properties: Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, looseData(field)])) }
}

/** The same for a shape of any kind: a number that is added may be below the smallest one of the sum. */
export function looseData(one: DataSchema): DataSchema {
  return { ...withoutItsOwn(one), ...(one.nullable && { nullable: true }) }
}
function withoutItsOwn(one: DataSchema): DataSchema {
  switch (one.type) {
    case 'object': return withoutLimits(one)
    case 'array': return { type: 'array', items: looseData(one.items) }
    case 'string': return { type: 'string', ...(one.format && { format: one.format }), ...(one.currency !== undefined && { currency: one.currency }), ...(one.currency_field !== undefined && { currency_field: one.currency_field }), ...(one.database !== undefined && { database: one.database }) }
    default: return { type: one.type }
  }
}

/** Compares two decimal texts exactly: below 0, 0 or above 0. A text that is no decimal number is not compared: 0. */
export function compareDecimals(left: string, right: string): number {
  if (!DECIMAL_PATTERN.test(left) || !DECIMAL_PATTERN.test(right)) return 0
  const scaled = (value: string) => {
    const negative = value.startsWith('-')
    const [whole = '0', fraction = ''] = value.replace('-', '').split('.')
    const size = BigInt(whole + fraction.padEnd(6, '0').slice(0, 6))
    return negative ? -size : size
  }
  const [a, b] = [scaled(left), scaled(right)]
  return a < b ? -1 : a > b ? 1 : 0
}

const TYPE_HINTS: Readonly<Partial<Record<string, string>>> = {
  __proto__: null as never,
  number: 'There is no type "number", because it loses digits. Write "integer" for a whole number, or "string" with "format: decimal" for an amount.',
  text: 'Write "type: string".', str: 'Write "type: string".', enum: 'Write "type: string" with the possible values under "enum".',
  list: 'Write "type: array" with "items".',
  bool: 'Write "type: boolean".',
  int: 'Write "type: integer".',
  map: 'Write "type: object" with "properties".', dict: 'Write "type: object" with "properties".',
  // the formats of a text, as people and other languages call them
  ...Object.fromEntries(Object.entries({
    decimal: ['decimal', 'float', 'double', 'money', 'amount', 'currency'], date: ['date'], 'date-time': ['date-time', 'datetime', 'timestamp'], time: ['time'], email: ['email'], uri: ['uri', 'url', 'link'], file: ['file'],
    iban: ['iban'], bic: ['bic', 'swift'], 'vat-id': ['vat', 'vat-id', 'vat_id'], gtin: ['gtin', 'ean', 'upc'], 'routing-number': ['routing-number', 'routing_number', 'aba'],
  }).flatMap(([format, names]) => names.map((name) => [name, `Write "type: string" with "format: ${format}".`]))),
}
const TYPES = ['string', 'integer', 'boolean', 'array', 'object']

function wrongType(type: unknown): string {
  const hint = typeof type === 'string' ? TYPE_HINTS[type.trim().toLowerCase()] : undefined
  const near = typeof type === 'string' && hint === undefined ? didYouMean(type, TYPES) : ''
  return hint ?? (near ? `There is no type "${nameWritten(shorten(type as string))}".${near}` : 'The type is one of "string", "integer", "boolean", "array" and "object".')
}

function dataProblems(schema: DataSchema, ctx: Report): void {
  if (schema.type === 'string') textDataProblems(schema, ctx)
  if (schema.type === 'object') objectProblems(schema, ctx)
  if (schema.type === 'integer') {
    if (schema.minimum !== undefined && schema.maximum !== undefined && schema.minimum > schema.maximum) ctx.addIssue({ code: 'custom', message: 'The smallest value is larger than the largest.', path: ['minimum'] })
    if (schema.enum) twice(schema.enum, ctx)
  }
  if (schema.type === 'array' && schema.minItems !== undefined && schema.maxItems !== undefined && schema.minItems > schema.maxItems) {
    ctx.addIssue({ code: 'custom', message: 'The smallest number of items is larger than the largest.', path: ['minItems'] })
  }
}

/** What only some types of values have: the type of the value does not say it, so each of these can be missing. */
type OfValues<OfText, OfInteger> = { [Name in keyof OfText | keyof OfInteger]?: (Name extends keyof OfText ? OfText[Name] : never) | (Name extends keyof OfInteger ? OfInteger[Name] : never) }

/** The shape of one value, with more fields beside its own (a field of a business object says its column too). `ofValues`: for a text and for a whole number. */
export function dataSchemaWith<Extra extends z.ZodRawShape, OfText extends z.ZodRawShape = {}, OfInteger extends z.ZodRawShape = {}>(
  extra: Extra,
  ofValues?: { string: OfText; integer: OfInteger },
): z.ZodType<DataSchema & z.infer<z.ZodObject<Extra>> & OfValues<z.infer<z.ZodObject<OfText>>, z.infer<z.ZodObject<OfInteger>>>> {
  const kinds = [{ ...textData, ...extra, ...ofValues?.string }, { ...integerData, ...extra, ...ofValues?.integer }, ...[booleanData, listData, objectData].map((shape) => ({ ...shape, ...extra }))].map((shape) => z.strictObject(shape))
  return z
    .discriminatedUnion('type', kinds as unknown as readonly [z.ZodObject<{ type: z.ZodLiteral<DataSchema['type']> }>], {
      error: (issue) => {
        const type = (issue.input as { type?: unknown } | null | undefined)?.type
        if (issue.code !== 'invalid_union' || type === undefined) return undefined
        return wrongType(type)
      },
    })
    .superRefine((value, ctx) => dataProblems(value as unknown as DataSchema, ctx)) as unknown as z.ZodType<DataSchema & z.infer<z.ZodObject<Extra>> & OfValues<z.infer<z.ZodObject<OfText>>, z.infer<z.ZodObject<OfInteger>>>>
}

/** The shape of one value. */
export const DataSchemaSchema: z.ZodType<DataSchema> = dataSchemaWith({}).meta({ id: 'Data' }) as unknown as z.ZodType<DataSchema>
