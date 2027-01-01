/**
 * What budgets need once a minute (CTL-2, docs/cloud/budgets.md):
 *
 * - Somebody joined or left a group that has a budget, here or in the company's directory: runners ask again, so that the budget holds for them within minutes,
 *   also in work that goes on. A new question reads the groups by itself, so nothing else has to follow them.
 * - Whoever was asked first for more did not answer: the others are asked too. What was given for a while is over: runners ask again.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Notifier } from '../../notifications/notify.ts'
import { lookAfterAsks } from './asks.ts'
import { rulesChanged } from './budget-store.ts'
import { membershipsOf } from './spend-groups.ts'
import { lockSpend } from './spend.ts'

export interface SpendMinuteDeps {
  db: Db
  on(orgId: string): boolean
  notifier: Notifier
  now(): Date
}

/** Who is in which group now, in one word. */
async function groupsMark(tx: OrgTx): Promise<string | null> {
  const [row] = await tx.named('spend.groups_who')<{ mark: string | null }>`
    select case when exists (select 1 from spend_group_budgets where org_id = ${tx.orgId}) then
      (select md5(coalesce(string_agg(g.user_id::text || g.group_id::text, ',' order by g.user_id, g.group_id), '')) from (${membershipsOf(tx, null)}) g) end as mark`
  return row!.mark
}

/** Whether somebody joined or left since the last look. The first look after the first budget counts as a change: somebody may have joined since. */
async function followGroups(tx: OrgTx): Promise<boolean> {
  const [was] = await tx.named('spend.groups_seen')<{ mark: string | null }>`select groups_mark as mark from spend_orgs where org_id = ${tx.orgId}`
  const mark = await groupsMark(tx)
  if (!was || was.mark === mark) return false
  await lockSpend(tx)
  await tx.named('spend.groups_remember')`update spend_orgs set groups_mark = ${mark} where org_id = ${tx.orgId}`
  if (mark === null) return false
  await rulesChanged(tx)
  return true
}

export async function runSpendMinute(o: SpendMinuteDeps): Promise<{ moved: number; told: number; over: number }> {
  const orgs = await o.db.system('usage.meter', (tx) => tx.named('spend.minute_orgs')<{ orgId: string }>`
    select org_id::text as "orgId" from spend_group_budgets union select org_id::text from spend_requests where not is_over`)
  const out = { moved: 0, told: 0, over: 0 }
  const failed: unknown[] = []
  for (const { orgId } of orgs) {
    if (!o.on(orgId)) continue
    try {
      const { moved, told, over } = await o.db.withOrg(orgId, async (tx) => ({ moved: await followGroups(tx), ...(await lookAfterAsks({ now: o.now(), notifier: o.notifier }, tx)) }), { name: 'spend.minute' })
      out.moved += Number(moved)
      out.told += told
      out.over += over
    } catch (error) {
      failed.push(error)
    }
  }
  // Nobody waits because another organisation's turn failed
  if (failed.length > 0) throw new AggregateError(failed, `the minute of the budgets failed for ${failed.length} of ${orgs.length} organisations`)
  return out
}
