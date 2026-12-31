/** Who does something with a hosted Runtime when no person does, and who hears of it (RDY-6). */
import { forNobody, type OrgTx } from '@nexgile/db'
import { ORG_ROLES, roleAllows } from '@nexgile/platform-client'
import { textList } from '../../lists.ts'

export const HOSTED_ACTOR = { type: 'system' as const, id: 'studio.hosted' }

const LOOK_AFTER = ORG_ROLES.filter((role) => roleAllows(role, 'studio.runtime.manage'))

/** The Owners and Admins, and whoever ordered it. */
export async function whoHears(tx: OrgTx, askedBy: string | null): Promise<string[]> {
  const rows = await forNobody(tx, () => tx.named('studio.hosted.who_hears')<{ id: string }>`
    select user_id::text as id from memberships where org_id = ${tx.orgId} and (role = any(${textList(tx, LOOK_AFTER)}) or user_id = ${askedBy}) and (ends_at is null or ends_at > now()) order by 1`)
  return rows.map(({ id }) => id)
}
