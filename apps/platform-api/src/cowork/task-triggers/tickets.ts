/**
 * AUT-2: a ticket of a tracker (Jira, Azure Boards, GitHub Issues, GitLab, Linear) that got a label, is somebody's now, or has another status starts
 * the tasks that wait for it, with filters on its labels, its person, its status before and after, its type and its words.
 *
 * A new ticket got its labels and its person when it was made; it did not change its status. What changed before the trigger was made, or more than
 * a day before the platform heard of it, starts nothing. One change that is more than one of these starts a task once.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { TaskTriggerOf } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { ticketAddress } from '../../trackers/client.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { Access, SYSTEM_OF_TRACKER } from './access.ts'
import { startTasks, TEXT_MAX, type Happened, type Hit } from './event.ts'
import { matchTicket, starts, ticketChanges, type TicketFacts } from './match.ts'
import { byMaker, listenersOf, type Listener } from './store.ts'
import { TICKET_TYPES, TICKETS_JOB, type TicketChange } from './tickets-queue.ts'

type TicketType = (typeof TICKET_TYPES)[number]

export interface TicketRow {
  id: string
  key: string
  title: string
  text: string
  type: string
  status: string
  facts: Record<string, unknown>
  changedOn: Date
  /** Its changes of status, newest first (`TrackerChange`). */
  history: unknown
}
const TICKET = (tx: OrgTx) => tx.fragment`id, key, title, left(body, ${TEXT_MAX}) as text, type, status, facts - 'links' as facts, changed_on as "changedOn", history`
export async function ticketRows(tx: OrgTx, trackerId: string, ids: readonly string[]): Promise<TicketRow[]> {
  return await tx.named('cowork.trigger_tickets')<TicketRow>`select ${TICKET(tx)} from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and id = any(${uuidArray(ids)}::uuid[])`
}
/** The tickets of a tracker that changed last. */
export async function newestTickets(tx: OrgTx, trackerId: string, limit: number): Promise<TicketRow[]> {
  return await tx.named('cowork.trigger_tickets_newest')<TicketRow>`
    select ${TICKET(tx)} from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' order by changed_on desc, id limit ${limit}`
}

const word = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((one): one is string => typeof one === 'string') : [])

export function factsOfTicket(row: TicketRow, change: Omit<TicketChange, 'id' | 'at'>): TicketFacts {
  return {
    title: row.title, text: row.text, type: row.type, assignee: word(row.facts.assignee), labels: words(row.facts.labels), added: change.added, isAssigned: change.isAssigned,
    // the status that it got then: it may have moved on since
    status: change.status?.to ?? row.status, from: change.status?.from ?? null,
  }
}

export function eventOfTicket(type: TicketType, tracker: Pick<TrackerRow, 'kind' | 'address' | 'name'>, row: TicketRow, facts: TicketFacts, change: TicketChange): Happened {
  const of = createHash('sha256').update(JSON.stringify([change.at, change.added, change.isAssigned, change.status])).digest('hex').slice(0, 24)
  return {
    key: `ticket:${row.id}:${of}`,
    type,
    subject: `ticket:${row.id}`,
    title: `${row.key}: ${row.title}`,
    fields: {
      key: row.key, title: row.title, type: row.type, status: facts.status, labels: facts.labels.join(', '), assignee: facts.assignee, priority: word(row.facts.priority), reporter: word(row.facts.reporter),
      text: row.text, system: SYSTEM_OF_TRACKER[tracker.kind], tracker: tracker.name, link: ticketAddress(tracker.address, row.key),
      ...(type === 'ticket_labeled' ? { label: change.added.join(', ') } : {}), ...(type === 'ticket_status' ? { statusBefore: facts.from } : {}),
    },
    chainDepth: 0,
    by: null,
  }
}

async function hitsOf(env: TaskStartsEnv, orgId: string, userId: string, listeners: readonly Listener[], trackerId: string, changes: readonly TicketChange[]): Promise<Hit[]> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const access = new Access(tx, env, userId)
      const mine: Listener[] = []
      for (const one of listeners) if ((await access.problem(one.trigger)) === null) mine.push(one)
      const tracker = mine.length > 0 ? await access.tracker(trackerId) : null
      if (!tracker) return []
      const rows = new Map((await ticketRows(tx, trackerId, changes.map((c) => c.id))).map((r) => [r.id, r]))
      const hits: Hit[] = []
      for (const change of changes) {
        const row = rows.get(change.id)
        if (!row) continue
        const facts = factsOfTicket(row, change)
        const types = ticketChanges(facts)
        for (const listener of mine) {
          const trigger = listener.trigger as TaskTriggerOf<TicketType>
          if (!types.includes(trigger.type) || change.at < listener.since.getTime()) continue
          const checks = matchTicket(trigger, facts)
          if (starts(checks)) hits.push({ listener, event: eventOfTicket(trigger.type, tracker, row, facts, change), why: checks.matched })
        }
      }
      return hits
    },
    { name: 'cowork.task_tickets', userId },
  )
}

export async function runTicketsJob(env: TaskStartsEnv, orgId: string, { trackerId, tickets }: { trackerId: string; tickets: readonly TicketChange[] }): Promise<number> {
  const listeners = await env.db.withOrg(orgId, (tx) => listenersOf(tx, [trackerId], TICKET_TYPES), { name: 'cowork.task_triggers_listening' })
  const hits: Hit[] = []
  for (const [userId, theirs] of byMaker(listeners)) hits.push(...(await hitsOf(env, orgId, userId, theirs, trackerId, tickets)))
  return startTasks(env, orgId, hits)
}

const SAMPLE_ID = '01a2273d-97a2-7000-9e62-918f72541c98'
export function registerTicketsJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(TICKETS_JOB, {
    samplePayload: { trackerId: SAMPLE_ID, tickets: [{ id: SAMPLE_ID, added: ['error'], isAssigned: false, status: { from: 'To Do', to: 'In Progress' }, at: 1_798_700_400_000 }] },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { trackerId, tickets } = payload as { trackerId?: unknown; tickets?: unknown }
      if (!ctx.orgId || typeof trackerId !== 'string' || !Array.isArray(tickets)) throw new Error(`${TICKETS_JOB} needs the job's organisation, a tracker and tickets`)
      await runTicketsJob(envOf(), ctx.orgId, { trackerId, tickets: tickets as TicketChange[] })
    },
  })
}
