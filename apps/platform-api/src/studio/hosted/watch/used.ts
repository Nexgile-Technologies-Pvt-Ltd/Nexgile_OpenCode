/**
 * What a hosted Runtime takes beside its limits (RDY-8; `apps/agent-runtime/src/whole-part.ts` counts it): the machine says it each minute, in numbers alone. The Owners hear at 80 and at 100 percent, once for each time
 * that it comes there and at most once in a day.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_HOSTED_MOST, STUDIO_HOSTED_USES, type StudioHostedSize, type StudioHostedUse } from '@nexgile/platform-client'
import { z } from 'zod'
import { isOwnerRow } from '../../../authz/own-roles.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import { DAY } from './rule.ts'

const N = z.number().int().min(0)
/** As the machine says it. A field that is not here is no part of what we are told, and is not kept (docs/agents/hosted-runtime.md#what-we-see). */
export const HostedUsed = z.object({
  runs: z.object({ now: N, most: N, waiting: N, limit: N }), bytes: z.object({ now: N.nullable(), limit: N }), people: z.object({ now: N, limit: N }), calls: z.object({ most: N, refused: N, limit: N }),
})
export type HostedUsed = z.infer<typeof HostedUsed>

type Told = Partial<Record<StudioHostedUse, { level: 80 | 100; at: string }>>

/** In percent, cut. Null: nobody has counted it yet. */
export function percentOf({ runs, bytes, people, calls }: HostedUsed): Record<StudioHostedUse, number | null> {
  const of = (used: number | null, limit: number) => (used === null || limit === 0 ? null : Math.floor((used * 100) / limit))
  return { runs: of(Math.max(runs.now, runs.most), runs.limit), storage: of(bytes.now, bytes.limit), people: of(people.now, people.limit), calls: of(calls.refused > 0 ? calls.limit : calls.most, calls.limit) }
}

/** Whether people hear of it now, and what is known then. */
export function crossings(before: Told, percent: Record<StudioHostedUse, number | null>, now: number): { told: Told; news: Array<{ what: StudioHostedUse; level: 80 | 100 }> } {
  const told: Told = {}
  const news: Array<{ what: StudioHostedUse; level: 80 | 100 }> = []
  for (const what of STUDIO_HOSTED_USES) {
    const was = before[what]
    const is = percent[what]
    const level = is === null ? null : is >= 100 ? 100 : is >= 80 ? 80 : null
    // it can go up and down around the line: only well below it, and not on the same day, it is news again
    if (level === null) {
      if (was && (is === null || is >= 70 || now - Date.parse(was.at) < DAY)) told[what] = was
    } else if (was && was.level >= level) told[what] = was
    else {
      told[what] = { level, at: new Date(now).toISOString() }
      news.push({ what, level })
    }
  }
  return { told, news }
}

/** Writes down what the machine said, and tells the Owners what is new. */
export async function hearUsed(tx: OrgTx, notifier: Notifier, hostedId: string, used: HostedUsed, now: number): Promise<void> {
  await tx.named('studio.hosted.used_first')`insert into studio_hosted_watch (org_id, hosted_id) values (${tx.orgId}, ${hostedId}) on conflict do nothing`
  const [row] = await tx.named('studio.hosted.used_before')<{ told: Told }>`select used_told as told from studio_hosted_watch where org_id = ${tx.orgId} and hosted_id = ${hostedId} for no key update`
  if (!row) return
  const { told, news } = crossings(row.told, percentOf(used), now)
  await tx.named('studio.hosted.set_used')`
    update studio_hosted_watch set used = ${JSON.stringify(used)}::text::jsonb, used_at = ${new Date(now)}, used_told = ${JSON.stringify(told)}::text::jsonb where org_id = ${tx.orgId} and hosted_id = ${hostedId}`
  if (news.length === 0) return
  const owners = await forNobody(tx, () => tx.named('studio.hosted.owners')<{ id: string }>`select m.user_id::text as id from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} and (m.ends_at is null or m.ends_at > now()) order by 1`)
  for (const { what, level } of news) {
    await notifier.notify(tx, { type: 'studio.hosted.limit', orgId: tx.orgId, recipients: owners.map(({ id }) => id), actorId: null, dedupeKey: `studio:hosted:limit:${hostedId}:${what}:${told[what]!.at}`, payload: { hostedId, what, level } })
  }
}

/** Why it does not fit into this size. Null: it does. Runs and calls wait, or come again, so they are no reason. */
export function tooMuchFor(size: StudioHostedSize, used: HostedUsed | null): 'storage' | 'people' | null {
  if (!used) return null
  const most = STUDIO_HOSTED_MOST[size]
  if ((used.bytes.now ?? 0) >= most.bytes) return 'storage'
  return used.people.now > most.people ? 'people' : null
}
