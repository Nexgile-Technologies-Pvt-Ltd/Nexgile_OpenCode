/**
 * The columns of a decision table: the inputs and the results of its rule. Somebody who edits the table can add, change and take out
 * columns, and give a column or a row another name. A draft then says what the columns are, and which name each had in the file (`was`), so
 * that the cells, the expressions and the other files of the package can follow (`../edit/rule-names.ts`).
 */
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { type Fits, givesList, givesOf, hasOrder, outputWith, rowOf } from '../schema/fits.ts'
import type { Cell, Rule, Table, Variants } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { readResult } from './cell-text.ts'
import type { DraftRow, TableDraft } from './draft.ts'
import { isFixed } from './together.ts'
import { FROM_BASIS, renamedInVariants, withCellsIn } from './variant-draft.ts'

export interface TableColumn {
  kind: 'input' | 'output'
  name: string
  /** What people call it: the title of the field, or its name. */
  title: string
  schema: DataSchema
  /** An input that every case has, or a result that every row has to give. */
  isRequired: boolean
  /** Of a result that says how important a row is: its values, the most important first. */
  order?: readonly Scalar[]
  /** In a draft with other columns: the name in the file. A new column has none. */
  was?: string
}
export type Scalar = string | number | boolean

/** The field of the output with what all rows give together: a list, or how many rows fit. */
export interface Whole {
  name: string
  /** Of a list, what stands under `items` here says nothing: the columns say it. */
  schema: DataSchema
  isRequired: boolean
  /** A list of values, which has the name of its one column. With more columns it becomes a list of objects. */
  isPlain?: boolean
  /** The name in the file, when somebody gave it another one. */
  was?: string
}

/** A column as somebody describes it. */
export type ColumnSaid = Pick<TableColumn, 'kind' | 'name' | 'schema' | 'isRequired' | 'order'>

type RuleSides = Pick<Rule, 'input' | 'output'> & { table?: Partial<Pick<Table, 'fits' | 'order' | 'rows'>> }
type OtherColumns = Pick<TableDraft, 'fits' | 'columns' | 'whole'>

const own = <Value>(fields: Readonly<Record<string, Value>>, name: string): Value | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)
export const isSameColumn = (one: Pick<TableColumn, 'kind' | 'name'>, other: Pick<TableColumn, 'kind' | 'name'>): boolean => one.kind === other.kind && one.name === other.name

/** The inputs, and what a row gives: of a rule that gives a list, that is one item. */
export function columnsOf(rule: RuleSides): TableColumn[] {
  const order = rule.table?.order ?? {}
  const whole = wholeOf(rule)
  /** A list of values is one column, and its title may stand at the list. */
  const titleOf = (kind: TableColumn['kind'], name: string, schema: DataSchema) => schema.title ?? (kind === 'output' && whole?.isPlain ? whole.schema.title : undefined) ?? name
  return ([['input', rule.input], ['output', rowOf(rule)]] as const).flatMap(([kind, { properties, required = [] }]) =>
    Object.entries(properties).map(([name, schema]) => ({
      kind, name, title: titleOf(kind, name, schema), schema, isRequired: required.includes(name), ...(kind === 'output' && Object.hasOwn(order, name) && { order: order[name]! }),
    })))
}

/** The columns that the table has now. */
export const columnsIn = (rule: RuleSides, { columns }: Pick<TableDraft, 'columns'>): readonly TableColumn[] => columns ?? columnsOf(rule)

