/**
 * Choosing what is copied from a connected document system (SRC-3.2, #899), for Owners and Admins of the organisation
 * (`knowledge.connect`, checked by the routes):
 *
 * - **The places** come from the connector, over the connection: what the app may read of the customer's sites, and nothing
 *   else. An address that is not in the list is looked up; one that can be read joins the connection's sites.
 * - **Connecting** one makes a source in the state `preview` and starts a count (sync-preview.ts). Nothing of it is
 *   scheduled and nothing copied.
 * - **Confirming** names the count the person read. A source that would be over a limit is refused with the number that was
 *   found, and so is one that does not fit in the storage of the organisation. Then the same run copies what it listed.
 * - **Other filters** are counted in the same way first. A source that was confirmed before keeps its old ones, and its
 *   files, until the new numbers are confirmed.
 * - **Leaving** a place ends the reading of this one source, as removing the connection does for all of its sources.
 *
 * A project that is archived, or that is not the organisation's, answers 404.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_SOURCES_PER_PLACE,
  type KnowledgeConnectionDeleteQuery,
  type KnowledgePlace,
  type KnowledgePlaceConnectBody,
  type KnowledgePlaceCount,
  type KnowledgePlaceFound,
  type KnowledgePlaceList,
  type KnowledgePlaceProblem,
  type KnowledgeSourceChoice,
  type KnowledgeSourceFilters,
  type KnowledgeStoredFilters,
} from '@nexgile/platform-client'
import { KNOWLEDGE_PLACE_LIMITS } from '@nexgile/platform-client/schemas/knowledge-places'
import { ApiError } from '../http/errors.ts'
import { knowledgeActionsAt } from './authz.ts'
import type { KnowledgeConfig } from './config.ts'
import { SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from './connections/kinds.ts'
import { findPlace, letSourcesGo, type ConnectionCaller, type ConnectionDeps } from './connections/service.ts'
import { findConnection, lockSourcesOf, type ConnectionRow } from './connections/store.ts'
import { ConnectorError, type ChosenPlace, type ConnectorPlace, type ConnectorRegistry, type KnowledgeConnector } from './connectors/connector.ts'
import { lockKnowledge, type KnowledgeContext } from './files.ts'
import { isKnowledgeContentType } from './limits.ts'
import { API_SOURCE, getSource, insertConnectedSource, listSources, recordSource } from './sources.ts'
import { overLimits, RUN_COUNTED, SOURCE_PREVIEW, type FoundNumbers } from './sync-preview.ts'
import { cleanId, cleanUrl, oneLine, type SourceFilters } from './sync-rules.ts'
import { goOnConfirmed, startSync } from './sync.ts'

/** A person waits for these calls. */
const CALL_TIMEOUT_MS = 25_000
const NAME_CHARS = 255

export interface PlaceDeps {
  db: Db
  connections: ConnectionDeps
  connectors: ConnectorRegistry
  config: Pick<KnowledgeConfig, 'sourceMaxFiles' | 'sourceMaxBytes'>
  /** 402 `quota_exceeded` when so many bytes more do not fit in the organisation's storage. */
  requireStorage(tx: OrgTx, bytes: number): Promise<void>
  now(): number
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const refused = (reason: KnowledgePlaceProblem, message: string) => conflict(reason, message)

type Placed = { connection: ConnectionRow; connector: KnowledgeConnector & Required<Pick<KnowledgeConnector, 'places' | 'choose' | 'top'>> }

async function requirePlaces(tx: OrgTx, deps: Pick<PlaceDeps, 'connectors'>, connectionId: string): Promise<Placed> {
  const connection = await findConnection(tx, connectionId)
  if (!connection) throw new ApiError('not_found')
  const connector = deps.connectors.get(connection.kind)
  if (!connector?.places || !connector.choose || !connector.top) throw refused('no_places', 'This connection has no places to choose here.')
  if (connection.state === 'paused') throw refused('connection_paused', 'This connection is paused.')
  return { connection, connector: connector as Placed['connector'] }
}

/** Runs a call of the connector; what the document system refuses is a 409 with the reason. */
async function asked<T>(deps: PlaceDeps, at: { orgId: string; connectionId: string }, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await call(AbortSignal.timeout(CALL_TIMEOUT_MS))
  } catch (err) {
    if (err instanceof ApiError) throw err
    const code = err instanceof ConnectorError ? err.code : 'unavailable'
    if (code === 'not_found' || code === 'place_gone') throw refused('place_gone', 'This place is not there any more.')
    if (code !== 'unauthorized') throw refused('unreachable', 'The document system gave no answer.')
    // The connector wrote on the connection what is wrong with it; when nothing is, the door of this one place is closed
    const connection = await deps.db.withOrg(at.orgId, (tx) => findConnection(tx, at.connectionId), { name: 'knowledge.places.why' })
    if (!connection) throw new ApiError('not_found')
    if (connection.lastErrorCode && connection.lastErrorCode !== 'places_closed') throw conflict(connection.lastErrorCode, 'The connection does not work.')
    throw refused('place_closed', 'The connection may not read this place.')
  }
}

