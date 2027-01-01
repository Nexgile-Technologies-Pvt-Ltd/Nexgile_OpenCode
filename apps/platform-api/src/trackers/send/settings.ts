/**
 * JSY-2.2 (#1091): starting and stopping what is sent to the tickets of a copied project, and what a person sees of it. Who
 * sees the Specs project sees it; Owners and Admins of the organisation change it (`knowledge.connect`; the routes check it).
 *
 * - **A token that may write** is asked for when the sending is started, and never before: the connection's own only reads.
 *   The tracker is asked what it may do in the project, and nothing is stored when a right is missing. It is the connection's, so
 *   its other projects start without another one.
 * - **Behind a relay** there is no such token to give: the relay's file says in which projects something may be changed, and has the
 *   token for it.
 * - **Before Start it is a test**: the page shows what would be sent (compare.ts), and nothing is.
 * - **Stop** counts before the next call that changes a ticket, whatever the kill switches say. Both sides stay as they are.
 *
 * No token, no name and none of the tracker's words is in an audit entry or a log line.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { WORK_ITEM_TICKET_FIELDS, type TrackerOwners, type TrackerSending, type TrackerSendingBody, type TrackerSyncBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { endOf, openConnectionWith, refusal, type ConnectionCaller, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { productOf } from '../products.ts'
import { connectionProblem } from '../read.ts'
import { findTracker, lockTracker, type TrackerRow } from '../store.ts'
import { applySoon } from '../sync/queue.ts'
import { sendsOf } from '../sync/rules.ts'
import { lookAgain, syncOf, type SyncRow } from '../sync/store.ts'
import { statusChoices } from './compare.ts'
import { sendSoon } from './queue.ts'
import { openWriter } from './send.ts'
import { countAnew, countToSend, forgetWriter, letSend, setSending, storeWriter, writerOf } from './store.ts'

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
    writer: writer && { setAt: writer.setAt.toISOString(), setBy: writer.setBy, expiresAt: writer.expiresAt?.toISOString() ?? null, ...(writer.relay ? { relay: true as const } : {}) },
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

/** The field of the form that a problem of the writing credential is about. */
const fieldOf = (code: ConnectionProblem['code'], credential: TrackerSendingBody['credential']): string => {
  if (!credential) return 'credential'
  if (code === 'credential_expired' && !('certificate' in credential)) return 'credentialExpiresAt'
  const field = ({ tenant_unknown: 'tenant', app_unknown: 'clientId', certificate_invalid: 'certificate', key_invalid: 'privateKey', key_mismatch: 'privateKey' } as Partial<Record<typeof code, string>>)[code]
  return field ? `credential.${field}` : 'credential'
}

/** The project while it can send: 409 with the reason otherwise. `turnsOn`: Start keeps both in step from now on, too. */
async function readyToSend(tx: OrgTx, trackerId: string, sees: Sees, opts: { lock?: boolean; turnsOn?: boolean } = {}): Promise<{ tracker: TrackerRow & { connectionId: string }; sync: SyncRow }> {
  const tracker = await (opts.lock ? lockTracker : findTracker)(tx, trackerId)
  if (!tracker) throw new ApiError('not_found')
  await sees(tx, tracker)
  const { connectionId } = tracker
  if (tracker.state === 'disconnected' || !connectionId) throw conflict('disconnected', 'This project is not connected any more.')
  if (tracker.state === 'connection_paused') throw conflict('connection_paused', 'The connection of this project is paused.')
  const sync = await syncOf(tx, trackerId, opts)
  if (!sync.on && !opts.turnsOn) throw conflict('sync_off', 'Turn on that work items and tickets are kept in step first.')
  return { tracker: { ...tracker, connectionId }, sync }
}