/** The list or the number of rows that the rule gives. Null when one row gives the whole output, or its one number comes out of theirs. */
export function wholeOf(rule: RuleSides): Whole | null {
  const gives = givesOf(rule)
  if ('problem' in gives || (gives.as !== 'list' && gives.as !== 'count')) return null
  const { name } = gives
  return { name, schema: rule.output.properties[name]!, isRequired: rule.output.required?.includes(name) === true, ...(gives.as === 'list' && gives.isPlain && { isPlain: true }) }
}
/** What it is now. */
export function wholeIn(rule: RuleSides, draft: OtherColumns): Whole | null {
  if (!givesList(draft.fits) && draft.fits !== 'count') return null
  const whole = draft.whole ?? wholeOf(rule)
  if (!whole?.isPlain) return whole
  const results = columnsIn(rule, draft).filter(({ kind }) => kind === 'output')
  if (results.length !== 1) return { ...whole, isPlain: false }
  const [{ name, was = name }] = results as [TableColumn]
  return { ...whole, name, ...(was !== name && { was }) }
}

/** The input and the output of the rule with the columns of a draft. What no column says stays as it is in the file. */
export function sidesOf(rule: RuleSides, draft: OtherColumns): RuleSides {
  const { columns, fits } = draft
  if (!columns) return { input: rule.input, output: rule.output }
  const side = (kind: TableColumn['kind'], old: ObjectData): ObjectData => {
    const mine = columns.filter((column) => column.kind === kind)
    const { properties: _properties, required: before = [], ...rest } = old
    const names = mine.filter(({ isRequired }) => isRequired).map(({ name, was = name }) => [name, before.indexOf(was)] as const)
    // in the order of the file, so that only what is new is another line
    const required = [...names.filter(([, at]) => at >= 0).sort(([, one], [, other]) => one - other), ...names.filter(([, at]) => at < 0)].map(([name]) => name)
    return { ...rest, properties: Object.fromEntries(mine.map(({ name, schema }) => [name, schema])), ...((required.length > 0 || old.required) && { required }) }
  }
  const input = side('input', rule.input)
  const [whole, before] = [wholeIn(rule, draft), wholeOf(rule)]
  // what is said about the output as a whole stays there, and does not go into an item
  const { properties: _properties, required: _required, ...said } = rule.output
  if (!whole) return { input, output: side('output', before ? { ...said, properties: {} } : rule.output) }
  const { name, schema, isRequired } = whole
  const row = side('output', before ? rowOf(rule) : { type: 'object', properties: {}, ...(rule.output.required && { required: rule.output.required }) })
  const list = (items: DataSchema): DataSchema => ({ ...(schema.type === 'array' ? schema : { type: 'array' as const }), items })
  return { input, output: { ...said, properties: { [name]: fits === 'count' ? schema : list(whole.isPlain ? row.properties[name]! : row) }, ...((isRequired || rule.output.required) && { required: isRequired ? [name] : [] }) } }
}

// --- Other columns ----------------------------------------------------------------------------------------------------------------------

/** From here on the draft says which columns there are, each with its name in the file. */
const said = (columns: readonly TableColumn[], draft: TableDraft): readonly TableColumn[] => draft.columns ?? columns.map((column) => ({ ...column, was: column.name }))
const columnFrom = ({ kind, name, schema, isRequired, order }: ColumnSaid): TableColumn => ({ kind, name, title: schema.title ?? name, schema, isRequired, ...(order && { order }) })

/** `changed`: a row of a variant, whose cells are mostly those of the basis. A new column is there as in the basis. */
type CellsOf = 'row' | 'otherwise' | 'changed'
function withCells(draft: TableDraft, columns: readonly TableColumn[], change: (cells: readonly string[], of: CellsOf) => readonly string[]): TableDraft {
  const variants = withCellsIn(draft.variants, change)
  return { ...draft, columns, rows: draft.rows.map((row) => ({ ...row, cells: change(row.cells, 'row') })), otherwise: draft.otherwise && change(draft.otherwise, 'otherwise'), ...(variants && { variants }) }
}

/**
 * Another column behind the last one of its kind, or right behind the one that is named. A new condition says "any" in every row that is
 * there, so that the table decides as before. A new result is empty, because nobody said it yet.
 */
