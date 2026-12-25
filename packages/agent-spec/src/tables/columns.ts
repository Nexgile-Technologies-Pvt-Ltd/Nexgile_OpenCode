/**
 * The columns of a decision table: the inputs and the results of its rule. Somebody who edits the table can add, change and take out
 * columns, and give a column or a row another name. A draft then says what the columns are, and which name each had in the file (`was`), so
 * that the cells, the expressions and the other files of the package can follow (`../edit/rule-names.ts`).
 */
import type { DataSchema, ObjectData } from '../schema/data.ts'
import type { Rule, Table } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import type { DraftRow, TableDraft } from './draft.ts'

export interface TableColumn {
  kind: 'input' | 'output'
  name: string
  /** What people call it: the title of the field, or its name. */
  title: string
  schema: DataSchema
  /** An input that every case has, or a result that every row has to give. */
  isRequired: boolean
  /** In a draft with other columns: the name in the file. A new column has none. */
  was?: string
}

/** A column as somebody describes it. */
export type ColumnSaid = Pick<TableColumn, 'kind' | 'name' | 'schema' | 'isRequired'>

type RuleSides = Pick<Rule, 'input' | 'output'>

const own = <Value>(fields: Readonly<Record<string, Value>>, name: string): Value | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)
export const isSameColumn = (one: Pick<TableColumn, 'kind' | 'name'>, other: Pick<TableColumn, 'kind' | 'name'>): boolean => one.kind === other.kind && one.name === other.name

export function columnsOf({ input, output }: RuleSides): TableColumn[] {
  return ([['input', input], ['output', output]] as const).flatMap(([kind, { properties, required = [] }]) =>
    Object.entries(properties).map(([name, schema]) => ({ kind, name, title: schema.title ?? name, schema, isRequired: required.includes(name) })))
}

/** The columns that the table has now. */
export const columnsIn = (rule: RuleSides, { columns }: Pick<TableDraft, 'columns'>): readonly TableColumn[] => columns ?? columnsOf(rule)

/** The input and the output of the rule with the columns of a draft. What no column says stays as it is in the file. */
export function sidesOf(rule: RuleSides, { columns }: Pick<TableDraft, 'columns'>): RuleSides {
  if (!columns) return { input: rule.input, output: rule.output }
  const side = (kind: TableColumn['kind'], old: ObjectData): ObjectData => {
    const mine = columns.filter((column) => column.kind === kind)
    const { properties: _properties, required: before = [], ...rest } = old
    const names = mine.filter(({ isRequired }) => isRequired).map(({ name, was = name }) => [name, before.indexOf(was)] as const)
    // in the order of the file, so that only what is new is another line
    const required = [...names.filter(([, at]) => at >= 0).sort(([, one], [, other]) => one - other), ...names.filter(([, at]) => at < 0)].map(([name]) => name)
    return { ...rest, properties: Object.fromEntries(mine.map(({ name, schema }) => [name, schema])), ...((required.length > 0 || old.required) && { required }) }
  }
  return { input: side('input', rule.input), output: side('output', rule.output) }
}

// --- Other columns ----------------------------------------------------------------------------------------------------------------------

/** From here on the draft says which columns there are, each with its name in the file. */
const said = (columns: readonly TableColumn[], draft: TableDraft): readonly TableColumn[] => draft.columns ?? columns.map((column) => ({ ...column, was: column.name }))
const columnFrom = ({ kind, name, schema, isRequired }: ColumnSaid): TableColumn => ({ kind, name, title: schema.title ?? name, schema, isRequired })

function withCells(draft: TableDraft, columns: readonly TableColumn[], change: (cells: readonly string[], isRow: boolean) => readonly string[]): TableDraft {
  return { ...draft, columns, rows: draft.rows.map((row) => ({ ...row, cells: change(row.cells, true) })), otherwise: draft.otherwise && change(draft.otherwise, false) }
}

/**
 * Another column behind the last one of its kind, or right behind the one that is named. A new condition says "any" in every row that is
 * there, so that the table decides as before. A new result is empty, because nobody said it yet.
 */
export function addColumn(columns: readonly TableColumn[], draft: TableDraft, column: ColumnSaid, behind?: number): { draft: TableDraft; place: number } {
  const last = columns.findLastIndex(({ kind }) => kind === column.kind)
  const place = behind !== undefined && columns[behind]?.kind === column.kind ? behind + 1 : last >= 0 ? last + 1 : column.kind === 'input' ? 0 : columns.length
  const text = (isRow: boolean) => (isRow && column.kind === 'input' ? 'any' : '')
  return { place, draft: withCells(draft, said(columns, draft).toSpliced(place, 0, columnFrom(column)), (cells, isRow) => columns.map((_, index) => cells[index] ?? '').toSpliced(place, 0, text(isRow))) }
}

export function removeColumn(columns: readonly TableColumn[], draft: TableDraft, place: number): TableDraft {
  const next = withCells(draft, said(columns, draft).toSpliced(place, 1), (cells) => cells.toSpliced(place, 1))
  return next.otherwise?.every((text) => text.trim() === '') ? { ...next, otherwise: null } : next
}

/** Another name, title or type for a column. A name goes into every expression of the table that uses it. */
export function changeColumn(columns: readonly TableColumn[], draft: TableDraft, place: number, column: Omit<ColumnSaid, 'kind'>): TableDraft {
  const old = columns[place]!
  const all = said(columns, draft)
  const { was } = all[place]!
  const next = all.map((one, index): TableColumn => {
    if (index === place) return { ...columnFrom({ ...column, kind: old.kind }), ...(was !== undefined && { was }) }
    const schema = one.kind === old.kind ? withCurrencyField(one.schema, old.name, column.name) : one.schema
    return schema === one.schema ? one : { ...one, schema }
  })
  const names = new Map([[old.name, column.name]])
  return old.kind === 'input' && old.name !== column.name ? withCells(draft, next, (cells) => cells.map((text) => withNewFields(text, 'input', names))) : { ...draft, columns: next }
}

