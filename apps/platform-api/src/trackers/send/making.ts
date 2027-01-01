/**
 * JSY-2.2 (#1091): tickets that are being made of work items (`tracker_sync.making`). Jira is asked outside of a transaction,
 * and its answer can be lost after it made the ticket. So the work item is noted before, with a digest of its title:
 *
 * - while it is noted, the item gets no second ticket, and the rule for new tickets (arrivals.ts) leaves the new one alone;
 * - once the ticket is in the copy the two become a pair, also when nobody heard Jira's answer: by its id where Jira told it,
 *   else by its title, among the tickets that were made since and that no item has.
 */
import type { OrgTx } from '@nexgile/db'
import { ticketKindOf, ticketRef } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { readItem, type WorkItemRow } from '../../specs/work-items/records.ts'
import { linkTicket, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { ticketAddress } from '../client.ts'
import type { TrackerRow } from '../store.ts'
import { addPairs } from '../sync/store.ts'

/** So long a call to Jira can take. From then on its answer counts as lost. */
const CALL_MS = 60_000
/** While an answer is lost, no second ticket is made for so long at least: the next question what changed finds the first one before. */
const LOST_MS = 10 * 60_000
const KEPT_MS = 24 * 3_600_000
/** So long after that the copy is looked at again. */
const LOOK_MS = 60_000
/** Items that are noted at once. */
export const MAKING_AT_ONCE = 200
/** Clocks differ. */
export const EARLIER_MS = 5 * 60_000

export interface Making {
  /** When Jira was asked. */
  at: string
  /** A digest of the ticket's title. */
  title: string
  /** The ticket's id, once Jira told it. */
  ticket?: string
}
export type Makings = Record<string, Making>

/**
 * Whether nobody can know yet if the tracker made the ticket that it was asked for. It is so until the copy was read from a moment after
 * that call on (`changedSince`, when its last whole reading began): a tracker that was away for an hour made it perhaps, and could not
 * be read since (END-5). At most a day: then the ticket counts as not made.
 */
export function isUnsure(askedAt: Date, { changedSince }: Pick<TrackerRow, 'changedSince'>, now: Date): boolean {
  const age = now.getTime() - askedAt.getTime()
  return age < LOST_MS || (age < KEPT_MS && (changedSince === null || changedSince.getTime() < askedAt.getTime() + CALL_MS))
}

export const titleDigest = (title: string): string => createHash('sha256').update(title).digest('hex')

export async function makingsOf(tx: OrgTx, trackerId: string, opts: { lock?: boolean } = {}): Promise<Makings> {
  if (opts.lock) await tx.named('trackers.making.lock')`select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} for update`
  const [row] = await tx.named('trackers.making.get')<{ making: Makings }>`select making from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return row?.making ?? {}
}
async function store(tx: OrgTx, trackerId: string, making: Makings): Promise<void> {
  await tx.named('trackers.making.set')`update tracker_sync set making = ${JSON.stringify(making)}::text::jsonb where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

/** Notes that a ticket is being made of the item. `until`: one is being made already, or the answer was lost a moment ago. */
export async function startMaking(tx: OrgTx, tracker: Pick<TrackerRow, 'id' | 'changedSince'>, itemId: string, title: string, now: Date): Promise<{ until: Date } | 'too_many' | null> {
  const making = Object.fromEntries(Object.entries(await makingsOf(tx, tracker.id, { lock: true })).filter(([, m]) => now.getTime() - Date.parse(m.at) < KEPT_MS))
  const before = making[itemId]
  if (before) {
    const at = new Date(before.at)
    // read, and not joined with its item yet (`finishMade`)
    const isThere = async () => (await ticketMade(tx, tracker.id, before, [])) !== null
    if (before.ticket !== undefined || isUnsure(at, tracker, now) || (await isThere())) return { until: new Date(Math.max(at.getTime() + LOST_MS, before.ticket === undefined ? now.getTime() + LOOK_MS : 0)) }
  } else if (Object.keys(making).length >= MAKING_AT_ONCE) return 'too_many'
  await store(tx, tracker.id, { ...making, [itemId]: { at: now.toISOString(), title: titleDigest(title) } })
  return null
}

/** Jira told the id of the ticket; null: it made none. */
export async function noteMade(tx: OrgTx, trackerId: string, itemId: string, ticket: string | null): Promise<void> {
  const { [itemId]: mine, ...others } = await makingsOf(tx, trackerId, { lock: true })
  if (mine) await store(tx, trackerId, ticket === null ? others : { ...others, [itemId]: { ...mine, ticket } })
}

/** Whether a ticket is one that is being made of a work item. */
export async function isBeingMade(tx: OrgTx, trackerId: string, externalId: string): Promise<boolean> {
  const making = Object.values(await makingsOf(tx, trackerId))
  if (making.length === 0) return false
  if (making.some((m) => m.ticket === externalId)) return true
  const [ticket] = await tx.named('trackers.making.ticket')<{ title: string; createdOn: Date }>`
    select title, created_on as "createdOn" from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = ${externalId}::bigint`
  return ticket !== undefined && making.some((m) => m.ticket === undefined && m.title === titleDigest(ticket.title) && ticket.createdOn.getTime() >= Date.parse(m.at) - EARLIER_MS)
}

/** Nothing is being made of these items any more. */
async function forgetMade(tx: OrgTx, trackerId: string, itemIds: readonly string[]): Promise<void> {
  const making = Object.entries(await makingsOf(tx, trackerId, { lock: true }))
  await store(tx, trackerId, Object.fromEntries(making.filter(([itemId]) => !itemIds.includes(itemId))))
}

/**
 * Joins the tickets of the copy that were made of work items with these; each then gets the item's values (`starts`). Answers how many.
 * The caller holds the project (`holdTracker`); all items are held before what is being made and the pairs, as `lockTracker` says.
 */
export async function finishMade(tx: OrgTx, c: WorkItemsContext, tracker: TrackerRow): Promise<number> {
  const making = Object.entries(await makingsOf(tx, tracker.id)).sort(([a], [b]) => (a < b ? -1 : 1))
  const found: Array<{ item: WorkItemRow; ticket: { externalId: string; key: string } }> = []
  const over: string[] = []
  for (const [itemId, m] of making) {
    const age = c.now() - Date.parse(m.at)
    if (m.ticket === undefined && age < CALL_MS) continue
    const ticket = await ticketMade(tx, tracker.id, m, found.map((f) => f.ticket.externalId))
    if (!ticket) {
      if (age >= KEPT_MS) over.push(itemId)
      continue
    }
    const item = await readItem(tx, itemId, { forUpdate: true })
    if (item && item.status !== 'canceled') found.push({ item, ticket })
    over.push(itemId)
  }
  if (over.length > 0) await forgetMade(tx, tracker.id, over)
  let joined = 0
  for (const { item, ticket } of found) {
    const link = await linkTicket(tx, c, item, ticketAddress(tracker.address, ticket.key), ticketRef(ticketKindOf(tracker.kind), ticket.key))
    if (!link) continue
    await addPairs(tx, tracker, [{ id: link.id, itemId: item.id, key: ticket.key.toUpperCase() }], new Date(c.now()))
    const rows = await tx.named('trackers.making.starts')`
      update tracker_links set starts = true where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and item_id = ${item.id} and external_id = ${ticket.externalId}::bigint and sent_version is null and seen is null returning 1`
    joined += rows.length
  }
  return joined
}

/** `taken`: tickets that another item gets in this turn, of whose answer nobody knows either. */
async function ticketMade(tx: OrgTx, trackerId: string, m: Making, taken: readonly string[]): Promise<{ externalId: string; key: string } | null> {
  const [ticket] = await tx.named('trackers.making.find')<{ externalId: string; key: string }>`
    select i.external_id::text as "externalId", i.key from tracker_items i
    where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here'
      and case when ${m.ticket ?? null}::text is not null then i.external_id = ${m.ticket ?? null}::text::bigint
        else i.created_on >= ${new Date(Date.parse(m.at) - EARLIER_MS)} and encode(sha256(convert_to(i.title, 'UTF8')), 'hex') = ${m.title}
          and i.external_id <> all(${`{${taken.join(',')}}`}::bigint[])
          and not exists (select 1 from tracker_links l where l.org_id = i.org_id and l.tracker_id = i.tracker_id and l.external_id = i.external_id) end
    order by i.external_id limit 1`
  return ticket ?? null
}
