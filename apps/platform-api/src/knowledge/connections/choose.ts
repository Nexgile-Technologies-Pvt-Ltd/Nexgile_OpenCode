/**
 * SRC-4.2 (#902): choosing what a source of a connection reads, seeing the numbers, and starting it. For Owners and Admins
 * (`knowledge.connect`, checked by the routes), for every kind of document system that has a picker.
 *
 * - **Finding** (`findPlaces`): the picker of the connection's kind asks the document system. An answer takes about
 *   `COLLECT_MS`; a long list goes on with a cursor.
 * - **Counting** (`countSource`): the choice is looked up once more here, so what the source reads is never only what a client
 *   said. The source is stored in the state `preview`, and its first run lists everything and stops (sync.ts). Nothing is
 *   copied, no file changes, and the project's people do not see it. One choice is one source in a place: a second one
 *   answers 409, and counting the same again replaces a preview nobody started.
 * - **The numbers** (`previewOf`): what would be copied by type, what would be left out by reason, and the limit it is over.
 *   Every original the run listed is in one of the two.
 * - **Starting** (`startSource`): refused while it is over a limit, so a sync does not stop in the middle. The same run then
 *   copies what it listed.
 * - **Removing** one source of a connection (`removeSource`), with its copies or without.
 *
 * Names of spaces, titles, keys and what a person looked for are in no log line and no audit row.
 */
