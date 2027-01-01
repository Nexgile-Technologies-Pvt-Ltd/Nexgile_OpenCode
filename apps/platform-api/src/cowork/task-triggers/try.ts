/**
 * AUT-2, "Try with the last one": what the newest event of that kind would have done with this trigger, which need not be saved: the filters that it
 * matches, those that it does not, and what the run would get. It starts nothing and changes nothing. Everything is read in the transaction of the
 * person who asks, as at an event of theirs. Where nothing of the kind happened yet, the catalogue's made-up event stands in, with the values of the
 * person's own filters.
 */
import type { OrgTx } from '@nexgile/db'
import { type RepositoryEventType, TASK_TRIGGER_LIMITS, TRIGGER_CATALOGUE, type TaskTrigger, type TaskTriggerOf, type TaskTriggerTried } from '@nexgile/platform-client'
import { verbsOf } from '../../automations/triggers/activity.ts'
import type { EventActivity } from '../../automations/triggers/store.ts'
import { textArray } from '../../specs/requirement-sources.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import { cutTo, fieldsOf } from '../task-starts/message.ts'
import { iso } from '../task-starts/store.ts'
import type { Access, OpenProject } from './access.ts'
import { alarmRows, readAlarm } from './alarms.ts'
import type { TaskTriggersEnv } from './env.ts'
import { contentOf, type Happened } from './event.ts'
import { matchAlarm, matchPush, matchTicket, starts, type Checks } from './match.ts'
import { lastNumber } from './numbers.ts'
import { eventOfPush, factsOf, lastPushOf } from './push.ts'
import { checksOf, happenedIn, projectPage } from './specs.ts'
import { eventOfTicket, factsOfTicket, newestTickets, type TicketRow } from './tickets.ts'
import type { TicketChange } from './tickets-queue.ts'

/** The newest activity of a project in which an event is looked for, and the events of a type that are looked at. */
const LOOKED_AT = 5_000
const TRIED = 20
const TICKETS_TRIED = 200
const FIELDS = 200
const VALUE = 4_000

interface Found {
  at: Date
  event: Happened
  checks: Checks
}

export const answerOf = (from: 'event' | 'example', at: Date | null, title: string, checks: Checks, event: Pick<Happened, 'type' | 'fields'>): TaskTriggerTried => ({
  from,
  at: at && iso(at),
  title: cutTo(title.replace(/\s+/g, ' ').trim(), 300),
  starts: starts(checks),
  matched: checks.matched.slice(0, 12),
  missed: checks.missed.slice(0, 12),
  fields: fieldsOf(contentOf(event), FIELDS).fields.map(({ name, value }) => ({ name, value: cutTo(value, VALUE) })),
})

/** A message is asked of its chat program (`chat-rooms.ts`), and an event of a repository of its host (`repository-news/try.ts`), with no transaction open. */
type Known = Exclude<TaskTrigger, { type: 'chat_message' | 'chat_marked' | RepositoryEventType }>

export async function tryTrigger(tx: OrgTx, env: TaskTriggersEnv, access: Access, trigger: Known): Promise<TaskTriggerTried> {
  const found = await lastOf(tx, env, access, trigger)
  return found ? answerOf('event', found.at, found.event.title, found.checks, found.event) : exampleTried(trigger)
}
/** Nothing of the kind happened yet. */
export function exampleTried(trigger: TaskTrigger): TaskTriggerTried {
  const fields = exampleOf(trigger)
  return answerOf('example', null, String(fields.title ?? TRIGGER_CATALOGUE[trigger.type].words), { matched: [], missed: [] }, { type: trigger.type, fields })
}

async function lastOf(tx: OrgTx, env: TaskTriggersEnv, access: Access, trigger: Known): Promise<Found | null> {
  if (trigger.type === 'code_push') return lastPush(tx, env, access, trigger)
  if ('watchId' in trigger) {
    const last = await lastNumber(tx, env, trigger)
    return last && { ...last, checks: { matched: [], missed: [] } }
  }
  if ('trackerId' in trigger) {
    const tracker = await access.tracker(trigger.trackerId)
    return tracker && lastTicket(tx, tracker, trigger)
  }
  const project = await access.project(trigger.projectId)
  if (typeof project === 'string') return null
  return trigger.type === 'alarm' ? lastAlarm(tx, env, project, trigger) : lastOfProject(tx, env, access, project, trigger)
}

