/**
 * The variants of a decision table while somebody edits it: for each of them the texts of the cells in which it says something else than the
 * basis. Whoever edits one variant works on a whole table, the view of it: `viewOf` makes it, and `fromView` finds out what is different
 * from the basis now. So everything that works on a table works on a variant too, and what comes from the basis stays there.
 */
import { goesByPlace, inOneOrder, tableOf } from './variants.ts'
import type { Rule, Table } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import type { Cell } from '../schema/rows.ts'
import type { ChangedRow } from '../schema/variants.ts'
import { isOfNumbers, readCondition, readResult, writeCondition, writeResult } from './cell-text.ts'
import type { TableColumn } from './columns.ts'
import type { DraftRow, TableDraft } from './draft.ts'

/** What is different in a row. One entry for each column: null where it is as in the basis. */
export interface ChangedDraft {
  cells: readonly (string | null)[]
  /** What the basis said there when this was written. Null: nobody kept it. */
  before: readonly (string | null)[]
  /** Null: the note of the basis. */
  note: string | null
}
export interface OwnRowDraft extends DraftRow {
  /** The row of the basis above which it stands. Without it, it stands at the end. */
  before?: string
}
export interface VariantDraft {
  id: string
  title: string
  /** The values for which it holds, as somebody typed them. */
  values: readonly string[]
  note: string
  /** Who approves it. Empty: whoever approves the basis. */
  owner: string
  /** By the id of the row of the basis. */
  changed: Readonly<Record<string, ChangedDraft>>
  rows: readonly OwnRowDraft[]
  /** The rows of the basis that it does not have. */
  without: readonly string[]
  /** What holds in all other cases. Null: as in the basis. "none": this variant says nothing there, so such a case is an error. */
  otherwise: ChangedDraft | 'none' | null
}
export interface VariantsDraft {
  /** The field that chooses: `region`, `customer.plan`. Empty while nobody has said it. */
  by: string
  whenNone: 'basis' | 'refuse'
  of: readonly VariantDraft[]
}

const own = <Value>(fields: Readonly<Record<string, Value>> | undefined, name: string): Value | undefined => (fields && Object.hasOwn(fields, name) ? fields[name] : undefined)

/** The text of a cell of a variant. In the file, null is "anything" for a condition, and for a result that the row does not give it. */
export const textOfOwn = ({ kind, name, schema }: TableColumn, value: Json): string =>
  kind === 'input' ? writeCondition(name, value as Cell | null, schema) : value === null && schema.nullable !== true ? '' : writeResult(value, schema)

const nothing = (columns: readonly unknown[]): null[] => columns.map(() => null)
const isEmpty = ({ cells, note }: ChangedDraft): boolean => note === null && cells.every((cell) => cell === null)

/** The variants of the file as texts. Undefined for a table without them. */
export function variantsOf({ table }: { table?: Table }, columns: readonly TableColumn[]): VariantsDraft | undefined {
  const variants = table?.variants
  if (!variants) return undefined
  const sideOf = ({ kind }: TableColumn) => (kind === 'input' ? 'when' : 'then')
  const textsOf = (values: Pick<ChangedRow, 'when' | 'then'> | undefined) => columns.map((column) => {
    const value = own<Json>(values?.[sideOf(column)] as Record<string, Json> | undefined, column.name)
    return value === undefined ? null : textOfOwn(column, value)
  })
  const changedOf = ({ note, basis, ...values }: ChangedRow): ChangedDraft => ({ cells: textsOf(values), before: textsOf(basis), note: note ?? null })
  return {
    by: variants.by,
    whenNone: variants.when_none ?? 'basis',
    of: variants.of.map(({ id, title, values, note = '', owner = '', cells = {}, rows = [], without = [], otherwise }) => ({
      id, title, values: values.map(String), note, owner,
      changed: Object.fromEntries(Object.entries(cells).map(([row, change]) => [row, changedOf(change)])),
      rows: rows.map(({ id: row, when, then, note: said = '', before }) => ({
        id: row, note: said, ...(before !== undefined && { before }),
        cells: columns.map((column) => (column.kind === 'input' ? writeCondition(column.name, own(when, column.name), column.schema) : writeResult(own(then, column.name), column.schema))),
      })),
      without,
      otherwise: otherwise === undefined ? null : otherwise === null ? 'none' : changedOf({ then: otherwise.then, ...(otherwise.basis && { basis: otherwise.basis }) }),
    })),
  }
}

