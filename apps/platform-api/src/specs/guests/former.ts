import type { OrgTx, SqlFragment } from '@nexgile/db'
import { hasAccount } from '../../modules/identity/has-account.ts'

/**
 * Whether the person of `column` has left: they are no member of the organisation and no guest of it, or they deleted their account.
 * Somebody from outside can look after a work item, a test or a view of their own (SGN-10), and is no former member then.
 */
export const HAS_LEFT = (tx: OrgTx, column: SqlFragment): SqlFragment => tx.fragment`
  (not (${hasAccount(tx, column)}) or (not exists (select 1 from memberships hm where hm.org_id = ${tx.orgId} and hm.user_id = ${column})
    and not exists (select 1 from org_guests hg where hg.org_id = ${tx.orgId} and hg.user_id = ${column} and hg.ended_at is null)))`
