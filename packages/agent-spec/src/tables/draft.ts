/**
 * A decision table while somebody edits it: every cell is the text that they typed, right or not. `readDraft` makes the table of the
 * package from it, with the mistakes at their cells. Whoever shows a table keeps such a draft, and every change gives a new one.
 *
 * What nobody touched stays as it was in the file, also where the text of a cell says it in another way.
 */
import type { Json } from '../expr/index.ts'
import type { DataSchema } from '../schema/data.ts'
import type { ProblemPath } from '../schema/problems.ts'
import { type Fits, givesOf, hasOrder, rowOf } from '../schema/fits.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { type Cell, type ChangedRow, type Row, RowSchema, type Rule, type Table } from '../schema/rules.ts'
import { guessWriting } from '../make-tests/past/read-cell.ts'
import { asSeen, nameOfSign, strangeIn } from '../signs/index.ts'
import { numbersIn, readCondition, readResult, writeCondition, writeResult, type Writing } from './cell-text.ts'
import { type CheckedRule, checkRule, type RuleProblem } from './rule.ts'
import { columnsIn, columnsOf, newNames, type Scalar, sidesOf, type TableColumn, type Whole, withNames } from './columns.ts'
import { checkTable, type TableCheck, type TableCheckOptions } from './table-check.ts'
import { placeOfVariant, placesIn, readVariants, UNKNOWN, type VariantMistake } from './read-variants.ts'
import { variantsOf, type VariantsDraft, viewOf } from './variant-draft.ts'
import { inputOf, tableOf } from './variants.ts'

export interface DraftRow {
  id: string
  /** One text for each column. */
  cells: readonly string[]
  note: string
  /** The id in the file, when somebody gave the row another one. */
  was?: string
}

export interface TableDraft {
  fits: Fits
  rows: readonly DraftRow[]
  /** The results in all other cases, one text for each column. Null when the table has none. */
  otherwise: readonly string[] | null
  /** What the columns are now, when somebody changed them. Without it, they are those of the rule in the file. */
  columns?: readonly TableColumn[]
  /** The list, or the number of rows, that the rule gives. It is there beside `columns`; without it, it is that of the file. */
  whole?: Whole
  /** What is different for a region, a customer or a plan. The rows and "otherwise" here are the basis of all of them. */
  variants?: VariantsDraft
}

type RuleHead = Pick<Rule, 'id' | 'input' | 'output'>
type RuleWithTable = RuleHead & Pick<Rule, 'table'>

const textOf = ({ kind, name, schema }: TableColumn, row: Pick<Row, 'when' | 'then'>): string => (kind === 'input' ? writeCondition(name, own(row.when, name), schema) : writeResult(own(row.then, name), schema))
const own = <Value>(fields: Readonly<Record<string, Value>>, name: string): Value | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)

export function draftOf(rule: RuleWithTable): TableDraft {
  const columns = columnsOf(rule)
  const { fits = 'one', rows = [], otherwise } = rule.table ?? {}
  const variants = variantsOf(rule, columns)
  return {
    fits,
    rows: rows.map((row) => ({ id: row.id, cells: columns.map((column) => textOf(column, row)), note: row.note ?? '' })),
    otherwise: otherwise ? columns.map((column) => (column.kind === 'input' ? '' : textOf(column, { when: {}, then: otherwise }))) : null,
    ...(variants && { variants }),
  }
}

// --- From the texts to the table --------------------------------------------------------------------------------------------------------

export interface CellMistake {
  /** The place in `rows`, or "otherwise". */
  row: number | 'otherwise'
  /** The place in the columns, or what else of the row it is about. */
  column: number | 'id' | 'note'
  severity: 'error' | 'warning'
  /** `empty`: a condition that nobody wrote yet. */
  code: 'empty' | 'unclear' | 'wrong'
  message: string
  /** Of a cell of a variant: its id. `row` is then the place in the whole table of the variant (`viewOf`). */
  variant?: string
}

export interface DraftCheck {
  /** Null while there is a mistake that keeps it from being saved. */
  table: Table | null
  mistakes: CellMistake[]
  /** What is wrong with the table as a whole: it decides nothing, it has no rows, or too many. */
  /** `not_one_number`: only one number, or day, can come out of all rows. `may_be_nothing`: it can be null. `no_order`: nobody said what is more important. */
  problem: 'no_results' | 'no_rows' | 'too_many_rows' | 'not_one_number' | 'may_be_nothing' | 'no_order' | null
  /** What is wrong with the variants themselves: their names, their values, and the field that chooses them. */
  variants: VariantMistake[]
  /** The overlaps, the gaps and the rows that are never reached, of the part that was asked for. Of a row with a mistake, the cells that are right count. */
  check: TableCheck
  /** To try the table with a case. Null while there is a mistake. */
  checked: CheckedRule | null
}

