/**
 * How the table of the runs is arranged (SEE-2, #2195): each run for itself, or those of a conversation or of a case together, which columns stand in it, how
 * wide, and by which of them the rows go. It stands in the address beside the filter, so a link and "back" show the same table. The columns stand there only
 * when they are not those that the person keeps: when they come from a view or from the link of somebody else.
 */
import type { Answer, CallInput } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'

type Query = NonNullable<CallInput<'runs.rows'>['query']>
export type Row = Answer<'runs.rows'>['rows'][number]
export type RowsBy = NonNullable<Query['rows']>
export type Sort = NonNullable<Query['sort']>
export type Order = NonNullable<Query['order']>
export type Look = Answer<'run_look.get'>
export type ColumnId = Look['offered']['run'][number]
export interface Column {
  id: ColumnId
  /** In points of the screen. Null: as wide as it needs to be. */
  width: number | null
}
export type ViewLook = NonNullable<Answer<'run_views.list'>['views'][number]['look']>

export interface Arranged {
  rows: RowsBy
  sort: Sort
  order: Order
  /** Null: those that the person keeps. */
  columns: readonly Column[] | null
}

export const ROWS_BY = ['run', 'conversation', 'case'] as const satisfies readonly RowsBy[]
export const SORTS = ['at', 'worked', 'waited', 'first_word', 'cost', 'saved', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'tool_calls', 'score', 'severity', 'runs', 'errors'] as const satisfies readonly Sort[]
export const USUAL: Arranged = { rows: 'run', sort: 'at', order: 'desc', columns: null }
/** What the Runtime takes as a width. */
export const [NARROWEST, WIDEST] = [48, 1200]

/** As it stands in an address: `tokens:120,cost`. */
export const columnsText = (columns: readonly Column[]): string => columns.map(({ id, width }) => (width === null ? id : `${id}:${width}`)).join()

function columnsIn(text: string | null): Column[] | null {
  if (!text) return null
  const columns: Column[] = []
  for (const one of text.split(',')) {
    const [id = '', wide] = one.split(':')
    const width = wide !== undefined && /^\d{1,4}$/.test(wide) ? Math.min(Math.max(Number(wide), NARROWEST), WIDEST) : null
    if (/^[a-z_]{1,30}$/.test(id) && !columns.some((other) => other.id === id)) columns.push({ id: id as ColumnId, width })
  }
  return columns.length > 0 ? columns : null
}

export function arrangedOf(asked: URLSearchParams): Arranged {
  return {
    rows: ROWS_BY.find((one) => one === asked.get('rows')) ?? USUAL.rows,
    sort: SORTS.find((one) => one === asked.get('sort')) ?? USUAL.sort,
    order: asked.get('order') === 'asc' ? 'asc' : USUAL.order,
    columns: columnsIn(asked.get('columns')),
  }
}

/** The words of the address, of what is not as usual. */
export const wordsOf = ({ rows, sort, order, columns }: Arranged): Record<string, string> => ({
  ...(rows !== USUAL.rows && { rows }), ...(sort !== USUAL.sort && { sort }), ...(order !== USUAL.order && { order }), ...(columns && { columns: columnsText(columns) }),
})

/** As a view arranges it. One that says nothing of that leaves everything as usual. */
export const arrangedBy = (look: ViewLook | null): Arranged => (look ? { rows: look.rows, sort: look.sort, order: look.order, columns: look.columns } : USUAL)

export const isSameLook = (look: ViewLook | null, arranged: Arranged): boolean => JSON.stringify(wordsOf(arrangedBy(look))) === JSON.stringify(wordsOf(arranged))

/** The columns that stand there: those of the address, or those that the person keeps. What is not shown to somebody, or does not exist for these rows, is left out. */
export function columnsShown({ rows, columns }: Arranged, look: Look | undefined): readonly Column[] {
  const offered: readonly ColumnId[] = look?.offered[rows] ?? FEWEST
  const wanted = columns?.filter(({ id }) => offered.includes(id)) ?? []
  return wanted.length > 0 ? wanted : (look?.columns[rows] ?? FEWEST.map((id) => ({ id, width: null })))
}
/** As long as nobody knows what the person keeps: everybody sees these. */
const FEWEST: readonly ColumnId[] = ['name', 'agent', 'state']

