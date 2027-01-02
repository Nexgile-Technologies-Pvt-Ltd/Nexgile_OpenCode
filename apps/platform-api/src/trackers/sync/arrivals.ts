/**
 * JSY-2.2 (#1091): tickets that are made in Jira become work items by themselves, by a rule that a person turned on: of some
 * types, with some labels, and none that was made before.
 *
 * - The mapping (JSY-1.2) decides what a ticket becomes, as for an import: an epic, a ticket of a type that is left out and
 *   one that is finished already make no work item.
 * - **The new item has everything that its ticket says**, whichever side sets a field from then on, so nothing of the ticket
 *   is written over by an empty item. Nobody made it: its history names the ticket.
 * - **Once a ticket**: an item that a person deleted or canceled does not come back, and one that links the ticket already,
 *   from an import or by hand, keeps it.
 */
import type { OrgTx } from '@nexgile/db'
import { ticketKindOf, ticketRef, WORK_ITEM_TICKET_FIELDS, type TrackerOwners } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { blockedThere, createWorkItem, labelIds, linkTicket, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { ticketAddress } from '../client.ts'
import { lockImport, ticketsAt } from '../groups.ts'
import { outcomeOf, type Outcome, type ResolvedMapping } from '../mapping.ts'
import type { TrackerRow } from '../store.ts'
import { setsOf, titleHere } from './rules.ts'
import { saidBy } from './said.ts'
import { addPairs, pairOf, settlePair, takeArrival, type Arrival, type SyncRow } from './store.ts'

const ALL_FROM_JIRA = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.map((field) => [field, 'jira'])) as TrackerOwners
const NOTHING_YET = { title: '', status: 'backlog', priority: 'none', assigneeId: null, startDate: null, dueDate: null, labels: [], purpose: '', phaseId: null, hasTaskLine: false } as const

export type Into = Extract<Outcome, { is: 'propose' }>
/** What such a ticket becomes; null for one that makes no work item. */
export const becomes = (mapping: ResolvedMapping): ((ticket: Arrival) => Into | null) => {
  const outcome = outcomeOf(mapping)
  return (ticket) => {
    const is = outcome({ ...ticket, old: false, imported: false })
    return is.is === 'propose' ? is : null
  }
}

/** Makes the work item of one ticket; false when it has one meanwhile. */
export async function makeItem(tx: OrgTx, c: WorkItemsContext, tracker: TrackerRow, sync: SyncRow, arrival: Arrival, into: Into): Promise<boolean> {
  const now = new Date(c.now())
  // an import of the same ticket is done first, or after this
  await lockImport(tx, tracker.projectId)
  const ticket = await takeArrival(tx, tracker.id, arrival.externalId, now)
  if (!ticket) return false
  const url = ticketAddress(tracker.address, ticket.key)
  if ((await ticketsAt(tx, tracker.projectId, [url])).get(url)?.workItem) return false
  const { change, known, problems } = await saidBy(tx, tracker, ticket, into.startIn, NOTHING_YET, ALL_FROM_JIRA, sync)
  // the project before its labels, as by everybody who makes an item with labels
  if (change.labels) await tx.named('trackers.arrival_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${tracker.projectId} for no key update`
  if (change.labels && !(await fits(tx, c, tracker.projectId, change.labels))) {
    delete change.labels
    delete known.labels
    problems.push({ field: 'labels', code: 'labels_too_many', value: null })
  }
  const { purpose, status: _, assigneeId, dueDate, phaseId, ...fields } = change
  const by = { source: 'tracker', userId: null } as const
  const ref = ticketRef(ticketKindOf(tracker.kind), ticket.key)
  const item = await createWorkItem(
    tx,
    c,
    by,
    tracker.projectId,
    {
      ...fields,
      title: change.title ?? titleHere(ticket.key),
      type: into.type,
      status: into.startIn,
      ...(into.startIn === 'blocked' ? { blockedReason: blockedThere(tracker.kind, ticket.key) } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(dueDate ? { dueDate } : {}),
      ...(phaseId ? { phaseId } : {}),
      // also without a text: the project's own template says nothing of this ticket
      description: { purpose: purpose ?? '' },
    },
    { sourceRef: ref },
  )
  const link = await linkTicket(tx, c, item, url, ref)
  await addPairs(tx, tracker, link ? [{ id: link.id, itemId: item.id, key: ticket.key.toUpperCase() }] : [], now)
  const pair = await pairOf(tx, tracker.id, item.id, arrival.externalId)
  const sets = new Set(setsOf(sync.owners))
  if (pair) await settlePair(tx, pair.id, { digest: ticket.digest, key: ticket.key, known: Object.fromEntries(Object.entries(known).filter(([field]) => sets.has(field as never))), problems: problems.filter((p) => sets.has(p.field)), changed: true }, now)
  return true
}

/** Whether the project has these labels, or room for the new ones among them. */
async function fits(tx: OrgTx, c: WorkItemsContext, projectId: string, labels: readonly string[]): Promise<boolean> {
  try {
    await labelIds(tx, c, { userId: null }, projectId, labels)
    return true
  } catch (err) {
    if (err instanceof ApiError && err.code === 'limit_reached') return false
    throw err
  }
}
