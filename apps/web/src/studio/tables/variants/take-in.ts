/**
 * Variants that somebody takes in from a workbook (STP-2): what is asked of the program that reads it, what it finds, and what becomes of the table. The
 * dialog has this part, and not what reads a workbook.
 */
import { PACKAGE_LIMITS, type ObjectData } from '@nexgile/agent-spec/schema'
import { followBasis, newVariant, withVariant, type countOf, type TableColumn, type TableDraft, type VariantDraft } from '@nexgile/agent-spec/tables'
import { variantId, variantIn, wrongIn, type WrongInVariant } from './edits'

/** How somebody means the file. */
export interface HowMeant {
  /** Each sheet is a whole table, or each column of one sheet is a variant. */
  by: 'sheets' | 'columns'
  /** By sheets: the name of the one that is the basis. Null: the basis is the table on the page. */
  basis: string | null
  /** By columns: the sheet, and the column of the table that their values belong into. */
  sheet: string
  column: number
}

/** A cell that the table cannot read. Somebody repairs it in the table. */
export interface Unread { row: string; column: number; text: string }
export interface FoundVariant {
  /** Of its sheet, or of its column. */
  name: string
  /** The variant of the table whose place it takes. */
  takes: string | null
  /** For which values it holds, as far as the file says it. */
  values: string[]
  /** What is different. It gets its id when somebody takes it in. */
  variant: VariantDraft
  count: ReturnType<typeof countOf>
  unread: Unread[]
}
/**
 * What somebody should know: a sheet without the columns of the table, a column that the table does not have, lines that fit to no row of the basis,
 * lines about a row that another line was about, and that only the order says which row a line is about.
 */
export interface Left { sheet: string; why: 'no_head' | 'columns' | 'rows' | 'twice' | 'order'; names: string[] }
export interface FoundInFile {
  variants: FoundVariant[]
  /** The basis that comes from the file too. */
  basis: Pick<TableDraft, 'rows' | 'otherwise'> | null
  left: Left[]
}
export interface TableAsked {
  columns: readonly TableColumn[]
  draft: TableDraft
  input: ObjectData
  /** The field that chooses. '': nobody has said it yet. */
  by: string
}

export interface SheetsQuestion {
  name: string
  asked: TableAsked
  /** Null: what the file most likely is. */
  how: HowMeant | null
}
export type SheetsAnswer =
  | { ok: true; how: HowMeant; sheets: { name: string; rows: number }[]; more: number; found: FoundInFile }
  | { ok: false; why: 'password' | 'too_much' | 'damaged' | 'nothing' }
/** The only file that the worker has. */
export const THE_FILE = 'file'
/** The basis, and as many as a table can have. */
export const MOST_SHEETS = PACKAGE_LIMITS.variants + 1

export interface TakenIn { found: FoundVariant; title: string; values: string[] }
/** The table with these variants, as one change. A variant that was there keeps its name, its values and who approves it, and has what the file says. */
export function takeIn(draft: TableDraft, by: string, basis: FoundInFile['basis'], taken: readonly TakenIn[]): TableDraft {
  const under = basis ? followBasis(draft, { ...draft, ...basis }).draft : draft
  let next: TableDraft = under.variants ? under : { ...under, variants: { by, whenNone: 'basis', of: [] } }
  for (const { found: { takes, variant }, title, values } of taken) {
    const { changed, rows, without, otherwise } = variant
    const own = takes === null ? undefined : variantIn(next, takes)
    if (own) next = withVariant(next, { ...own, changed, rows, without, otherwise })
    else next = { ...next, variants: { ...next.variants!, of: [...next.variants!.of, { ...newVariant(variantId(title, next.variants), title, values), changed, rows, without, otherwise }] } }
  }
  return next.variants!.of.length > 0 ? next : under
}

export type WrongInTaken = WrongInVariant & {
  /** Another one of the file takes the place of the same variant. */
  twice?: string
}
/** What keeps the chosen ones from being taken in, by their name in the file. Two of them cannot hold for one value either. */
export function wrongInTaken({ draft, input, by }: Omit<TableAsked, 'columns'>, taken: readonly TakenIn[]): Map<string, WrongInTaken> {
  const of = [...(draft.variants?.of ?? [])]
  const places = new Map<string, string>()
  return new Map(taken.flatMap(({ found: { name, takes }, title, values }): [string, WrongInTaken][] => {
    if (takes !== null) {
      const twice = places.get(takes)
      if (twice === undefined) places.set(takes, name)
      return twice === undefined ? [] : [[name, { twice }]]
    }
    const wrong = wrongIn({ title, values, note: '', owner: '' }, { variants: { by, whenNone: 'basis', of }, own: null, input }, by)
    of.push(newVariant(name, title, values))
    return Object.keys(wrong).length > 0 ? [[name, wrong]] : []
  }))
}
/** Whether the table can have so many more. */
export const isTooMany = ({ variants }: TableDraft, taken: readonly TakenIn[]): boolean => (variants?.of.length ?? 0) + taken.filter(({ found }) => found.takes === null).length > PACKAGE_LIMITS.variants

/** One thing that is different in a variant. `column` null: the row as a whole is more, or left out. */
export interface Different { row: string; column: number | null; is: 'other' | 'more' | 'less'; own: string; basis: string }
export function differencesOf({ rows: basis, otherwise: last }: Pick<TableDraft, 'rows' | 'otherwise'>, { changed, rows, without, otherwise }: VariantDraft): Different[] {
  const cellsOf = (row: string, own: readonly (string | null)[], under: readonly string[]) => own.flatMap((text, column): Different[] => (text === null ? [] : [{ row, column, is: 'other', own: text, basis: under[column] ?? '' }]))
  return [
    ...basis.flatMap(({ id, cells }): Different[] => (without.includes(id) ? [{ row: id, column: null, is: 'less', own: '', basis: '' }] : Object.hasOwn(changed, id) ? cellsOf(id, changed[id]!.cells, cells) : [])),
    ...rows.map(({ id }): Different => ({ row: id, column: null, is: 'more', own: '', basis: '' })),
    ...(otherwise === null ? [] : otherwise === 'none' ? [{ row: 'otherwise', column: null, is: 'less' as const, own: '', basis: '' }] : cellsOf('otherwise', otherwise.cells, last ?? [])),
  ]
}
