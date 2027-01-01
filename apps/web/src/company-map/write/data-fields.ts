/**
 * The fields that a rule looks at and decides, and those that a look or an action of a system needs and gives (CMP-4), as lines that a person fills in: what people call it and
 * what can stand in it. Its name in the entry follows from that. What says more than such lines can, such as a list of groups, stays with the form of the format.
 */
import type { TFunction } from 'i18next'
import { fieldNameFrom } from '@nexgile/agent-spec/edit'
import { PACKAGE_LIMITS, type DataSchema } from '@nexgile/agent-spec/schema'
import { withNewFields } from '@nexgile/agent-spec/tables'
import { fieldsOf, itemsOf, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import { COLUMN_TYPES, readForm, typeOf, type ColumnType } from '../../studio/tables/column-form'

export type FieldType = Exclude<ColumnType, 'other'>
export const FIELD_TYPES: readonly FieldType[] = COLUMN_TYPES
export interface DataField {
  name: string
  /** Empty while nobody wrote one. */
  title: string
  type: FieldType
  schema: DataSchema
  isRequired: boolean
}

const isLine = (schema: Fields): boolean => schema.nullable !== true && typeOf(schema as unknown as DataSchema) !== 'other'

/** Null: it says more than the lines can. */
export function dataFieldsOf(value: unknown): DataField[] | null {
  const { type = 'object', properties, required, ...more } = fieldsOf(value)
  if (type !== 'object' || Object.keys(more).length > 0) return null
  const all = Object.entries(fieldsOf(properties)).map(([name, schema]) => [name, fieldsOf(schema)] as const)
  if (!all.every(([, schema]) => isLine(schema))) return null
  return all.map(([name, schema]) => ({ name, title: textOf(schema.title ?? name), type: typeOf(schema as unknown as DataSchema) as FieldType, schema: schema as unknown as DataSchema, isRequired: itemsOf(required).includes(name) }))
}
const schemaWith = (fields: readonly DataField[]): Fields => {
  const required = fields.flatMap(({ name, isRequired }) => (isRequired ? [name] : []))
  return { type: 'object', properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])), ...(required.length > 0 && { required }) }
}
export const hasRoom = (fields: readonly DataField[]): boolean => fields.length < PACKAGE_LIMITS.fields

export type Side = 'input' | 'output'
export const addField = (content: Fields, side: Side): Record<string, unknown> => {
  const fields = dataFieldsOf(content[side]) ?? []
  const name = fieldNameFrom('', new Set(fields.map((one) => one.name)))
  return { ...content, [side]: schemaWith([...fields, { name, title: '', type: 'text', schema: { type: 'string', title: '' } as DataSchema, isRequired: true }]) }
}

/** What a field says after somebody wrote into its line. `isNew`: nobody uses its name yet, so it follows from what people call it. */
function fieldAfter(field: DataField, others: readonly DataField[], change: Partial<{ title: string; type: FieldType; values: readonly string[]; currency: string }>, isNew: boolean): DataField {
  const title = change.title ?? field.title
  const taken = new Set(others.map(({ name }) => name))
  const name = change.title !== undefined && (isNew || field.title === '') ? fieldNameFrom(title, taken) : field.name
  const own = field.schema as unknown as Fields
  const form = {
    kind: 'input' as const, title: title.trim() || name, name, type: change.type ?? field.type, isRequired: field.isRequired,
    values: (change.values ?? itemsOf(own.enum).map(String)).join('\n'), currency: change.currency ?? textOf(own.currency),
  }
  const { column } = readForm(form, [], { ...field, kind: 'input', was: null } as never)
  return { ...field, name, title, type: form.type, schema: { ...column.schema, title } as DataSchema }
}

/** Every text that names the field: `${input.amount}` in a condition or a key, and `{amount}` in the address of a call. */
function withName(value: unknown, names: ReadonlyMap<string, string>, isAddress = false): unknown {
  if (typeof value === 'string') return isAddress ? value.replaceAll(/\{([A-Za-z_]\w*)\}/g, (whole, name: string) => (names.has(name) ? `{${names.get(name)!}}` : whole)) : value.includes('${') ? withNewFields(value, 'input', names) : value
  if (Array.isArray(value)) return value.map((one) => withName(one, names, isAddress))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, withName(one, names, isAddress || key === 'path')]))
}
const withKey = (group: Fields, from: string, to: string): Fields => Object.fromEntries(Object.entries(group).map(([key, value]) => [key === from ? to : key, value]))

/** The same entry, with the field under its new name wherever the entry names it. */
function renamed(content: Fields, side: Side, from: string, to: string): Record<string, unknown> {
  const { input, output, ...rest } = content
  const named = (side === 'input' ? withName(rest, new Map([[from, to]])) : rest) as Record<string, unknown>
  const table = fieldsOf(named.table)
  const cells = side === 'input' ? 'when' : 'then'
  const rows = itemsOf(table.rows).map((row) => ({ ...fieldsOf(row), [cells]: withKey(fieldsOf(fieldsOf(row)[cells]), from, to) }))
  return {
    ...named, ...(input !== undefined && { input }), ...(output !== undefined && { output }),
    ...(named.table !== undefined && { table: { ...table, ...(table.rows !== undefined && { rows }), ...(side === 'output' && table.otherwise !== undefined && { otherwise: withKey(fieldsOf(table.otherwise), from, to) }) } }),
  }
}

export function changeField(content: Fields, side: Side, at: number, change: Parameters<typeof fieldAfter>[2], isNew: boolean): Record<string, unknown> {
  const fields = dataFieldsOf(content[side]) ?? []
  const before = fields[at]
  if (!before) return { ...content }
  const after = fieldAfter(before, fields.filter((_, index) => index !== at), change, isNew)
  const next = after.name === before.name ? content : renamed(content, side, before.name, after.name)
  return { ...next, [side]: schemaWith(fields.map((one, index) => (index === at ? after : one))) }
}

/** Without the field, and without what the cases say about it. */
export function removeField(content: Fields, side: Side, at: number): Record<string, unknown> {
  const fields = dataFieldsOf(content[side]) ?? []
  const gone = fields[at]
  if (!gone) return { ...content }
  const next = { ...content, [side]: schemaWith(fields.filter((one) => one !== gone)) }
  if (content.table === undefined) return next
  const table = fieldsOf(content.table)
  const cells = side === 'input' ? 'when' : 'then'
  const rows = itemsOf(table.rows).map((row) => ({ ...fieldsOf(row), [cells]: withField(fieldsOf(fieldsOf(row)[cells]), gone.name, undefined) }))
  const otherwise = withField(fieldsOf(table.otherwise), gone.name, undefined)
  return { ...next, table: { ...withField(table, 'otherwise', side === 'output' && Object.keys(otherwise).length === 0 ? undefined : table.otherwise === undefined ? undefined : side === 'output' ? otherwise : table.otherwise), ...(table.rows !== undefined && { rows }) } }
}

/** What people call a field, or that nobody has said it yet. */
export const fieldWords = (t: TFunction, { title }: Pick<DataField, 'title'>, number: number): string => title.trim() || t('companyMap.write.data.unnamed', { number })