const placeJson = (p: ConnectorPlace): KnowledgePlace => ({ ...p, name: oneLine(p.name, NAME_CHARS) || '-', url: cleanUrl(p.url) })

export async function listPlaces(deps: PlaceDeps, orgId: string, connectionId: string, query: { within?: string | undefined; page?: string | undefined }): Promise<KnowledgePlaceList> {
  const { connector } = await deps.db.withOrg(orgId, (tx) => requirePlaces(tx, deps, connectionId), { name: 'knowledge.places.connection' })
  const at = { orgId, connectionId }
  const { places, next } = await asked(deps, at, (signal) => connector.places(at, query.within ?? null, query.page ?? null, { signal }))
  if (next !== null && next.length > KNOWLEDGE_PLACE_LIMITS.pageChars) throw refused('unreachable', 'The document system gave no usable answer.')
  return { places: places.filter((p) => p.id.length <= KNOWLEDGE_PLACE_LIMITS.idChars).map(placeJson), next }
}

export async function lookUpPlace(deps: PlaceDeps, caller: ConnectionCaller, connectionId: string, address: string): Promise<KnowledgePlaceFound> {
  const { connector } = await deps.db.withOrg(caller.orgId, (tx) => requirePlaces(tx, deps, connectionId), { name: 'knowledge.places.connection' })
  const { place, missingRights } = await findPlace(deps.connections, caller, connectionId, address)
  return { place: placeJson(connector.top(place)), missingRights }
}

// ── filters ──────────────────────────────────────────────────────────────────

/** The person's filters as the sync reads them: a folder by the id its listing gives it. */
function filtersOf(connector: KnowledgeConnector, settings: unknown, given: KnowledgeSourceFilters): SourceFilters {
  const leaveOut = (given.leaveOut ?? []).map((id, i) => {
    const listed = connector.folderIds?.listedIdOf(id, settings)
    if (!listed) throw new ApiError('validation_failed', undefined, { details: [{ path: `filters.leaveOut.${i}`, message: 'is not a folder of this place' }] })
    return cleanId(listed)
  })
  return {
    ...(given.types ? { types: [...new Set(given.types)] } : {}),
    ...(given.maxBytes === undefined ? {} : { maxBytes: given.maxBytes }),
    ...(given.changedSince === undefined ? {} : { changedSince: new Date(given.changedSince).toISOString() }),
    ...(leaveOut.length > 0 ? { leaveOut: [...new Set(leaveOut)] } : {}),
  }
}

function filtersJson(filters: SourceFilters | null, settings: unknown, connector: KnowledgeConnector | undefined, names: ReadonlyMap<string, string>): KnowledgeStoredFilters {
  return {
    types: filters?.types?.filter(isKnowledgeContentType) ?? null,
    maxBytes: filters?.maxBytes ?? null,
    changedSince: filters?.changedSince ?? null,
    leaveOut: (filters?.leaveOut ?? []).flatMap((listed) => {
      const id = connector?.folderIds?.placeIdOf(listed, settings)
      return id ? [{ id, name: names.get(listed) ?? null }] : []
    }),
  }
}