export const newVariant = (id: string, title: string, values: readonly string[]): VariantDraft => ({ id, title, values, note: '', owner: '', changed: {}, rows: [], without: [], otherwise: null })

// --- One variant as a whole table -----------------------------------------------------------------------------------------------------------

const variantIn = ({ variants }: TableDraft, id: string): VariantDraft | undefined => variants?.of.find((one) => one.id === id)
const joined = (basis: readonly string[], own: readonly (string | null)[]): readonly string[] => (own.every((cell) => cell === null) ? basis : basis.map((cell, index) => own[index] ?? cell))
const joinedRow = (row: DraftRow, change: ChangedDraft | undefined): DraftRow => (change ? { ...row, cells: joined(row.cells, change.cells), note: change.note ?? row.note } : row)

/** The variant as a whole table, without the other ones. A row that is as in the basis is the very same object. The basis itself for null. */
export function viewOf(draft: TableDraft, id: string | null): TableDraft {
  const { variants: _, ...basis } = draft
  const variant = id === null ? undefined : variantIn(draft, id)
  if (!variant) return basis
  const gone = new Set(variant.without)
  const ids = new Set(draft.rows.map((row) => row.id))
  const above = Map.groupBy(variant.rows, ({ before }) => (before !== undefined && ids.has(before) ? before : null))
  const plain = ({ before: _before, ...row }: OwnRowDraft): DraftRow => row
  const rows = draft.rows.flatMap((row) => [...(above.get(row.id) ?? []).map(plain), ...(gone.has(row.id) ? [] : [joinedRow(row, own(variant.changed, row.id))])])
  rows.push(...(above.get(null) ?? []).map(plain))
  const { otherwise } = variant
  // a variant may give a result in all other cases where the basis has none
  const others = otherwise === null ? draft.otherwise : otherwise === 'none' ? null : joined(draft.otherwise ?? otherwise.cells.map(() => ''), otherwise.cells)
  return { ...basis, rows, otherwise: others }
}

/** What is different in these cells, and what the basis says there. Null: the basis has no such cells, so all of them are the variant's. */
export const differs = (basis: readonly string[] | null, now: readonly string[], old: ChangedDraft | undefined, isSame = (_index: number, one: string, other: string) => one === other): Pick<ChangedDraft, 'cells' | 'before'> => {
  // what somebody wrote and left alone stays theirs, also when the basis has the same text meanwhile
  const isLeft = (index: number) => old !== undefined && old.cells[index] !== null && old.cells[index] === now[index]
  const isOwn = now.map((text, index) => isLeft(index) || basis === null || !isSame(index, text, basis[index] ?? ''))
  return { cells: now.map((text, index) => (isOwn[index] ? text : null)), before: now.map((_, index) => (!isOwn[index] ? null : isLeft(index) ? (old!.before[index] ?? null) : (basis?.[index] ?? ''))) }
}

/** What a cell means, however somebody writes it: `> 500` and `> 500.00` of an amount are the same here. Null: nobody can read it. */
export function meaningOf({ kind, name, schema }: Pick<TableColumn, 'kind' | 'name' | 'schema'>, text: string): string | null {
  const read = kind === 'input' ? readCondition(name, text, schema) : readResult(text, schema)
  if (!read.ok) return null
  const value = 'cell' in read ? read.cell : read.value
  return JSON.stringify(value ?? null, (_, part) => (isOfNumbers(schema) && typeof part === 'string' && part.includes('.') ? part.replace(/\.?0+$/, '') : part))
}
function meansTheSame(column: TableColumn, one: string, other: string): boolean {
  if (one === other) return true
  const mine = meaningOf(column, one)
  return mine !== null && mine === meaningOf(column, other)
}

