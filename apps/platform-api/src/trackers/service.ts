/**
 * JSY-1.1 (#1087): choosing which projects of a tracker are copied into a Specs project, and pausing, reading and removing them.
 * For Owners and Admins of the organisation (`knowledge.connect`), who also make the connections.
 *
 * - **A project is chosen from what the connection's account sees**, and only when the tracker shows it now: its id, key and
 *   name are the tracker's own. A project that was disconnected and is chosen again goes on with the copy it has.
 * - **Other own fields, and another choice of comments** (JSY-3), need every ticket again, so the open run ends and one from
 *   the first ticket starts. Comments that are not to be read any more go at once.
 * - **Paused**: the open run ends at once; its bookmark stays, so going on does not begin again.
 * - **Removed**: nothing is read any more. The copy stays as it was (`keep`), or a job takes it away (`delete`).
 *
 * The kill switch `specs.trackers` stops everything here that calls a tracker or starts a run; the list and removing go on.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isTrackerKind, TRACKER_LIMITS, type Tracker, type TrackerAddBody, type TrackerChoices, type TrackerConnectionKind, type TrackerDetail, type TrackerRemoveQuery, type TrackerUpdateBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import { requireFieldsUnchanged } from '../http/unchanged.ts'
import { ConnectionProblem } from '../knowledge/connections/kinds.ts'
import { openConnection, type ConnectionCaller, type ConnectionDeps } from '../knowledge/connections/service.ts'
import { problemOf, type ConnectionSession } from '../knowledge/connections/session.ts'
import { findConnection, type ConnectionRow } from '../knowledge/connections/store.ts'
import type { TrackerClient, TrackerProjectRef } from './client.ts'
import { botsOf, forgetComments, readingOf } from './comments.ts'
import { TrackerError } from './errors.ts'
import { mayReadProject } from './places.ts'
import { clientOf } from './products.ts'
import { enqueueRemoval } from './queue.ts'
import { findTracker, insertTracker, listTrackers, lockTracker, sameTracker, setAsked, setConfig, setNextRead, setState, startRun, stopRuns, trackerDetail, type TrackerConfig, type TrackerRow } from './store.ts'
import { setSending } from './send/store.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000

export interface TrackerDeps {
  db: Db
  auditSink: AuditSink
  connections: ConnectionDeps
  /** JSY-3: the kill switch `specs.tracker_comments`. */
  comments(orgId: string): boolean
  now(): number
}

type Verb = 'specs.tracker.added' | 'specs.tracker.updated' | 'specs.tracker.read_asked' | 'specs.tracker.removed'

