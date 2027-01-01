/**
 * What somebody does to the variants of a decision table (STP-2), without React: which part of the table the page shows, a change of that part, a
 * variant that is new, other or gone, and what a page says beside them. The table that they stand in is one draft, so one save takes them all.
 */
import { idFrom } from '@nexgile/agent-spec/edit'
import { OwnerSchema, PACKAGE_LIMITS, BASIS, type ObjectData } from '@nexgile/agent-spec/schema'
import {
  besideBasis, choiceOf, followBasis, fromView, looked, newVariant, sameChoice, viewOf, withVariant, type BothChanged, type ChangedDraft, type KeptRow, type TableColumn, type TableDraft, type VariantDraft, type VariantsDraft,
} from '@nexgile/agent-spec/tables'

/** The part of a table that a page shows: a variant by its id, or null for the basis. */
export type Part = string | null

export const variantIn = ({ variants }: Pick<TableDraft, 'variants'>, part: Part): VariantDraft | undefined => (part === null ? undefined : variants?.of.find(({ id }) => id === part))

/** The table of this part, as if somebody had written it down alone. The basis still has its variants, so that a change of its columns reaches them. */
export const shownIn = (whole: TableDraft, part: Part): TableDraft => (part === null ? whole : viewOf(whole, part))

/** The same as `shownIn`, and the very same table as long as nothing in it is different, so that the page draws only what changed. */
export function partView(): (whole: TableDraft, part: Part) => TableDraft {
  let last: { whole: TableDraft; part: Part; shown: TableDraft } | null = null
  return (whole, part) => {
    if (last?.whole !== whole || last.part !== part) last = { whole, part, shown: shownIn(whole, part) }
    return last.shown
  }
}

/** The whole table after a change of the part that is shown. `kept`: rows that the basis lost, and that a variant keeps because it said something about them. */
export const withShown = (whole: TableDraft, part: Part, next: TableDraft, columns: readonly TableColumn[]): { draft: TableDraft; kept: readonly KeptRow[] } =>
  part === null ? followBasis(whole, next) : { draft: fromView(whole, part, next, columns), kept: [] }

/** Where somebody begins to look at a part: at the first cell in which it says something of its own. */
export function firstCell(columns: readonly TableColumn[], whole: TableDraft, part: Part): [row: number, column: number] {
  const shown = shownIn(whole, part)
  const beside = part === null ? undefined : besideBasis(whole, part)
  for (const [index, { id }] of [...shown.rows, { id: 'otherwise' }].entries()) {
    const said = beside?.get(id)
    const column = said ? (said.isOwn ? -1 : said.basis.findIndex((text) => text !== null)) : -1
    // the line for all other cases stands behind the empty line for a new row
    if (column >= 0) return [id === 'otherwise' ? index + 1 : index, column]
    if (said?.isOwn) return [index, plainColumn(columns)]
  }
  return [0, plainColumn(columns)]
}
/** The first column that is no group of fields. */
const plainColumn = (columns: readonly TableColumn[]): number => Math.max(0, columns.findIndex(({ schema }) => schema.type !== 'object'))

// --- The variants themselves ---------------------------------------------------------------------------------------------------------------

/** What somebody says about a variant as a whole. */
export type VariantSaid = Pick<VariantDraft, 'title' | 'values' | 'note' | 'owner'>

/** An id for a new variant, out of its name. */
export function variantId(title: string, variants: VariantsDraft | undefined): string {
  return idFrom(title, 'variant', new Set([BASIS, ...(variants?.of.map(({ id }) => id) ?? [])]))
}

/** `like`: a variant whose own values the new one starts with. */
export function addVariant(draft: TableDraft, { title, values, note, owner }: VariantSaid, { by, like = null }: { by: string; like?: Part }): { draft: TableDraft; id: string } {
  const id = variantId(title, draft.variants)
  const from = variantIn(draft, like)
  const next: VariantDraft = { ...newVariant(id, title, values), note, owner, ...(from && { changed: from.changed, rows: from.rows, without: from.without, otherwise: from.otherwise }) }
  const { of = [], whenNone = 'basis' } = draft.variants ?? {}
  // whoever makes it now does so with the basis of today, whatever that was when the other one got its values
  return { id, draft: looked({ ...draft, variants: { by: draft.variants?.by || by, whenNone, of: [...of, next] } }, id) }
}

export function changeVariant(draft: TableDraft, id: string, said: VariantSaid): TableDraft {
  const variant = variantIn(draft, id)
  return variant ? withVariant(draft, { ...variant, ...said }) : draft
}

/** With its last variant, the table is one without them again. */
export function removeVariant(draft: TableDraft, id: string): TableDraft {
  const { variants, ...rest } = draft
  const of = (variants?.of ?? []).filter((one) => one.id !== id)
  return variants && of.length > 0 ? { ...draft, variants: { ...variants, of } } : rest
}

