/**
 * What a Runtime tells of what went wrong and of the changes that it tries (QUA-5). `../runtimes/link-service.ts` calls it for a signed request; the
 * messages are `packages/agent-spec/src/improve/orders.ts`. What is told of an order that is over is not kept.
 */
import { compareChange, type GroupsProgress, GroupsReportSchema, type ImproveProgress, ImproveReportSchema, type ImproveState, ImproveStateSchema } from '@nexgile/agent-spec/improve'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { OrderKeeper } from '../runtimes/orders.ts'
import { changeEnded, type FindingsEnv, type LookedEnv, takeLook } from './findings.ts'
import type { FindingPlace } from './findings-store.ts'
import { STATE_LABEL } from './store.ts'

/** The order is held for the answer that may come in this moment. An older message can arrive after a newer one, and what was spent never becomes less. */
export async function storeGroupsProgress(tx: OrgTx, runtimeId: string, id: string, { groups: { looked, of }, spentUsd }: GroupsProgress): Promise<void> {
  await tx.named('studio.improve.look_told')`
    with o as (select id from studio_runtime_orders where org_id = ${tx.orgId} and id = ${id} and runtime_id = ${runtimeId} and state = 'taken' for share)
    update studio_wrong_looks w set looked = least(${looked}::int, ${of}::int), cases = ${of}, cost_usd = ${spentUsd}::numeric from o where w.org_id = ${tx.orgId} and w.id = o.id and w.cost_usd <= ${spentUsd}::numeric`
}

export async function storeImproveProgress(env: { encryptForOrg: EncryptForOrg }, tx: OrgTx, runtimeId: string, id: string, { improve }: ImproveProgress): Promise<void> {
  const state = packEncrypted(await env.encryptForOrg(tx, { label: STATE_LABEL, id }, JSON.stringify(improve)))
  await tx.named('studio.improve.change_told')`
    with o as (select id from studio_runtime_orders where org_id = ${tx.orgId} and id = ${id} and runtime_id = ${runtimeId} and state = 'taken' for share)
    update studio_improvements w set state_encrypted = ${state}, cost_usd = ${improve.spentUsd}::numeric from o where w.org_id = ${tx.orgId} and w.id = o.id and w.cost_usd <= ${improve.spentUsd}::numeric`
}

export async function openState(decryptForOrg: DecryptForOrg, tx: OrgTx, id: string, state: Uint8Array): Promise<ImproveState> {
  return ImproveStateSchema.parse(JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label: STATE_LABEL, id }, unpackEncrypted(new Uint8Array(state))))))
}

/** The order as a Runtime gets it: when another program has had it before, with what that one has done and spent. */
export async function improvingGoesOn<O extends Extract<StudioLinkOrder, { do: 'groups' | 'improve' }>>(env: { decryptForOrg: DecryptForOrg }, tx: OrgTx, order: O): Promise<O> {
  if (order.do === 'groups') {
    const [row] = await tx.named('studio.improve.look_spent')<{ usd: string }>`select trim_scale(cost_usd)::text as usd from studio_wrong_looks where org_id = ${tx.orgId} and id = ${order.id}`
    return !row || row.usd === '0' ? order : { ...order, groups: { ...order.groups, spentUsd: row.usd } }
  }
  const [row] = await tx.named('studio.improve.change_state')<{ state: Uint8Array | null }>`select state_encrypted as state from studio_improvements where org_id = ${tx.orgId} and id = ${order.id}`
  return row?.state ? { ...order, improve: { ...order.improve, state: await openState(env.decryptForOrg, tx, order.id, row.state) } } : order
}

const UNREADABLE = { failed: 'could_not_run', message: 'The Runtime sent something about the end that Studio cannot read.' } as const

/** What a look has found changes the findings of the place, in the same transaction: when it is told twice, only the first time counts. */
export const groupsKeeper = (env: LookedEnv): OrderKeeper => async (tx, { id }, answer) => {
  if ('failed' in answer) return answer
  const { success, data } = GroupsReportSchema.safeParse(answer.result)
  if (!success) return UNREADABLE
  const [look] = await tx.named('studio.improve.look_end')<FindingPlace & { timeZone: string }>`
    update studio_wrong_looks w set cost_usd = greatest(cost_usd, ${data.costUsd}::numeric), ended = ${data.end} from studio_runtime_orders o where w.org_id = ${tx.orgId} and w.id = ${id} and o.org_id = w.org_id and o.id = w.id
    returning w.project_id as "projectId", o.runtime_id as "runtimeId", w.area, coalesce((select s.time_zone from studio_agent_watches s where s.org_id = w.org_id and s.id = w.watch_id), 'UTC') as "timeZone"`
  if (look) await takeLook(env, tx, look, data)
  return { result: data }
}

/** The answer of the order has everything that was tried from now on. */
export const improveKeeper = (env: FindingsEnv): OrderKeeper => async (tx, { id }, answer) => {
  if ('failed' in answer) return answer
  const { success, data } = ImproveReportSchema.safeParse(answer.result)
  if (!success) return UNREADABLE
  const { end, state } = data
  // where something is missing, there is nothing to compare, and without a way nothing is better than before: nobody has to say yes or no
  const way = state.best === null ? null : (state.ways?.[state.best] ?? null)
  const verdict = way === null ? 'same' : way.edits === null ? 'missing' : compareChange(state).verdict
  const [change] = await tx.named('studio.improve.change_end')<FindingPlace & { groupId: string }>`
    update studio_improvements w set ended = ${end}, verdict = ${verdict}, state_encrypted = null, cost_usd = greatest(cost_usd, ${state.spentUsd}::numeric)
    from studio_runtime_orders o where w.org_id = ${tx.orgId} and w.id = ${id} and o.org_id = w.org_id and o.id = w.id returning w.project_id as "projectId", o.runtime_id as "runtimeId", w.area, w.group_id as "groupId"`
  if (change) await changeEnded(env, tx, change, change.groupId, id, way === null || verdict === 'same' || verdict === 'worse' ? null : { needs: way.missing })
  return { result: data }
}