// ── a source's choice ────────────────────────────────────────────────────────

interface ChoiceRow {
  id: string
  projectId: string | null
  kind: string
  state: string
  connectionId: string | null
  connectionState: string | null
  settings: unknown
  place: { id?: string; names?: string[]; url?: string | null } | null
  filters: SourceFilters | null
  waitUntil: Date | null
}

interface CountRow {
  id: string
  state: string
  counting: boolean
  listed: number
  startedAt: Date
  countedAt: Date | null
  finished: boolean
  errorCode: string | null
  filters: SourceFilters | null
  found: FoundNumbers | null
}

/** The source and its last run, when a person of `caller`'s rights may change it; 404 otherwise. */
async function readChoice(tx: OrgTx, caller: ConnectionCaller, sourceId: string, opts: { lock?: boolean } = {}): Promise<{ source: ChoiceRow; run: CountRow | null }> {
  if (opts.lock) await tx.named('knowledge.places.lock')`select 1 from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for update`
  const [source] = await tx.named('knowledge.places.source')<ChoiceRow>`
    select s.id, s.project_id as "projectId", s.kind, s.state, s.connection_id as "connectionId", c.state as "connectionState", s.settings, s.place, s.filters, s.wait_until as "waitUntil"
    from knowledge_sources s left join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
    where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.kind <> ${API_SOURCE} and s.state <> ${SOURCE_BEING_REMOVED}`
  if (!source) throw new ApiError('not_found')
  await requireTarget(tx, caller, source.projectId)
  const [run] = await tx.named('knowledge.places.run')<CountRow>`
    select id, state, preview and confirmed_at is null as counting, listed, started_at as "startedAt", counted_at as "countedAt", finished_at is not null as finished, error_code as "errorCode", filters, found
    from knowledge_sync_runs where org_id = ${tx.orgId} and source_id = ${sourceId} order by started_at desc, id desc limit 1`
  return { source, run: run ?? null }
}

/** 404 unless files may be added there: a live project of the organisation, or its own files. */
async function requireTarget(tx: OrgTx, caller: ConnectionCaller, projectId: string | null): Promise<void> {
  if (!(await knowledgeActionsAt(tx, caller.userId, projectId))?.has('knowledge.manage')) throw new ApiError('not_found')
}

const countState = (run: CountRow): KnowledgePlaceCount['state'] => (!run.finished ? (run.state === RUN_COUNTED ? 'counted' : 'counting') : run.state === 'failed' ? 'failed' : 'over')

export async function getChoice(tx: OrgTx, deps: Pick<PlaceDeps, 'connectors' | 'config'>, caller: ConnectionCaller, sourceId: string): Promise<KnowledgeSourceChoice> {
  const { source, run } = await readChoice(tx, caller, sourceId)
  const count = run?.counting ? run : null
  const leaveOut = [...new Set([...(source.filters?.leaveOut ?? []), ...(count?.filters?.leaveOut ?? [])])]
  const names = new Map(
    leaveOut.length === 0
      ? []
      : (
          await tx.named('knowledge.places.folder_names')<{ id: string; name: string }>`
            select external_id as id, name from knowledge_source_folders
            where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id in (select jsonb_array_elements_text(${JSON.stringify(leaveOut)}::text::jsonb))`
        ).map((f) => [f.id, f.name] as const),
  )
  const connector = deps.connectors.get(source.kind)
  const shown = (filters: SourceFilters | null) => filtersJson(filters, source.settings, connector, names)
  return {
    source: await getSource(tx, sourceId),
    connectionId: source.connectionId,
    place: { id: source.place?.id ?? null, names: source.place?.names ?? [], url: source.place?.url ?? null },
    filters: shown(source.filters),
    count: count && {
      id: count.id,
      state: countState(count),
      listed: Number(count.listed),
      startedAt: count.startedAt.toISOString(),
      countedAt: count.countedAt?.toISOString() ?? null,
      waitUntil: source.waitUntil?.toISOString() ?? null,
      errorCode: count.errorCode,
      filters: shown(count.filters),
      numbers: count.found?.numbers ?? null,
      over: count.found ? overLimits(count.found.room, deps.config) : [],
    },
  }
}

