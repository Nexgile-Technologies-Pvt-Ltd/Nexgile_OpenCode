/** The values of an example (TLK-3): what has to be there is filled with something that fits its kind, and what can be left out is kept as a remark. They come from the shape alone, or from what a person has typed for the example, and never from a case. */
import { NUMBER_EXAMPLES } from '../checked-numbers/index.ts'
import { startOf } from '../cut/index.ts'
import type { DataSchema, ObjectData, TextData } from '../schema/index.ts'
import { type FileBytes, madeUpFile } from './files.ts'

export type Json = null | boolean | number | string | Json[] | { [name: string]: Json }

/** A value as a program writes it down. `file` is one of the files that the example hands in before. */
export type Tree =
  | { is: 'text'; text: string }
  | { is: 'number'; number: number }
  | { is: 'yes_no'; yes: boolean }
  | { is: 'nothing' }
  | { is: 'list'; items: Tree[] }
  | { is: 'object'; fields: Field[] }
  | { is: 'file'; file: ExampleFile }
export interface Field {
  name: string
  value: Tree
  /** It can be left out, so it stands there as a remark. */
  isRemark: boolean
}
export type ObjectTree = Extract<Tree, { is: 'object' }>

export interface ExampleFile {
  /** Such as `photo`, and `sender.letter` in a group. Null inside of a list of groups, where no name says which. */
  field: string | null
  /** Such as `example.pdf`. */
  name: string
  type: string
  /** Null: nobody can make up such a file in a few lines, so the reader puts one of their own there. */
  bytes: FileBytes | null
}

export interface Wanted {
  /** What a person has typed. What is missing there and has to be there is made up. */
  values?: Readonly<Record<string, unknown>>
  /** An example that hands in a file fills the first field for one, also where it can be left out. */
  withFile?: boolean
}

const isFile = (schema: DataSchema): boolean => schema.type === 'string' && schema.format === 'file'
/** Whether a file can stand somewhere in it. */
export const holdsFile = (schema: DataSchema): boolean =>
  isFile(schema) || (schema.type === 'array' && holdsFile(schema.items)) || (schema.type === 'object' && Object.values(schema.properties).some(holdsFile))
/** Whether an input without a file is refused. */
export const needsFile = (schema: DataSchema): boolean =>
  isFile(schema) || (schema.type === 'array' && (schema.minItems ?? 0) > 0 && needsFile(schema.items)) || (schema.type === 'object' && (schema.required ?? []).some((name) => needsFile(schema.properties[name]!)))