/** The fields in the order that they have in the file, and new ones behind them, so that a change of one cell is one changed line. */
function inOrderOf<Value>(old: Readonly<Record<string, Value>> | undefined, fields: Record<string, Value>): Record<string, Value> {
  const names = old ? Object.keys(old).filter((name) => Object.hasOwn(fields, name)) : []
  return names.length === 0 ? fields : Object.fromEntries([...names, ...Object.keys(fields).filter((name) => !names.includes(name))].map((name) => [name, fields[name]!]))
}

const isSameType = (one: DataSchema | undefined, other: DataSchema): boolean => {
  const typeOf = ({ title: _title, description: _description, ...type }: DataSchema) => JSON.stringify(type)
  return one !== undefined && (one === other || typeOf(one) === typeOf(other))
}

const basisOf = ({ variants: _, ...basis }: Table): Table => basis

/** All texts in a value. */
const textsIn = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'object' && value !== null ? Object.values(value).map(textsIn).join('\n') : '')

export interface ReadDraftOptions extends TableCheckOptions {
  /** Which part is looked at for overlaps, gaps and rows that are never reached: the variant with this id. The basis without it. */
  variant?: string | null
}

export function readDraft(rule: RuleWithTable, draft: TableDraft, options: ReadDraftOptions = {}): DraftCheck {
  const columns = columnsIn(rule, draft)
  const { input, output } = sidesOf(rule, draft)
  /** What stands in the file, under the names of now. */
  const file = withNames(rule, newNames(rule, draft))
  const mistakes: CellMistake[] = []
  const before = new Map((file.table?.rows ?? []).map((row) => [row.id, row]))
  /** The columns whose cells mean the same as in the file. In one of another type, each text is read again. */
  const sides = { input: file.input, output: rowOf(file) }
  const kept = new Set(columns.filter(({ kind, name, schema }) => isSameType(own(sides[kind].properties, name), schema)))
  const seen = new Map<string, number>()

  const results = (cells: readonly string[], row: CellMistake['row'], old: Row['then'] | undefined, to: CellMistake[]): Row['then'] => {
    const then: Record<string, Json> = {}
    columns.forEach((column, index) => {
      if (column.kind !== 'output') return
      const { name, schema, isRequired } = column
      const text = cells[index] ?? ''
      const was = old && kept.has(column) ? own(old, name) : undefined
      if (was !== undefined && writeResult(was, schema) === text) return void (then[name] = was)
      const read = readResult(text, schema)
      if (!read.ok) to.push({ row, column: index, severity: 'error', code: read.code, message: read.message })
      else if (read.value !== undefined) then[name] = read.value
      else if (isRequired) to.push({ row, column: index, severity: 'error', code: 'empty', message: 'Every row has to give this result.' })
    })
    return inOrderOf(old, then)
  }

  const readRow = ({ id, cells, note }: DraftRow, row: number, old: Row | undefined, to: CellMistake[]): Row => {
    const when: Record<string, Cell> = {}
    columns.forEach((column, index) => {
      if (column.kind !== 'input') return
      const { name, schema } = column
      const text = cells[index] ?? ''
      const was = old && own(old.when, name)
      if (old && kept.has(column) && writeCondition(name, was, schema) === text) {
        if (was !== undefined) when[name] = was
        return
      }
      const read = readCondition(name, text, schema)
      if (!read.ok) {
        to.push({ row, column: index, severity: 'error', code: read.code, message: read.message })
        when[name] = UNKNOWN
      } else if (read.cell !== null) when[name] = read.cell
    })
    const then = results(cells, row, old?.then, to)
    const made: Row = { id, when: inOrderOf(old?.when, when), then, ...(note.trim() === '' ? {} : { note: note.trim() === old?.note?.trim() ? old.note : note.trim() }) }
    // how long a text, a list or an expression may be, and what a name looks like
    const { error } = RowSchema.safeParse({ ...made, when: Object.fromEntries(Object.entries(when).filter(([, cell]) => cell !== UNKNOWN)) })
    for (const { path, message } of error?.issues ?? []) {
      const [part, name] = path
      const column = part === 'id' || part === 'note' ? part : columns.findIndex((one) => one.name === name && one.kind === (part === 'when' ? 'input' : 'output'))
      if (column !== -1 && !to.some((one) => one.row === row && one.column === column)) to.push({ row, column, severity: 'error', code: 'wrong', message })
    }
    return made
  }
  const rows = draft.rows.map((row, place): Row => {
    const first = seen.get(row.id)
    if (first === undefined) seen.set(row.id, place)
    else mistakes.push({ row: place, column: 'id', severity: 'error', code: 'wrong', message: `Row ${first + 1} has the name "${row.id}" too.` })
    return readRow(row, place, before.get(row.id), mistakes)
  })
  const otherwise = draft.otherwise && draft.fits !== 'count' ? results(draft.otherwise, 'otherwise', file.table?.otherwise, mistakes) : null
  const order: Record<string, Scalar[]> = {}
  if (hasOrder(draft.fits)) for (const { kind, name, order: values } of columns) if (kind === 'output' && values && values.length > 0) order[name] = [...values]
  const table: Table = {
    ...(draft.fits !== 'one' || rule.table?.fits !== undefined ? { fits: draft.fits } : {}),
    ...(Object.keys(order).length > 0 && { order: inOrderOf(file.table?.order, order) }),
    rows,
    ...(otherwise && { otherwise }),
  }
  const { variants, cells: ofVariants, mistakes: aboutVariants } = readVariants({
    file, input, draft, columns, kept, basis: table, readRow,
  })
  if (variants) table.variants = variants
  const { id } = rule
  const given = givesOf({ output, table })
  const problem = draft.fits !== 'count' && columns.every(({ kind }) => kind === 'input') ? 'no_results'
    : 'problem' in given ? (given.why === 'nullable' ? 'may_be_nothing' : 'not_one_number')
    : hasOrder(draft.fits) && !table.order ? 'no_order' : rows.length === 0 ? 'no_rows' : rows.length > PACKAGE_LIMITS.rows ? 'too_many_rows' : null
  // a table that is far too long would keep the page busy, and no rule can have it
  const judged: Table = problem === 'too_many_rows' ? { ...basisOf(table), rows: [] } : table
  const { errors, warnings, checked } = checkRule({ id, input, output, table: judged })
  const place = ({ path, message }: RuleProblem, severity: CellMistake['severity']): void => {
    const [, part, ...rest] = path
    if (part === 'variants') return placeInVariant(path, message, severity)
    const [row, side, name] = part === 'otherwise' ? (['otherwise', 'then', rest[0]] as const) : (rest as [number, string, string])
    const column = columns.findIndex((one) => one.name === name && one.kind === (side === 'when' ? 'input' : 'output'))
    // the first sentence about a cell is enough, and one about a cell that nobody could read says nothing new
    if (column >= 0 && !mistakes.some((one) => one.row === row && one.column === column)) mistakes.push({ row, column, severity, code: 'wrong', message })
  }
  const placeInVariant = (path: ProblemPath, message: string, severity: CellMistake['severity']): void => {
    const found = placeOfVariant(draft, columns, path)
    if ('about' in found) {
      const { variant, about } = found.about
      if (severity === 'error' && !aboutVariants.some((one) => one.variant === variant && one.about === about)) aboutVariants.push({ variant, about, message })
    } else if (!ofVariants.some((one) => one.variant === found.cell.variant && one.row === found.cell.row && one.column === found.cell.column)) ofVariants.push({ ...found.cell, severity, code: 'wrong', message })
  }
  errors.forEach((problem) => place(problem, 'error'))
  warnings.forEach((problem) => place(problem, 'warning'))
  // the check of the package refuses such a file by its line, and here is the cell
  const signsIn = ({ when = {}, then = {} }: Pick<ChangedRow, 'when' | 'then'>, to: CellMistake[], cell: () => Pick<CellMistake, 'row' | 'variant'>): void => columns.forEach(({ kind, name }, column) => {
    const [strange] = strangeIn(textsIn(kind === 'input' ? own<Json>(when as Record<string, Json>, name) : own(then, name)))
    if (!strange) return
    const { row, variant } = cell()
    if (!to.some((one) => one.row === row && one.column === column && one.variant === variant)) to.push({ ...cell(), column, severity: 'warning', code: 'wrong', message: `Here is a sign that nobody sees (${nameOfSign(strange.sign)}), and with it this is another text. Write it again with the keyboard.` })
  })
  judged.rows.forEach((row, place) => signsIn(row, mistakes, () => ({ row: place })))
  if (otherwise) signsIn({ then: otherwise }, mistakes, () => ({ row: 'otherwise' }))
  for (const variant of judged.variants?.of ?? []) {
    const at = (row: string) => () => ({ variant: variant.id, row: placesIn(draft, variant.id)(row) })
    for (const [row, change] of Object.entries(variant.cells ?? {})) signsIn(change, ofVariants, at(row))
    for (const row of variant.rows ?? []) signsIn(row, ofVariants, at(row.id))
    if (variant.otherwise) signsIn({ then: variant.otherwise.then }, ofVariants, at('otherwise'))
  }
  const all = [...mistakes, ...ofVariants]
  const isRight = problem === null && aboutVariants.length === 0 && all.every(({ severity }) => severity !== 'error')
  const { variant: asked = null, ...how } = options
  const part = judged.variants?.of.find((one) => one.id === asked) ?? null
  const whole = { input, output, table: judged }
  const check = checkTable(judged.variants ? { ...whole, input: judged.variants.by === '' ? input : inputOf(whole, part), table: tableOf(whole, part) } : whole, how)
  // a condition that nobody could read is a mistake already, and none that calculates
  const shown = part ? viewOf(draft, part.id).rows : draft.rows
  const wrong = new Set(all.flatMap(({ row, column, variant = null }) => (typeof row === 'number' && typeof column === 'number' && (variant === null || variant === part?.id) ? [`${(variant === null ? rows : shown)[row]!.id} ${columns[column]!.name}`] : [])))
  const unknown = check.unknown.filter(({ row, field }) => !wrong.has(`${row} ${field}`))
  return { table: isRight ? table : null, mistakes: all, problem, variants: aboutVariants, check: { ...check, unknown }, checked: isRight ? checked : null }
}

