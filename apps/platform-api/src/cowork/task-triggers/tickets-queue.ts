/**
 * AUT-2: what changed of the tickets of a tracker, told to the tasks that wait for it (tickets.ts), in the transaction that stores them
 * (`trackers/items.ts`): the labels that were put on, whether it is somebody else's now, and its status before and after. It does not matter how the
 * platform heard of it: a webhook, a look at the tracker, or its own writing.
 *
 * Nothing is compared while nobody waits. The job has ids, labels and statuses; whose a ticket is and what it says is read again by the job.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { labelWords, type TaskTriggerType } from '@nexgile/platform-client'
import { isHeard } from './store.ts'

export const TICKETS_JOB = 'cowork.task_tickets'
export const TICKET_TYPES = ['ticket_labeled', 'ticket_assigned', 'ticket_status'] as const satisfies readonly TaskTriggerType[]
/** Tickets that one job tells, and the labels of one that count. */
const PER_JOB = 100
const LABELS_MAX = 50
/** A change of longer ago is no news: the tracker was paused, or read again from its beginning. */
export const TICKET_NEWS_MS = 86_400_000

export interface TicketChange {
  id: string
  added: string[]
  isAssigned: boolean
  /** Null: the same as before, or the ticket is new. */
  status: { from: string; to: string } | null
  /** When it changed, as the tracker says (ms). */
  at: number
}

/** A ticket as the copy had it. */
export interface TicketBefore {
  status: string
  labels: readonly string[]
  person: string | null
}
interface StoredNow {
  status: string
  facts: Record<string, unknown>
  created_on: string
  changed_on: string
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((one): one is string => typeof one === 'string') : [])
/** Who works on it: by id where the tracker has one, so that somebody's new name is no new person. */
const personIn = (facts: Record<string, unknown>): string | null => {
  const { assigneeId, assignee } = facts
  return typeof assigneeId === 'string' && assigneeId ? `id:${assigneeId}` : typeof assignee === 'string' && assignee ? assignee : null
}

/** What of it is news; null: nothing that a task waits for. `before` null: the ticket is new, and has its labels and its person since now. */
export function changeOf(id: string, before: TicketBefore | null, ticket: StoredNow, now: number): TicketChange | null {
  const at = Date.parse(ticket.changed_on)
  if (now - at > TICKET_NEWS_MS || (before === null && now - Date.parse(ticket.created_on) > TICKET_NEWS_MS)) return null
  const had = new Set((before?.labels ?? []).map(labelWords))
  const added = strings(ticket.facts.labels).filter((label) => !had.has(labelWords(label))).slice(0, LABELS_MAX)
  const person = personIn(ticket.facts)
  const isAssigned = person !== null && person !== (before?.person ?? null)
  const status = before !== null && before.status !== ticket.status ? { from: before.status, to: ticket.status } : null
  return added.length > 0 || isAssigned || status ? { id, added, isAssigned, status, at } : null
}

/** The tickets as they stand, locked, so that two tellers of the same change see it one after the other; null: nobody waits for any. */
export async function ticketsBefore(tx: OrgTx, trackerId: string, externalIds: readonly string[]): Promise<Map<string, TicketBefore> | null> {
  if (!(await isHeard(tx, trackerId, TICKET_TYPES))) return null
  const rows = await tx.named('cowork.tickets_before')<{ externalId: string; status: string; facts: Record<string, unknown> }>`
    select external_id::text as "externalId", status, jsonb_build_object('labels', facts->'labels', 'assignee', facts->'assignee', 'assigneeId', facts->'assigneeId') as facts from tracker_items
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = any(${`{${externalIds.join(',')}}`}::bigint[]) order by external_id for no key update`
  return new Map(rows.map((r) => [r.externalId, { status: r.status, labels: strings(r.facts.labels), person: personIn(r.facts) }]))
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('tickets are told in the transaction that stores them only')
    },
  }),
)

/** `stored`: the ids of those that were written, by their ids in the tracker. */
export async function tellTickets(
  tx: OrgTx, trackerId: string, before: ReadonlyMap<string, TicketBefore>, rows: ReadonlyArray<StoredNow & { external_id: string }>, stored: Readonly<Record<string, string>>, now: Date,
): Promise<void> {
  const changes = rows.flatMap((r) => {
    const id = stored[r.external_id]
    return (id && changeOf(id, before.get(r.external_id) ?? null, r, now.getTime())) || []
  })
  for (let i = 0; i < changes.length; i += PER_JOB) {
    await IN_TX.enqueue({ kind: TICKETS_JOB, payload: { trackerId, tickets: changes.slice(i, i + PER_JOB) }, maxAttempts: 5 }, tx)
  }
}
