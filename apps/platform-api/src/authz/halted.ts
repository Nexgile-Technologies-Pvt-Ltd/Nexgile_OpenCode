/** Whether an organisation is halted: nothing of it starts, and what runs is stopped. Imports nothing of the modules that ask. */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import type { JobHandler } from '../jobs/registry.ts'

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

/**
 * In a question over several organisations: whether the one in the column `orgId` is open, which is neither halted nor deleted. What the platform does by the
 * clock leaves the others out, as those with its switch off, so that it asks no database, no model and no other system for them, and sends nothing.
 */
export const isOpenOrg = (tx: Pick<Tx, 'fragment'>, orgId: SqlFragment): SqlFragment =>
  tx.fragment`exists (select 1 from organizations open_org where open_org.id = ${orgId} and open_org.deleted_at is null and open_org.suspended_at is null and open_org.key_locked_at is null)`

/** Whether the transaction's organisation is neither halted nor deleted. */
export const isOrgOpen = async (tx: OrgTx): Promise<boolean> => (await tx.named('jobs.org_is_open')<{ is: boolean }>`select ${isOpenOrg(tx, tx.fragment`${tx.orgId}::uuid`)} as is`)[0]!.is

/**
 * For a job by which the platform works for an organisation by itself: what was ordered before the organisation was halted or deleted does nothing. The next
 * look at the clock hands it on again when the organisation goes on.
 */
export const unlessHalted = (handler: JobHandler): JobHandler => async (payload, ctx) => {
  if (ctx.orgId && !(await ctx.db.withOrg(ctx.orgId, isOrgOpen, { name: 'jobs.org_is_open' }))) return
  await handler(payload, ctx)
}