// --- Changes ----------------------------------------------------------------------------------------------------------------------------

/** The text of a cell as it is kept: what can be read is written in the one way that all cells have. */
export function tidied(column: TableColumn, text: string, writing: Partial<Writing> = {}): string {
  const { kind, name, schema } = column
  if (kind === 'input') {
    const read = readCondition(name, text, schema, { writing })
    return read.ok ? writeCondition(name, read.cell, schema) : text
  }
  const read = readResult(text, schema, { writing })
  return read.ok ? writeResult(read.value, schema) : text
}

const NUMBERED = /^row-([1-9]\d{0,8})$/

/** Names for new rows: the first number that no row has had, so that a row that was taken out does not come back as another one. */
export function newRowIds(taken: Iterable<string>, count: number): string[] {
  let last = 0
  for (const id of taken) last = Math.max(last, Number(NUMBERED.exec(id)?.[1] ?? 0))
  return Array.from({ length: count }, (_, index) => `row-${last + 1 + index}`)
}

export const emptyRow = (columns: readonly TableColumn[], id: string): DraftRow => ({ id, cells: columns.map(() => ''), note: '' })

export interface Pasted {
  draft: TableDraft
  /** What was known about how the paste writes its numbers and days: said by the person, or by cells that can mean one thing only. */
  writing: Partial<Writing>
  /** How many cells can mean two things. They are mistakes until the person says how the paste is written, or corrects them. */
  unclear: number
  /** The first row was the names of the columns. */
  hadHead: boolean
  /** The rows that were changed or added, by their ids. */
  rows: string[]
  /** Cells of the paste in columns that this table does not have, and to the right of its note. */
  leftOut: number
}

