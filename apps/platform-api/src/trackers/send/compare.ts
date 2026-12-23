/**
 * JSY-2.2 (#1091): work items compared with the tickets of the copy, as `rules.ts` says: for the sender, and for the page
 * that shows what would be sent. Nothing here calls Jira or changes a row.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_SENDING_LIMITS, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS, type TrackerChanges, type TrackerOwners, type TrackerSending } from '@nexgile/platform-client'
import { keyOf, readItemsByIds, type WorkItemRow } from '../../specs/work-items/records.ts'
import { ticketAddress } from '../client.ts'
import { stateOf, type ResolvedMapping } from '../mapping.ts'
import { mappingOf } from '../mappings.ts'
import { productOf } from '../products.ts'
import type { TrackerRow } from '../store.ts'
import { sendsOf } from '../sync/rules.ts'
import { meaningOfPriority, type SyncRow } from '../sync/store.ts'
import { planFor, statusesFor, type ItemNow, type MeaningsThere, type Plan, type TicketNow } from './rules.ts'
import { accountsAt, pairsToSend, type PairToSend, type StateIn } from './store.ts'

/** How one project's words are translated; good for one turn of a job. */
export interface Meant {
  there: MeaningsThere
  stateIn: StateIn
}

const thereOf = (mapping: ResolvedMapping, sync: Pick<SyncRow, 'statuses'>): Pick<MeaningsThere, 'statuses' | 'chosen'> => ({
  statuses: mapping.statuses.map(({ id, name, category, to }) => ({ id, name, category, means: to })),
  chosen: sync.statuses,
})

export async function meantBy(tx: OrgTx, tracker: TrackerRow, sync: SyncRow): Promise<Meant> {
  const { mapping } = await mappingOf(tx, tracker)
  const { members, accounts } = await accountsAt(tx, tracker.address)
  const stateIn = stateOf(mapping)
  return {
    there: {
      ...thereOf(mapping, sync),
      priority: meaningOfPriority(sync.priorities, tracker.shape.ready),
      person: (id) => members.get(id) ?? null,
      account: (id) => accounts.get(id) ?? null,
      forms: productOf(tracker.kind).forms,
      dropped: (resolution) => stateIn({ statusId: '', status: '', category: null, resolution }) === 'canceled',
    },
    stateIn,
  }
}

/** For each status here, the one that a ticket gets. */
export async function statusChoices(tx: OrgTx, tracker: TrackerRow, sync: SyncRow): Promise<TrackerSending['statuses']> {
  const there = thereOf((await mappingOf(tx, tracker)).mapping, sync)
  return WORK_ITEM_STATUSES.map((from) => {
    const { to, decided } = statusesFor(from, there)
    return { from, to: to[0] ? { id: to[0].id, name: to[0].name } : null, decided }
  })
}

export const itemNow = (item: WorkItemRow): ItemNow => ({
  title: item.title,
  status: item.status,
  priority: item.priority,
  assignee: item.assigneeId === null ? null : { userId: item.assigneeId, name: item.assigneeName },
  dueDate: item.dueDate,
  labels: item.labels.map((l) => l.name),
  purpose: item.purpose,
})
export const ticketNow = ({ ticket: { category, resolution, ...ticket } }: Pick<PairToSend, 'ticket'>, { stateIn }: Pick<Meant, 'stateIn'>): TicketNow => ({
  ...ticket,
  state: stateIn({ statusId: ticket.statusId, status: ticket.statusName, category, resolution }),
})

export interface Compared {
  pair: PairToSend
  item: WorkItemRow
  plan: Plan
}
/**
 * Each of these pairs with what its ticket needs; one whose item is gone meanwhile is left out. A ticket that starts gets each
 * field that one side sets. A pair that cannot be compared, which is a fault of ours, is told to `broken` and keeps no other back.
 */
export async function compare(tx: OrgTx, pairs: readonly PairToSend[], owners: TrackerOwners, meant: Meant, now: Date, broken: (pair: PairToSend, error: unknown) => void = () => {}): Promise<Compared[]> {
  const [sends, all] = [sendsOf(owners), WORK_ITEM_TICKET_FIELDS.filter((field) => owners[field] !== 'none')]
  const items = new Map((await readItemsByIds(tx, pairs.map((p) => p.itemId))).map((item) => [item.id, item]))
  return pairs.flatMap((pair) => {
    const item = items.get(pair.itemId)
    if (!item) return []
    try {
      return [{ pair: { ...pair, version: item.version }, item, plan: planFor(pair.starts ? all : sends, ticketNow(pair, meant), itemNow(item), pair.known, meant.there, now) }]
    } catch (error) {
      broken(pair, error)
      return []
    }
  })
}

const SCANNED_AT_ONCE = 200

/** What would be sent if it were sent now, and what stands in the way, both ways. */
export async function changesToSend(tx: OrgTx, tracker: TrackerRow, sync: SyncRow, now: Date): Promise<TrackerChanges> {
  const { shown, scanned } = TRACKER_SENDING_LIMITS
  const out: TrackerChanges = { changes: [], moreChanges: false, problems: [], moreProblems: false }
  const of = (item: { key: string; title: string }, key: string) => ({ item, ticket: { key, url: ticketAddress(tracker.address, key) } })
  const sends = sync.on ? sendsOf(sync.owners) : []
  /** What stops a change is found by comparing, too: in a test nothing was sent that Jira could refuse. */
  const found = new Set<string>()
  if (sync.on) {
    const meant = await meantBy(tx, tracker, sync)
    const seen: string[] = []
    while (!out.moreChanges) {
      const pairs = await pairsToSend(tx, tracker.id, { limit: SCANNED_AT_ONCE, except: seen })
      for (const { pair, item, plan } of await compare(tx, pairs, sync.owners, meant, now)) {
        const about = of({ key: keyOf(item), title: item.title }, pair.key)
        for (const step of plan.steps) {
          if (out.changes.length < shown) out.changes.push({ ...about, ...step })
          else out.moreChanges = true
        }
        for (const problem of plan.problems) {
          found.add(`${pair.id} ${problem.field}`)
          if (out.problems.length < shown) out.problems.push({ ...about, ...problem })
          else out.moreProblems = true
        }
      }
      seen.push(...pairs.map((p) => p.id))
      if (pairs.length < SCANNED_AT_ONCE) break
      if (seen.length >= scanned) out.moreChanges = true
    }
  }
  const kept = await tx.named('trackers.sending.problems')<{ id: string; itemId: string; key: string; problems: TrackerChanges['problems']; sent: TrackerChanges['problems'] }>`
    select l.id, l.item_id as "itemId", l.key, l.problems, l.send_problems as sent from tracker_links l join work_item_links k on k.id = l.link_id and k.org_id = l.org_id and k.unlinked_at is null
    where l.org_id = ${tx.orgId} and l.tracker_id = ${tracker.id} and l.state = 'linked' and (l.problems <> '[]'::jsonb or l.send_problems <> '[]'::jsonb) order by l.external_id limit ${shown + 1}`
  const items = new Map((await readItemsByIds(tx, kept.map((k) => k.itemId))).map((item) => [item.id, item]))
  for (const { id, itemId, key, problems, sent } of kept) {
    const item = items.get(itemId)
    if (!item) continue
    for (const problem of [...problems, ...sent.filter((p) => sends.includes(p.field) && !found.has(`${id} ${p.field}`))]) {
      if (out.problems.length < shown) out.problems.push({ ...of({ key: keyOf(item), title: item.title }, key), ...problem })
      else out.moreProblems = true
    }
  }
  return out
}
