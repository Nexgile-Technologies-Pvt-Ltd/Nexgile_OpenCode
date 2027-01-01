/**
 * JSY-2.2 (#1091): a person makes the ticket of a work item. Nothing else does: a work item of Nexgile stays where it is
 * until somebody who may change it presses the button.
 *
 * The ticket is made with the item's title and text; making.ts joins the two, and the sender gives it the item's other
 * values before anything of the new ticket counts for the item. The tracker may make it and its answer may get lost: then
 * the person is told so, the item finds its ticket by itself, and a second one cannot be made meanwhile.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ticketKindOf, type MakeWorkItemTicketBody, type TrackerTypeTarget, type WorkItemTicketTargets, type WorkItemType } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { findOpenProject } from '../../specs/authz.ts'
import { keyOf, readItem, type WorkItemRow } from '../../specs/work-items/records.ts'
import { addLink, requireRoomForLink, type WorkItemActor, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { ticketAddress } from '../client.ts'
import { typeOf } from '../mapping.ts'
import { mappingOf } from '../mappings.ts'
import { rememberValues, rememberWants } from '../new-fields.ts'
import { clientOf } from '../products.ts'
import { connectionProblem } from '../read.ts'
import { holdTracker, trackersOf, type TrackerRow } from '../store.ts'
import { syncOf } from '../sync/store.ts'
import { finishMade, noteMade, startMaking } from './making.ts'
import { sendSoon } from './queue.ts'
import { titleThere } from './rules.ts'
import { openWriter, readAgain } from './send.ts'
import { accountsAt, writerOf } from './store.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000

export interface MakeDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  now(): number
}

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const TYPE_OF: Readonly<Record<WorkItemType, TrackerTypeTarget>> = { feature: 'story', bug: 'bug', chore: 'task', test: 'task', docs: 'task' }

/** The projects that take new tickets of the item: kept in step, sent to, and with a token that may write. */
export async function targetsOf(tx: OrgTx, item: WorkItemRow): Promise<TrackerRow[]> {
  if (item.ticket || item.status === 'canceled' || !(await findOpenProject(tx, item.projectId))) return []
  const out: TrackerRow[] = []
  for (const tracker of await trackersOf(tx, item.projectId)) {
    if (tracker.state !== 'active') continue
    const sync = await syncOf(tx, tracker.id)
    if (sync.on && sync.sending && (await writerOf(tx, tracker.connectionId))) out.push(tracker)
  }
  return out
}
/** A sub-task needs a ticket that it is a part of, and an epic is a feature here. */
export const typesOf = (tracker: TrackerRow) => (tracker.shape.types ?? []).filter((t) => t.level === 'item')

export async function ticketTargets(tx: OrgTx, item: WorkItemRow): Promise<WorkItemTicketTargets> {
  const targets: WorkItemTicketTargets['targets'] = []
  for (const tracker of await targetsOf(tx, item)) {
    const type = typeOf((await mappingOf(tx, tracker)).mapping)
    // the new ticket is assigned to nobody then, and what the tracker sets counts for the item from the next moment on
    const loses = item.assigneeId !== null && (await syncOf(tx, tracker.id)).owners.assignee === 'jira' && !(await accountsAt(tx, tracker.address)).accounts.has(item.assigneeId)
    targets.push({ trackerId: tracker.id, kind: ticketKindOf(tracker.kind), key: tracker.key, name: tracker.name, types: typesOf(tracker).map(({ id, name }) => ({ id, name, suggested: type({ typeId: id, type: name }) === TYPE_OF[item.type] })), loses: loses ? (item.assigneeName ?? '').slice(0, 200) : null })
  }
  return { targets }
}

/** Whether the tracker surely made nothing: it refused the call, or never got it. An error of its own, or no answer in time, says nothing. */
export const madeNothing = (problem: ConnectionProblem): boolean => problem.code !== 'unreachable'

