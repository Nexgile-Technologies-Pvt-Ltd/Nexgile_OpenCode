/**
 * JSY-2.2 (#1091): starting and stopping what is sent to the tickets of a copied project, and what a person sees of it. Who
 * sees the Specs project sees it; Owners and Admins of the organisation change it (`knowledge.connect`; the routes check it).
 *
 * - **A token that may write** is asked for when the sending is started, and never before: the connection's own only reads.
 *   Jira is asked what it may do in the project, and nothing is stored when a right is missing. It is the connection's, so
 *   its other projects start without another one.
 * - **Before Start it is a test**: the page shows what would be sent (compare.ts), and nothing is.
 * - **Stop** counts before the next call that changes a ticket, whatever the kill switches say. Both sides stay as they are.
 *
 * No token, no name and none of Jira's words is in an audit entry or a log line.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { WORK_ITEM_TICKET_FIELDS, type TrackerOwners, type TrackerSending, type TrackerSendingBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnectionWith, refusal, type ConnectionCaller, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { jiraWriter, WRITER_SCOPES, type WriterPermission } from '../jira/writer.ts'
import { connectionProblem } from '../read.ts'
import { findTracker, lockTracker, type TrackerRow } from '../store.ts'
import { applySoon } from '../sync/queue.ts'
import { sendsOf } from '../sync/rules.ts'
import { lookAgain, syncOf, type SyncRow } from '../sync/store.ts'
import { statusChoices } from './compare.ts'
import { sendSoon } from './queue.ts'
import { openWriter } from './send.ts'
import { countToSend, forgetWriter, letSend, setSending, storeWriter, writerOf } from './store.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000

export interface SendingDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  now(): number
}
type Sees = (tx: OrgTx, tracker: TrackerRow) => Promise<unknown>

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

export async function sendingView(tx: OrgTx, tracker: TrackerRow, sync: SyncRow, enabled: boolean): Promise<TrackerSending> {
  const writer = await writerOf(tx, tracker.connectionId)
  return {
    on: sync.sending,
    sentAt: sync.sentAt?.toISOString() ?? null,
    waiting: sync.on ? await countToSend(tx, tracker.id) : 0,
    waitsUntil: sync.waitsUntil?.toISOString() ?? null,
    problem: sync.sendProblem,
    writer: writer && { setAt: writer.setAt.toISOString(), setBy: writer.setBy, expiresAt: writer.expiresAt?.toISOString() ?? null },
    statuses: await statusChoices(tx, tracker, sync),
    enabled,
  }
}

async function record<V extends 'specs.tracker.sending_started' | 'specs.tracker.sending_refused' | 'specs.tracker.sending_stopped' | 'specs.tracker.sending_retried'>(tx: OrgTx, deps: Pick<SendingDeps, 'auditSink'>, caller: ConnectionCaller, action: V, trackerId: string, details: AuditDetailsOf<V>): Promise<void> {
  await deps.auditSink.record(
    { action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'tracker_project', id: trackerId }, outcome: action === 'specs.tracker.sending_refused' ? 'failure' : 'success', details: details as never, requestId: caller.meta?.requestId ?? null, ip: caller.meta?.ip ?? null, userAgent: caller.meta?.userAgent ?? null },
    tx,
  )
}

/** What the account needs for the fields that are set here. Making tickets is asked for when somebody makes one. */
export function rightsFor(owners: TrackerOwners): WriterPermission[] {
  const sends = new Set(sendsOf(owners))
  return ['BROWSE_PROJECTS', 'EDIT_ISSUES', ...(sends.has('status') ? (['TRANSITION_ISSUES'] as const) : []), ...(sends.has('assignee') ? (['ASSIGN_ISSUES'] as const) : []), ...(sends.has('dueDate') ? (['SCHEDULE_ISSUES'] as const) : []), 'ADD_COMMENTS']
}

/** The project while it can send: 409 with the reason otherwise. */
async function readyToSend(tx: OrgTx, trackerId: string, sees: Sees, opts: { lock?: boolean } = {}): Promise<{ tracker: TrackerRow & { connectionId: string }; sync: SyncRow }> {
  const tracker = await (opts.lock ? lockTracker : findTracker)(tx, trackerId)
  if (!tracker) throw new ApiError('not_found')
  await sees(tx, tracker)
  const { connectionId } = tracker
  if (tracker.state === 'disconnected' || !connectionId) throw conflict('disconnected', 'This project is not connected any more.')
  if (tracker.state === 'connection_paused') throw conflict('connection_paused', 'The connection of this project is paused.')
  const sync = await syncOf(tx, trackerId, opts)
  if (!sync.on) throw conflict('sync_off', 'Turn on that work items and tickets are kept in step first.')
  return { tracker: { ...tracker, connectionId }, sync }
}