async function record<V extends Verb>(tx: OrgTx, deps: Pick<TrackerDeps, 'auditSink'>, caller: ConnectionCaller, action: V, trackerId: string, details: AuditDetailsOf<V>, name?: string): Promise<void> {
  await deps.auditSink.record(
    {
      action,
      ...(name ? { feed: { name } } : {}),
      orgId: caller.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'tracker_project', id: trackerId },
      outcome: 'success',
      details: details as never,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

/** 409 with the reason, a word of `KNOWLEDGE_CONNECTION_PROBLEMS` or `TRACKER_PROBLEMS`, when the tracker cannot be asked. */
async function asked<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (err) {
    if (err instanceof ApiError) throw err
    const problem = err instanceof TrackerError ? err : problemOf(err)
    throw conflict(problem.code, problem instanceof ConnectionProblem ? problem.message : 'The tracker could not be read.')
  }
}

type TrackerConnection = ConnectionRow & { kind: TrackerConnectionKind }

async function requireTrackerConnection(tx: OrgTx, connectionId: string): Promise<TrackerConnection> {
  const connection = await findConnection(tx, connectionId)
  if (!connection || !isTrackerKind(connection.kind)) throw new ApiError('not_found')
  if (connection.state === 'paused') throw conflict('connection_paused', 'This connection is paused.')
  return connection as TrackerConnection
}

async function openClient(deps: TrackerDeps, orgId: string, connection: TrackerConnection): Promise<{ client: TrackerClient; session: ConnectionSession }> {
  const session = await openConnection(deps.connections, orgId, connection.id, AbortSignal.timeout(CALL_TIMEOUT_MS))
  return { client: clientOf(connection.kind, session), session }
}

/** The projects there that may be chosen: the ones the connection is limited to, or each one its account sees. */
export async function trackerChoices(deps: TrackerDeps, orgId: string, connectionId: string, query: { search?: string | undefined; start?: number | undefined }): Promise<TrackerChoices> {
  const connection = await deps.db.withOrg(orgId, (tx) => requireTrackerConnection(tx, connectionId), { name: 'trackers.connection' })
  const [search, start] = [query.search ?? '', query.start ?? 0]
  const { places } = connection.config
  if (places.length > 0) {
    const wanted = search.toLowerCase()
    const found = places.flatMap((p) => (p.id && p.access === 'read' ? [{ externalId: p.id, key: p.ref, name: p.name ?? p.ref }] : [])).filter((p) => p.key.toLowerCase().includes(wanted) || p.name.toLowerCase().includes(wanted))
    const end = start + TRACKER_LIMITS.choices
    return { projects: found.slice(start, end), next: end < found.length ? end : null }
  }
  return asked(async () => (await openClient(deps, orgId, connection)).client.projects(search, start))
}

async function requireRoom(tx: OrgTx, projectId: string, onLimit: (limit: string) => void): Promise<void> {
  const [row] = await tx.named('trackers.room')<{ n: number }>`select count(*)::int as n from tracker_projects where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'removing'`
  if ((row?.n ?? 0) < TRACKER_LIMITS.perProject) return
  onLimit('trackers_per_project')
  throw new ApiError('limit_reached', `The limit trackers_per_project (${TRACKER_LIMITS.perProject}) is reached.`, { details: { limit: 'trackers_per_project', max: TRACKER_LIMITS.perProject } })
}

export async function addTracker(deps: TrackerDeps, caller: ConnectionCaller, projectId: string, body: TrackerAddBody, on: { sees(tx: OrgTx): Promise<unknown>; onLimit(limit: string): void }): Promise<TrackerDetail> {
  const { orgId } = caller
  const connection = await deps.db.withOrg(
    orgId,
    async (tx) => {
      // 404 for a project the person does not see
      await on.sees(tx)
      return requireTrackerConnection(tx, body.connectionId)
    },
    { name: 'trackers.connection' },
  )
  const { address } = connection.config
  if (!address) throw new Error('a connection to a tracker has no address')
  const project = await asked(async (): Promise<TrackerProjectRef> => {
    const { client, session } = await openClient(deps, orgId, connection)
    const found = await client.project(body.externalId)
    if (!found) throw new TrackerError('project_gone')
    if (!mayReadProject(session.config, found)) throw new ConnectionProblem('places_closed', 'This project is not one of those that the connection may read.')
    return found
  })
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      const now = new Date(deps.now())
      // one at a time in a Specs project, so that the limit holds; the connection stays until this is stored
      await tx.named('trackers.add_lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${orgId} for no key update`
      await tx.named('trackers.connection_share')`select 1 from knowledge_connections where id = ${connection.id} and org_id = ${orgId} for share`
      await requireTrackerConnection(tx, connection.id)
      const there = await sameTracker(tx, projectId, address, project.externalId)
      if (there && there.state !== 'disconnected') throw conflict('already_there', 'This project is copied already.')
      const id = there?.id ?? Bun.randomUUIDv7()
      if (there) await setState(tx, id, 'active', now, connection.id)
      else {
        await requireRoom(tx, projectId, on.onLimit)
        await insertTracker(tx, { id, projectId, connectionId: connection.id, kind: connection.kind, address, project, createdBy: caller.userId, now })
      }
      await setNextRead(tx, id, now)
      await startRun(tx, id, { now, askedBy: caller.userId, comments: deps.comments(orgId) })
      await record(tx, deps, caller, 'specs.tracker.added', id, { project_id: projectId, connection_id: connection.id, kind: connection.kind, again: there !== null })
      return detailOf(tx, deps, id)
    },
    { name: 'trackers.add' },
  )
}

type OfComments = Pick<TrackerDeps, 'comments'>

async function detailOf(tx: OrgTx, deps: OfComments, trackerId: string): Promise<TrackerDetail> {
  const row = await findTracker(tx, trackerId)
  if (!row) throw new ApiError('not_found')
  return trackerDetail(tx, row, deps.comments(tx.orgId))
}

async function requireLocked(tx: OrgTx, trackerId: string): Promise<TrackerRow> {
  const row = await lockTracker(tx, trackerId)
  if (!row) throw new ApiError('not_found')
  return row
}

const disconnected = () => conflict('disconnected', 'This project is not connected any more.')

export async function getTracker(tx: OrgTx, deps: OfComments, trackerId: string): Promise<TrackerDetail> {
  return detailOf(tx, deps, trackerId)
}

export async function getTrackers(tx: OrgTx, projectId: string): Promise<Tracker[]> {
  return listTrackers(tx, projectId)
}

