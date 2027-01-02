/** `ontology/objects/<id>.yaml`: a thing the company works with, such as an invoice: where it lies, its fields and its key. */
import { z } from 'zod'
import { dataSchemaWith } from './data.ts'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { columnMeaning, INTEGER_MEANING, QuestionsSchema, TEXT_MEANING } from './questions.ts'
import { FieldNameSchema, FieldOfNumberSchema, RateSideSchema, text } from './text.ts'
import { didYouMean } from './unknown-field.ts'
import { CurrencySchema, ExpressionSchema, KeptInSchema, TaxSchema } from './values.ts'

/** How a source writes a day that it does not keep as one. Each puts an earlier day before a later one, so that the source finds the days by its index. */
export const WRITTEN_DAYS = ['yyyymmdd', 'yyyy-mm-dd'] as const
export type WrittenDay = (typeof WRITTEN_DAYS)[number]

/** In what a number is counted. Two of them are never added up as if they were the same, and nothing is converted. */
const UNIT = {
  unit: text({ max: PACKAGE_LIMITS.unit, lines: 'one' }).describe('In what this number is counted, when it is the same in every row: "kg", "piece". Numbers in different units are then never added up or compared.').optional(),
  unit_field: FieldOfNumberSchema.describe('The field that names the unit of each row, when they have several: one beside this one, or one of another table with its name in front, such as material.unit for a stock. A sum then takes one unit, or has one line for each.').optional(),
}
/** What one unit of a currency is worth in another one, in each row by itself. */
export const RateSchema = z
  .strictObject({
    from: RateSideSchema.describe('The currency of which one unit is meant: the field beside this one that holds it, such as "currency", or a currency such as EUR.'),
    to: RateSideSchema.describe('The currency in which its worth is counted: EUR, or the field beside this one that holds it.'),
  })
  .meta({ id: 'Rate' })
export type Rate = z.infer<typeof RateSchema>

export const ObjectFieldSchema = dataSchemaWith({
  column: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('The name of this field in its source, such as "KUNNR".').optional(),
  personal: z.boolean().describe('It says something about a person, such as a name or an address.').optional(),
  ignore_changes: z.boolean().describe('It changes all the time and decides nothing, such as the time of the last look.').optional(),
  ...columnMeaning,
}, { string: { ...TEXT_MEANING, ...UNIT, currency_field: FieldOfNumberSchema.describe('The field that names the currency of each row: one beside this one, or one of another table with its name in front, such as order.currency for the lines of an order.').optional(),
  tax: TaxSchema.describe('Whether the tax is in this amount: "included" for what somebody pays, "excluded" for the price without it, "alone" for the tax itself. Amounts with the tax and without it are then never added up or compared as if they were the same.').optional(),
  kept_in: KeptInSchema.describe('In what the source keeps this number, when it does not keep it in full: "hundredths" for whole cents, so that 4711 is 47.11, "thousands" for 12 that means 12,000, "minor_units" for the smallest coin of the currency of each row, which is a cent of a euro and a whole yen. Every question then has the number in full, and a limit in a question is written in full too. Only with "format: decimal", also where the source keeps whole numbers.').optional(),
  rate: RateSchema.describe('This number is the exchange rate of its row: one unit of "from" is worth so many of "to". An amount in "from" times it is then an amount in "to", and an amount in "to" divided by it is one in "from", so that invoices in several currencies can be added up. In a row whose two currencies are the same it counts as 1, also where nothing stands.').optional(),
  written: z.enum(WRITTEN_DAYS).describe('How the source writes this day, when it does not keep it as a day: "yyyymmdd" for 20261104, as a text or as a whole number, "yyyy-mm-dd" for a text such as 2026-11-04. What is no day there, such as 0 or 00000000, is an empty field. Only with "format: date".').optional(),
}, integer: { ...INTEGER_MEANING, ...UNIT } }).meta({ id: 'ObjectField' })
export type ObjectField = z.infer<typeof ObjectFieldSchema>

/** One currency is worth so much of another one, from a day on. */
export const RatesSchema = z
  .strictObject({
    currency: FieldNameSchema.describe('The field with the currency that is changed, such as USD.'),
    since: FieldNameSchema.describe('The field with the first day on which the rate holds. It holds until the day of the next one.'),
    rate: FieldNameSchema.describe('The field with the rate: how much one of this currency is worth in the currency of "into".'),
    into: CurrencySchema.describe('The currency into which amounts are changed, such as EUR.'),
    where: ExpressionSchema.describe('Which rows are the ones that count, when the table has others too: kind == "M".').optional(),
  })
  .meta({ id: 'Rates' })