export const chooseBy = (draft: TableDraft, said: Pick<VariantsDraft, 'by' | 'whenNone'>): TableDraft => (draft.variants ? { ...draft, variants: { ...draft.variants, ...said } } : draft)

/** The row that a variant kept is out of it too. */
export function withoutKept(draft: TableDraft, kept: readonly KeptRow[]): TableDraft {
  return kept.reduce((now, { variant: id, row }) => {
    const variant = variantIn(now, id)
    return variant ? withVariant(now, { ...variant, rows: variant.rows.filter((one) => one.id !== row) }) : now
  }, draft)
}

/** A row of the basis that a variant leaves out is in it again. */
export function takeBack(draft: TableDraft, id: string, row: string): TableDraft {
  const variant = variantIn(draft, id)
  return variant ? withVariant(draft, { ...variant, without: variant.without.filter((one) => one !== row) }) : draft
}

/** What somebody else wrote in a place that both changed takes the place of what this person wrote. Where one of them took it out, it goes. */
export function takeTheirs(draft: TableDraft, { variant: id, part, row, column, theirs }: BothChanged): TableDraft {
  const { variants } = draft
  if (part === 'by') return chooseBy(draft, { by: theirs ?? '', whenNone: variants?.whenNone ?? 'basis' })
  if (part === 'when_none') return chooseBy(draft, { by: variants?.by ?? '', whenNone: theirs === 'refuse' ? 'refuse' : 'basis' })
  const variant = id === undefined ? undefined : variantIn(draft, id)
  if (!variant) return draft
  if (part !== undefined) return withVariant(draft, { ...variant, [part]: part === 'values' ? (theirs ?? '').split('\n').filter((one) => one !== '') : (theirs ?? '') })
  if (row === null) return removeVariant(draft, variant.id)
  if (column === null && row === 'otherwise') return withVariant(draft, { ...variant, otherwise: theirs === null ? null : variant.otherwise })
  if (column === null) return withVariant(draft, { ...variant, rows: variant.rows.filter((one) => one.id !== row) })
  const isNote = (cells: readonly unknown[]) => column >= cells.length
  const mine = variant.rows.find((one) => one.id === row)
  if (mine) return withVariant(draft, { ...variant, rows: variant.rows.map((one) => (one === mine ? { ...one, ...(isNote(one.cells) ? { note: theirs ?? '' } : { cells: one.cells.with(column, theirs ?? '') }) } : one)) })
  const change = row === 'otherwise' ? variant.otherwise : variant.changed[row]
  if (!change || change === 'none') return draft
  const next: ChangedDraft = isNote(change.cells) ? { ...change, note: theirs } : { ...change, cells: change.cells.with(column, theirs), before: theirs === null ? change.before.with(column, null) : change.before }
  const isEmpty = next.note === null && next.cells.every((cell) => cell === null)
  if (row === 'otherwise') return withVariant(draft, { ...variant, otherwise: isEmpty ? null : next })
  const { [row]: _, ...others } = variant.changed
  return withVariant(draft, { ...variant, changed: isEmpty ? others : { ...variant.changed, [row]: next } })
}

// --- Reading what somebody typed ------------------------------------------------------------------------------------------------------------

/** The values of a variant, one in each line. The same value in other letters stands there once. */
export function valuesOf(text: string): string[] {
  const seen = new Set<string>()
  return text.split('\n').map((line) => line.normalize('NFC').trim()).filter((line) => line !== '' && !seen.has(sameChoice(line)) && seen.add(sameChoice(line)))
}

export type WrongInVariant = { title?: 'empty' | 'long'; values?: { why: 'empty' | 'many' | 'not_whole' } | { why: 'taken'; value: string; by: string }; owner?: 'wrong' }

/** What keeps a variant from being one. Values that another variant has are named with it. */
export function wrongIn({ title, values, owner }: VariantSaid, { variants, own, input }: { variants: VariantsDraft | undefined; /** The id of the one that is changed. */ own: Part; input: ObjectData }, by: string): WrongInVariant {
  const type = by === '' ? undefined : choiceOf({ input }, by)?.type
  const others = new Map((variants?.of ?? []).filter(({ id }) => id !== own).flatMap((one) => one.values.map((value) => [sameChoice(value), one.title] as const)))
  const taken = values.find((value) => others.has(sameChoice(value)))
  const wrong: WrongInVariant = {}
  if (title.trim() === '') wrong.title = 'empty'
  else if ([...title.trim()].length > PACKAGE_LIMITS.title) wrong.title = 'long'
  if (values.length === 0) wrong.values = { why: 'empty' }
  else if (values.length > PACKAGE_LIMITS.choices) wrong.values = { why: 'many' }
  else if (type === 'integer' && values.some((value) => !/^-?\d{1,15}$/.test(value))) wrong.values = { why: 'not_whole' }
  else if (taken !== undefined) wrong.values = { why: 'taken', value: taken, by: others.get(sameChoice(taken))! }
  if (owner !== '' && !OwnerSchema.safeParse(owner).success) wrong.owner = 'wrong'
  return wrong
}

