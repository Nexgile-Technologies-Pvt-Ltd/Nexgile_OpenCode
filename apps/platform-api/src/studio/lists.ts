/**
 * Lists of ids, paths and names inside a query, for `= any(…)` and `<> all(…)`: `where case_id = any(${textList(tx, ids)})`.
 *
 * The database makes such a list once. With `in (select jsonb_array_elements_text(…))` it can choose to make it again for every row, and it
 * does so as long as its statistics do not know that a set has just got 10,000 cases: that was 17 seconds in place of half a second (#1673).
 * They go as JSON, because a JavaScript array is no parameter.
 */
import type { OrgTx } from '@nexgile/db'

export const textList = (tx: Pick<OrgTx, 'fragment'>, list: readonly string[]) => tx.fragment`array(select jsonb_array_elements_text((${{ list }}::jsonb)->'list'))`
export const uuidList = (tx: Pick<OrgTx, 'fragment'>, list: ReadonlyArray<string | null>) => tx.fragment`array(select jsonb_array_elements_text((${{ list }}::jsonb)->'list')::uuid)`
export const intList = (tx: Pick<OrgTx, 'fragment'>, list: readonly number[]) => tx.fragment`array(select jsonb_array_elements_text((${{ list }}::jsonb)->'list')::int)`
