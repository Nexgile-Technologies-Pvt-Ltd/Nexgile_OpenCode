/**
 * What a table of runs can show (SEE-2, #2195): the rows, the columns, and by which numbers the rows go. The table of the Console, the file that somebody
 * saves and the view that they keep all name them as they stand here.
 */
import { ROW_NUMBERS, ROWS_BY, type RowsBy, type RowSort } from '@nexgile/agent-runtime/store'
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
  score: { isHidden: true }, mark: { isHidden: true }, error: {}, started_by: { isHidden: true }, person: { isHidden: true }, tags: { isHidden: true }, cost_centre: { isHidden: true },
  channel: {}, language: {}, files: {}, case: {}, conversation: {},
} as const satisfies Record<string, { only?: readonly RowsBy[]; /** Whoever has only a role that a package names does not see it. */ isHidden?: true }>
export type Column = keyof typeof COLUMNS
export const COLUMN_IDS = Object.keys(COLUMNS) as [Column, ...Column[]]

/** What these rows can show to somebody. */
export function columnsFor(caller: Caller, area: string, by: RowsBy): Column[] {
  const seesAll = seesAllRuns(caller, area)
  return COLUMN_IDS.filter((id) => {
    const { only, isHidden }: { only?: readonly RowsBy[]; isHidden?: true } = COLUMNS[id]
    return (seesAll || !isHidden) && (only === undefined || only.includes(by))
  })
}

/** Of a number that is not shown to somebody, the order of the rows would tell it. */
export function checkSort(caller: Caller, area: string, sort: RowSort): void {
  if (sort === 'at' || sort === 'runs' || sort === 'errors' || !('isHidden' in COLUMNS[sort]) || seesAllRuns(caller, area)) return
  throw new HttpError('forbidden', 'A role that only a package names does not show the cost, the savings or the score of a run, so the rows cannot go by them.', { reason: 'not_shown', fields: [{ field: 'sort', message: 'is a number that is not shown to you' }] })
}
