/**
 * What a table of runs can show (SEE-2, #2195): the rows, the columns, and by which numbers the rows go. The table of the Console, the file that somebody
 * saves and the view that they keep all name them as they stand here.
 */
import { type KeptColumn, ROW_NUMBERS, ROWS_BY, type RowsBy, type RowSort, type ViewLook } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { seesAllRuns } from './may-see.ts'

export const SORTS = ['at', ...ROW_NUMBERS] as const satisfies readonly RowSort[]
export const ORDERS = ['desc', 'asc'] as const

/** The rows, and in which order they come: as they stand in an address, beside the fields of the filter. */
export const ARRANGED = {
  /** Each run for itself, or the runs of a conversation or of a case together in one row. */
  rows: z.enum(ROWS_BY).optional(),
  /** `at`: by the time at which the run was made, or the newest one of the row. */
  sort: z.enum(SORTS).optional(),
  /** `desc`: the newest or the largest first. What nobody has told comes last in both. */
  order: z.enum(ORDERS).optional(),
} as const

/** All of them, in the order in which somebody chooses from them. `only`: the rows that have it, when others have nothing for it. */
export const COLUMNS = {
  name: {}, state: {}, begun: {}, last: { only: ['conversation', 'case'] }, ended: {}, runs: { only: ['conversation', 'case'] }, errors: { only: ['conversation', 'case'] },
  agent: {}, package: {}, version: {}, agents: {}, models: {}, tools: {}, tool_calls: {},
  worked: {}, waited: {}, first_word: {}, cost: { isHidden: true }, saved: { isHidden: true }, tokens: {}, tokens_in: {}, tokens_cached: {}, tokens_out: {}, tokens_thinking: {},
  score: { isHidden: true }, mark: { isHidden: true }, severity: { isHidden: true }, error: {}, started_by: { isHidden: true }, person: { isHidden: true }, tags: { isHidden: true }, cost_centre: { isHidden: true }, choices: {},
  channel: {}, language: {}, files: {}, case: {}, conversation: {},
} as const satisfies Record<string, { only?: readonly RowsBy[]; /** Whoever has only a role that a package names does not see it. */ isHidden?: true }>
export type Column = keyof typeof COLUMNS
export const COLUMN_IDS = Object.keys(COLUMNS) as [Column, ...Column[]]

/** Who has not chosen others sees these. */
export const USUAL_COLUMNS: Record<RowsBy, readonly Column[]> = {
  run: ['name', 'agent', 'version', 'begun', 'worked', 'cost', 'tools', 'state'],
  conversation: ['name', 'last', 'runs', 'tokens', 'first_word', 'score', 'cost'],
  case: ['name', 'agent', 'last', 'runs', 'worked', 'cost', 'state'],
}

const Column = z.strictObject({
  id: z.enum(COLUMN_IDS),
  /** In points of the screen. Null or left out: as wide as it needs to be. */
  width: z.int().min(48).max(1200).nullable().default(null),
})
/** From the left to the right. */
export const Columns = z.array(Column).min(1).max(COLUMN_IDS.length).refine((columns) => new Set(columns.map(({ id }) => id)).size === columns.length, 'names one of them twice')

/** What these rows can show to somebody. */
export function columnsFor(caller: Caller, area: string, by: RowsBy): Column[] {
  const seesAll = seesAllRuns(caller, area)
  return COLUMN_IDS.filter((id) => {
    const { only, isHidden }: { only?: readonly RowsBy[]; isHidden?: true } = COLUMNS[id]
    return (seesAll || !isHidden) && (only === undefined || only.includes(by))
  })
}

const isHiddenFor = (caller: Caller, area: string, sort: RowSort): boolean => sort !== 'at' && 'isHidden' in COLUMNS[sort] && !seesAllRuns(caller, area)

/** Of a number that is not shown to somebody, the order of the rows would tell it. */
export function checkSort(caller: Caller, area: string, sort: RowSort): void {
  if (!isHiddenFor(caller, area, sort)) return
  throw new HttpError('forbidden', 'A role that only a package names does not show the cost, the savings, the score or the severity of a run, so the rows cannot go by them.', { reason: 'not_shown', fields: [{ field: 'sort', message: 'is a number that is not shown to you' }] })
}

const isColumn = (id: string): id is Column => Object.hasOwn(COLUMNS, id)
/** Of the columns that somebody has kept, those that this version knows, that these rows have, and that the caller may see. */
export function shownColumns(caller: Caller, area: string, by: RowsBy, kept: readonly KeptColumn[]): Array<{ id: Column; width: number | null }> {
  const offered = columnsFor(caller, area, by)
  return kept.flatMap(({ id, width }) => (isColumn(id) && offered.includes(id) ? [{ id, width }] : []))
}

/** Nobody chooses a column that is not shown to them, and none that these rows do not have. */
export function checkColumns(caller: Caller, area: string, by: RowsBy, columns: ReadonlyArray<{ id: Column }>, field: string): void {
  for (const [at, { id }] of columns.entries()) {
    const { only, isHidden }: { only?: readonly RowsBy[]; isHidden?: true } = COLUMNS[id]
    if (only && !only.includes(by)) throw new HttpError('bad_request', `Rows by ${by} do not have the column "${id}".`, { fields: [{ field: `${field}.${at}.id`, message: `is not a column of rows by ${by}` }] })
    if (isHidden && !seesAllRuns(caller, area)) throw new HttpError('forbidden', `A role that only a package names does not show "${id}".`, { reason: 'not_shown', fields: [{ field: `${field}.${at}.id`, message: 'is a column that is not shown to you' }] })
  }
}

/** How a view arranges the table. */
export const KeptLook = z.strictObject({
  rows: z.enum(ROWS_BY),
  sort: z.enum(SORTS),
  order: z.enum(ORDERS),
  /** Null: those that each person sees anyway. */
  columns: Columns.nullable(),
})
export const ShownLook = KeptLook.extend({
  columns: z.array(Column).nullable(),
  /** So many columns of the view are not shown to the caller. */
  hidden: z.int(),
})

export function checkLook(caller: Caller, area: string, look: z.output<typeof KeptLook>): void {
  checkSort(caller, area, look.sort)
  checkColumns(caller, area, look.rows, look.columns ?? [], 'look.columns')
}

/** A view that somebody shares, as the caller may see it: without the columns that are not theirs, and by time where its number is not shown to them. */
export function shownLook(caller: Caller, area: string, look: ViewLook): z.input<typeof ShownLook> {
  const by = ROWS_BY.find((one) => one === look.rows) ?? 'run'
  const sort = SORTS.find((one) => one === look.sort && !isHiddenFor(caller, area, one))
  const columns = look.columns && shownColumns(caller, area, by, look.columns)
  return { rows: by, sort: sort ?? 'at', order: sort ? (ORDERS.find((one) => one === look.order) ?? 'desc') : 'desc', columns: columns?.length ? columns : null, hidden: (look.columns?.length ?? 0) - (columns?.length ?? 0) }
}