export function addColumn(columns: readonly TableColumn[], draft: TableDraft, column: ColumnSaid, behind?: number): { draft: TableDraft; place: number } {
  const last = columns.findLastIndex(({ kind }) => kind === column.kind)
  const place = behind !== undefined && columns[behind]?.kind === column.kind ? behind + 1 : last >= 0 ? last + 1 : column.kind === 'input' ? 0 : columns.length
  const text = (of: CellsOf) => (of === 'changed' ? FROM_BASIS : of === 'row' && column.kind === 'input' ? 'any' : '')
  return { place, draft: withCells(draft, said(columns, draft).toSpliced(place, 0, columnFrom(column)), (cells, of) => columns.map((_, index) => cells[index] ?? '').toSpliced(place, 0, text(of))) }
}

export function removeColumn(columns: readonly TableColumn[], draft: TableDraft, place: number): TableDraft {
  const next = withCells(draft, said(columns, draft).toSpliced(place, 1), (cells) => cells.toSpliced(place, 1))
  return next.otherwise?.every((text) => text.trim() === '') ? { ...next, otherwise: null } : next
}

/** Another name, title, type or order for a column. A name goes into every expression of the table that uses it. */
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
  if (old.kind !== 'input' || old.name === column.name) return { ...draft, columns: next }
  const changed = withCells(draft, next, (cells) => cells.map((text) => withNewFields(text, 'input', names)))
  return changed.variants ? { ...changed, variants: { ...changed.variants, by: withNewStart(changed.variants.by, names) } } : changed
}

/** `customer.region` when "customer" has another name. */
const withNewStart = (path: string, names: ReadonlyMap<string, string>): string => {
  const [first, ...rest] = path.split('.')
  return [names.get(first!) ?? first!, ...rest].join('.')
}

const withCurrencyField = (schema: DataSchema, name: string, to: string): DataSchema => (schema.type === 'string' && schema.currency_field === name && name !== to ? { ...schema, currency_field: to } : schema)

/** Another name for a row. A run, a test and the comparison of two versions name it. */
export const renameRow = (draft: TableDraft, place: number, id: string): TableDraft => {
  const { was, ...row } = draft.rows[place]!
  const before = was ?? row.id
  const variants = renamedInVariants(draft.variants, new Map([[row.id, id]]))
  return { ...draft, rows: draft.rows.with(place, { ...row, id, ...(before !== id && { was: before }) }), ...(variants && { variants }) }
}

// --- What happens when several rows fit --------------------------------------------------------------------------------------------------

/** The name of a list, or of the number of rows, until somebody gives it another one. */
const USUAL_NAMES = { list: 'results', count: 'count' } as const

/**
 * Another way to read the table. The columns stay, and what the rule gives as a whole changes around them: a list with one column is a list of
 * its values, and one with more is a list of objects. A table that counts its rows has no results, so they go.
 */
export function changeFits(rule: RuleSides, draft: TableDraft, fits: Fits): TableDraft {
  if (fits === draft.fits) return draft
  const now = wholeIn(rule, draft)
  const columns = said(columnsIn(rule, draft), draft)
  const { whole: _whole, ...rest } = draft
  if (fits === 'count') {
    const inputs = withoutResults({ ...rest, columns })
    return { ...inputs, fits, whole: { name: USUAL_NAMES.count, schema: { type: 'integer', minimum: 0 }, isRequired: true } }
  }
  if (givesList(fits)) {
    if (now && draft.fits !== 'count') return ordered({ ...draft, columns, whole: now, fits })
    const results = columns.filter(({ kind }) => kind === 'output')
    const isPlain = results.length === 1
    return ordered({ ...rest, columns, fits, whole: { name: isPlain ? results[0]!.name : USUAL_NAMES.list, schema: { type: 'array', items: { type: 'string' } }, isRequired: true, ...(isPlain && { isPlain }) } })
  }
  // back at one row, or at one number: the output is what the columns say, and the draft of a rule that was so before is the old one again
  return ordered({ ...rest, fits, ...((draft.columns !== undefined || now || hasOrder(fits)) && { columns }) })
}

