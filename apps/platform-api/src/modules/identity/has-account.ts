/**
 * Whoever deleted their account stays a member of their organisations for the days in which support can bring it back
 * (privacy/account.ts), and cannot sign in: they have no access, nothing waits for them, and nobody can be given anything.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** The condition that `userId`, a person as SQL, has not deleted their account. */
export const hasAccount = (tx: OrgTx, userId: SqlFragment): SqlFragment => tx.fragment`not exists (select 1 from users gone where gone.id = ${userId} and gone.deleted_at is not null)`