export interface PasteOptions {
  /** Said by the person. What is missing here, the cells say. */
  writing?: Partial<Writing>
  /** Names that other rows have or had, such as those of the basis that a variant leaves out: a new row takes none of them. */
  known?: Iterable<string>
}

const ID = 'id'
const NOTE = 'note'
const nameOf = (text: string): string => text.trim().toLowerCase().replaceAll(/[\s_-]+/g, ' ')

/** The column of the table whose name stands in each of these cells, or that they are the names of the rows, or their notes. Null: no name that this table knows. */
export function columnsNamed(columns: readonly TableColumn[], cells: readonly string[]): (number | 'id' | 'note' | null)[] {
  const taken = new Set<number>()
  return cells.map((cell) => {
    const name = nameOf(cell)
    if (name === ID || name === 'row' || name === 'row id') return ID
    if (name === NOTE) return NOTE
    const place = columns.findIndex((column, index) => !taken.has(index) && (nameOf(column.name) === name || nameOf(column.title) === name))
    if (place >= 0) taken.add(place)
    return place < 0 ? null : place
  })
}

/** The place in the table for each column of the paste, when its first row has the names of columns. */
function headOf(columns: readonly TableColumn[], cells: readonly string[]): (number | 'id' | 'note' | null)[] | null {
  if (cells.every((cell) => cell.trim() === '')) return null
  const places = columnsNamed(columns, cells)
  // one name may be a value by chance, and a column that is unknown is left out only when the others are known
  const known = places.filter((place) => place !== null).length
  return known >= 2 && known * 2 > cells.length ? places : known === 1 && cells.length === 1 ? places : null
}