/**
 * The draft after somebody changed the whole table of a variant: what is different from the basis now belongs to the variant. The basis stays as it is.
 * With `columns`, a cell that says the same as the basis in another way of writing is no difference either.
 */
export function fromView(draft: TableDraft, id: string, view: Pick<TableDraft, 'rows' | 'otherwise'>, columns?: readonly TableColumn[]): TableDraft {
  const variant = variantIn(draft, id)
  if (!variant) return draft
  const isSame = columns && ((index: number, one: string, other: string) => (columns[index] ? meansTheSame(columns[index], one, other) : one === other))
  const places = new Map(draft.rows.map((row, place) => [row.id, place]))
  // where the place of a row counts, one that was moved is not the row of the basis any more
  const stays = goesByPlace(draft) ? inOneOrder(view.rows.flatMap((row) => places.get(row.id) ?? [])) : new Set(places.values())
  const isOfBasis = (row: string) => places.has(row) && stays.has(places.get(row)!)
  const taken = new Set([...places.keys(), ...view.rows.map((row) => row.id)])
  const free = (row: string): string => {
    if (!places.has(row)) return row
    for (let count = 2; ; count++) {
      const next = `${row.slice(0, 60)}-${count}`
      if (!taken.has(next)) return (taken.add(next), next)
    }
  }
  const changed: Record<string, ChangedDraft> = {}
  const rows: OwnRowDraft[] = []
  let above: string | undefined
  for (const row of view.rows.toReversed()) {
    if (!isOfBasis(row.id)) {
      rows.unshift({ ...row, id: free(row.id), ...(above !== undefined && { before: above }) })
      continue
    }
    above = row.id
    const basis = draft.rows[places.get(row.id)!]!
    if (row === basis) continue
    const change = { ...differs(basis.cells, row.cells, own(variant.changed, row.id), isSame), note: row.note === basis.note || row.note.trim() === '' ? null : row.note }
    if (!isEmpty(change)) changed[row.id] = change
  }
  const there = new Set(view.rows.map((row) => row.id))
  const without = draft.rows.filter((row) => !there.has(row.id) || !isOfBasis(row.id)).map((row) => row.id)
  const other = view.otherwise && {
    // the basis has none: all of it is the variant's, also what is still empty
    ...differs(draft.otherwise, view.otherwise, variant.otherwise === null || variant.otherwise === 'none' ? undefined : variant.otherwise, isSame),
    note: null,
  }
  const otherwise = other ? (isEmpty(other) ? null : other) : draft.otherwise ? 'none' : null
  return withVariant(draft, { ...variant, changed: inOrder(changed, variant.changed, draft), rows, without, otherwise })
}

/** In the order in which they stood before, and new ones as in the basis, so that a change of one cell is one changed line. */
function inOrder(changed: Readonly<Record<string, ChangedDraft>>, before: Readonly<Record<string, ChangedDraft>>, { rows }: TableDraft): Record<string, ChangedDraft> {
  const names = new Set([...Object.keys(before), ...rows.map(({ id }) => id)])
  return Object.fromEntries([...names].flatMap((id) => (Object.hasOwn(changed, id) ? [[id, changed[id]!]] : [])))
}

/** The same draft with another version of this variant. */
export const withVariant = (draft: TableDraft, variant: VariantDraft): TableDraft =>
  draft.variants ? { ...draft, variants: { ...draft.variants, of: draft.variants.of.map((one) => (one.id === variant.id ? variant : one)) } } : draft

// --- Beside the basis -----------------------------------------------------------------------------------------------------------------------

