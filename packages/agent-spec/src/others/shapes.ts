/**
 * Whether every value of one shape is also one of another shape. What a package gives to a flow of another package has to be something that this
 * flow takes, and what comes back has to be something that the package has written down as expected.
 */
import { NUMBER_WORDS } from '../checked-numbers/index.ts'
import { compareDecimals, type DataSchema, type IntegerData, type ListData, type ObjectData, type TextData } from '../schema/data.ts'
import { DECIMAL_PATTERN } from '../schema/values.ts'

/** A field that only the one who gives knows: an input refuses it, and of an output it is left out. */
export type Extra = 'refused' | 'left_out'

/** Why not every value of `given` can be taken as `taken`, as a sentence, or null. */
export function whyNotTaken(given: DataSchema, taken: DataSchema, extra: Extra): string | null {
  return differs(given, taken, extra, '')
}

const at = (path: string, name: string): string => (path === '' ? name : `${path}.${name}`)

function differs(given: DataSchema, taken: DataSchema, extra: Extra, path: string): string | null {
  const no = (gives: string, takes: string) => `${path === '' ? 'What is given' : `"${path}"`} ${gives}, and ${takes}.`
  if (given.nullable && !taken.nullable) return no('may be null', 'a value is needed')
  if (given.type !== taken.type) return no(`is ${say(given)}`, `${say(taken)} is taken`)
  switch (taken.type) {
    case 'boolean': return null
    case 'string': return texts(given as TextData, taken, no)
    case 'integer': return numbers(given as IntegerData, taken, no)
    case 'array': return lists(given as ListData, taken, no) ?? differs((given as ListData).items, taken.items, extra, path === '' ? 'items' : `${path}[]`)
    case 'object': return objects(given as ObjectData, taken, extra, path)
  }
}

type No = (gives: string, takes: string) => string

const FORMATS: Readonly<Record<NonNullable<TextData['format']>, string>> = {
  decimal: 'an exact number', date: 'a day', 'date-time': 'a moment', time: 'a time of day', email: 'an email address', uri: 'an address of a page', file: 'a file', sql: 'SQL', openapi: 'an OpenAPI document', ...NUMBER_WORDS,
}
function say(schema: DataSchema): string {
  switch (schema.type) {
    case 'boolean': return 'yes or no'
    case 'integer': return 'a whole number'
    case 'array': return 'a list'
    case 'object': return 'a group of fields'
    case 'string': return schema.currency !== undefined || schema.currency_field !== undefined ? 'an amount' : schema.format ? FORMATS[schema.format] : 'a text'
  }
}

function texts(given: TextData, taken: TextData, no: No): string | null {
  const isFile = (one: TextData) => one.format === 'file'
  // a text can hold everything but a file: that one is a number which only means something as a file
  if (isFile(given) !== isFile(taken) || (taken.format !== undefined && given.format !== taken.format)) return no(`is ${say(given)}`, `${say(taken)} is taken`)
  if (given.currency !== undefined && taken.currency !== undefined && given.currency !== taken.currency) return no(`is in ${given.currency}`, `${taken.currency} is taken`)
  if (given.format === 'decimal' && taken.format === 'decimal' && (given.currency !== taken.currency || given.currency_field !== taken.currency_field)) {
    const money = (one: TextData) => (one.currency !== undefined ? `an amount in ${one.currency}` : one.currency_field !== undefined ? `an amount with its currency in "${one.currency_field}"` : 'a number without a currency')
    return no(`is ${money(given)}`, `${money(taken)} is taken`)
  }
  if (taken.database !== undefined && given.database !== taken.database) return no(`is SQL ${given.database === undefined ? 'of any database' : `for ${given.database}`}`, `SQL for ${taken.database} is taken`)
  const values = given.enum
  if (taken.enum) {
    if (!values) return no('can be any text', `only ${someOf(taken.enum)} is taken`)
    const other = values.find((value) => !taken.enum!.includes(value))
    if (other !== undefined) return no(`can be "${other}"`, `only ${someOf(taken.enum)} is taken`)
  }
  if (isFile(taken)) return files(given, taken, no)
  const lengths = values?.map((value) => [...value].length)
  return limits(
    { least: lengths ? Math.min(...lengths) : (given.minLength ?? 0), most: lengths ? Math.max(...lengths) : (given.maxLength ?? null) },
    { least: taken.minLength ?? 0, most: taken.maxLength ?? null }, (a, b) => a - b, 'characters', no,
  ) ?? limits(amounts(given), { least: taken.minimum ?? null, most: taken.maximum ?? null }, compareDecimals, '', no)
}