export type Rates = z.infer<typeof RatesSchema>

export const ObjectSchema = z
  .strictObject({
    ...entryHead,
    table: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where it lies in its source, exactly as it is written there: "finance.invoices".').optional(),
    key: z.array(FieldNameSchema).max(PACKAGE_LIMITS.keyParts).describe('The fields that make one of them different from all others. An empty list, [], only for a table that agents are asked about and that has no key.'),
    fields: z.record(FieldNameSchema, ObjectFieldSchema).describe('The fields by name.'),
    rates: RatesSchema.describe('This is a table of rates. A number that adds up amounts of several currencies names it, and each amount is changed with the rate of its day.').optional(),
    questions: QuestionsSchema.describe('Agents may answer questions out of this table. Without this field they may not.').optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((value, ctx) => {
    const names = Object.keys(value.fields)
    if (names.length === 0) ctx.addIssue({ code: 'custom', message: 'An object has at least one field.', path: ['fields'] })
    if (names.length > PACKAGE_LIMITS.fields) ctx.addIssue({ code: 'custom', message: `At most ${PACKAGE_LIMITS.fields} fields are possible. There are ${names.length}.`, path: ['fields'] })
    if (value.key.length === 0 && value.questions === undefined) ctx.addIssue({ code: 'custom', message: 'This list is empty. Write at least one.', path: ['key'] })
    if (value.questions !== undefined && value.table === undefined) ctx.addIssue({ code: 'custom', message: 'Agents are asked about this object, and nobody knows where it lies. Write the name of its table: "sales.orders".', path: ['table'] })
    for (const [name, field] of Object.entries(value.fields)) {
      meaningProblems(name, field, ctx)
      if (field.type === 'string' && field.rate !== undefined) rateProblems(name, field, value.fields, ctx)
    }
    for (const part of ['currency', 'since', 'rate'] as const) {
      const name = value.rates?.[part]
      if (name === undefined) continue
      const field = Object.hasOwn(value.fields, name) ? value.fields[name] : undefined
      const fits = field === undefined || (part === 'rate' ? field.type === 'integer' || (field.type === 'string' && field.format === 'decimal') : field.type === 'string' && (part === 'currency' ? field.format === undefined : field.format === 'date' || field.format === 'date-time'))
      if (field === undefined) ctx.addIssue({ code: 'custom', message: `There is no field "${name}" in "fields". Name one that holds ${part === 'rate' ? 'a number' : part === 'since' ? 'a day' : 'the currency'}.`, path: ['rates', part] })
      else if (!fits) ctx.addIssue({ code: 'custom', message: `"${name}" ${part === 'rate' ? 'is no number. Name a field with "type: string" and "format: decimal"' : part === 'since' ? 'holds no day. Name a field with "format: date"' : 'is no text. Name a field that holds the currency, such as USD'}.`, path: ['rates', part] })
    }
    value.key.forEach((name, index) => {
      if (!Object.hasOwn(value.fields, name)) ctx.addIssue({ code: 'custom', message: `"${name}" is a part of the key, but there is no such field in "fields".${didYouMean(name, Object.keys(value.fields))}`, path: ['key', index] })
      if (value.key.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: ['key', index] })
    })
  })
  .meta({ id: 'Object', title: 'Business object' })
export type BusinessObject = z.infer<typeof ObjectSchema>

type Report = { addIssue(issue: { code: 'custom'; message: string; path: (string | number)[] }): void }

/** A rate has a currency on each side, and the two are not the same. */
function rateProblems(name: string, field: Extract<ObjectField, { type: 'string' }>, fields: Readonly<Record<string, ObjectField>>, ctx: Report): void {
  const say = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path: ['fields', name, 'rate', ...path] })
  if (field.format !== 'decimal') return say(`Only a number is a rate. Say "format: decimal" for "${name}", or take "rate" out.`)
  const beside = (['currency', 'currency_field', 'tax', 'unit', 'unit_field'] as const).find((part) => field[part] !== undefined)
  if (beside !== undefined) return say(`"${name}" says what a currency is worth, so it is no amount and is counted in nothing. Take "${beside}" out, or "rate".`)
  const { from, to } = field.rate!
  for (const [side, one] of [['from', from], ['to', to]] as const) {
    // what has no name at all, its schema has said already
    if (one === '') continue
    const holder = Object.hasOwn(fields, one) ? fields[one]! : undefined
    if (one === name) say(`"${name}" is the rate itself. Name the field that holds the currency, or write one such as EUR.`, side)
    else if (holder === undefined && !/^[A-Z]{3}$/.test(one)) say(`There is no field "${one}" in "fields", and a currency has three capital letters, such as EUR.${didYouMean(one, Object.keys(fields))}`, side)
    else if (holder !== undefined && (holder.type !== 'string' || holder.format !== undefined)) say(`"${one}" is no text. Name the field that holds the currency, such as USD, or write one.`, side)
  }
  if (from === to && from !== '') say(`Both sides are "${from}", and a currency is always worth 1 of itself. Name the other one.`, 'to')
}