/** What a page shows beside a row of a variant. */
export interface BesideBasis {
  /** Only this variant has the row. */
  isOwn: boolean
  /** The text of the basis in each cell where the variant says something else, and null in the others. */
  basis: readonly (string | null)[]
  /** What the basis said when the variant wrote its own value, where it says something else now. */
  was: readonly (string | null)[]
}

/** What is different in this variant, by the id of the row in its view, and "otherwise" for all other cases. Rows that are as in the basis are not in here. */
export function besideBasis(draft: TableDraft, id: string): Map<string, BesideBasis> {
  const variant = variantIn(draft, id)
  const found = new Map<string, BesideBasis>()
  if (!variant) return found
  const beside = (basis: readonly string[], { cells, before }: ChangedDraft): BesideBasis => ({
    isOwn: false,
    basis: cells.map((cell, index) => (cell === null ? null : (basis[index] ?? ''))),
    was: cells.map((cell, index) => { const [now, was] = [basis[index] ?? '', before[index] ?? null]; return cell !== null && was !== null && was !== now && cell !== now ? was : null }),
  })
  for (const { id: row, cells } of draft.rows) if (Object.hasOwn(variant.changed, row)) found.set(row, beside(cells, variant.changed[row]!))
  for (const { id: row, cells } of variant.rows) found.set(row, { isOwn: true, basis: nothing(cells), was: nothing(cells) })
  if (variant.otherwise !== null && variant.otherwise !== 'none') found.set('otherwise', beside(draft.otherwise ?? [], variant.otherwise))
  return found
}

/** How much is different: for the list of the variants. */
export function countOf({ changed, rows, without, otherwise }: VariantDraft): { cells: number; more: number; less: number } {
  const ofRow = ({ cells }: ChangedDraft) => cells.filter((cell) => cell !== null).length
  return { cells: Object.values(changed).reduce((sum, one) => sum + ofRow(one), 0) + (otherwise === null ? 0 : otherwise === 'none' ? 1 : ofRow(otherwise)), more: rows.length, less: without.length }
}

/** Somebody has looked at what the basis changed, and the own values of this variant still hold: in one cell, or in all of them. */
export function looked(draft: TableDraft, id: string, cell?: { row: string; column: number }): TableDraft {
  const variant = variantIn(draft, id)
  if (!variant) return draft
  const look = (row: string, basis: readonly string[], change: ChangedDraft): ChangedDraft => {
    const isMeant = (index: number) => !cell || (cell.row === row && cell.column === index)
    return { ...change, before: change.before.map((was, index) => (was !== null && change.cells[index] !== null && isMeant(index) ? (basis[index] ?? '') : was)) }
  }
  const { otherwise } = variant
  return withVariant(draft, {
    ...variant,
    changed: Object.fromEntries(Object.entries(variant.changed).map(([row, change]) => [row, look(row, draft.rows.find((one) => one.id === row)?.cells ?? [], change)])),
    otherwise: otherwise === null || otherwise === 'none' ? otherwise : look('otherwise', draft.otherwise ?? [], otherwise),
  })
}

// --- When the basis changes -----------------------------------------------------------------------------------------------------------------

export interface KeptRow {
  variant: string
  row: string
}

/**
 * What the variants are after the rows of the basis became others. A row that is gone, and in which a variant had values of its own, becomes a row
 * of the variant: what somebody wrote is never gone without a word. `kept` names them, so that a person can take them out too.
 */