export async function makeTicket(deps: MakeDeps, c: WorkItemsContext, actor: WorkItemActor, orgId: string, itemId: string, body: MakeWorkItemTicketBody): Promise<void> {
  const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, work, { name: `trackers.${name}` })
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS)
  const { tracker, title, purpose } = await inTx('make_ticket', async (tx) => {
    const item = await readItem(tx, itemId, { forUpdate: true })
    if (!item) throw new ApiError('not_found')
    if (item.ticket) throw conflict('has_ticket', 'This work item has a ticket already.', { key: item.ticket.key })
    const tracker = (await targetsOf(tx, item)).find((t) => t.id === body.trackerId)
    if (!tracker) throw conflict('not_sending', 'No tickets are made in this project of the tracker at the moment.')
    if (!typesOf(tracker).some((t) => t.id === body.typeId)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'typeId', message: 'must be a type of the project there' }] })
    await requireRoomForLink(tx, c, item.id, 'external')
    const title = titleThere(item.title)
    const before = await startMaking(tx, tracker.id, item.id, title, new Date(deps.now()))
    if (before === 'too_many') throw conflict('too_many', 'Too many tickets are being made at the moment.')
    if (before) throw conflict('being_made', 'A ticket is being made of this work item already.', { until: before.until.toISOString() })
    return { tracker, title, purpose: item.purpose }
  })

  let made: { id: string; key: string }
  try {
    const writer = await openWriter(deps.connections, orgId, tracker, signal)
    const answer = await writer.create({ project: tracker.externalId, type: body.typeId, title, purpose, fields: body.fields && Object.hasOwn(body.fields, body.typeId) ? body.fields[body.typeId]! : {} })
    if (!('id' in answer)) {
      await inTx('make_refused', async (tx) => {
        await noteMade(tx, tracker.id, itemId, null)
        await rememberWants(tx, tracker.id, body.typeId, answer.wants ?? [])
      })
      throw conflict('refused', 'The tracker did not make the ticket.', { words: answer.words })
    }
    made = answer
  } catch (err) {
    if (err instanceof ApiError) throw err
    const problem = connectionProblem(err)
    if (problem && madeNothing(problem)) {
      await inTx('make_refused', (tx) => noteMade(tx, tracker.id, itemId, null))
      throw conflict(problem.code, problem.message)
    }
    c.logger?.warn('A ticket may have been made', { event: 'trackers.make_lost', org_id: orgId, tracker_id: tracker.id, reason: problem?.code ?? 'internal' })
    throw conflict('not_answered', 'The tracker did not say whether it made the ticket.')
  }

  await inTx('make_link', async (tx) => {
    const item = await readItem(tx, itemId, { forUpdate: true })
    await noteMade(tx, tracker.id, itemId, made.id)
    await rememberValues(tx, tracker.id, body.fields ?? {})
    if (!item) return
    await addLink(tx, c, actor, itemId, { kind: 'external', url: ticketAddress(tracker.address, made.key) })
    await deps.auditSink.record(
      { action: 'specs.tracker.ticket_made', orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'tracker_project', id: tracker.id }, outcome: 'success', details: { project_id: tracker.projectId, item: keyOf(item) }, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
      tx,
    )
  })
  try {
    const policy = await inTx('make_policy', async (tx) => (personalDataOn(orgId) ? await personalDataPolicy(tx) : null))
    const reader = clientOf(tracker.kind, await openConnection(deps.connections, orgId, tracker.connectionId!, signal))
    await readAgain(deps.db, orgId, tracker, reader, [made.id], policy, () => new Date(deps.now()))
    await inTx('make_join', async (tx) => {
      await holdTracker(tx, tracker.id)
      if ((await finishMade(tx, c, tracker)) > 0) await sendSoon(tx, tracker.id)
    })
  } catch (err) {
    // the ticket is there and linked: the next question what changed finds it, and the two are joined then
    if (!connectionProblem(err)) c.logger?.warn('A new ticket was not read', { event: 'trackers.make_unread', org_id: orgId, tracker_id: tracker.id, error: err instanceof Error ? err.name : 'error' })
  }
}