/** What a column can never do, whatever the file says: a text has no sum, and personal data has no example. */
function meaningProblems(name: string, field: ObjectField, ctx: Report): void {
  const say = (message: string, ...path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path: ['fields', name, ...path] })
  const isAmount = field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')
  const isSingle = field.type !== 'array' && field.type !== 'object'
  if (Array.isArray(field.agents_may)) {
    field.agents_may.forEach((right, index) => {
      if (right === 'add_up' && !isAmount) say(`"${name}" is no number, so it cannot be added up. Take "add_up" out.`, 'agents_may', index)
      if (right === 'add_up' && isAmount && field.type === 'string' && field.rate !== undefined) say(`"${name}" is a rate, and a sum of rates says nothing. Take "add_up" out. An amount times the rate is added up all the same.`, 'agents_may', index)
      if ((right === 'group' || right === 'join') && !isSingle) say(`"${name}" holds several values in one row, so nothing can ${right} by it. Take "${right}" out.`, 'agents_may', index)
    })
  }
  if (field.type !== 'string' && field.type !== 'integer') return
  if (field.type === 'string' && field.written !== undefined && field.format !== 'date') say(`Only a day is written so. Say "format: date" for "${name}", or take "written" out.`, 'written')
  if (field.type === 'string' && field.tax !== undefined && field.format !== 'decimal') say(`Only an amount has tax in it. Say "format: decimal" for "${name}", or take "tax" out.`, 'tax')
  if (field.type === 'string' && field.kept_in !== undefined) {
    if (field.format !== 'decimal') say(`Only a number is kept in hundredths or thousands. Say "format: decimal" for "${name}", or take "kept_in" out.`, 'kept_in')
    else if (field.kept_in === 'minor_units' && field.currency === undefined && (field.currency_field === undefined || field.currency_field.includes('.'))) say(`What the smallest coin is depends on the currency. Say it with "currency", or name the field beside "${name}" that holds it with "currency_field".`, 'kept_in')
  }
  for (const part of ['unit', 'unit_field'] as const) {
    if (field[part] === undefined) continue
    if (field.type === 'string' && field.format !== 'decimal') say(`Only a number is counted in something. Say "format: decimal" for "${name}", or take "${part}" out.`, part)
    else if (field.type === 'string' && (field.currency !== undefined || field.currency_field !== undefined)) say(`"${name}" is an amount of money, and it is counted in its currency. Take "${part}" out.`, part)
  }
  if (field.unit !== undefined && field.unit_field !== undefined) say('Say either the unit of all rows or the field that holds the one of each row, not both.', 'unit_field')
  for (const part of ['examples', 'value_words'] as const) {
    if (field[part] === undefined) continue
    if (field.personal === true) say(`"${name}" says something about a person, and its values would stand here for everybody who reads the package. Take "${part}" out.`, part)
    else if (field.agents_may === 'never') say(`No question ever touches "${name}", so nobody needs its values. Take "${part}" out.`, part)
  }
  const fits = (value: string | number, ...path: (string | number)[]) => {
    if (field.enum && !(field.enum as (string | number)[]).includes(value)) say(`"${value}" is none of the values that "${name}" can have.`, ...path)
  }
  field.examples?.forEach((value, index) => fits(value, 'examples', index))
  field.value_words?.forEach(({ values }, index) => values.forEach((value, at) => fits(value, 'value_words', index, 'values', at)))
}