export async function startSending(deps: SendingDeps, caller: ConnectionCaller, trackerId: string, body: TrackerSendingBody, sees: Sees): Promise<void> {
  const { orgId } = caller
  const { tracker, sync, stored } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const ready = await readyToSend(tx, trackerId, sees)
      return { ...ready, stored: await writerOf(tx, ready.tracker.connectionId) }
    },
    { name: 'trackers.sending_of' },
  )
  const { credential } = body
  if (!credential && !stored) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is needed: a token that may write in the project', reason: 'token_needed' }] })
  if (credential?.email !== undefined && tracker.kind === 'jira_datacenter') throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential.email', message: 'is only for Jira Cloud' }] })
  const expiresAt = credential && body.credentialExpiresAt ? new Date(body.credentialExpiresAt) : null
  try {
    if (expiresAt && expiresAt.getTime() <= deps.now()) throw new ConnectionProblem('credential_expired', 'The end date of the token has passed.')
    const signal = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const writer = credential ? jiraWriter(await openConnectionWith(deps.connections, orgId, tracker.connectionId, { credential, expiresAt }, signal)) : await openWriter(deps.connections, orgId, tracker.connectionId, signal)
    const needed: ReadonlySet<string> = new Set([...WRITER_SCOPES, ...rightsFor(sync.owners)])
    const missing = (await writer.missing(tracker.key)).filter((right) => needed.has(right))
    if (missing.length > 0) throw new ConnectionProblem('rights_missing', `The token lacks a right that is needed: ${missing.join(', ')}.`, undefined, missing)
  } catch (err) {
    const problem = connectionProblem(err)
    if (!problem) throw err
    await deps.db.withOrg(orgId, (tx) => record(tx, deps, caller, 'specs.tracker.sending_refused', trackerId, { project_id: tracker.projectId, reason: problem.code }), { name: 'trackers.sending_refused' })
    throw refusal(tracker.kind, problem, problem.code === 'credential_expired' && credential ? 'credentialExpiresAt' : 'credential')
  }
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      // what a person changed or stopped meanwhile counts
      const now = await readyToSend(tx, trackerId, sees, { lock: true })
      if (now.tracker.connectionId !== tracker.connectionId) throw conflict('changed', 'The connection of this project was changed meanwhile.')
      if (credential) await storeWriter(tx, deps.connections.encryptForOrg, tracker.connectionId, { credential, expiresAt, by: caller.userId }, new Date(deps.now()))
      else if (!(await writerOf(tx, tracker.connectionId))) throw conflict('changed', 'The token was deleted meanwhile.')
      await setSending(tx, trackerId, true)
      await lookAgain(tx, trackerId, 'refused')
      await record(tx, deps, caller, 'specs.tracker.sending_started', trackerId, { project_id: tracker.projectId, set_here: sendsOf(now.sync.owners), new_access: credential !== undefined, expires_at: expiresAt?.toISOString() ?? null })
      await sendSoon(tx, trackerId)
    },
    { name: 'trackers.sending_start' },
  )
}

/** `forget`: the token goes too, with the sending of the connection's other projects. */
export async function stopSending(tx: OrgTx, deps: Pick<SendingDeps, 'auditSink'>, caller: ConnectionCaller, tracker: TrackerRow, forget: boolean): Promise<void> {
  const { sending } = await syncOf(tx, tracker.id, { lock: true })
  await setSending(tx, tracker.id, false)
  const had = forget && (await writerOf(tx, tracker.connectionId)) !== null
  const others = had ? await forgetWriter(tx, tracker.connectionId!) : []
  if (sending || had) await record(tx, deps, caller, 'specs.tracker.sending_stopped', tracker.id, { project_id: tracker.projectId, access_deleted: had, other_projects: others.length })
}

/** Tries everything again that Jira did not take, and at once what a problem of the token held up. */
export async function sendRefusedAgain(tx: OrgTx, deps: Pick<SendingDeps, 'auditSink'>, caller: ConnectionCaller, tracker: TrackerRow): Promise<void> {
  await lookAgain(tx, tracker.id, 'refused')
  await letSend(tx, tracker.id)
  await record(tx, deps, caller, 'specs.tracker.sending_retried', tracker.id, { project_id: tracker.projectId })
  await applySoon(tx, tracker.id)
  await sendSoon(tx, tracker.id)
}

/** The fields that another side sets from now on: nothing is known of them then. */
export const changedOwners = (before: TrackerOwners, after: TrackerOwners) => WORK_ITEM_TICKET_FIELDS.filter((field) => before[field] !== after[field])