/** `Head of Austria` is `role:head-of-austria`, and an address is a person. What is written as in the files stays. */
export function ownerFrom(text: string): string {
  const said = text.trim()
  if (said === '' || /^(?:role|person):/.test(said)) return said
  return said.includes('@') ? `person:${said}` : `role:${idFrom(said, 'role', new Set())}`
}

// --- Beside the table -----------------------------------------------------------------------------------------------------------------------

/** What one part says in one place of the table. */
export interface InPart {
  part: Part
  title: string
  /** Null: it does not have this row. */
  text: string | null
  /** It is not what the basis says. */
  isOwn: boolean
}

/** One cell in all variants, the basis first. `column` behind the last one is the note. */
export function acrossVariants({ rows, otherwise, variants }: TableDraft, row: string, column: number): InPart[] {
  const line = row === 'otherwise' ? otherwise && { cells: otherwise, note: '' } : rows.find(({ id }) => id === row)
  const textIn = ({ cells, note }: { cells: readonly (string | null)[]; note: string | null }): string | null => (column < cells.length ? (cells[column] ?? null) : note)
  const basis = line ? textIn(line) : null
  return [{ part: null, title: '', text: basis, isOwn: false }, ...(variants?.of ?? []).map((variant): InPart => {
    const { id: part, title } = variant
    const mine = variant.rows.find(({ id }) => id === row)
    if (mine) return { part, title, text: textIn(mine), isOwn: true }
    if (row === 'otherwise' ? variant.otherwise === 'none' : variant.without.includes(row)) return { part, title, text: null, isOwn: true }
    const change = row === 'otherwise' ? variant.otherwise : Object.hasOwn(variant.changed, row) ? variant.changed[row]! : null
    const own = change && change !== 'none' ? textIn(change) : null
    return { part, title, text: own ?? basis, isOwn: own !== null }
  })]
}

/** A variant holds its own value in a cell that the basis has changed since then. */
export interface Held {
  variant: string
  title: string
  row: string
  column: number
  was: string
  now: string
  own: string
}
/** In one variant, or for the basis in all of them. */
export function heldIn(draft: TableDraft, part: Part): Held[] {
  return (draft.variants?.of ?? []).filter(({ id }) => part === null || id === part).flatMap(({ id, title, changed, otherwise }) => {
    // most variants keep nothing, and a table can have two hundred of them
    const beside = besideBasis(draft, id)
    return [...beside].flatMap(([row, { was, basis }]) => was.flatMap((text, column): Held[] => {
      const own = row === 'otherwise' ? (otherwise !== null && otherwise !== 'none' ? otherwise.cells[column] : null) : changed[row]?.cells[column]
      return text === null ? [] : [{ variant: id, title, row, column, was: text, now: basis[column] ?? '', own: own ?? '' }]
    }))
  })
}

/** One row in which two parts say something else. Null: that part does not have it. */
export interface ComparedRow {
  row: string
  one: { number: number; cells: readonly string[] } | null
  other: { number: number; cells: readonly string[] } | null
  /** The places in which they are different, the note behind the last column. Every place when one of the two does not have the row. */
  columns: number[]
}

/** Where two parts of a table say something else, row by row in the order of the first one. */
export function compareParts(draft: TableDraft, one: Part, other: Part): ComparedRow[] {
  const linesOf = (part: Part) => {
    const { rows, otherwise } = shownIn(draft, part)
    return new Map([...rows.map(({ id, cells, note }, index) => [id, { number: index + 1, cells: [...cells, note] }] as const), ...(otherwise ? [['otherwise', { number: rows.length + 1, cells: [...otherwise, ''] }] as const] : [])])
  }
  const [left, right] = [linesOf(one), linesOf(other)]
  const order = [...left.keys()].filter((row) => row !== 'otherwise')
  let above: string | undefined
  for (const row of right.keys()) {
    if (row !== 'otherwise' && !left.has(row)) order.splice(above === undefined ? 0 : order.indexOf(above) + 1, 0, row)
    if (row !== 'otherwise') above = row
  }
  return [...order, 'otherwise'].flatMap((row) => {
    const [mine, theirs] = [left.get(row) ?? null, right.get(row) ?? null]
    const cells = mine?.cells ?? theirs?.cells ?? []
    const columns = cells.flatMap((_, index) => (mine && theirs ? mine.cells[index] !== theirs.cells[index] : (mine ?? theirs)!.cells[index] !== '') ? [index] : [])
    return columns.length === 0 ? [] : [{ row, one: mine, other: theirs, columns }]
  })
}