export function followBasis(before: TableDraft, next: TableDraft): { draft: TableDraft; kept: KeptRow[] } {
  if (!next.variants || next.rows === before.rows) return { draft: next, kept: [] }
  const there = new Set(next.rows.map(({ id }) => id))
  const gone = before.rows.filter(({ id }) => !there.has(id))
  if (gone.length === 0) return { draft: next, kept: [] }
  const old = new Map(gone.map((row) => [row.id, row]))
  /** The next row behind it that is still there. */
  const behind = (id: string): string | undefined => before.rows.slice(before.rows.findIndex((row) => row.id === id) + 1).find((row) => there.has(row.id))?.id
  const kept: KeptRow[] = []
  const of = next.variants.of.map((variant): VariantDraft => {
    const isTouched = Object.keys(variant.changed).some((id) => old.has(id)) || variant.without.some((id) => old.has(id)) || variant.rows.some((row) => row.before !== undefined && old.has(row.before))
    if (!isTouched) return variant
    const from = (at: string | undefined, { before: _before, ...row }: OwnRowDraft): OwnRowDraft => ({ ...row, ...(at !== undefined && { before: at }) })
    const above = Map.groupBy(variant.rows, ({ before: at }) => at)
    // as they stand in the view: the rows of the variant above each row of the basis, and one that is gone behind those above it
    const rows = before.rows.flatMap(({ id }): OwnRowDraft[] => {
      const [mine, to, change] = [above.get(id) ?? [], old.has(id) ? behind(id) : id, old.has(id) ? own(variant.changed, id) : undefined]
      if (change) kept.push({ variant: variant.id, row: id })
      return [...mine, ...(change ? [joinedRow(old.get(id)!, change)] : [])].map((row) => from(to, row))
    })
    rows.push(...(above.get(undefined) ?? []))
    return { ...variant, rows, changed: Object.fromEntries(Object.entries(variant.changed).filter(([id]) => !old.has(id))), without: variant.without.filter((id) => !old.has(id)) }
  })
  return { draft: { ...next, variants: { ...next.variants, of } }, kept }
}

/** Other names for rows of the basis: the variants that say something about them follow. */
export function renamedInVariants(variants: VariantsDraft | undefined, names: ReadonlyMap<string, string>): VariantsDraft | undefined {
  const now = (row: string): string => names.get(row) ?? row
  return variants && names.size > 0 ? {
    ...variants,
    of: variants.of.map((variant) => ({
      ...variant,
      changed: Object.fromEntries(Object.entries(variant.changed).map(([row, change]) => [now(row), change])),
      rows: variant.rows.map((row) => (row.before !== undefined && names.has(row.before) ? { ...row, before: now(row.before) } : row)),
      without: variant.without.map(now),
    })),
  } : variants
}

/** Stands for a cell that is as in the basis, while the columns change. */
export const FROM_BASIS = '\u0000'
/**
 * The variants with other columns. `change` gets the texts of one row, as for the rows of the basis: of a variant, a cell that comes from the
 * basis is one that no person can type, and it comes back as that.
 */
export function withCellsIn(variants: VariantsDraft | undefined, change: (cells: readonly string[], of: 'row' | 'changed') => readonly string[]): VariantsDraft | undefined {
  if (!variants) return undefined
  const sparse = (cells: readonly (string | null)[]) => change(cells.map((cell) => cell ?? FROM_BASIS), 'changed').map((cell) => (cell === FROM_BASIS ? null : cell))
  const ofChange = (one: ChangedDraft): ChangedDraft => ({ ...one, cells: sparse(one.cells), before: sparse(one.before) })
  return {
    ...variants,
    of: variants.of.map((variant) => {
      const other = variant.otherwise === null || variant.otherwise === 'none' ? variant.otherwise : ofChange(variant.otherwise)
      return {
        ...variant,
        changed: Object.fromEntries(Object.entries(variant.changed).map(([row, one]) => [row, ofChange(one)] as const).filter(([, one]) => !isEmpty(one))),
        rows: variant.rows.map((row) => ({ ...row, cells: change(row.cells, 'row') })),
        otherwise: typeof other === 'object' && other !== null && isEmpty(other) ? null : other,
      }
    }),
  }
}
/** The whole table of a variant in the file, for whoever needs the values and not the texts. */
export const wholeOfVariant = (rule: Pick<Rule, 'input' | 'output'> & { table: Table }, id: string | null): Table => tableOf(rule, rule.table.variants?.of.find((one) => one.id === id) ?? null)