/** The same fields without those for a file, however deep: what somebody can type. */
export function withoutFiles(schema: ObjectData): ObjectData {
  const properties: Record<string, DataSchema> = {}
  for (const [name, one] of Object.entries(schema.properties)) {
    if (isFile(one) || (one.type === 'array' && isFile(one.items))) continue
    const inside = one.type === 'object' ? withoutFiles(one) : one.type === 'array' && one.items.type === 'object' ? { ...one, items: withoutFiles(one.items) } : one
    Object.defineProperty(properties, name, { value: inside, enumerable: true, configurable: true, writable: true })
  }
  return { ...schema, properties, required: schema.required?.filter((name) => Object.hasOwn(properties, name)) } as ObjectData
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A list that has to have more entries than this stands with so many, and is refused as too short. Nobody reads an example of that length. */
const MOST_ITEMS = 1000

export function treeOf(shape: ObjectData, { values = {}, withFile = false }: Wanted = {}): { tree: ObjectTree; files: ExampleFile[] } {
  const made = treeWith(shape, values, false)
  return withFile && made.files.length === 0 ? treeWith(shape, values, true) : made
}

interface Place {
  /** What a person has typed there. */
  typed: unknown
  field: string | null
  /** This one gets the file that nobody has to give. */
  forFile: boolean
  isCurrency: boolean
}

function treeWith(shape: ObjectData, typed: Readonly<Record<string, unknown>>, withFile: boolean): { tree: ObjectTree; files: ExampleFile[] } {
  const files: ExampleFile[] = []
  let wantsFile = withFile
  const objectOf = (schema: ObjectData, given: Readonly<Record<string, unknown>>, before: string | null): ObjectTree => {
    const currencies = new Set(Object.values(schema.properties).flatMap((one) => (one.type === 'string' && one.currency_field !== undefined ? [one.currency_field] : [])))
    return {
      is: 'object',
      fields: Object.entries(schema.properties).map(([name, one]): Field => {
        const isTyped = Object.hasOwn(given, name) && given[name] !== undefined
        const forFile = wantsFile && holdsFile(one)
        if (forFile) wantsFile = false
        const isRemark = !isTyped && !forFile && !(schema.required?.includes(name) ?? false)
        const kept = files.length
        const value = valueOf(one, name, { typed: isTyped ? given[name] : undefined, field: before === null ? null : `${before}${name}`, forFile, isCurrency: currencies.has(name) })
        // a remark hands in nothing
        if (isRemark) files.length = kept
        return { name, value, isRemark }
      }),
    }
  }
  const valueOf = (schema: DataSchema, name: string, { typed: given, field, forFile, isCurrency }: Place): Tree => {
    if (given === null) return { is: 'nothing' }
    switch (schema.type) {
      case 'object':
        // the file goes into the first field for one inside
        if (forFile) wantsFile = true
        return objectOf(schema, isObject(given) ? given : {}, field === null ? null : `${field}.`)
      case 'array': {
        const list = Array.isArray(given) ? given : null
        // one entry says how an entry looks, unless it would need a file that nobody asked for
        const least = !forFile && needsFile(schema.items) ? 0 : 1
        const count = Math.min(list?.length ?? Math.min(Math.max(schema.minItems ?? 0, least), schema.maxItems ?? Infinity), MOST_ITEMS)
        const items = Array.from({ length: count }, (_, at) => valueOf(schema.items, name, { typed: list?.[at], field: schema.items.type === 'object' ? null : field, forFile: forFile && at === 0, isCurrency }))
        return { is: 'list', items }
      }
      case 'string': {
        if (!isFile(schema)) return { is: 'text', text: typeof given === 'string' ? given : sampleText(schema, name, isCurrency) }
        const file: ExampleFile = { field, ...madeUpFile(schema.types, files.length + 1) }
        files.push(file)
        return { is: 'file', file }
      }
      case 'integer': return { is: 'number', number: typeof given === 'number' ? given : sampleNumber(schema) }
      case 'boolean': return { is: 'yes_no', yes: typeof given === 'boolean' ? given : true }
    }
  }
  return { tree: objectOf(shape, typed, ''), files }
}

const sampleNumber = ({ enum: choices, minimum, maximum }: { enum?: number[]; minimum?: number; maximum?: number }): number => choices?.[0] ?? minimum ?? Math.min(1, maximum ?? 1)

/** `customerId`: "customer". `invoice_number`: "invoice". Null: it is no number or name of a thing. */
function stemOf(name: string): string | null {
  const words = wordsOf(name)
  const last = words.at(-1) ?? ''
  if (!/^(id|ids|no|nr|number|numbers|key|ref|reference)$/.test(last)) return null
  return words.slice(0, -1).join('-') || 'example'
}
const wordsOf = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[\s_]+/).filter((one) => one !== '').map((one) => one.toLowerCase())
/** Only what every one of them reads. */
const SQL: Readonly<Record<string, string>> = { oracle: 'SELECT 1 FROM dual' }
const OPENAPI = '{"openapi":"3.1.0","info":{"title":"Example","version":"1"},"paths":{}}'

export function sampleText(schema: TextData, name: string, isCurrency = false): string {
  if (schema.enum) return schema.enum[0]!
  switch (schema.format) {
    case 'decimal': return sampleAmount(schema)
    case 'date': return '2027-01-15'
    case 'date-time': return '2027-01-15T10:00:00Z'
    case 'time': return '14:30'
    case 'email': return 'kim@example.com'
    case 'uri': return 'https://example.com'
    case 'sql': return SQL[schema.database ?? ''] ?? 'SELECT 1'
    case 'openapi': return OPENAPI
    case 'iban': case 'bic': case 'routing-number': case 'vat-id': case 'gtin': return NUMBER_EXAMPLES[schema.format]
    default: {
      const stem = stemOf(name)
      const text = isCurrency || /^currency$/i.test(name) ? 'EUR' : stem !== null ? `${stem}-1001` : `Example ${wordsOf(name).join(' ')}`
      const [least, most] = [schema.minLength ?? 0, schema.maxLength ?? Infinity]
      const long = text.length >= least ? text : `${text} `.repeat(Math.ceil(least / (text.length + 1))).slice(0, least).replace(/\s$/, '.')
      return long.length <= most ? long : startOf(long, most).replace(/[\s-]$/, 's')
    }
  }
}

/** 120.00, or the limit that is next to it. */
function sampleAmount({ minimum, maximum }: TextData): string {
  if (minimum !== undefined && Number(minimum) > 120) return minimum
  return maximum !== undefined && Number(maximum) < 120 ? maximum : '120.00'
}

/** The same values as JSON, for a call that is no example but goes out. `idOf`: what stands for a file. */
export function jsonOf(tree: Tree, idOf: (file: ExampleFile) => string): Json {
  switch (tree.is) {
    case 'text': return tree.text
    case 'number': return tree.number
    case 'yes_no': return tree.yes
    case 'nothing': return null
    case 'list': return tree.items.map((one) => jsonOf(one, idOf))
    case 'object': return Object.fromEntries(tree.fields.filter(({ isRemark }) => !isRemark).map(({ name, value }) => [name, jsonOf(value, idOf)]))
    case 'file': return idOf(tree.file)
  }
}
