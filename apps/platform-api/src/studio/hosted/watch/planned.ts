/** Work on a hosted Runtime that is announced (RDY-8): by an operator, or by the platform itself before a change that takes long (RDY-7). */
import type { OrgTx } from '@nexgile/db'
import { whoHears } from '../real/who.ts'
import { holdWatched } from './store.ts'
import { putMessage, runtimeOf, type TellEnv } from './tell.ts'

/** Work of ours that is said at least three days before: to the Owners and Admins, and to the customer's own address. Its id; null: the same is announced already. `madeBy`: null when the platform announces it itself, before a change that takes long. */
export async function planWork(tx: OrgTx, env: TellEnv, hostedId: string, { begins, ends, note, madeBy }: { begins: Date; ends: Date; note: string; madeBy: string | null }): Promise<string | null> {
  const watched = await holdWatched(tx, hostedId)
  if (!watched) return null
  const id = Bun.randomUUIDv7()
  const made = await tx.named('studio.hosted.operator_plan')<{ id: string }>`
    insert into studio_hosted_windows (org_id, id, hosted_id, kind, from_at, until_at, note, made_at, made_by) select ${tx.orgId}, ${id}, ${hostedId}, 'planned', ${begins}, ${ends}, ${note}, ${new Date(env.now())}, ${madeBy}
    where not exists (select 1 from studio_hosted_windows where org_id = ${tx.orgId} and hosted_id = ${hostedId} and kind = 'planned' and from_at = ${begins} and until_at = ${ends}) returning id`
  if (made.length === 0) return null
  const [from, until] = [begins.toISOString(), ends.toISOString()]
  const recipients = await whoHears(tx, watched.orderedBy)
  const key = `studio:hosted:planned:${id}`
  if (recipients.length > 0) await env.notifier.notify(tx, { type: 'studio.hosted.planned', orgId: tx.orgId, recipients, actorId: null, dedupeKey: key, payload: { hostedId, from, until } })
  const runtime = runtimeOf(env.config, watched)
  if (watched.tellEmail)
    await env.notifier.notify(tx, { type: 'studio.hosted.elsewhere', orgId: tx.orgId, recipients: { email: watched.tellEmail }, actorId: null, dedupeKey: `${key}:${watched.tellEmail}`, payload: { runtime, what: 'planned', from, until, minutes: 0 } })
  await putMessage(tx, env, watched, { type: 'runtime.work.planned', data: { runtime, from, until, note } })
  return id
}

/** What the platform announced for this moment does not come then. What has begun stays: its minutes are counted. */
export async function dropPlanned(tx: OrgTx, hostedId: string, begins: Date, now: number): Promise<void> {
  await tx.named('studio.hosted.plan_dropped')`delete from studio_hosted_windows where org_id = ${tx.orgId} and hosted_id = ${hostedId} and kind = 'planned' and made_by is null and from_at = ${begins} and from_at > ${new Date(now)}`
}