const withCurrencyField = (schema: DataSchema, name: string, to: string): DataSchema => (schema.type === 'string' && schema.currency_field === name && name !== to ? { ...schema, currency_field: to } : schema)

/** Another name for a row. A run, a test and the comparison of two versions name it. */
export const renameRow = (draft: TableDraft, place: number, id: string): TableDraft => {
  const { was, ...row } = draft.rows[place]!
  const before = was ?? row.id
  return { ...draft, rows: draft.rows.with(place, { ...row, id, ...(before !== id && { was: before }) }) }
}

// --- What has another name now ----------------------------------------------------------------------------------------------------------

/** From the name in the file to the one that it has now. What kept its name is not in here. */
export interface NewNames {
  input: ReadonlyMap<string, string>
  output: ReadonlyMap<string, string>
  rows: ReadonlyMap<string, string>
}

export function newNames(rule: RuleSides & { table?: Pick<Table, 'rows'> }, { columns = [], rows }: TableDraft): NewNames {
  const side = (kind: TableColumn['kind'], { properties }: ObjectData) =>
    new Map(columns.flatMap(({ kind: of, name, was }) => (of === kind && was !== undefined && was !== name && Object.hasOwn(properties, was) ? [[was, name] as const] : [])))
  const known = new Set(rule.table?.rows.map(({ id }) => id))
  return {
    input: side('input', rule.input),
    output: side('output', rule.output),
    rows: new Map(rows.flatMap(({ id, was }) => (was !== undefined && was !== id && known.has(was) ? [[was, id] as const] : []))),
  }
}
export const hasNewNames = ({ input, output, rows }: NewNames): boolean => input.size + output.size + rows.size > 0

const REFERENCE = /\$\{([^}]*)\}/g
const escaped = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\-]/g, String.raw`\$&`)
/** The names of the fields that a text uses: `amount` of `${input.amount} > 5`, for the root `input`. */
export function fieldsUsed(text: string, root: string): string[] {
  const inside = new RegExp(String.raw`^\s*${escaped(root)}\.([^.}\s]+)`)
  return [...text.matchAll(REFERENCE)].flatMap(([, reference = '']) => inside.exec(reference)?.[1] ?? [])
}
/** The same text with the new names of the fields: `${input.amount} > 5` is `${input.sum} > 5`. */
export function withNewFields(text: string, root: string, names: ReadonlyMap<string, string>): string {
  if (names.size === 0 || !text.includes('${')) return text
  const inside = new RegExp(String.raw`^(\s*${escaped(root)}\.)([^.}\s]+)`)
  return text.replace(REFERENCE, (_, reference: string) => `\${${reference.replace(inside, (all, start: string, name: string) => (names.has(name) ? `${start}${names.get(name)}` : all))}}`)
}

const withNewKeys = <Value>(fields: Readonly<Record<string, Value>>, names: ReadonlyMap<string, string>): Record<string, Value> => {
  const taken = new Set(names.values())
  // a name that another field has now belongs to that one
  return Object.fromEntries(Object.entries(fields).flatMap(([name, value]) => (names.has(name) ? [[names.get(name)!, value]] : taken.has(name) ? [] : [[name, value]])))
}
function withNewTexts(value: Json, names: ReadonlyMap<string, string>): Json {
  if (typeof value === 'string') return withNewFields(value, 'input', names)
  if (Array.isArray(value)) return value.map((one) => withNewTexts(one, names))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withNewTexts(one, names)]))
}

/** The rule as it would stand in the file if everything had had its new name from the beginning. */
export function withNames<Of extends RuleSides & { table?: Table }>(rule: Of, names: NewNames): Of {
  if (!hasNewNames(names)) return rule
  const side = (of: ObjectData, renamed: ReadonlyMap<string, string>): ObjectData => {
    const properties = withNewKeys(of.properties, renamed)
    for (const [name, schema] of Object.entries(properties)) if (schema.type === 'string' && schema.currency_field !== undefined) properties[name] = withCurrencyField(schema, schema.currency_field, renamed.get(schema.currency_field) ?? schema.currency_field)
    return { ...of, properties, ...(of.required && { required: of.required.map((name) => renamed.get(name) ?? name).filter((name) => own(properties, name) !== undefined) }) }
  }
  const { table } = rule
  const results = (then: Readonly<Record<string, Json>>) => withNewTexts(withNewKeys(then, names.output), names.input) as Record<string, Json>
  const taken = new Set(names.rows.values())
  return {
    ...rule,
    input: side(rule.input, names.input),
    output: side(rule.output, names.output),
    ...(table && {
      table: {
        ...table,
        rows: table.rows.filter(({ id }) => names.rows.has(id) || !taken.has(id)).map((row) => ({
          ...row,
          id: names.rows.get(row.id) ?? row.id,
          when: Object.fromEntries(Object.entries(withNewKeys(row.when, names.input)).map(([name, cell]) => [name, typeof cell === 'object' && 'expr' in cell ? { expr: withNewFields(cell.expr, 'input', names.input) } : cell])),
          then: results(row.then),
        })),
        ...(table.otherwise && { otherwise: results(table.otherwise) }),
      },
    }),
  }
}

/** Rows of a draft as another person has them, with the names that they have here. */
export const rowsWithNames = (rows: readonly DraftRow[], names: ReadonlyMap<string, string>): DraftRow[] => rows.map((row) => (names.has(row.id) ? { ...row, id: names.get(row.id)!, was: row.id } : row))