const placeOf = (id: string, chosen: ChosenPlace) => ({ id, names: chosen.names.slice(0, 50).map((name) => oneLine(name, NAME_CHARS) || '-'), url: cleanUrl(chosen.url) })

/** A source of a chosen place, which is counted at once. */
export async function connectPlace(deps: PlaceDeps, ctx: KnowledgeContext, caller: ConnectionCaller, connectionId: string, body: KnowledgePlaceConnectBody): Promise<KnowledgeSourceChoice> {
  const { orgId } = caller
  const { projectId } = body
  const requireRoom = async (tx: OrgTx): Promise<void> => {
    if ((await listSources(tx, projectId)).length < KNOWLEDGE_SOURCES_PER_PLACE) return
    ctx.onLimit?.('knowledge_sources')
    throw new ApiError('limit_reached', `The limit knowledge_sources (${KNOWLEDGE_SOURCES_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_sources', max: KNOWLEDGE_SOURCES_PER_PLACE } })
  }
  // What can be told without a call is told before one
  const { connection, connector } = await deps.db.withOrg(
    orgId,
    async (tx) => {
      await requireTarget(tx, caller, projectId)
      await requireRoom(tx)
      return requirePlaces(tx, deps, connectionId)
    },
    { name: 'knowledge.places.connection' },
  )
  const at = { orgId, connectionId }
  const chosen = await asked(deps, at, (signal) => connector.choose(at, body.placeId, { signal }))
  const filters = filtersOf(connector, chosen.settings, body.filters)
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      await requireTarget(tx, caller, projectId)
      // the connection stays as it is until this is stored
      await tx.named('knowledge.places.connection_share')`select 1 from knowledge_connections where id = ${connectionId} and org_id = ${orgId} for share`
      await requirePlaces(tx, deps, connectionId)
      await requireRoom(tx)
      const [same] = await tx.named('knowledge.places.same')`
        select 1 from knowledge_sources where org_id = ${orgId} and project_id is not distinct from ${projectId}::uuid and connection_id = ${connectionId}
          and settings = ${JSON.stringify(chosen.settings)}::text::jsonb and top_folder is not distinct from ${chosen.topFolder}::text`
      if (same) throw refused('place_taken', 'This place is copied to here already.')
      const id = await insertConnectedSource(tx, ctx, caller, { projectId, kind: connection.kind, name: body.name, state: SOURCE_PREVIEW, connectionId, settings: chosen.settings, topFolder: chosen.topFolder, place: placeOf(body.placeId, chosen), filters })
      await startSync(tx, id, { now: new Date(deps.now()), askedBy: caller.userId, count: { filters } })
      return getChoice(tx, deps, caller, id)
    },
    { name: 'knowledge.places.connect' },
  )
}

/** 409 for a source that nothing can be read for now. */
function requireReadable(source: ChoiceRow): void {
  if (source.state === SOURCE_DISCONNECTED || source.connectionId === null) throw refused('disconnected', 'The connection of this source was removed.')
  if (source.connectionState === 'paused' || (source.state !== 'active' && source.state !== SOURCE_PREVIEW)) throw refused('connection_paused', 'The connection of this source is paused.')
}

/** Ends a count that waits or runs. Its list goes with it. */
const dropCount = (tx: OrgTx, run: CountRow) => tx.named('knowledge.places.drop_count')`delete from knowledge_sync_runs where id = ${run.id} and org_id = ${tx.orgId} and preview and confirmed_at is null`

/** Other filters, or the same once more: everything is counted again. */
export async function changeChoice(tx: OrgTx, deps: PlaceDeps, caller: ConnectionCaller, sourceId: string, given: KnowledgeSourceFilters): Promise<KnowledgeSourceChoice> {
  const { source, run } = await readChoice(tx, caller, sourceId, { lock: true })
  requireReadable(source)
  const connector = deps.connectors.get(source.kind)
  if (!connector?.choose) throw refused('no_places', 'This connection has no places to choose here.')
  const filters = filtersOf(connector, source.settings, given)
  if (run?.counting) await dropCount(tx, run)
  else if (run && !run.finished) throw refused('sync_open', 'This source is being synced.')
  if (source.state === SOURCE_PREVIEW) await tx.named('knowledge.places.filters')`update knowledge_sources set filters = ${JSON.stringify(filters)}::text::jsonb, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`
  await startSync(tx, sourceId, { now: new Date(deps.now()), askedBy: caller.userId, count: { filters } })
  return getChoice(tx, deps, caller, sourceId)
}

export async function confirmChoice(tx: OrgTx, deps: PlaceDeps, ctx: KnowledgeContext, caller: ConnectionCaller, sourceId: string, countId: string): Promise<{ choice: KnowledgeSourceChoice; files: number }> {
  const { source, run } = await readChoice(tx, caller, sourceId, { lock: true })
  requireReadable(source)
  if (!run?.counting) throw refused('nothing_to_confirm', 'Nothing of this source waits to be confirmed.')
  if (run.id !== countId.toLowerCase() || run.finished || run.state !== RUN_COUNTED || !run.found) throw refused('count_changed', 'The numbers changed. Read them again.')
  const { numbers, room } = run.found
  const [over] = overLimits(room, deps.config)
  if (over) {
    const limit = `knowledge_source_${over.limit}`
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${over.max}) would be passed: ${over.found}.`, { details: { limit, max: over.max, found: over.found } })
  }
  if (room.newBytes > 0) await deps.requireStorage(tx, room.newBytes)
  await goOnConfirmed(tx, { id: run.id, sourceId }, caller.userId, new Date(deps.now()))
  await recordSource(tx, ctx, caller, 'specs.knowledge.source_confirmed', source, {
    project_id: source.projectId,
    kind: source.kind,
    first: source.state === SOURCE_PREVIEW,
    files: numbers.copy.files,
    bytes: numbers.copy.bytes,
    left_out: numbers.files - numbers.copy.files,
    gone: numbers.gone,
    filters: Object.keys(run.filters ?? {}).map((name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)).sort(),
  })
  return { choice: await getChoice(tx, deps, caller, sourceId), files: numbers.copy.files }
}

