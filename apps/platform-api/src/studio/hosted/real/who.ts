/** Who does something with a hosted Runtime when no person does, and who hears of it (RDY-6). */
import { forNobody, type OrgTx } from '@nexgile/db'
import { memberMay } from '../../../authz/own-roles.ts'

export const HOSTED_ACTOR = { type: 'system' as const, id: 'studio.hosted' }

/** Those who look after the Runtimes, and whoever ordered it. */
export async function whoHears(tx: OrgTx, askedBy: string | null): Promise<string[]> {
  const rows = await forNobody(tx, () => tx.named('studio.hosted.who_hears')<{ id: string }>`
    select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and (${memberMay(tx, 'studio.runtime.manage')} or m.user_id = ${askedBy}) and (m.ends_at is null or m.ends_at > now()) order by 1`)
  return rows.map(({ id }) => id)
}