/** `save`: what the person chose on the page (`sync/settings.ts`), written in the transaction that starts the sending. */
export async function startSending(deps: SendingDeps, caller: ConnectionCaller, trackerId: string, body: TrackerSendingBody, sees: Sees, save: (tx: OrgTx, body: TrackerSyncBody) => Promise<void>): Promise<void> {
  const { orgId } = caller
  const turnsOn = body.sync?.on === true
  const { tracker, sync, stored } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const ready = await readyToSend(tx, trackerId, sees, { turnsOn })
      return { ...ready, stored: await writerOf(tx, ready.tracker.connectionId) }
    },
    { name: 'trackers.sending_of' },
  )
  const { credential } = body
  if (!credential && !stored) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is needed: a token that may write in the project', reason: 'token_needed' }] })
  if (credential && stored?.relay) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential', message: 'is kept on the relay, in its own file' }] })
  if (credential && 'email' in credential && tracker.kind !== 'jira_cloud') throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential.email', message: 'is only for Jira Cloud' }] })
  const app = credential && 'clientId' in credential ? ('tenant' in credential ? 'azure_devops' : 'linear') : null
  if (app !== null && tracker.kind !== app) throw new ApiError('validation_failed', undefined, { details: [{ path: 'credential.clientId', message: app === 'linear' ? 'is only for Linear' : 'is only for Azure DevOps' }] })
  let expiresAt: Date | null = null
  try {
    if (credential) expiresAt = endOf(null, credential, body.credentialExpiresAt, deps.now())
    const signal = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const product = productOf(tracker.kind)
    const writer = credential ? product.writer(await openConnectionWith(deps.connections, orgId, tracker.connectionId, { credential, expiresAt }, signal), tracker) : await openWriter(deps.connections, orgId, tracker, signal)
    const needed: ReadonlySet<string> = new Set(product.writerRights(sendsOf({ ...sync.owners, ...body.sync?.owners })))
    const missing = (await writer.missing(tracker.key)).filter((right) => needed.has(right))
    if (missing.length > 0) throw new ConnectionProblem('rights_missing', `The token lacks a right that is needed: ${missing.join(', ')}.`, undefined, missing)
  } catch (err) {
    const problem = connectionProblem(err)
    if (!problem) throw err
    await deps.db.withOrg(orgId, (tx) => record(tx, deps, caller, 'specs.tracker.sending_refused', trackerId, { project_id: tracker.projectId, reason: problem.code }), { name: 'trackers.sending_refused' })
    throw refusal(tracker.kind, problem, fieldOf(problem.code, credential))
  }
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      if (body.sync) await save(tx, body.sync)
      // what a person changed or stopped meanwhile counts
      const now = await readyToSend(tx, trackerId, sees, { lock: true })
      if (now.tracker.connectionId !== tracker.connectionId) throw conflict('changed', 'The connection of this project was changed meanwhile.')
      if (credential) await storeWriter(tx, deps.connections.encryptForOrg, tracker.connectionId, { credential, expiresAt, by: caller.userId }, new Date(deps.now()))
      else if (!(await writerOf(tx, tracker.connectionId))) throw conflict('changed', 'The token was deleted meanwhile.')
      await setSending(tx, trackerId, true)
      await countAnew(tx, trackerId)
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
  const writer = forget ? await writerOf(tx, tracker.connectionId) : null
  // what a relay has is not ours to delete
  const had = writer !== null && !writer.relay
  const others = had ? await forgetWriter(tx, tracker.connectionId!) : []
  if (sending || had) await record(tx, deps, caller, 'specs.tracker.sending_stopped', tracker.id, { project_id: tracker.projectId, access_deleted: had, other_projects: others.length })
}

/** Tries everything again that the tracker did not take, and at once what a problem of the token held up. */
export async function sendRefusedAgain(tx: OrgTx, deps: Pick<SendingDeps, 'auditSink'>, caller: ConnectionCaller, tracker: TrackerRow): Promise<void> {
  // before its pairs, as a message of the tracker takes them
  await syncOf(tx, tracker.id, { lock: true })
  await countAnew(tx, tracker.id)
  await lookAgain(tx, tracker.id, 'refused')
  await letSend(tx, tracker.id)
  await record(tx, deps, caller, 'specs.tracker.sending_retried', tracker.id, { project_id: tracker.projectId })
  await applySoon(tx, tracker.id)
  await sendSoon(tx, tracker.id)
}

/** The fields that another side sets from now on: nothing is known of them then. */
export const changedOwners = (before: TrackerOwners, after: TrackerOwners) => WORK_ITEM_TICKET_FIELDS.filter((field) => before[field] !== after[field])
