/**
 * What somebody writes about a column of a decision table (#1475): what people call it, its name in the files, and what can stand in it. A
 * type that the form does not know, such as a list, stays as it is in the file.
 */
import { DataSchemaSchema, fieldNameProblem, PACKAGE_LIMITS, type DataSchema } from '@nexgile/agent-spec/schema'
import { idFrom } from '@nexgile/agent-spec/edit'
import type { ColumnSaid, TableColumn } from '@nexgile/agent-spec/tables'

/** In the order in which the form offers them. */
export const COLUMN_TYPES = ['text', 'choice', 'amount', 'whole', 'day', 'moment', 'yesNo'] as const
export type ColumnType = (typeof COLUMN_TYPES)[number] | 'other'

export interface ColumnForm {
  kind: TableColumn['kind']
  title: string
  /** Null while nobody wrote one: it follows from the title. */
  name: string | null
  type: ColumnType
  /** For a choice: one value in each line. */
  values: string
  /** For an amount: empty for a plain number. */
  currency: string
  isRequired: boolean
}

export function typeOf(schema: DataSchema): ColumnType {
  if (schema.type === 'boolean') return 'yesNo'
  if (schema.type === 'integer') return schema.enum ? 'other' : 'whole'
  if (schema.type !== 'string') return 'other'
  if (schema.format === undefined) return schema.enum ? 'choice' : 'text'
  // an amount in a currency that another field names has more to it than this form asks
  return schema.format === 'decimal' ? (schema.currency_field === undefined ? 'amount' : 'other') : schema.format === 'date' ? 'day' : schema.format === 'date-time' ? 'moment' : 'other'
}

export const newForm = (kind: TableColumn['kind']): ColumnForm => ({ kind, title: '', name: null, type: 'text', values: '', currency: '', isRequired: true })
export const formOf = ({ kind, name, title, schema, isRequired }: TableColumn): ColumnForm => ({
  kind, title, name, type: typeOf(schema), isRequired,
  values: schema.type === 'string' && schema.enum ? schema.enum.join('\n') : '',
  currency: schema.type === 'string' ? (schema.currency ?? '') : '',
})

const valuesOf = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line !== ''))]

function schemaOf({ type, values, currency }: ColumnForm, old: DataSchema | null): DataSchema {
  // the limits that the file says stay, as long as they mean the same
  const kept = old && typeOf(old) === type ? old : null
  switch (type) {
    case 'other': return old ?? { type: 'string' }
    case 'text': return { ...kept, type: 'string' } as DataSchema
    case 'choice': return { ...kept, type: 'string', enum: valuesOf(values) } as DataSchema
    case 'amount': {
      const { currency: _currency, ...rest } = (kept ?? {}) as { currency?: string }
      return { ...rest, type: 'string', format: 'decimal', ...(currency.trim() !== '' && { currency: currency.trim().toUpperCase() }) }
    }
    case 'whole': return { ...kept, type: 'integer' } as DataSchema
    case 'day': return { ...kept, type: 'string', format: 'date' } as DataSchema
    case 'moment': return { ...kept, type: 'string', format: 'date-time' } as DataSchema
    case 'yesNo': return { ...kept, type: 'boolean' } as DataSchema
  }
}

/** `Invoice amount` is `invoiceAmount`. A title without a letter from a to z gives `field`, `field2` and so on. */
export function nameFrom(title: string, taken: ReadonlySet<string>): string {
  const camel = (id: string) => id.replaceAll(/-+([a-z0-9])/g, (_, first: string) => first.toUpperCase())
  const plain = camel(idFrom(title.replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2'), 'field', new Set()))
  const base = fieldNameProblem(plain) === null ? plain : 'field'
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}${count}`
    if (!taken.has(name)) return name
  }
}

export type ColumnField = 'title' | 'name' | 'values' | 'currency'
export interface ColumnRead {
  column: ColumnSaid
  /** What is wrong, by the field of the form. `taken` and `empty` are said in the language of the page, everything else by the format. */
  wrong: Partial<Record<ColumnField, 'empty' | 'taken' | { message: string }>>
}

/** `columns` are those of the table, and `old` is the one that is changed, or null for a new one. */
export function readForm(form: ColumnForm, columns: readonly TableColumn[], old: TableColumn | null): ColumnRead {
  const others = columns.filter((column) => column !== old && column.kind === form.kind)
  const taken = new Set(others.map(({ name }) => name))
  const title = form.title.trim()
  const name = form.name === null ? (title === '' ? '' : nameFrom(title, taken)) : form.name.trim()
  const { title: _title, ...plain } = schemaOf(form, old?.schema ?? null)
  // A title that says no more than the name is not written into the file, and neither is the old name of a column that never had a title
  const isTitle = title !== '' && title !== name && (old === null || old.schema.title !== undefined || title !== old.name)
  const schema = { ...plain, ...(isTitle && { title }) } as DataSchema
  const wrong: ColumnRead['wrong'] = {}
  if (title === '') wrong.title = 'empty'
  if (form.name !== null || title !== '') {
    const problem = fieldNameProblem(name)
    if (name === '') wrong.name = 'empty'
    else if (problem) wrong.name = { message: problem }
    else if (taken.has(name)) wrong.name = 'taken'
  }
  if (form.type === 'choice' && valuesOf(form.values).length === 0) wrong.values = 'empty'
  else {
    for (const { path, message } of DataSchemaSchema.safeParse(schema).error?.issues ?? []) {
      const field = path[0] === 'enum' ? 'values' : path[0] === 'currency' ? 'currency' : 'title'
      wrong[field] ??= { message }
    }
  }
  return { column: { kind: form.kind, name, schema, isRequired: form.isRequired }, wrong }
}

/** Whether one more column of this kind has room. */
export const hasRoom = (columns: readonly TableColumn[], kind: TableColumn['kind']): boolean => columns.filter((column) => column.kind === kind).length < PACKAGE_LIMITS.fields

/** The amounts that take their currency from this column: it cannot go before them. */
export const amountsWith = (columns: readonly TableColumn[], { kind, name }: TableColumn): TableColumn[] =>
  columns.filter(({ kind: of, schema }) => of === kind && schema.type === 'string' && schema.currency_field === name)
