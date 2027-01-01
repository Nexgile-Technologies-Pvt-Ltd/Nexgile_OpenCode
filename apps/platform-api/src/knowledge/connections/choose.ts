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
 * - **Other filters** (`recountSource`, SRC-3.2): a source that is copied already is counted with them first, and keeps the
 *   ones it has, and its files, until somebody starts that count. `discardPreview` gives it up.
 * - **The numbers** (`previewOf`): what would be copied by type, what would be left out by reason, and the limit it is over.
 *   Every original the run listed is in one of the two (sync-preview.ts).
 * - **Starting** (`startSource`): refused while it is over a limit, so a sync does not stop in the middle. The same run then
 *   copies what it listed.
 *   SRC-11: it says whether the files are copied or stay there. The bytes of files that stay are not ours, so only their number
 *   is limited.
 *   SRC-6: it says who reads the copies (readers/rules.ts), and without a word those who may open the originals. SRC-12: of a
 *   document system that does not tell who may, somebody has to say it.
 * - **Removing** one source of a connection (`removeSource`), with its copies or without.
 *
 * Names of spaces, sites and folders, titles, keys and what a person looked for are in no log line and no audit row.
 */
import type { OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_SOURCE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCES_PER_PLACE,
  type KnowledgeChosen,
  type KnowledgeConnectionKind,
  type KnowledgeOriginals,
  type KnowledgePlaces,
  type KnowledgePlacesQuery,
  type KnowledgeSource,
  type KnowledgeSourceChoice,
  type KnowledgeSourceChoiceBody,
  type KnowledgeSourceDeleteQuery,
  type KnowledgeSourceFilters,
  type KnowledgeSourcePreview,
  type KnowledgeSourceStartBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import { knowledgeActionsAt } from '../authz.ts'
import type { KnowledgeConfig } from '../config.ts'
import { recordOf } from '../connectors/connection-reader.ts'
import { ConfluenceSettings } from '../connectors/confluence.ts'
import { filtersJson, filtersOf } from '../connectors/folder-picker.ts'
import { pickerOf, placeRulesOf } from '../connectors/registry.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { cutTo } from '../limits.ts'
import { AT_SOURCE, COPIED } from '../originals.ts'
import { requireToldReaders, setSourceReaders } from '../readers/rules.ts'
import { changeSharing } from '../shared/store.ts'
import { API_SOURCE, deleteSource, getSource, listSources, nameSource, recordSource, requireApiSource } from '../sources.ts'
import { COUNT_KEPT_MS, overLimits, RUN_COUNTED, SOURCE_PREVIEW, type FoundNumbers, type Room } from '../sync-preview.ts'
import type { SourceFilters } from '../sync-rules.ts'
import { dropPreview, startCounted, startSync, syncSoon } from '../sync.ts'
import { BusyProblem, ConnectionProblem, SOURCE_BEING_REMOVED, SOURCE_DISCONNECTED } from './kinds.ts'
import { otherKind, PlaceRefused, type SourcePicker } from './picker.ts'
import { connectionToRead, letSourcesGo, noteConnection, type ConnectionCaller, type ConnectionDeps } from './service.ts'
import type { ConnectionSession } from './session.ts'
import { awayOf, relaySeenAt } from './where.ts'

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
  /** SRC-11: whether a source may keep the text only (`specs.knowledge_text_only`). */
  textOnly(orgId: string): boolean
}

// ── asking the document system ───────────────────────────────────────────────

/** A problem that stays is written on the connection, as a sync does it; one that may pass leaves it alone. */
const STAYS = (problem: ConnectionProblem) => !(problem instanceof BusyProblem) && problem.code !== 'unreachable' && problem.code !== 'address_unknown'

