/**
 * DOR-8 (#2313): `noteRead` sees the tickets that were just read for the copy, by a run every five minutes or by a look at a few of them. It
 * asks no tracker anything: it takes the few that changed within a day and may hold something for an agent which no webhook told, and has
 * them looked at (lost.ts). With a webhook that works there is nothing left to take.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReadTicket } from '../../trackers/client.ts'
import { productOf } from '../../trackers/products.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import { HEARD_AFTER_END_MS, textDigest, TOO_LATE_MS } from './news.ts'
import { enqueueLook, type LookPayload } from './queue.ts'
import { agentProject, commentsTold, isOwn, newestRuns, placeOf, ticketsAtWork, type AgentProject, type AgentRun } from './store.ts'

/** A webhook may be on its way still. */
const LOOK_AFTER_MS = 30_000
/** Tickets of one job. */
export const LOOKS_MAX = 50

type OfTracker = Pick<TrackerRow, 'id' | 'kind' | 'address' | 'externalId'>

/** Since when it counts what somebody did to a ticket: the ways were on then. */
export const countsFrom = (settings: Pick<AgentProject, 'updatedAt'> | null, now: Date): number => Math.max(now.getTime() - TOO_LATE_MS, settings?.updatedAt.getTime() ?? 0)
export const isRecent = (run: Pick<AgentRun, 'state' | 'roundAt'> | undefined, now: Date): boolean => run !== undefined && (run.state === 'working' || now.getTime() - run.roundAt.getTime() < HEARD_AFTER_END_MS)

/** A run of the copy is over. A ticket that went to another place is in no list of what changed, so those with an agent at work are looked for by name. */
export async function noteAtWork(tx: OrgTx, tracker: OfTracker, now: Date): Promise<void> {
  if ((await ticketsAtWork(tx, tracker.id, 1)).length > 0) await enqueueLook(tx, { trackerId: tracker.id, given: [], ended: [], comments: [], texts: [], atWork: true, failures: 0 }, now)
}

/** `tickets`: as they were read a moment ago, in the transaction that keeps them. */
export async function noteRead(tx: OrgTx, tracker: OfTracker, tickets: readonly ReadTicket[], now: Date): Promise<void> {
  const talk = productOf(tracker.kind).talk
  const fresh = talk ? tickets.filter((t) => t.changedAt.getTime() >= now.getTime() - TOO_LATE_MS) : []
  if (!talk || fresh.length === 0) return
  const settings = await agentProject(tx, tracker.id)
  const address = placeOf(tracker)
  const ids = fresh.map((t) => t.externalId)
  const runs = await newestRuns(tx, address, ids)
  if (!settings?.assigned && !settings?.mentioned && runs.size === 0) return
  const accounts = settings?.accounts ?? []
  const told = await commentsTold(tx, address, ids, (id) => talk.copyId?.(id) ?? id)
  const from = countsFrom(settings, now)

  const find: Pick<LookPayload, 'given' | 'ended' | 'comments' | 'texts'> = { given: [], ended: [], comments: [], texts: [] }
  for (const t of fresh) {
    const run = runs.get(t.externalId)
    const [works, isOurs] = [run?.state === 'working', isOwn(accounts, t.assigneeId) || isOwn(accounts, t.agentId)]
    if (works && ((run!.how === 'assigned' && !isOurs) || t.category === 'done')) find.ended.push(t.externalId)
    if (!works && settings?.assigned === true && isOurs && t.category !== 'done' && t.changedAt.getTime() >= from) find.given.push(t.externalId)
    if (works && run!.textDigest !== textDigest(t)) find.texts.push({ id: t.externalId, digest: textDigest(t) })
    const since = isRecent(run, now) ? Math.max(run!.roundAt.getTime(), now.getTime() - TOO_LATE_MS) : settings?.mentioned ? from : Infinity
    const names = (body: string) => accounts.some((a) => body.includes(a.name) || (a.handle !== null && body.includes(a.handle)))
    if (t.comments?.read.some((c) => c.createdAt.getTime() >= since && !c.app && !accounts.some((a) => a.name === c.author) && !told.has(c.externalId) && (isRecent(run, now) || names(c.body)))) find.comments.push(t.externalId)
  }
  const all = [...new Set([...find.given, ...find.ended, ...find.comments, ...find.texts.map((t) => t.id)])]
  for (let i = 0; i < all.length; i += LOOKS_MAX) {
    const some = new Set(all.slice(i, i + LOOKS_MAX))
    await enqueueLook(tx, { trackerId: tracker.id, given: find.given.filter((id) => some.has(id)), ended: find.ended.filter((id) => some.has(id)), comments: find.comments.filter((id) => some.has(id)), texts: find.texts.filter((t) => some.has(t.id)), failures: 0 }, new Date(now.getTime() + LOOK_AFTER_MS))
  }
}
