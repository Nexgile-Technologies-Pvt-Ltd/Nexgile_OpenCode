/**
 * The name of whoever approved, reopened, sent back, decided or froze something (#1323). A name is read from `users`, whose row a member of an
 * organisation sees only while the person is one too. What they decided stays, so its name stays readable as long as the
 * account exists: `decider_name` (migration 0373) answers the name alone, and only for people with such a record here.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** `name` as it was joined from `users`, or the name kept with what the person `id` decided. */
export const deciderName = (tx: OrgTx, name: SqlFragment, id: SqlFragment): SqlFragment => tx.fragment`left(coalesce(${name}, decider_name(${id})), 200)`