function withoutResults(draft: TableDraft): TableDraft {
  const isInput = draft.columns!.map(({ kind }) => kind === 'input')
  const { variants, ...next } = withCells(draft, draft.columns!.filter(({ kind }) => kind === 'input'), (cells) => cells.filter((_, index) => isInput[index]))
  return { ...next, otherwise: null, ...(variants && { variants: { ...variants, of: variants.of.map((variant) => ({ ...variant, otherwise: null })) } }) }
}

/**
 * A table that asks what is more important gets a first order that a person can change: the choices of its first result as they stand there,
 * or what its rows give, from top to bottom.
 */
function ordered(draft: TableDraft): TableDraft {
  const { columns = [] } = draft
  if (!hasOrder(draft.fits) || columns.some(({ kind, order }) => kind === 'output' && order)) return draft
  const place = columns.findIndex(({ kind }) => kind === 'output')
  if (place < 0) return draft
  const { schema } = columns[place]!
  const choices = (schema.type === 'string' || schema.type === 'integer') && schema.enum ? schema.enum : schema.type === 'boolean' ? [true, false] : valuesIn(schema, draft.rows.map(({ cells }) => cells[place] ?? ''))
  return choices.length === 0 ? draft : { ...draft, columns: columns.with(place, { ...columns[place]!, order: choices }) }
}

/** The values that stand in these cells, each once. What calculates, and what nobody can read, is none. */
export function valuesIn(schema: DataSchema, cells: readonly string[]): Scalar[] {
  const found = new Set<Scalar>()
  for (const cell of cells) {
    const read = readResult(cell, schema)
    if (read.ok && isScalar(read.value) && isFixed(read.value)) found.add(read.value)
  }
  return [...found]
}
const isScalar = (value: Json | undefined): value is Scalar => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** Another name or title for the list or the number of rows. */
export function changeWhole(rule: RuleSides, draft: TableDraft, to: Pick<Whole, 'name' | 'schema'>): TableDraft {
  const now = wholeIn(rule, draft)
  if (!now) return draft
  const columns = said(columnsIn(rule, draft), draft)
  if (now.isPlain) {
    const place = columns.findIndex(({ kind }) => kind === 'output')
    const { schema, isRequired, order } = columns[place]!
    return { ...changeColumn(columns, { ...draft, columns }, place, { name: to.name, schema, isRequired, ...(order && { order }) }), whole: { ...now, ...to } }
  }
  const was = draft.whole ? draft.whole.was : now.name
  return { ...draft, columns, whole: { ...now, ...to, ...(was !== undefined && { was }) } }
}

// --- What has another name now ----------------------------------------------------------------------------------------------------------

/** From the name in the file to the one that it has now. What kept its name is not in here. */
export interface NewNames {
  input: ReadonlyMap<string, string>
  /** Of the results: of what a row gives. */
  output: ReadonlyMap<string, string>
  rows: ReadonlyMap<string, string>
  /** Of a rule that gives a list of objects, or how many rows fit: the field of the output that has it, in the file and now. */
  whole?: { was: string; name: string }
}