/**
 * Puts copied cells into the table: at a cell, to the right and down, with new rows below the last one. When the copy has the names of the
 * columns in its first row, each column goes to its own place, and a row with a name that the table knows takes the place of that row.
 */
export function paste(columns: readonly TableColumn[], draft: TableDraft, at: { row: number; column: number }, sheet: ReadonlyArray<readonly string[]>, { writing = {}, known: others = [] }: PasteOptions = {}): Pasted {
  // the names of the columns and of the rows come from the same document as the cells
  const head = headOf(columns, (sheet[0] ?? []).map(asSeen))
  const lines = head ? sheet.slice(1) : sheet
  // the note stands to the right of the last column
  const beside = (place: number): number | 'note' | null => (place < columns.length ? place : place === columns.length ? NOTE : null)
  const placeOf = (index: number): number | 'id' | 'note' | null => (head ? (head[index] ?? null) : beside(at.column + index))
  const guess = guessWriting(lines.flatMap((cells) => cells.flatMap((cell, index) => {
    const place = placeOf(index)
    return typeof place === 'number' && isMeasured(columns[place]!.schema) ? numbersIn(cell) : []
  })))
  const way: Partial<Writing> = { ...(guess.isSure.decimal && { decimal: guess.decimal }), ...(guess.isSure.days && { days: guess.days }), ...writing }

  const rows = [...draft.rows]
  const changed: string[] = []
  const idAt = head?.indexOf(ID) ?? -1
  const places = new Map(rows.map(({ id }, index) => [id, index]))
  const fresh = newRowIds([...others, ...rows.map(({ id }) => id), ...(idAt < 0 ? [] : lines.map((cells) => asSeen(cells[idAt] ?? '').trim()))], lines.length)
  let leftOut = 0
  let unclear = 0
  let next = head && idAt >= 0 ? rows.length : Math.min(at.row, rows.length)
  lines.forEach((cells) => {
    const given = idAt < 0 ? '' : asSeen(cells[idAt] ?? '').trim()
    const known = places.get(given)
    const place = known ?? next++
    const id = known !== undefined ? given : (rows[place]?.id ?? (given === '' ? fresh.shift()! : given))
    const old = rows[place] ?? emptyRow(columns, id)
    const texts = [...old.cells]
    let { note } = old
    cells.forEach((cell, index) => {
      const to = placeOf(index)
      if (to === null) leftOut += cell.trim() === '' ? 0 : 1
      else if (to === 'note') note = asSeen(cell).trim()
      else if (to !== 'id') {
        texts[to] = tidied(columns[to]!, cell, way)
        if (isUnclear(columns[to]!, cell, way)) unclear++
      }
    })
    rows[place] = { id, cells: texts, note }
    places.set(id, place)
    changed.push(id)
  })
  return { draft: { ...draft, rows }, writing: way, unclear, hadHead: head !== null, rows: [...new Set(changed)], leftOut }
}

/** The table after somebody said how its numbers and days are written: the cells that can mean two things get their one meaning. */
export function clarified(columns: readonly TableColumn[], draft: TableDraft, writing: Partial<Writing>): TableDraft {
  const clear = (cells: readonly string[]): readonly string[] => {
    const next = cells.map((text, index) => (isUnclear(columns[index]!, text, {}) ? tidied(columns[index]!, text, writing) : text))
    return next.some((text, index) => text !== cells[index]) ? next : cells
  }
  return { ...draft, rows: draft.rows.map((row) => { const cells = clear(row.cells); return cells === row.cells ? row : { ...row, cells } }), otherwise: draft.otherwise && clear(draft.otherwise) }
}

const isMeasured = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && (schema.format === 'decimal' || schema.format === 'date' || schema.format === 'date-time'))

function isUnclear({ kind, name, schema }: TableColumn, cell: string, writing: Partial<Writing>): boolean {
  if (!isMeasured(schema)) return false
  const read = kind === 'input' ? readCondition(name, cell, schema, { writing }) : readResult(cell, schema, { writing })
  return !read.ok && read.code === 'unclear'
}

/** The whole table for a spreadsheet, with the names of the columns above it. `paste` reads it again as the same. */
export const sheetOf = (columns: readonly TableColumn[], { rows }: TableDraft): string[][] => [
  [ID, ...columns.map(({ name }) => name), NOTE],
  ...rows.map(({ id, cells, note }) => [id, ...cells, note]),
]