async function lastOfProject(tx: OrgTx, env: TaskTriggersEnv, access: Access, project: OpenProject, trigger: Exclude<Known, { type: 'code_push' | 'alarm' | 'number_watched' } | { trackerId: string }>): Promise<Found | null> {
  const rows = await tx.named('cowork.trigger_last')<EventActivity>`
    select id::text as id, project_id as "projectId", verb, object_type as "objectType", object_id as "objectId", document_id as "documentId", actor_user_id as "actorUserId", source,
      source_ref as "sourceRef", chain_depth as "chainDepth", data, at
    from (select * from spec_activity where org_id = ${tx.orgId} and project_id = ${project.id} order by id desc limit ${LOOKED_AT}) a
    where a.verb = any(${textArray(verbsOf(trigger.type))}::text[]) order by a.id desc limit ${TRIED}`
  for (const e of rows) {
    // one that is none for the trigger (a new version of a file is no new file), or that they may not open, is passed over
    const checks = await checksOf(tx, trigger as Parameters<typeof checksOf>[1], e)
    const event = checks && (await happenedIn(tx, env, project, access.userId, trigger.type, e))
    if (event) return { at: e.at, event, checks }
  }
  return null
}

async function lastAlarm(tx: OrgTx, env: TaskTriggersEnv, project: OpenProject, trigger: TaskTriggerOf<'alarm'>): Promise<Found | null> {
  const [row] = await alarmRows(tx, project.id, { newest: 1 })
  if (!row) return null
  const { facts, event } = readAlarm(row, null, { isBack: false, at: 0 }, project, await projectPage(tx, env, project))
  return { at: row.beganAt, event, checks: matchAlarm(trigger, facts) }
}

/** The newest change of a ticket that a trigger could have been one for, as the copy still knows it: labels and people without the moment, statuses from the ticket's history. */
export function lastChange(type: 'ticket_labeled' | 'ticket_assigned' | 'ticket_status', row: TicketRow): TicketChange | null {
  const none = { id: row.id, added: [], isAssigned: false, status: null, at: new Date(row.changedOn).getTime() }
  const { labels, assignee } = row.facts
  if (type === 'ticket_labeled') return Array.isArray(labels) && labels.length > 0 ? { ...none, added: labels.filter((l): l is string => typeof l === 'string') } : null
  if (type === 'ticket_assigned') return typeof assignee === 'string' && assignee ? { ...none, isAssigned: true } : null
  const moved = (Array.isArray(row.history) ? row.history : []).find((h: { what?: unknown; from?: unknown; to?: unknown }) => h?.what === 'status' && typeof h.from === 'string' && typeof h.to === 'string') as { at: string; from: string; to: string } | undefined
  return moved ? { ...none, status: { from: moved.from, to: moved.to }, at: Date.parse(moved.at) || none.at } : null
}

async function lastTicket(tx: OrgTx, tracker: TrackerRow, trigger: TaskTriggerOf<'ticket_labeled' | 'ticket_assigned' | 'ticket_status'>): Promise<Found | null> {
  for (const row of await newestTickets(tx, tracker.id, TICKETS_TRIED)) {
    const change = lastChange(trigger.type, row)
    if (!change) continue
    const facts = factsOfTicket(row, change)
    return { at: new Date(change.at), event: eventOfTicket(trigger.type, tracker, row, facts, change), checks: matchTicket(trigger, facts) }
  }
  return null
}

async function lastPush(tx: OrgTx, env: TaskTriggersEnv, access: Access, trigger: TaskTriggerOf<'code_push'>): Promise<Found | null> {
  const repository = await access.repository(trigger.repositoryId)
  const push = repository && (await lastPushOf(tx, repository.id))
  if (!push) return null
  const facts = await factsOf(tx, env, trigger, push, push.defaultBranch ?? repository.defaultBranch)
  return { at: push.at, event: eventOfPush(push, repository, push.some), checks: matchPush(trigger, facts) }
}

/** The filter whose value stands in a field of the event. */
const FIELD_OF: Readonly<Record<string, string>> = {
  tools: 'tool', severities: 'severity', services: 'service', environments: 'environment', labels: 'label', people: 'assignee', types: 'type', itemTypes: 'type', kinds: 'kind', phases: 'phase', branches: 'branch', marks: 'mark',
}
/** The made-up event with what the person asks for. */
export function exampleOf(trigger: TaskTrigger): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = { ...TRIGGER_CATALOGUE[trigger.type].example }
  const set = trigger as unknown as Record<string, unknown>
  for (const [filter, field] of Object.entries(FIELD_OF)) {
    const [first] = Array.isArray(set[filter]) ? (set[filter] as unknown[]) : []
    if (typeof first === 'string' && first.length <= TASK_TRIGGER_LIMITS.valueChars && (field in out || filter === 'labels') && !/[*?]/.test(first)) out[field in out ? field : 'labels'] = first
  }
  if (trigger.type === 'ticket_status' || trigger.type === 'work_item_status') {
    const isTicket = trigger.type === 'ticket_status'
    out[isTicket ? 'status' : 'statusTo'] = trigger.to[0]!
    if (!isTicket) out.status = trigger.to[0]!
    if (trigger.from?.[0]) out[isTicket ? 'statusBefore' : 'statusFrom'] = trigger.from[0]
  }
  return out
}