function amounts({ format, enum: values, minimum, maximum }: TextData): Between<string> {
  const sorted = format === 'decimal' ? values?.filter((value) => DECIMAL_PATTERN.test(value)).sort(compareDecimals) : undefined
  return sorted?.length ? { least: sorted[0]!, most: sorted.at(-1)! } : { least: minimum ?? null, most: maximum ?? null }
}

function files(given: TextData, taken: TextData, no: No): string | null {
  if (taken.types) {
    if (!given.types) return no('can be a file of any kind', `only ${someOf(taken.types)} is taken`)
    const covers = (kind: string, one: string) => one === kind || (one.endsWith('/*') && kind.startsWith(one.slice(0, -1)))
    const other = given.types.find((kind) => !taken.types!.some((one) => covers(kind, one)))
    if (other !== undefined) return no(`can be a file of the kind "${other}"`, `only ${someOf(taken.types)} is taken`)
  }
  return limits({ least: null, most: given.max_bytes ?? null }, { least: null, most: taken.max_bytes ?? null }, (a, b) => a - b, 'bytes', no)
}

function numbers(given: IntegerData, taken: IntegerData, no: No): string | null {
  if (taken.enum) {
    const other = given.enum?.find((value) => !taken.enum!.includes(value))
    if (!given.enum || other !== undefined) return no(given.enum ? `can be ${other}` : 'can be any whole number', `only ${someOf(taken.enum.map(String))} is taken`)
  }
  return limits(
    { least: given.enum ? Math.min(...given.enum) : (given.minimum ?? null), most: given.enum ? Math.max(...given.enum) : (given.maximum ?? null) }, { least: taken.minimum ?? null, most: taken.maximum ?? null }, (a, b) => a - b, '', no,
  )
}

const lists = (given: ListData, taken: ListData, no: No): string | null =>
  limits({ least: given.minItems ?? 0, most: given.maxItems ?? null }, { least: taken.minItems ?? 0, most: taken.maxItems ?? null }, (a, b) => a - b, 'items', no)

interface Between<T> { least: T | null; most: T | null }
/** A limit that only the one who takes has written counts too: the first value beyond it would stop the run. */
function limits<T extends string | number>(given: Between<T>, taken: Between<T>, order: (a: T, b: T) => number, of: string, no: No): string | null {
  const unit = of && ` ${of}`
  if (taken.most !== null && (given.most === null || order(given.most, taken.most) > 0)) return no(given.most === null ? 'has no upper limit' : `can have up to ${given.most}${unit}`, `at most ${taken.most}${unit} are taken`)
  if (taken.least !== null && (given.least === null || order(given.least, taken.least) < 0)) return no(given.least === null ? 'has no lower limit' : `can have as few as ${given.least}${unit}`, `at least ${taken.least}${unit} are needed`)
  return null
}

function objects(given: ObjectData, taken: ObjectData, extra: Extra, path: string): string | null {
  for (const name of taken.required ?? []) {
    if (!Object.hasOwn(given.properties, name)) return `"${at(path, name)}" is needed, and nobody gives it.`
    // null is a value: a field that is not there is no null
    if (!given.required?.includes(name)) return `"${at(path, name)}" may be missing, and it is needed.`
  }
  for (const [name, schema] of Object.entries(given.properties)) {
    if (Object.hasOwn(taken.properties, name)) {
      const why = differs(schema, taken.properties[name]!, extra, at(path, name))
      if (why) return why
    } else if (extra === 'refused') return `"${at(path, name)}" is given, and there is no such field.`
  }
  // a field that is only taken can be left out by those who give, and then nothing comes in it for ever: who expects it should know
  const never = extra === 'left_out' ? Object.keys(taken.properties).find((name) => !Object.hasOwn(given.properties, name)) : undefined
  return never === undefined ? null : `"${at(path, never)}" is expected, and nobody gives it.`
}

const someOf = (all: readonly string[]): string => {
  const shown = all.slice(0, 5).map((one) => `"${one}"`)
  return all.length > shown.length ? `${shown.join(', ')} or one of ${all.length - shown.length} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} or ${shown.at(-1)}` : shown[0]!
}