export async function updateTracker(tx: OrgTx, deps: TrackerDeps, caller: ConnectionCaller, trackerId: string, body: TrackerUpdateBody): Promise<TrackerDetail> {
  const row = await requireLocked(tx, trackerId)
  if (row.state === 'disconnected') throw disconnected()
  const now = new Date(deps.now())
  const changed: Array<'paused' | 'resumed' | 'fields' | 'comments' | 'bots'> = []
  const config: Partial<TrackerConfig> = {}
  let { state } = row
  requireFieldsUnchanged(body.expected, { fields: row.config.fields ?? [], bots: [...botsOf(row.config)] }, (['fields', 'bots'] as const).filter((f) => body[f] !== undefined))
  if (body.paused === true && state !== 'paused') {
    state = 'paused'
    changed.push('paused')
  } else if (body.paused === false && state === 'paused') {
    const connection = row.connectionId ? await findConnection(tx, row.connectionId) : null
    state = connection?.state === 'paused' ? 'connection_paused' : 'active'
    changed.push('resumed')
  }
  if (body.fields) {
    const known = new Set((row.shape.fields ?? []).map((f) => f.id))
    const unknown = body.fields.findIndex((id) => !known.has(id))
    if (unknown !== -1) throw new ApiError('validation_failed', undefined, { details: [{ path: `fields.${unknown}`, message: 'is not an own field of this project' }] })
    const wanted = [...new Set(body.fields)].sort()
    if (JSON.stringify(wanted) !== JSON.stringify([...(row.config.fields ?? [])].sort())) {
      config.fields = wanted
      changed.push('fields')
    }
  }
  const before = readingOf(row.config)
  if (body.readComments !== undefined && body.readComments !== before) {
    config.readComments = body.readComments
    changed.push('comments')
  }
  if (body.bots) {
    const wanted = [...new Map(body.bots.map((name) => [name.toLowerCase(), name])).values()]
    const same = (names: readonly string[]) => JSON.stringify(names.map((n) => n.toLowerCase()).sort())
    if (same(wanted) !== same(botsOf(row.config))) {
      config.bots = wanted
      changed.push('bots')
    }
  }
  if (changed.length === 0) return trackerDetail(tx, row, deps.comments(tx.orgId))
  const again = Object.keys(config).length > 0
  if (state !== row.state) await setState(tx, trackerId, state, now)
  if (state !== 'active' || again) await stopRuns(tx, [trackerId], now)
  if (again) await setConfig(tx, trackerId, config, now)
  // fewer are wanted: nobody reads them until the next run was through, which may be paused
  if (config.readComments && (config.readComments === 'none' || before === 'all')) await forgetComments(tx, trackerId)
  if (state === 'active') {
    await setNextRead(tx, trackerId, now)
    await startRun(tx, trackerId, { now, askedBy: caller.userId, comments: deps.comments(tx.orgId) })
  }
  await record(tx, deps, caller, 'specs.tracker.updated', trackerId, { project_id: row.projectId, changed, fields: (config.fields ?? row.config.fields ?? []).length, comments: config.readComments ?? before })
  return detailOf(tx, deps, trackerId)
}

/** Reads what changed now, with the look for missing tickets; at most every 5 minutes, unless the last run failed. */
export async function readTracker(tx: OrgTx, deps: TrackerDeps, caller: ConnectionCaller, trackerId: string): Promise<TrackerDetail> {
  const row = await requireLocked(tx, trackerId)
  if (row.state === 'disconnected') throw disconnected()
  if (row.state !== 'active') throw conflict(row.state, row.state === 'paused' ? 'This project is paused.' : 'The connection of this project is paused.')
  const now = new Date(deps.now())
  const { run } = await trackerDetail(tx, row, false)
  if (run && run.finishedAt === null) return detailOf(tx, deps, trackerId)
  const wait = row.askedAt && run?.state !== 'failed' ? Math.ceil((row.askedAt.getTime() + TRACKER_LIMITS.askMinutes * 60_000 - now.getTime()) / 1000) : 0
  if (wait > 0) {
    throw new ApiError('rate_limited', `A project is read on request at most every ${TRACKER_LIMITS.askMinutes} minutes.`, { headers: { 'Retry-After': String(wait) }, details: { limit: 'tracker_ask', retryAfterSeconds: wait } })
  }
  await setAsked(tx, trackerId, now)
  await startRun(tx, trackerId, { now, askedBy: caller.userId, comments: deps.comments(tx.orgId) })
  await record(tx, deps, caller, 'specs.tracker.read_asked', trackerId, { project_id: row.projectId })
  return detailOf(tx, deps, trackerId)
}

export async function removeTracker(tx: OrgTx, deps: TrackerDeps, caller: ConnectionCaller, trackerId: string, copy: TrackerRemoveQuery['copy']): Promise<void> {
  const row = await requireLocked(tx, trackerId)
  if (copy === 'keep' && row.state === 'disconnected') return
  const now = new Date(deps.now())
  const { tickets, gone } = await trackerDetail(tx, row, false)
  await setState(tx, trackerId, copy === 'keep' ? 'disconnected' : 'removing', now, null)
  await setSending(tx, trackerId, false)
  await stopRuns(tx, [trackerId], now)
  if (copy === 'delete') await enqueueRemoval(tx, trackerId, 1)
  await record(tx, deps, caller, 'specs.tracker.removed', trackerId, { project_id: row.projectId, copy, tickets: tickets + gone }, row.name)
}