/** A source nobody confirmed goes; one that was confirmed before stays as it was. */
export async function cancelChoice(tx: OrgTx, ctx: KnowledgeContext, caller: ConnectionCaller, sourceId: string): Promise<void> {
  await lockKnowledge(tx)
  const { source, run } = await readChoice(tx, caller, sourceId, { lock: true })
  if (source.state !== SOURCE_PREVIEW) {
    if (run?.counting) await dropCount(tx, run)
    return
  }
  await recordSource(tx, ctx, caller, 'specs.knowledge.source_deleted', source, { project_id: source.projectId, kind: source.kind, files: 0 })
  await tx.named('knowledge.places.cancel')`delete from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
}

/** Ends the copying from this place, for a source that a connection keeps; the files as `copies` says. */
export async function leavePlace(tx: OrgTx, deps: PlaceDeps, ctx: KnowledgeContext, caller: ConnectionCaller, sourceId: string, copies: KnowledgeConnectionDeleteQuery['copies']): Promise<{ files: number }> {
  await lockKnowledge(tx)
  const { source } = await readChoice(tx, caller, sourceId)
  if (source.connectionId === null) throw refused('disconnected', 'The connection of this source was removed.')
  const sources = (await lockSourcesOf(tx, source.connectionId)).filter((s) => s.id === sourceId)
  await letSourcesGo(tx, ctx, caller, sources, copies, new Date(deps.now()))
  return { files: sources[0]?.files ?? 0 }
}
