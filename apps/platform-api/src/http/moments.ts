/** Moments in the cursors of lists. */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/**
 * A moment for the cursor of a list, with the microseconds that the database has and a `Date` does not (#2538). Everything that one transaction
 * wrote has the same moment: after one that was cut to milliseconds, a page leaves out what else came in it, or shows it again without an end.
 */
export const momentOf = (tx: Pick<OrgTx, 'fragment'>, column: SqlFragment): SqlFragment => tx.fragment`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

const MOMENT = /^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}(?:\d{3})?Z$/

/** Whether a cursor says a moment as `momentOf` writes it, or with milliseconds, as an earlier release did. */
export function isMoment(said: unknown): said is string {
  if (typeof said !== 'string' || !MOMENT.test(said)) return false
  const at = new Date(said)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 23) === said.slice(0, 23)
}
