/** Whether an organisation is halted: nothing of it starts, and what runs is stopped. Imports nothing of the modules that ask. */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'

/** Why nothing of the transaction's organisation may run: an operator suspended it (OPS-13), or its own key does not open its data any more (CTL-9). */
export async function orgHalted(tx: OrgTx): Promise<'org_suspended' | 'own_key_refused' | null> {
  const [org] = await tx.named('runners.org_halted')<{ why: 'org_suspended' | 'own_key_refused' | null }>`
    select case when suspended_at is not null then 'org_suspended' when key_locked_at is not null then 'own_key_refused' end as why from organizations where id = ${tx.orgId}`
  return org?.why ?? null
}

export const orgSuspended = async (tx: OrgTx): Promise<boolean> => (await orgHalted(tx)) !== null

/** The same as an error for whoever asked. */
export async function mustNotBeHalted(tx: OrgTx): Promise<void> {
  const why = await orgHalted(tx)
  if (why) throw new ApiError(why)
}