export function newNames(rule: RuleSides & { table?: Pick<Table, 'fits' | 'order' | 'rows'> }, draft: TableDraft): NewNames {
  const { columns = [], rows } = draft
  const side = (kind: TableColumn['kind'], { properties }: ObjectData) =>
    new Map(columns.flatMap(({ kind: of, name, was }) => (of === kind && was !== undefined && was !== name && Object.hasOwn(properties, was) ? [[was, name] as const] : [])))
  const known = new Set(rule.table?.rows.map(({ id }) => id))
  const [before, now] = [wholeOf(rule), wholeIn(rule, draft)]
  const isOne = before && now && !before.isPlain && !now.isPlain && (now.was ?? now.name) === before.name
  return {
    input: side('input', rule.input),
    output: side('output', rowOf(rule)),
    rows: new Map(rows.flatMap(({ id, was }) => (was !== undefined && was !== id && known.has(was) ? [[was, id] as const] : []))),
    ...(isOne && { whole: { was: before.name, name: now.name } }),
  }
}
export const hasNewNames = ({ input, output, rows, whole }: NewNames): boolean => input.size + output.size + rows.size > 0 || (whole !== undefined && whole.was !== whole.name)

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
  const output = outputWith(rule, side(rowOf(rule), names.output))
  const { whole } = names
  const outputNow = whole && whole.was !== whole.name ? { ...output, properties: withNewKeys(output.properties, new Map([[whole.was, whole.name]])), ...(output.required && { required: output.required.map((name) => (name === whole.was ? whole.name : name)) }) } : output
  const results = (then: Readonly<Record<string, Json>>) => withNewTexts(withNewKeys(then, names.output), names.input) as Record<string, Json>
  const taken = new Set(names.rows.values())
  const cellWith = <Of extends Cell | null>(cell: Of): Of | { expr: string } => (typeof cell === 'object' && cell !== null && 'expr' in cell ? { expr: withNewFields(cell.expr, 'input', names.input) } : cell)
  const conditions = <Of extends Cell | null>(when: Readonly<Record<string, Of>>) => Object.fromEntries(Object.entries(withNewKeys(when, names.input)).map(([name, cell]) => [name, cellWith(cell)])) as Record<string, Of>
  const rowNow = (id: string): string => names.rows.get(id) ?? id
  return {
    ...rule,
    input: side(rule.input, names.input),
    output: outputNow,
    ...(table && {
      table: {
        ...table,
        rows: table.rows.filter(({ id }) => names.rows.has(id) || !taken.has(id)).map((row) => ({
          ...row,
          id: rowNow(row.id),
          when: conditions(row.when),
          then: results(row.then),
        })),
        ...(table.order && { order: withNewKeys(table.order, names.output) }),
        ...(table.otherwise && { otherwise: results(table.otherwise) }),
        ...(table.variants && { variants: variantsWithNames(table.variants, names, { conditions, results }) }),
      },
    }),
  }
}

/** The variants with the new names: of the rows that they change, of their cells, and of the field that chooses them. */
function variantsWithNames(variants: Variants, { input, rows }: NewNames, { conditions, results }: { conditions(when: Record<string, Cell | null>): Record<string, Cell | null>; results(then: Readonly<Record<string, Json>>): Record<string, Json> }): Variants {
  const rowNow = (id: string): string => rows.get(id) ?? id
  const both = <Of extends { when?: Record<string, Cell | null>; then?: Record<string, Json> }>(of: Of): Of => ({ ...of, ...(of.when && { when: conditions(of.when) }), ...(of.then && { then: results(of.then) }) })
  return {
    ...variants,
    by: withNewStart(variants.by, input),
    of: variants.of.map(({ cells, rows: own, without, otherwise, ...variant }) => ({
      ...variant,
      ...(cells && { cells: Object.fromEntries(Object.entries(cells).map(([id, { basis, ...change }]) => [rowNow(id), { ...both(change), ...(basis && { basis: both(basis) }) }])) }),
      ...(own && { rows: own.map((row) => ({ ...(both(row) as typeof row), ...(row.before !== undefined && { before: rowNow(row.before) }) })) }),
      ...(without && { without: without.map(rowNow) }),
      ...(otherwise !== undefined && { otherwise: otherwise && { ...both(otherwise), ...(otherwise.basis && { basis: both(otherwise.basis) }) } }),
    })),
  }
}

/** Rows of a draft as another person has them, with the names that they have here. */
export const rowsWithNames = (rows: readonly DraftRow[], names: ReadonlyMap<string, string>): DraftRow[] => rows.map((row) => (names.has(row.id) ? { ...row, id: names.get(row.id)!, was: row.id } : row))