import type { OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_PLACE_LIMITS,
  KNOWLEDGE_SOURCE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCES_PER_PLACE,
  type KnowledgeConnectionKind,
  type KnowledgePlaces,
  type KnowledgePlacesQuery,
  type KnowledgeSource,
  type KnowledgeSourceChoiceBody,
  type KnowledgeSourceDeleteQuery,
  type KnowledgeSourcePreview,
  type KnowledgeSourceStartBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import { knowledgeActionsAt } from '../authz.ts'
import type { KnowledgeConfig } from '../config.ts'
import { recordOf } from '../connectors/connection-reader.ts'
import { ConfluenceSettings } from '../connectors/confluence.ts'
import { pickerOf } from '../connectors/registry.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { cutTo } from '../limits.ts'
import { API_SOURCE, deleteSource, getSource, listSources, nameSource, recordSource, requireApiSource } from '../sources.ts'
import { dropPreview, RUN_COUNTED, SOURCE_PREVIEW, startCounted, startSync } from '../sync.ts'
import { BusyProblem, ConnectionProblem, SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from './kinds.ts'
import { PlaceRefused, type SourcePicker } from './picker.ts'
import { connectionToRead, letSourcesGo, noteConnection, type ConnectionCaller, type ConnectionDeps } from './service.ts'
import type { ConnectionSession } from './session.ts'

/** One request for places collects parts of a list for this long, and one call has this long. */
const COLLECT_MS = 5_000
const CALL_MS = 15_000
const REQUEST_MS = 25_000
const ANSWER_MAX_BYTES = 16 * 1024 * 1024
/** Requests for places, and counts, of an organisation. */
export const PLACE_REQUESTS_PER_ORG_HOUR = 1200
export const PREVIEWS_PER_ORG_HOUR = 60

export interface ChooseDeps {
  connections: ConnectionDeps
  config: Pick<KnowledgeConfig, 'sourceMaxFiles' | 'sourceMaxBytes'>
  quotas: Pick<QuotaService, 'check' | 'refusal'>
}

// ── asking the document system ───────────────────────────────────────────────

/** A problem that stays is written on the connection, as a sync does it; one that may pass leaves it alone. */
const STAYS = (problem: ConnectionProblem) => !(problem instanceof BusyProblem) && problem.code !== 'unreachable' && problem.code !== 'address_unknown'

/** Runs `ask` with the picker of the connection; what the document system refuses is told with its reason. */
async function asking<T>(deps: ChooseDeps, orgId: string, connectionId: string, ask: (picker: SourcePicker, kind: KnowledgeConnectionKind) => Promise<T>): Promise<T> {
  const { connections } = deps
  try {
    const session = await connectionToRead(connections, orgId, connectionId, AbortSignal.timeout(REQUEST_MS))
    const picker = pickerOf(session.kind, { config: session.config, get: (path) => answerOf(session, path), until: Date.now() + COLLECT_MS })
    if (!picker) throw new ApiError('conflict', 'Nothing can be chosen in this kind of connection yet.', { details: { reason: 'kind_not_supported' } })
    return await ask(picker, session.kind)
  } catch (err) {
    if (err instanceof PlaceRefused) throw new ApiError('validation_failed', 'This cannot be chosen.', { details: [{ path: `choice.${err.field}`, message: 'This cannot be chosen.', reason: err.reason }] })
    if (!(err instanceof ConnectionProblem)) throw err
    if (STAYS(err)) await noteConnection(connections, orgId, connectionId, err.code)
    connections.logger.info('A place could not be looked up', { event: 'knowledge.places_failed', org_id: orgId, connection_id: connectionId, reason: err.code })
    throw new ApiError('conflict', err.message, { details: { reason: 'connection_failed', problem: err.code } })
  }
}

async function answerOf(session: ConnectionSession, path: string) {
  const res = await session.request(path, { timeoutMs: CALL_MS, maxBytes: ANSWER_MAX_BYTES })
  if (res.status === 403 || res.status === 404) return null
  if (res.status !== 200) throw new ConnectionProblem('unreachable', 'The document system did not answer as expected.')
  try {
    return recordOf(res.json())
  } catch {
    throw new ConnectionProblem('unreachable', 'The document system did not answer as expected.')
  }
}

export const findPlaces = (deps: ChooseDeps, orgId: string, connectionId: string, query: KnowledgePlacesQuery): Promise<KnowledgePlaces> => asking(deps, orgId, connectionId, (picker) => picker.places(query))

// ── counting ─────────────────────────────────────────────────────────────────

/** 404 unless the person may add files there: an Owner or Admin of the organisation may in every project that is there. */
async function requirePlace(tx: OrgTx, caller: KnowledgeActor, projectId: string | null): Promise<void> {
  if (!(await knowledgeActionsAt(tx, caller, projectId))?.has('knowledge.manage')) throw new ApiError('not_found')
}

/** The same choice reads the same: the ids in the settings, without the names, which can change. */
const choiceKey = (settings: unknown): string | null => {
  const s = ConfluenceSettings.safeParse(settings)
  return s.success ? JSON.stringify([s.data.space.id, s.data.page?.id ?? null, s.data.label?.name.toLowerCase() ?? null]) : null
}

function freeSourceName(wanted: string, taken: ReadonlySet<string>): string {
  const plain = cutTo(wanted.trim(), KNOWLEDGE_SOURCE_NAME_MAX_CHARS)
  if (!taken.has(plain.toLowerCase())) return plain
  for (let n = 2; ; n++) {
    const end = ` (${n})`
    const name = `${cutTo(plain, KNOWLEDGE_SOURCE_NAME_MAX_CHARS - end.length)}${end}`
    if (!taken.has(name.toLowerCase())) return name
  }
}

export async function countSource(deps: ChooseDeps, ctx: KnowledgeContext, caller: ConnectionCaller, connectionId: string, body: KnowledgeSourceChoiceBody): Promise<KnowledgeSourcePreview> {
  const { connections } = deps
  const { projectId } = body
  await connections.db.withOrg(caller.orgId, (tx) => requirePlace(tx, caller, projectId), { name: 'knowledge.choose.place' })
  const { chosen, kind } = await asking(deps, caller.orgId, connectionId, async (picker, of) => ({ chosen: await picker.choose(body.choice), kind: of }))
  const now = new Date(connections.now())
  return connections.db.withOrg(
    caller.orgId,
    async (tx) => {
      await lockKnowledge(tx)
      await requirePlace(tx, caller, projectId)
      // the connection may have been paused or removed while its document system was asked
      const [connection] = await tx.named('knowledge.choose.connection')<{ state: string }>`select state from knowledge_connections where id = ${connectionId} and org_id = ${tx.orgId} for share`
      if (!connection) throw new ApiError('not_found')
      if (connection.state === 'paused') throw new ApiError('conflict', 'This connection is paused.', { details: { reason: 'connection_paused' } })
      const same = await tx.named('knowledge.choose.same')<{ id: string; name: string; state: string; settings: unknown }>`
        select id, name, state, settings from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${connectionId} and project_id is not distinct from ${projectId}::uuid`
      const twin = same.find((s) => choiceKey(s.settings) === choiceKey(chosen.settings))
      if (twin && twin.state !== SOURCE_PREVIEW) throw new ApiError('conflict', 'These pages are copied here already.', { details: { reason: 'source_exists', sourceId: twin.id, name: twin.name } })
      if (twin) await dropPreview(tx, twin.id)
      const there = await listSources(tx, projectId)
      if (there.length >= KNOWLEDGE_SOURCES_PER_PLACE) {
        ctx.onLimit?.('knowledge_sources')
        throw new ApiError('limit_reached', `The limit knowledge_sources (${KNOWLEDGE_SOURCES_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_sources', max: KNOWLEDGE_SOURCES_PER_PLACE } })
      }
      const id = Bun.randomUUIDv7()
      const name = freeSourceName(chosen.name, new Set(there.map((s) => s.name.toLowerCase())))
      await tx.named('knowledge.choose.insert')`
        insert into knowledge_sources (id, org_id, project_id, kind, name, state, connection_id, settings, created_by, created_at, updated_at)
        values (${id}, ${tx.orgId}, ${projectId}::uuid, ${kind}, ${name}, ${SOURCE_PREVIEW}, ${connectionId}, ${JSON.stringify(chosen.settings)}::text::jsonb, ${caller.userId}, ${now}, ${now})`
      await ctx.audit.record(
        {
          action: 'specs.knowledge.source_counted',
          orgId: tx.orgId,
          actor: { type: 'user', id: caller.userId },
          target: { type: 'knowledge_source', id },
          outcome: 'success',
          details: { project_id: projectId, kind, of: body.choice.page ? 'page' : body.choice.label ? 'label' : 'space' },
          requestId: caller.meta?.requestId ?? null,
          ip: caller.meta?.ip ?? null,
          userAgent: caller.meta?.userAgent ?? null,
        },
        tx,
      )
      await startSync(tx, id, { now, askedBy: caller.userId, full: true })
      return previewOf(tx, deps, id)
    },
    { name: 'knowledge.choose.count', userId: caller.userId },
  )
}

// ── the numbers ──────────────────────────────────────────────────────────────

interface PreviewRow {
  projectId: string | null
  connectionId: string
  name: string
  state: string
  settings: unknown
  createdAt: Date
  waitUntil: Date | null
  runId: string
  runState: string
  errorCode: string | null
  finished: boolean
  listed: number
}

/** The source that was counted and not started, with its run; 404 for any other, also one that was started. */
async function previewRow(tx: OrgTx, sourceId: string, opts: { lock?: boolean } = {}): Promise<PreviewRow | null> {
  const [row] = await tx.named('knowledge.choose.preview')<PreviewRow>`
    select s.project_id as "projectId", s.connection_id as "connectionId", s.name, s.state, s.settings, s.created_at as "createdAt", s.wait_until as "waitUntil",
      r.id as "runId", r.state as "runState", r.error_code as "errorCode", r.finished_at is not null as finished, r.listed
    from knowledge_sources s join knowledge_sync_runs r on r.org_id = s.org_id and r.source_id = s.id
    where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.connection_id is not null and s.state = ${SOURCE_PREVIEW}
    order by r.started_at desc, r.id desc limit 1 ${opts.lock ? tx.fragment`for update of s` : tx.fragment``}`
  return row ?? null
}

interface Counted {
  files: KnowledgeSourcePreview['files']
  leftOut: KnowledgeSourcePreview['leftOut']
  over: KnowledgeSourcePreview['limits']['over']
}

/** What the run listed, by what will become of it. */
async function countedOf(tx: OrgTx, deps: Pick<ChooseDeps, 'config' | 'quotas'>, sourceId: string, runId: string): Promise<Counted> {
  const rows = await tx.named('knowledge.choose.numbers')<{ reason: string | null; contentType: string; attached: boolean; files: number; bytes: number }>`
    select reason, "contentType", attached, count(*)::int as files, coalesce(sum(size), 0)::float8 as bytes
    from (
      select case when state in ('left_out', 'failed') then coalesce(error_code, 'internal') end as reason,
        case when state in ('left_out', 'failed') then '' else coalesce(item->>'contentType', '') end as "contentType",
        state not in ('left_out', 'failed') and item->>'attachedTo' is not null as attached, (item->>'size')::float8 as size
      from knowledge_sync_items where org_id = ${tx.orgId} and source_id = ${sourceId} and run_id = ${runId} and action = 'copy'
    ) i group by reason, "contentType", attached order by files desc, "contentType"`
  const files = rows.filter((r) => r.reason === null).map((r) => ({ attached: r.attached, contentType: r.contentType, files: Number(r.files), bytes: Number(r.bytes) }))
  const leftOut = rows.filter((r) => r.reason !== null).map((r) => ({ reason: r.reason!, files: Number(r.files) }))
  const total = files.reduce((sum, f) => ({ files: sum.files + f.files, bytes: sum.bytes + f.bytes }), { files: 0, bytes: 0 })
  const over = total.files > deps.config.sourceMaxFiles ? 'files' : total.bytes > deps.config.sourceMaxBytes ? 'bytes' : (await deps.quotas.check(tx, 'storage.bytes.max', { adding: total.bytes })).allowed ? null : 'storage'
  return { files, leftOut, over }
}

export async function previewOf(tx: OrgTx, deps: Pick<ChooseDeps, 'config' | 'quotas'>, sourceId: string): Promise<KnowledgeSourcePreview> {
  const row = await previewRow(tx, sourceId)
  const settings = ConfluenceSettings.safeParse(row?.settings)
  if (!row || !settings.success) throw new ApiError('not_found')
  const { space, page, label } = settings.data
  const state = row.finished ? 'failed' : row.runState === RUN_COUNTED ? 'counted' : 'counting'
  const counted = state === 'counted' ? await countedOf(tx, deps, sourceId, row.runId) : null
  // the pages come first, and only when all are there it is known which of them belong to the choice
  const [read] = state === 'counting' ? await tx.named('knowledge.choose.found')<{ n: number }>`select count(*)::int as n from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${row.runId} and kind <> 'folder'` : []
  return {
    sourceId,
    projectId: row.projectId,
    connectionId: row.connectionId,
    name: row.name,
    choice: { space: { key: space.key, name: space.name ?? space.key }, page: page ? { id: page.id, name: page.title ?? page.id } : null, label: label?.name ?? null },
    state,
    errorCode: state === 'failed' ? (row.errorCode ?? 'internal') : null,
    found: state === 'counting' ? Math.max(Number(row.listed), Number(read?.n ?? 0)) : Number(row.listed),
    waitUntil: state === 'counting' && row.waitUntil ? row.waitUntil.toISOString() : null,
    files: counted?.files ?? [],
    leftOut: counted?.leftOut ?? [],
    limits: { files: deps.config.sourceMaxFiles, bytes: deps.config.sourceMaxBytes, over: counted?.over ?? null },
    expiresAt: new Date(row.createdAt.getTime() + KNOWLEDGE_PLACE_LIMITS.previewHours * 3_600_000).toISOString(),
  }
}

// ── starting and removing ────────────────────────────────────────────────────

/** Lets the counted source copy its files. Pressed twice, or in two tabs, it starts once and answers the same. */
export async function startSource(tx: OrgTx, deps: ChooseDeps, ctx: KnowledgeContext, caller: KnowledgeActor, sourceId: string, body: KnowledgeSourceStartBody): Promise<{ source: KnowledgeSource; started: boolean }> {
  await lockKnowledge(tx)
  const row = await previewRow(tx, sourceId, { lock: true })
  if (!row) {
    const source = await getSource(tx, sourceId)
    if (source.kind === API_SOURCE || source.state !== 'active') throw new ApiError('not_found')
    return { source, started: false }
  }
  await requirePlace(tx, caller, row.projectId)
  if (row.finished || row.runState !== RUN_COUNTED) throw new ApiError('conflict', 'The files are not counted yet.', { details: { reason: row.finished ? 'preview_failed' : 'preview_not_ready' } })
  const { files, over } = await countedOf(tx, deps, sourceId, row.runId)
  if (over === 'storage') throw await deps.quotas.refusal(tx, 'storage.bytes.max', await deps.quotas.check(tx, 'storage.bytes.max', { adding: files.reduce((n, f) => n + f.bytes, 0) }), { requestId: caller.meta?.requestId ?? null })
  if (over) {
    const [limit, max] = over === 'files' ? (['knowledge_source_files', deps.config.sourceMaxFiles] as const) : (['knowledge_source_bytes', deps.config.sourceMaxBytes] as const)
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached. Choose less.`, { details: { limit, max } })
  }
  if (body.name !== undefined && body.name !== row.name) await nameSource(tx, sourceId, body.name)
  if (!(await startCounted(tx, sourceId, caller.userId, new Date(deps.connections.now())))) throw new Error('knowledge source: its counted run is gone')
  const source = await getSource(tx, sourceId)
  await recordSource(tx, ctx, caller, 'specs.knowledge.source_created', { id: sourceId, projectId: row.projectId }, { project_id: row.projectId, kind: source.kind })
  return { source, started: true }
}

/**
 * Removes a source. A script's, and one without a connection, by who may change files, and its files stay without a source.
 * One that was only counted goes without a trace. One that a connection keeps goes by who may decide at its place
 * (`knowledge.decide`): its copies go with it, or they stay and it stays with them, `disconnected`.
 */
export async function removeSource(tx: OrgTx, ctx: KnowledgeContext, caller: KnowledgeActor, mayDecide: () => Promise<boolean>, sourceId: string, query: KnowledgeSourceDeleteQuery, now: Date): Promise<void> {
  await lockKnowledge(tx)
  const source = await getSource(tx, sourceId)
  if (source.kind === API_SOURCE) {
    if (query.copies === 'delete') throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.copies', message: 'is only for a source that a connection keeps' }] })
    return deleteSource(tx, ctx, caller, sourceId)
  }
  if (source.state === SOURCE_DISCONNECTED && query.copies !== 'delete') return deleteSource(tx, ctx, caller, sourceId)
  if (!(await mayDecide())) {
    // a script is told what it is told of every change of such a source
    if (caller.tokenId) requireApiSource(source.kind)
    throw new ApiError('forbidden')
  }
  if (source.state === SOURCE_PREVIEW) {
    await dropPreview(tx, sourceId)
    return
  }
  if (source.state === SOURCE_BEING_REMOVED) return
  await letSourcesGo(tx, ctx, caller, [{ id: sourceId, projectId: source.projectId, kind: source.kind, files: source.fileCount }], query.copies ?? 'keep', now)
}