/** Runs `ask` with the picker of the connection; what the document system refuses is told with its reason. */
async function asking<T>(deps: ChooseDeps, orgId: string, connectionId: string, ask: (picker: SourcePicker, kind: KnowledgeConnectionKind) => Promise<T>): Promise<T> {
  const { connections } = deps
  try {
    const signal = AbortSignal.timeout(REQUEST_MS)
    const session = await connectionToRead(connections, orgId, connectionId, signal)
    const picker = pickerOf(session.kind, { connections, at: { orgId, connectionId }, signal, config: session.config, get: (path) => answerOf(session, path), until: Date.now() + COLLECT_MS })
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

/** The same choice reads the same: the ids in the settings, without the names, which can change, and without the filters. */
function choiceKey(kind: string, settings: unknown, topFolder: string | null): string | null {
  const rules = placeRulesOf(kind)
  if (rules) return rules.keyOf(settings, topFolder)
  const s = ConfluenceSettings.safeParse(settings)
  return s.success ? JSON.stringify([s.data.space.id, s.data.page?.id ?? null, s.data.label?.name.toLowerCase() ?? null]) : null
}

/** What a place that was browsed to is. */
const chosenKindOf = (kind: string, placeId: string) => placeRulesOf(kind)?.kindOf(placeId) ?? 'folder'

/** What was chosen, for the person; null for a source whose settings are not of this form. */
function chosenJson({ kind, settings, place }: Pick<ReadRow, 'kind' | 'settings' | 'place'>): KnowledgeChosen | null {
  if (place) return { place: { ...place, kind: chosenKindOf(kind, place.id) } }
  const s = ConfluenceSettings.safeParse(settings)
  if (!s.success) return null
  const { space, page, label } = s.data
  return { space: { key: space.key, name: space.name ?? space.key }, page: page ? { id: page.id, name: page.title ?? page.id } : null, label: label?.name ?? null }
}

/** Only a library in SharePoint and Google Drive have the types, sizes and folders that a person can leave out. */
function filtersFor(kind: string, settings: unknown, given: KnowledgeSourceFilters): SourceFilters {
  const rules = placeRulesOf(kind)
  if (rules?.hasFiles(settings)) return filtersOf(rules, settings, given)
  if (Object.keys(given).length > 0) throw otherKind('filters')
  return {}
}

/** `wanted`, or with a number behind it where that is taken. */
export function freeSourceName(wanted: string, taken: ReadonlySet<string>): string {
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
  const filters = filtersFor(kind, chosen.settings, body.filters ?? {})
  const topFolder = chosen.topFolder ?? null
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
      const same = await tx.named('knowledge.choose.same')<{ id: string; name: string; state: string; settings: unknown; topFolder: string | null }>`
        select id, name, state, settings, top_folder as "topFolder" from knowledge_sources where org_id = ${tx.orgId} and connection_id = ${connectionId} and project_id is not distinct from ${projectId}::uuid`
      const twin = same.find((s) => choiceKey(kind, s.settings, s.topFolder) === choiceKey(kind, chosen.settings, topFolder))
      if (twin && twin.state !== SOURCE_PREVIEW) throw new ApiError('conflict', 'This is copied here already.', { details: { reason: 'source_exists', sourceId: twin.id, name: twin.name } })
      if (twin) await dropPreview(tx, twin.id)
      const there = await listSources(tx, projectId)
      if (there.length >= KNOWLEDGE_SOURCES_PER_PLACE) {
        ctx.onLimit?.('knowledge_sources')
        throw new ApiError('limit_reached', `The limit knowledge_sources (${KNOWLEDGE_SOURCES_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_sources', max: KNOWLEDGE_SOURCES_PER_PLACE } })
      }
      const id = Bun.randomUUIDv7()
      const name = freeSourceName(chosen.name, new Set(there.map((s) => s.name.toLowerCase())))
      await tx.named('knowledge.choose.insert')`
        insert into knowledge_sources (id, org_id, project_id, kind, name, state, connection_id, settings, top_folder, place, filters, readers_rule, created_by, created_at, updated_at)
        values (${id}, ${tx.orgId}, ${projectId}::uuid, ${kind}, ${name}, ${SOURCE_PREVIEW}, ${connectionId}, ${JSON.stringify(chosen.settings)}::text::jsonb, ${topFolder},
          ${chosen.place ? JSON.stringify(chosen.place) : null}::text::jsonb, ${JSON.stringify(filters)}::text::jsonb, 'source', ${caller.userId}, ${now}, ${now})`
      const { choice } = body
      await recordCount(tx, ctx, caller, id, { project_id: projectId, kind, of: 'place' in choice ? chosenKindOf(kind, choice.place) : choice.page ? 'page' : choice.label ? 'label' : 'space' })
      await startSync(tx, id, { now, askedBy: caller.userId, count: { filters } })
      return previewOf(tx, deps, id)
    },
    { name: 'knowledge.choose.count', userId: caller.userId },
  )
}

const recordCount = (tx: OrgTx, ctx: KnowledgeContext, caller: ConnectionCaller, id: string, details: { project_id: string | null; kind: string; of: string }) =>
  ctx.audit.record(
    {
      action: 'specs.knowledge.source_counted',
      orgId: tx.orgId,
      actor: { type: 'user', id: caller.userId },
      target: { type: 'knowledge_source', id },
      outcome: 'success',
      details,
      requestId: caller.meta?.requestId ?? null,
      ip: caller.meta?.ip ?? null,
      userAgent: caller.meta?.userAgent ?? null,
    },
    tx,
  )

// ── a source that is copied already ──────────────────────────────────────────

interface ReadRow {
  id: string
  projectId: string | null
  connectionId: string
  kind: string
  name: string
  state: string
  settings: unknown
  place: ChosenPlaceRow | null
  filters: SourceFilters | null
}

/** A source that a connection keeps and that somebody started; 404 for any other. */
async function readSource(tx: OrgTx, caller: KnowledgeActor, sourceId: string, opts: { lock?: boolean } = {}): Promise<ReadRow> {
  const [row] = await tx.named('knowledge.choose.source')<ReadRow>`
    select id, project_id as "projectId", connection_id as "connectionId", kind, name, state, settings, place, filters from knowledge_sources
    where id = ${sourceId} and org_id = ${tx.orgId} and connection_id is not null and state <> ${SOURCE_PREVIEW} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  await requirePlace(tx, caller, row.projectId)
  return row
}

/** The names of the folders that these filters leave out, as the last listing had them. */
async function folderNames(tx: OrgTx, sourceId: string, filters: SourceFilters | null): Promise<Map<string, string>> {
  if (!filters?.leaveOut?.length) return new Map()
  const rows = await tx.named('knowledge.choose.folder_names')<{ id: string; name: string }>`
    select external_id as id, name from knowledge_source_folders
    where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id in (select jsonb_array_elements_text(${JSON.stringify(filters.leaveOut)}::text::jsonb))`
  return new Map(rows.map((f) => [f.id, f.name]))
}

/** What a source reads now, with the filters in force. */
export async function choiceOf(tx: OrgTx, caller: KnowledgeActor, sourceId: string): Promise<KnowledgeSourceChoice> {
  const row = await readSource(tx, caller, sourceId)
  const choice = chosenJson(row)
  if (!choice) throw new ApiError('not_found')
  return { sourceId, connectionId: row.connectionId, kind: row.kind as KnowledgeConnectionKind, name: row.name, choice, filters: filtersJson(placeRulesOf(row.kind), row.filters, row.settings, await folderNames(tx, sourceId, row.filters)) }
}

/** Ends a count of the source that runs or waits. Its list of originals goes with it. */
const dropCounts = (tx: OrgTx, sourceId: string) =>
  tx.named('knowledge.choose.drop_count')`delete from knowledge_sync_runs where org_id = ${tx.orgId} and source_id = ${sourceId} and preview and confirmed_at is null and finished_at is null`

/** Counts a source that is copied already with other filters, or with the same ones once more. */
export async function recountSource(tx: OrgTx, deps: ChooseDeps, ctx: KnowledgeContext, caller: ConnectionCaller, sourceId: string, given: KnowledgeSourceFilters): Promise<KnowledgeSourcePreview> {
  const row = await readSource(tx, caller, sourceId, { lock: true })
  if (row.state !== 'active') throw new ApiError('conflict', 'This source is paused.', { details: { reason: 'source_paused' } })
  const filters = filtersFor(row.kind, row.settings, given)
  await dropCounts(tx, sourceId)
  const run = await startSync(tx, sourceId, { now: new Date(deps.connections.now()), askedBy: caller.userId, count: { filters } })
  if (!run) throw new ApiError('conflict', 'This source is being synced.', { details: { reason: 'sync_open' } })
  await recordCount(tx, ctx, caller, sourceId, { project_id: row.projectId, kind: row.kind, of: 'filters' })
  return previewOf(tx, deps, sourceId)
}

/** Gives a count up: a source that nobody started goes, and one that is copied stays as it is. */
export async function discardPreview(tx: OrgTx, caller: KnowledgeActor, sourceId: string, now: Date): Promise<void> {
  if (await dropPreview(tx, sourceId)) return
  await readSource(tx, caller, sourceId, { lock: true })
  if (!(await previewRow(tx, sourceId))) return
  await dropCounts(tx, sourceId)
  await syncSoon(tx, sourceId, now)
}

// ── the numbers ──────────────────────────────────────────────────────────────

interface ChosenPlaceRow {
  id: string
  names: string[]
  url: string | null
}

interface PreviewRow {
  projectId: string | null
  connectionId: string
  kind: string
  name: string
  state: string
  settings: unknown
  place: ChosenPlaceRow | null
  originals: KnowledgeOriginals
  createdAt: Date
  waitUntil: Date | null
  relaySeenAt: Date | null
  runId: string
  runState: string
  errorCode: string | null
  finished: boolean
  listed: number
  filters: SourceFilters | null
  found: FoundNumbers | null
  startedAt: Date
  countedAt: Date | null
}

/** The source and its count: a source nobody started, or other filters nobody confirmed. Null for any other, also once it was started. */
async function previewRow(tx: OrgTx, sourceId: string, opts: { lock?: boolean } = {}): Promise<PreviewRow | null> {
  const [row] = await tx.named('knowledge.choose.preview')<PreviewRow>`
    select s.project_id as "projectId", s.connection_id as "connectionId", s.kind, s.name, s.state, s.settings, s.place, s.originals, s.created_at as "createdAt", s.wait_until as "waitUntil", ${relaySeenAt(tx)} as "relaySeenAt",
      r.id as "runId", r.state as "runState", r.error_code as "errorCode", r.finished_at is not null as finished, r.listed, r.filters, r.found, r.started_at as "startedAt", r.counted_at as "countedAt"
    from knowledge_sources s cross join lateral (select * from knowledge_sync_runs l where l.org_id = s.org_id and l.source_id = s.id order by l.started_at desc, l.id desc limit 1) r
    where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.connection_id is not null and s.state in (${SOURCE_PREVIEW}, 'active')
      and r.preview and r.confirmed_at is null and r.error_code is distinct from 'count_over' ${opts.lock ? tx.fragment`for no key update of s` : tx.fragment``}`
  return row ?? null
}

/** The limit the source would be over once it copied what was counted. */
async function overOf(tx: OrgTx, deps: Pick<ChooseDeps, 'config' | 'quotas'>, room: Room, originals: KnowledgeOriginals): Promise<KnowledgeSourcePreview['limits']['over']> {
  const [over] = overLimits(room, deps.config, originals)
  if (over) return over
  return originals === AT_SOURCE || room.newBytes <= 0 || (await deps.quotas.check(tx, 'storage.bytes.max', { adding: room.newBytes })).allowed ? null : 'storage'
}

export async function previewOf(tx: OrgTx, deps: Pick<ChooseDeps, 'config' | 'quotas' | 'textOnly'>, sourceId: string): Promise<KnowledgeSourcePreview> {
  const row = await previewRow(tx, sourceId)
  const choice = row && chosenJson(row)
  if (!row || !choice) throw new ApiError('not_found')
  const state = row.finished ? 'failed' : row.runState === RUN_COUNTED ? 'counted' : 'counting'
  const found = state === 'counted' ? row.found : null
  const first = row.state === SOURCE_PREVIEW
  // the pages come first, and only when all are there it is known which of them belong to the choice
  const [read] = state === 'counting' ? await tx.named('knowledge.choose.found')<{ n: number }>`select count(*)::int as n from knowledge_source_nodes where org_id = ${tx.orgId} and source_id = ${sourceId} and listing = ${row.runId} and kind <> 'folder'` : []
  return {
    countId: row.runId,
    first,
    sourceId,
    projectId: row.projectId,
    connectionId: row.connectionId,
    kind: row.kind as KnowledgeConnectionKind,
    name: row.name,
    choice,
    filters: filtersJson(placeRulesOf(row.kind), row.filters, row.settings, await folderNames(tx, sourceId, row.filters)),
    state,
    errorCode: state === 'failed' ? (row.errorCode ?? 'internal') : null,
    found: found ? [...found.files, ...found.leftOut].reduce((n, f) => n + f.files, 0) : Math.max(Number(row.listed), Number(read?.n ?? 0)),
    waitUntil: state === 'counting' && row.waitUntil ? row.waitUntil.toISOString() : null,
    ...(state === 'counting' ? awayOf(row.relaySeenAt) : {}),
    files: found?.files ?? [],
    leftOut: found?.leftOut ?? [],
    sizeUnknown: found?.sizeUnknown ?? 0,
    gone: found?.gone ?? 0,
    wouldHold: { files: found?.room.files ?? 0, bytes: found?.room.bytes ?? 0 },
    limits: { files: deps.config.sourceMaxFiles, bytes: deps.config.sourceMaxBytes, over: found && (await overOf(tx, deps, found.room, row.originals)) },
    originals: row.originals,
    textOnly: row.originals === AT_SOURCE || (first && deps.textOnly(tx.orgId)),
    expiresAt: new Date((first ? row.createdAt : (row.countedAt ?? row.startedAt)).getTime() + COUNT_KEPT_MS).toISOString(),
  }
}

// ── starting and removing ────────────────────────────────────────────────────

/** Who chooses manages connections (the routes check it), so every number of the source is for them. */
const CHOOSER = { connects: true, decides: true } as const

/** Lets the counted source copy its files. Pressed twice, or in two tabs, it starts once and answers the same. */
export async function startSource(tx: OrgTx, deps: ChooseDeps, ctx: KnowledgeContext, caller: KnowledgeActor, sourceId: string, body: KnowledgeSourceStartBody): Promise<{ source: KnowledgeSource; started: boolean }> {
  await lockKnowledge(tx)
  const row = await previewRow(tx, sourceId, { lock: true })
  const changed = () => new ApiError('conflict', 'The numbers changed. Read them again.', { details: { reason: 'count_changed' } })
  if (!row) {
    const source = await getSource(tx, sourceId, CHOOSER)
    if (source.kind === API_SOURCE || source.state !== 'active') throw new ApiError('not_found')
    const [mine] = body.countId ? await tx.named('knowledge.choose.started')`select 1 from knowledge_sync_runs where id = ${body.countId} and org_id = ${tx.orgId} and source_id = ${sourceId} and confirmed_at is not null` : [true]
    if (!mine) throw changed()
    return { source, started: false }
  }
  await requirePlace(tx, caller, row.projectId)
  if (body.projects && (row.projectId !== null || row.state !== SOURCE_PREVIEW)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.projects', message: "is only for a new source of the organisation's own files" }] })
  if (body.countId && body.countId.toLowerCase() !== row.runId) throw changed()
  if (row.finished || row.runState !== RUN_COUNTED || !row.found) throw new ApiError('conflict', 'The files are not counted yet.', { details: { reason: row.finished ? 'preview_failed' : 'preview_not_ready' } })
  const { room, files, leftOut, gone } = row.found
  const first = row.state === SOURCE_PREVIEW
  const originals = body.originals ?? (first ? COPIED : row.originals)
  if (!first && originals !== row.originals) throw new ApiError('validation_failed', undefined, { details: [{ path: 'originals', message: 'is only for a source that starts: change it with /originals' }] })
  if (first && originals === AT_SOURCE && !deps.textOnly(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.knowledge_text_only' } })
  const over = await overOf(tx, deps, room, originals)
  if (over === 'storage') throw await deps.quotas.refusal(tx, 'storage.bytes.max', await deps.quotas.check(tx, 'storage.bytes.max', { adding: room.newBytes }), { requestId: caller.meta?.requestId ?? null })
  if (over) {
    const [limit, max] = over === 'files' ? (['knowledge_source_files', deps.config.sourceMaxFiles] as const) : (['knowledge_source_bytes', deps.config.sourceMaxBytes] as const)
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached. Choose less.`, { details: { limit, max } })
  }
  if (first) requireToldReaders(row.kind, body.readers?.rule)
  if (first && body.name !== undefined && body.name !== row.name) await nameSource(tx, sourceId, body.name)
  if (first && originals === AT_SOURCE) await tx.named('knowledge.choose.originals')`update knowledge_sources set originals = ${originals} where id = ${sourceId} and org_id = ${tx.orgId}`
  if (!(await startCounted(tx, sourceId, caller.userId, new Date(deps.connections.now())))) throw new Error('knowledge source: its counted run is gone')
  const { kind } = await getSource(tx, sourceId)
  const at = { id: sourceId, projectId: row.projectId }
  if (first) await recordSource(tx, ctx, caller, 'specs.knowledge.source_created', at, { project_id: row.projectId, kind, ...(originals === AT_SOURCE ? { originals } : {}) })
  else {
    const total = (rows: ReadonlyArray<{ files: number; bytes: number }>, of: 'files' | 'bytes') => rows.reduce((n, r) => n + r[of], 0)
    await recordSource(tx, ctx, caller, 'specs.knowledge.source_filters_changed', at, {
      project_id: row.projectId,
      kind,
      files: total(files, 'files'),
      bytes: total(files, 'bytes'),
      left_out: total(leftOut, 'files'),
      gone,
      filters: Object.keys(row.filters ?? {}).map((name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)).sort(),
    })
  }
  // SRC-6: before the first file is copied; nothing said is the rule it was counted with, the strictest
  if (first && body.readers) await setSourceReaders(tx, ctx, caller, sourceId, body.readers)
  // SRC-8: before the first file is copied too, so nobody in another project finds one for a moment
  if (first && body.projects) await changeSharing(tx, ctx, caller, sourceId, { only: true, add: body.projects }, 'body.projects')
  return { source: await getSource(tx, sourceId, CHOOSER), started: true }
}

/**
 * Removes a source. A script's, and one without a connection, by who may change files, and its files stay without a source.
 * One that was only counted goes without a trace. One that a connection keeps goes by who may decide at its place
 * (`knowledge.decide`): its copies go with it, or they stay and it stays with them, `disconnected`.
 */
export async function removeSource(tx: OrgTx, ctx: KnowledgeContext, caller: KnowledgeActor, mayDecide: () => Promise<boolean>, sourceId: string, query: KnowledgeSourceDeleteQuery, now: Date): Promise<void> {
  await lockKnowledge(tx)
  const source = await getSource(tx, sourceId, CHOOSER)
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
  await letSourcesGo(tx, ctx, caller, [{ id: sourceId, projectId: source.projectId, kind: source.kind, name: source.name, files: source.readers?.all?.files ?? source.fileCount }], query.copies ?? 'keep', now)
}