/** By which number the rows go after a press on the name of a column. Null: they cannot go by it. */
export function sortOf(column: ColumnId, rows: RowsBy): Sort | null {
  if (column === (rows === 'run' ? 'begun' : 'last')) return 'at'
  return column === 'begun' || column === 'last' ? null : (SORTS.find((one) => one === column) ?? null)
}

/** The largest first, and with one more press the smallest. */
export const sortedBy = ({ sort, order }: Pick<Arranged, 'sort' | 'order'>, next: Sort): Pick<Arranged, 'sort' | 'order'> => ({ sort: next, order: sort === next && order === 'desc' ? 'asc' : 'desc' })

/** The same columns with one of them at another place. */
export function moved<T>(all: readonly T[], from: number, to: number): T[] {
  const next = [...all]
  const [one] = next.splice(from, 1)
  next.splice(Math.min(Math.max(to, 0), next.length), 0, one!)
  return next
}

/** So wide each column wants to be, and so narrow it can get before the table goes sideways: in points of the screen. "At least" stands in one line in the narrowest one, in German too. */
const WIDTHS: Readonly<Record<ColumnId, readonly [usual: number, least: number]>> = {
  name: [230, 168], state: [150, 136], begun: [150, 104], last: [150, 104], ended: [150, 104], runs: [84, 72], errors: [96, 84], agent: [180, 120], package: [130, 100], version: [92, 72], agents: [160, 110], models: [160, 110], tools: [180, 120],
  tool_calls: [108, 98], worked: [104, 80], waited: [120, 98], first_word: [108, 98], cost: [104, 84], saved: [112, 92], tokens: [108, 98], tokens_in: [108, 98], tokens_cached: [112, 98], tokens_out: [108, 98], tokens_thinking: [120, 100],
  score: [96, 80], severity: [130, 96], mark: [120, 92], error: [170, 120], started_by: [150, 110], person: [150, 110], tags: [140, 100], cost_centre: [130, 100], choices: [150, 110], channel: [120, 92], language: [110, 92], files: [72, 64], case: [150, 110], conversation: [180, 120],
}

/**
 * The widths for the room that there is: a width that a person chose stays, and the others share what is left. With too little room, they get narrower until
 * they can not any more, and then the table is wider than its place.
 */
export function widthsFor(columns: readonly Column[], room: number): number[] {
  const chosen = columns.reduce((sum, { width }) => sum + (width ?? 0), 0)
  const free = columns.filter(({ width }) => width === null)
  const sumOf = (at: 0 | 1): number => free.reduce((sum, { id }) => sum + WIDTHS[id][at], 0)
  const [usual, least, left] = [sumOf(0), sumOf(1), room - chosen]
  const widthOf = (id: ColumnId): number => {
    const [wide, narrow] = WIDTHS[id]
    if (left >= usual) return wide * (left / usual)
    return left <= least ? narrow : narrow + (wide - narrow) * ((left - least) / (usual - least))
  }
  return columns.map(({ id, width }) => Math.floor(width ?? widthOf(id)))
}

export const columnName = ({ t }: Pick<Texts, 't'>, id: ColumnId): string => t(`runs.column.${id}` as TextKey)
/** The same in a table of such rows, and wherever its columns are chosen: the newest run of a conversation is its last message. */
export const nameOfColumn = (texts: Pick<Texts, 't'>, id: ColumnId, by: RowsBy): string => (id === 'last' && by === 'conversation' ? texts.t('runs.column.last.conversation') : columnName(texts, id))

/**
 * Where a page of rows begins, as the route takes it. An address from before the table has the place of a list in it, `<time>~<id>`: it goes on behind the same
 * run, with the runs that there were then.
 */
export function afterOf(before: string): string | undefined {
  if (before === '') return undefined
  const [at = '', id = '', ...rest] = before.split('~')
  return rest.length === 0 && id !== '' ? `${at}~~${at}~${id}` : before
}
