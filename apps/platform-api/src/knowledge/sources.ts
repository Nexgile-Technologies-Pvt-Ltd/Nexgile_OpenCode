/**
 * SRC-1 (#890): the sources knowledge files come from, and the push of a script with an API token.
 *
 * - A source belongs to a project or to the organisation's own files (`projectId` null), like a folder; a place has at
 *   most 50 (`KNOWLEDGE_SOURCES_PER_PLACE`, 422 `limit_reached` with `details.limit` `knowledge_sources`), one name
 *   each, in any case (409 `name_taken`). The API makes sources of kind `api`; a source of another kind is run by its
 *   connector, and every change of it by a script answers 409 (`reason: 'source_managed'`).
 * - `pushFiles` finds a file by its source and the original's id (`externalId`), never by its name. The bytes the file
 *   has already (same SHA-256 and type) make no version and get no upload address: `unchanged`, or, when they were
 *   asked for before and never came, a new address for the same version. Other bytes are the next version. The name,
 *   folder, description, address and version of the original follow the push; what did not change is not written and
 *   records nothing, so a second run of a script leaves no trace.
 * - Names are unique in a place (files.ts), and two originals may share one: the second becomes `name (2).pdf`. It
 *   keeps that name while the first has the plain one, and takes its own when that is free.
 * - `folderPath` finds or makes the folders (KB-2's limits). The parts past the fifth level become one folder's name.
 * - `markSeen` takes the ids of a full run: the files it does not name are `withdrawn`, the ones it names `current`.
 *   Nothing is deleted by it. Deleting a source keeps its files, as files without one.
 * - Everything takes the organisation's knowledge lock (`lockKnowledge`), so two pushes of one new id make one file.
 * - Personal data (DSI-6): nobody is there to ask, so the organisation's policy decides alone about a pushed file. The
 *   bytes are compared with what the source sent, not with the file whose values were hidden, and a file the policy
 *   refused is not asked for again until its bytes or the policy change.
 * - Files sent: 600 an hour a source (`SOURCE_FILES_PER_HOUR`), counted on the source's row in the push's own
 *   transaction (429 `rate_limited` with `Retry-After`; a refused push changes nothing). Unchanged files are free.
 * - SRC-6: what a source answers about itself is counted with the eyes of who asks (`fileCount`). Every file, what a sync
 *   did and what it did not copy are for who may manage connections, the question about files that are gone also for who may
 *   answer it (`SourceRights`); nobody else learns from a number that there is a file they may not read.
 * - Audit rows and activity events carry ids, kinds and counts, never a source's name, an original's id or an address.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_FOLDER_MAX_DEPTH,
  KNOWLEDGE_FOLDER_NAME_MAX_CHARS,
  KNOWLEDGE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCES_PER_PLACE,
  type KnowledgeNotCopied,
  type KnowledgeOriginals,
  type KnowledgeReadersRule,
  type KnowledgeReaderStand,
  type KnowledgeSeenResult,
  type KnowledgeSource,
  type KnowledgeSyncRun,
  type KnowledgeTrustLevel,
  type KnowledgeUploadBody,
  type KnowledgeUploadedFile,
  type PersonalDataPolicy,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../audit/catalogue.ts'
import { ApiError } from '../http/errors.ts'
import type { ObjectState } from '../modules/storage/classes.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import {
  changeActor,
  changeAuditActor,
  checkLimits,
  checkUploadFile,
  deleteFile,
  fileJson,
  insertVersion,
  everyFile,
  lockKnowledge,
  nextVersion,
  placeIs,
  recordAdded,
  requireFile,
  requirePlaceFolder,
  updateFile,
  usageOf,
  type KnowledgeActor,
  type KnowledgeContext,
  type SourceActor,
  type UploadResult,
} from './files.ts'
import { awayOf, connectionAt, relaySeenAt } from './connections/where.ts'
import { createFolder, folderPaths } from './folders.ts'
import { comesBack, goes } from './withdrawals/store.ts'
import { cutTo, type KnowledgeContentType, numberedName } from './limits.ts'
import { careOn, endedAt } from './connections/access.ts'
import { ownerRefOf } from './object-class.ts'
import { judgePersonalData, parseFindings, personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { AT_SOURCE } from './originals.ts'
import { unreadCounts } from './readers/closed.ts'
import { mustNotBeHere } from './labels/found.ts'
import { LABEL_REASON } from './labels/read.ts'
import { ruleOf } from './readers/store.ts'
import { neverCopied } from './removal/never-copied.ts'
import { API_SOURCE } from './source-kind.ts'
import { trustOn } from './trust/switch.ts'
import { nameOrder } from '../text-search/name-order.ts'

export { API_SOURCE }
/** Step 9: files a source is given an upload address for, an hour. */
export const SOURCE_FILES_PER_HOUR = 600
const HOUR_MS = 3_600_000

interface SourceRow {
  id: string
  projectId: string | null
  kind: string
  name: string
  state: string
  originals: KnowledgeOriginals
  lastFullRunAt: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  fileCount: number
  withdrawnCount: number
  connectionName: string | null
  /** Since when the connection is let in no more. */
  endedAt: Date | null
  connectionAt: string | null
  shared: boolean
  sharedWith: number
  everyMinutes: number
  nextAt: Date | null
  syncedAt: Date | null
  waitUntil: Date | null
  /** SRC-10: when its relay was heard of last. */
  relaySeenAt: Date | null
  failedRuns: number
  notCopied: number
  withdrawalId: string | null
  withdrawalAskedAt: Date | null
  run: SyncRunRow | null
  /** SRC-19: the rule for files that are gone there. */
  deleteAfterDays: number | null
  /** SRC-16: its level; null while the kill switch is off. */
  trust: KnowledgeTrustLevel | null
  filterable: boolean
  readersRule: KnowledgeReadersRule | null
  /** SRC-6: how the reader stands to the source: a principal of it has their address, or an Admin chose them. */
  verified: boolean
  matched: boolean
  chosen: boolean
  chosenPeople: number
  permissionsRead: boolean
}

/** SRC-6: every file of a source, whoever may read it. */
interface SourceTotals {
  files: number
  withdrawn: number
  asked: number
  closed: number
  /** SRC-11: null for a source whose files are copied. */
  size: KnowledgeSource['size']
}

/** SRC-6: what the one who asks may know of a source besides the files they may read. Nothing said is nothing. */
export interface SourceRights {
  /** May manage connections (`knowledge.connect`). */
  connects?: boolean
  /** May say what becomes of files that are gone (`knowledge.decide`). */
  decides?: boolean
}

/** The run as the query's jsonb has it. */
interface SyncRunRow {
  id: string
  kind: string
  state: string
  startedAt: string
  finishedAt: string | null
  errorCode: string | null
  counts: NonNullable<KnowledgeSyncRun['counts']>
  bytes: number
}

const iso = (d: Date) => d.toISOString()

function standOf(r: SourceRow): KnowledgeReaderStand {
  const rule = ruleOf(r.readersRule)
  if (rule === 'everyone' || Number(r.fileCount) > 0) return 'known'
  if (rule === 'people') return r.chosen ? 'known' : 'not_chosen'
  if (!r.permissionsRead) return 'not_read_yet'
  if (r.matched) return 'known'
  return r.verified ? 'no_match' : 'address_not_verified'
}

const sourceJson = (r: SourceRow, totals: SourceTotals, may: SourceRights): KnowledgeSource => ({
  id: r.id,
  projectId: r.projectId,
  kind: r.kind,
  name: r.name,
  state: r.state,
  fileCount: Number(r.fileCount),
  // who decides about the copies is asked with this number before they are deleted: it has every file, as `withdrawal` does
  withdrawnCount: r.kind !== API_SOURCE && (may.connects || may.decides) ? totals.withdrawn : Number(r.withdrawnCount),
  connectionName: r.connectionName,
  connectionAt: r.connectionAt,
  shared: r.shared,
  sharedWith: r.shared && may.connects ? Number(r.sharedWith) : null,
  lastFullRunAt: r.lastFullRunAt ? iso(r.lastFullRunAt) : null,
  sync:
    r.kind === API_SOURCE
      ? null
      : {
          everyMinutes: Number(r.everyMinutes),
          nextAt: r.nextAt ? iso(r.nextAt) : null,
          syncedAt: r.syncedAt ? iso(r.syncedAt) : null,
          waitUntil: r.waitUntil ? iso(r.waitUntil) : null,
          ...awayOf(r.relaySeenAt),
          failedRuns: Number(r.failedRuns),
          notCopied: knowsAll(r, may) ? Number(r.notCopied) : null,
          withdrawal: r.withdrawalId && (knowsAll(r, may) || may.decides) ? { id: r.withdrawalId, files: totals.asked, of: totals.files - totals.withdrawn, askedAt: iso(r.withdrawalAskedAt!) } : null,
          run: r.run
            ? {
                ...r.run,
                ...(knowsAll(r, may) ? {} : { counts: null, bytes: null }),
                startedAt: iso(new Date(r.run.startedAt)),
                finishedAt: r.run.finishedAt ? iso(new Date(r.run.finishedAt)) : null,
              }
            : null,
        },
  readers:
    r.kind === API_SOURCE
      ? null
      : {
          rule: ruleOf(r.readersRule),
          people: ruleOf(r.readersRule) === 'people' ? Number(r.chosenPeople) : null,
          you: standOf(r),
          all: may.connects ? { files: totals.files, closed: totals.closed } : null,
          ...(r.endedAt && ruleOf(r.readersRule) === 'source' ? { notCheckedSince: iso(r.endedAt) } : {}),
        },
  deleteAfterDays: r.deleteAfterDays === null ? null : Number(r.deleteAfterDays),
  filterable: r.filterable,
  ...(r.trust ? { trust: r.trust } : {}),
  originals: r.originals,
  size: totals.size && knowsAll(r, may) ? totals.size : null,
  createdBy: r.createdBy,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
})

/** The originals (`i`) that have no copy here, or an old one. SRC-3: not those that a count listed and nobody confirmed. */
const notCopied = (tx: OrgTx) => tx.fragment`i.state in ('failed', 'left_out')
  and not exists (select 1 from knowledge_sync_runs c where c.org_id = i.org_id and c.id = i.run_id and c.preview and c.confirmed_at is null)`

/** Whether the one who asks may know of every file: everyone reads them, or they manage the connections. */
const knowsAll = (r: SourceRow, may: SourceRights) => ruleOf(r.readersRule) === 'everyone' || may.connects === true

/** The sources of the place, or one source of the organisation, with how many files of each the transaction's reader may read. */
async function readSources(tx: OrgTx, where: { projectId: string | null } | { id: string }): Promise<SourceRow[]> {
  const id = 'id' in where ? where.id : null
  const projectId = 'id' in where ? null : where.projectId
  const reader = typeof tx.fileReader === 'string' ? null : tx.fileReader.userId
  return tx.named('knowledge.sources.list')<SourceRow>`
    select s.id, s.project_id as "projectId", s.kind, s.name, s.state, s.last_full_run_at as "lastFullRunAt", s.created_by as "createdBy",
      s.created_at as "createdAt", s.updated_at as "updatedAt", n.files as "fileCount", n.withdrawn as "withdrawnCount", c.name as "connectionName", ${connectionAt(tx)} as "connectionAt", case when ${careOn(tx.orgId)} then ${endedAt(tx)} end as "endedAt",
      s.shared, (select count(*)::int from knowledge_source_projects g where g.org_id = s.org_id and g.source_id = s.id) as "sharedWith",
      s.originals, s.sync_every_minutes as "everyMinutes", s.delete_after_days as "deleteAfterDays", case when ${trustOn(tx.orgId)} then s.trust end as trust, s.next_sync_at as "nextAt", s.synced_at as "syncedAt",
      s.wait_until as "waitUntil", ${relaySeenAt(tx)} as "relaySeenAt", s.failed_runs as "failedRuns", coalesce(s.kind in ('sharepoint', 'google_drive') and s.settings ? 'driveId', false) as filterable, s.withdrawal_id as "withdrawalId", s.withdrawal_asked_at as "withdrawalAskedAt", s.readers_rule as "readersRule",
      coalesce(u.email_verified, false) as verified,
      exists (select 1 from knowledge_principals p where p.org_id = s.org_id and p.source_id = s.id and p.address = u.primary_email and u.email_verified)
        or exists (select 1 from knowledge_principals p where p.org_id = s.org_id and p.source_id = s.id and p.sign_in = u.primary_email and u.email_verified)
        or exists (select 1 from knowledge_principals p where p.org_id = s.org_id and p.source_id = s.id and p.kind = 'everyone') as matched,
      exists (select 1 from knowledge_principals p where p.org_id = s.org_id and p.source_id = s.id and p.user_id = u.id) as chosen,
      (select count(*)::int from knowledge_principals p join memberships m on m.org_id = p.org_id and m.user_id = p.user_id where p.org_id = s.org_id and p.source_id = s.id) as "chosenPeople",
      exists (select 1 from knowledge_principals p where p.org_id = s.org_id and p.source_id = s.id and p.kind not in ('chosen', 'member')) as "permissionsRead",
      (select count(*)::int from knowledge_sync_items i where i.org_id = s.org_id and i.source_id = s.id and ${notCopied(tx)}) as "notCopied", last.run
    from knowledge_sources s
      left join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
      left join users u on u.id = ${reader}::uuid
      cross join lateral (
        select count(*)::int as files, (count(*) filter (where f.source_state = 'withdrawn'))::int as withdrawn
        from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.status <> 'deleted'
      ) n
      left join lateral (
        select jsonb_build_object('id', r.id, 'kind', r.kind, 'startedAt', r.started_at, 'finishedAt', r.finished_at, 'errorCode', r.error_code, 'bytes', r.bytes,
          -- a count (SRC-3) lists as a run does, but copies nothing
          'state', case when r.preview and r.confirmed_at is null and r.state = 'listing' and r.finished_at is null then 'counting' else r.state end,
          'counts', jsonb_build_object('listed', r.listed, 'added', r.added, 'changed', r.changed, 'updated', r.updated, 'unchanged', r.unchanged,
            'withdrawn', r.withdrawn, 'leftOut', r.left_out, 'failed', r.failed)) as run
        from knowledge_sync_runs r where r.org_id = s.org_id and r.source_id = s.id
          -- other filters that nobody confirmed in time were no sync: the last one is the one before
          and r.error_code is distinct from 'count_over'
        order by r.started_at desc, r.id desc limit 1
      ) last on true
    where s.org_id = ${tx.orgId}
      and case when ${id}::uuid is null then s.project_id is not distinct from ${projectId}::uuid else s.id = ${id}::uuid end
    order by ${nameOrder(tx, tx.fragment`s.name`)}, s.id`
}

const NO_FILES: SourceTotals = { files: 0, withdrawn: 0, asked: 0, closed: 0, size: null }

/** Every file of these sources, by source: what `SourceRights` lets through of it is said by `sourceJson`. */
async function totalsOf(tx: OrgTx, sourceIds: readonly string[], may: SourceRights): Promise<Map<string, SourceTotals>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.sources.totals')<Omit<SourceTotals, 'closed' | 'size'> & { id: string }>`
    select f.source_id as id, count(*)::int as files, (count(*) filter (where f.source_state = 'withdrawn'))::int as withdrawn, (count(*) filter (where f.source_missing = 'asked'))::int as asked
    from knowledge_files f where f.org_id = ${tx.orgId} and f.source_id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and f.status <> 'deleted' group by f.source_id`)
  // only who manages connections is told how many nobody reads
  const closed = may.connects ? await unreadCounts(tx, rows.map((r) => r.id)) : new Map<string, number>()
  return new Map(rows.map(({ id, ...n }) => [id, { files: Number(n.files), withdrawn: Number(n.withdrawn), asked: Number(n.asked), closed: closed.get(id) ?? 0, size: null }]))
}

/** SRC-11: the bytes of the sources of which only the text is kept: of their files there, of the text, and of copies that are still here. */
async function sizesOf(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, NonNullable<KnowledgeSource['size']>>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.sources.sizes')<{ id: string; originals: number; text: number; stored: number }>`
    select f.source_id as id, coalesce(sum(v.size_bytes) filter (where v.version = f.current_version), 0)::float8 as originals,
      coalesce(sum(v.text_bytes) filter (where v.version = f.current_version and v.original_ref is not null and f.status not in ('failed', 'refused')), 0)::float8 as text,
      coalesce(sum(v.size_bytes) filter (where v.object_id is not null), 0)::float8 as stored
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id
    where f.org_id = ${tx.orgId} and f.source_id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and f.status <> 'deleted' group by f.source_id`)
  return new Map(rows.map((r) => [r.id, { originals: Number(r.originals), text: Number(r.text), stored: Number(r.stored) }]))
}

async function shown(tx: OrgTx, rows: readonly SourceRow[], may: SourceRights): Promise<KnowledgeSource[]> {
  const totals = await totalsOf(tx, rows.filter((r) => r.kind !== API_SOURCE).map((r) => r.id), may)
  const sizes = await sizesOf(tx, rows.filter((r) => r.originals === AT_SOURCE).map((r) => r.id))
  return rows.map((r) => sourceJson(r, { ...(totals.get(r.id) ?? NO_FILES), size: r.originals === AT_SOURCE ? (sizes.get(r.id) ?? { originals: 0, text: 0, stored: 0 }) : null }, may))
}

/** The sources of a project (or of the organisation's own files, with null), by name; also the ones that were only counted (SRC-4.2). */
export async function listSources(tx: OrgTx, projectId: string | null, may: SourceRights = {}): Promise<KnowledgeSource[]> {
  return shown(tx, await readSources(tx, { projectId }), may)
}

/** One source as the API answers it, or 404. */
export async function getSource(tx: OrgTx, sourceId: string, may: SourceRights = {}): Promise<KnowledgeSource> {
  return (await shown(tx, [await requireSource(tx, sourceId)], may))[0]!
}

/** How many files the source has, whoever may read them; for the audit log. */
async function allFilesOf(tx: OrgTx, sourceId: string): Promise<number> {
  return ((await totalsOf(tx, [sourceId], {})).get(sourceId) ?? NO_FILES).files
}

const NOT_COPIED_CURSOR = /^([a-z][a-z0-9_]{0,59}):([0-9a-f]{32})$/

/** SRC-5 step 8: the originals of a connected source that failed or were left out, by reason. */
export async function listNotCopied(tx: OrgTx, sourceId: string, q: { limit: number; cursor?: string }): Promise<{ items: KnowledgeNotCopied[]; nextCursor: string | null }> {
  const after = q.cursor === undefined ? null : NOT_COPIED_CURSOR.exec(q.cursor)
  if (q.cursor !== undefined && !after) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  const rows = await tx.named('knowledge.sources.not_copied')<{ externalId: string; item: { name?: string; folders?: string[]; url?: string | null }; state: string; reason: string; digest: string }>`
    select i.external_id as "externalId", i.item, i.state, i.error_code as reason, md5(i.external_id) as digest from knowledge_sync_items i
    where i.org_id = ${tx.orgId} and i.source_id = ${sourceId} and ${notCopied(tx)}
      and (${after?.[1] ?? null}::text is null or (i.error_code, md5(i.external_id)) > (${after?.[1] ?? ''}, ${after?.[2] ?? ''}))
    order by i.error_code, md5(i.external_id) limit ${q.limit + 1}`
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  return {
    items: page.map((r) => ({ externalId: r.externalId, name: r.item.name ?? '-', folderPath: r.item.folders ?? [], url: r.item.url ?? null, state: r.state, reason: r.reason })),
    nextCursor: rows.length > q.limit && last ? `${last.reason}:${last.digest}` : null,
  }
}

async function requireSource(tx: OrgTx, sourceId: string): Promise<SourceRow> {
  const [row] = await readSources(tx, { id: sourceId })
  if (!row) throw new ApiError('not_found')
  return row
}

/** 409 for a source a connector runs: only the connector changes it and its files. */
export function requireApiSource(kind: string): void {
  if (kind !== API_SOURCE) throw new ApiError('conflict', 'This source is kept by a connection, not by a script.', { details: { reason: 'source_managed' } })
}

type SourceVerb =
  | 'specs.knowledge.source_created'
  | 'specs.knowledge.source_filters_changed'
  | 'specs.knowledge.source_renamed'
  | 'specs.knowledge.source_checked'
  | 'specs.knowledge.source_deleted'
  | 'specs.knowledge.source_disconnected'
  | 'specs.knowledge.source_removed'
  | 'specs.knowledge.source_sync_asked'
  | 'specs.knowledge.source_sync_set'
  | 'specs.knowledge.source_deletion_set'
  | 'specs.knowledge.source_trust_set'
  | 'specs.knowledge.source_synced'
  | 'specs.knowledge.source_withdrawal_asked'
  | 'specs.knowledge.source_withdrawal_answered'
  | 'specs.knowledge.source_readers_set'
  | 'specs.knowledge.source_shared'
  | 'specs.knowledge.source_originals_set'

/** A project source's change as SPC-01's activity event (the open pages refresh), an organisation source's as an audit row. */
export async function recordSource<V extends SourceVerb>(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, verb: V, source: { id: string; projectId: string | null }, data: AuditDetailsOf<V>, objectName?: string): Promise<void> {
  if (source.projectId) {
    await recordSpecsEvent(tx, { audit: ctx.audit, onActivityJob: ctx.onActivityJob }, {
      projectId: source.projectId,
      verb,
      objectType: 'knowledge_source',
      objectId: source.id,
      ...changeActor(actor),
      data,
      ...(objectName ? { objectName } : {}),
      meta: actor.meta,
    })
    return
  }
  await ctx.audit.record(
    {
      action: verb,
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_source', id: source.id },
      outcome: 'success',
      details: data as never,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

const nameTaken = () => new ApiError('name_taken', 'Another source here has this name.', { details: { field: 'name' } })

/** The unique index answers a name that is taken, as a check before it would. */
function mapUnique(err: unknown): never {
  if (sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505') throw nameTaken()
  throw err
}

/** A new source of kind `api` in the place. */
export async function createSource(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, body: { name: string }): Promise<KnowledgeSource> {
  await lockKnowledge(tx)
  const there = await listSources(tx, projectId)
  if (there.length >= KNOWLEDGE_SOURCES_PER_PLACE) {
    ctx.onLimit?.('knowledge_sources')
    throw new ApiError('limit_reached', `The limit knowledge_sources (${KNOWLEDGE_SOURCES_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_sources', max: KNOWLEDGE_SOURCES_PER_PLACE } })
  }
  const id = Bun.randomUUIDv7()
  await tx.named('knowledge.sources.insert')`
    insert into knowledge_sources (id, org_id, project_id, kind, name, created_by)
    values (${id}, ${tx.orgId}, ${projectId}::uuid, ${API_SOURCE}, ${body.name}, ${actor.userId})`.catch(mapUnique)
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_created', { id, projectId }, { project_id: projectId, kind: API_SOURCE })
  return getSource(tx, id)
}

/** Gives a source its name, or 409 `name_taken`. */
export async function nameSource(tx: OrgTx, sourceId: string, name: string): Promise<void> {
  await tx.named('knowledge.sources.rename')`
    update knowledge_sources set name = ${name}, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`.catch(mapUnique)
}

/** Rename a source; the same name changes nothing and records nothing. */
export async function renameSource(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: { name: string }): Promise<KnowledgeSource> {
  await lockKnowledge(tx)
  const source = await requireSource(tx, sourceId)
  requireApiSource(source.kind)
  if (source.name === body.name) return getSource(tx, sourceId)
  await nameSource(tx, sourceId, body.name)
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_renamed', source, { project_id: source.projectId })
  return getSource(tx, sourceId)
}

/**
 * Delete a source. Its files stay here with their versions and links, as files without a source; a withdrawn one stays
 * withdrawn until a person says that it counts (TRC-3). SRC-2: a source whose connection was removed (`disconnected`) is
 * nobody's any more, so a person may delete it like a script's. SRC-6: its files would have no rule about their readers
 * any more, so that is only for one whose files everyone reads (409 `files_restricted`).
 */
export async function deleteSource(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string): Promise<void> {
  await lockKnowledge(tx)
  // before its files, as whoever lists their readers does: that one names the source and then changes the files
  await tx.named('knowledge.sources.delete_lock')`select 1 from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for update`
  const source = await requireSource(tx, sourceId)
  if (source.state !== 'disconnected') requireApiSource(source.kind)
  if (source.kind !== API_SOURCE && ruleOf(source.readersRule) !== 'everyone') {
    throw new ApiError('conflict', 'Not everyone may read the files of this source. Delete them with it, or let an Admin choose who reads them first.', { details: { reason: 'files_restricted' } })
  }
  const files = await allFilesOf(tx, sourceId)
  await tx.readFilesAs('platform', () => tx.named('knowledge.sources.let_go')`
    update knowledge_files set source_id = null, external_id = null, source_url = null, source_state = case when source_state = 'withdrawn' then source_state end, source_missing = null,
      withdrawn_reason = case when source_missing is null then withdrawn_reason end
    where source_id = ${sourceId} and org_id = ${tx.orgId}`)
  await tx.named('knowledge.sources.delete')`delete from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_deleted', source, { project_id: source.projectId, kind: source.kind, files }, source.name)
}

/**
 * Step 6: a full run of the source found these originals. Its files that are not named become `withdrawn` and the named
 * ones `current`; an id without a file here is counted (`unknown`) and changes nothing.
 */
export async function markSeen(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, externalIds: readonly string[], now: Date): Promise<KnowledgeSeenResult> {
  await lockKnowledge(tx)
  const source = await requireSource(tx, sourceId)
  requireApiSource(source.kind)
  const ids = [...new Set(externalIds)]
  const [counts] = await tx.named('knowledge.sources.seen')<{ withdrawn: number; returned: number; known: number }>`
    with named as materialized (select id from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) as t (id)),
    found as materialized (
      select f.id, f.source_state, n.id is not null as seen
      from knowledge_files f left join named n on n.id = f.external_id
      where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted'
    ),
    gone as (
      update knowledge_files f set ${goes(tx, null)} from found x where f.id = x.id and f.org_id = ${tx.orgId} and not x.seen and x.source_state is distinct from 'withdrawn' returning 1
    ),
    back as (
      update knowledge_files f set ${comesBack(tx, 'current')} from found x where f.id = x.id and f.org_id = ${tx.orgId} and x.seen and x.source_state is distinct from 'current' returning 1
    )
    select (select count(*) from gone)::int as withdrawn, (select count(*) from back)::int as returned,
      (select count(*) from found where seen)::int as known`
  await tx.named('knowledge.sources.full_run')`update knowledge_sources set last_full_run_at = ${now} where id = ${sourceId} and org_id = ${tx.orgId}`
  const withdrawn = Number(counts?.withdrawn ?? 0)
  const returned = Number(counts?.returned ?? 0)
  if (withdrawn > 0 || returned > 0) await recordSource(tx, ctx, actor, 'specs.knowledge.source_checked', source, { project_id: source.projectId, withdrawn, returned })
  return { source: await getSource(tx, sourceId), withdrawn, returned, unknown: ids.length - Number(counts?.known ?? 0) }
}

/** Step 6's `DELETE` by the original's id: the file here is deleted as by its own route. 404 when the source has no such file. */
export async function deleteSourceFile(tx: OrgTx, sourceId: string, externalId: string): Promise<{ fileId: string; projectId: string | null; versions: number }> {
  const source = await requireSource(tx, sourceId)
  requireApiSource(source.kind)
  const [file] = await tx.named('knowledge.sources.file')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id = ${externalId} and status <> 'deleted'`
  if (!file) throw new ApiError('not_found')
  return { fileId: file.id, ...(await deleteFile(tx, file.id)) }
}

/** The folders of a path that fit KB-2's levels: the parts past the fifth level become the last folder's name. */
export function foldersOfPath(path: readonly string[], levels = KNOWLEDGE_FOLDER_MAX_DEPTH): string[] {
  if (levels < 1) return []
  const head = path.slice(0, levels - 1)
  const rest = path.slice(levels - 1)
  return rest.length === 0 ? head : [...head, cutTo(rest.join(' - '), KNOWLEDGE_FOLDER_NAME_MAX_CHARS)]
}

/**
 * The folder of a path in the place, making the ones that are missing (KB-2's names, limits and events); null for the
 * top. `orNearest`: where no further folder can be made, the last one there is, instead of 422 `limit_reached`. `below`: the path
 * begins in this folder of the place (EAS-4), and only the levels under it are left for it.
 */
export async function ensureFolderPath(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, projectId: string | null, path: readonly string[], opts: { orNearest?: boolean; below?: string | null } = {}): Promise<string | null> {
  let parentId: string | null = opts.below ?? null
  const above = parentId === null || path.length === 0 ? 0 : ((await folderPaths(tx, [parentId])).get(parentId)?.length ?? 0)
  for (const name of foldersOfPath(path, KNOWLEDGE_FOLDER_MAX_DEPTH - above)) {
    const found: Array<{ id: string }> = await tx.named('knowledge.folders.find')<{ id: string }>`
      select id from knowledge_folders
      where org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid and parent_id is not distinct from ${parentId}::uuid and lower(name) = lower(${name})`
    if (found[0]) {
      parentId = found[0].id
      continue
    }
    try {
      parentId = (await createFolder(tx, ctx, actor, projectId, { name, parentId })).id
    } catch (err) {
      if (opts.orNearest && err instanceof ApiError && err.code === 'limit_reached') return parentId
      throw err
    }
  }
  return parentId
}

/**
 * Step 4: the name a pushed file gets in the place: `wanted` while no other file has it, or `wanted` numbered from 2. A
 * file that is numbered already keeps its number while the plain name is taken, so runs do not swap names. SRC-6: a name is
 * taken whoever may read the file that has it.
 */
export const freeName = (tx: OrgTx, projectId: string | null, wanted: string, file: { id: string; name: string } | null): Promise<string> => everyFile(tx, () => nameFor(tx, projectId, wanted, file))

async function nameFor(tx: OrgTx, projectId: string | null, wanted: string, file: { id: string; name: string } | null): Promise<string> {
  if (file?.name === wanted) return wanted
  // the unique index answers at once in a place with many files; only a name that is taken needs the names like it
  const [holder] = await tx.named('knowledge.sources.name')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and name = ${wanted} and status <> 'deleted'`
  if (!holder || holder.id === file?.id) return wanted
  // every name that `wanted`, or a numbered one, could meet starts with this
  const start = cutTo(numberedName(wanted, 2).replace(/ \(2\)(?:\.[^.]*)?$/, ''), 40)
  const rows = await tx.named('knowledge.sources.names')<{ name: string }>`
    select name from knowledge_files
    where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and status <> 'deleted' and starts_with(name, ${start}::text)
      and (${file?.id ?? null}::uuid is null or id <> ${file?.id ?? null}::uuid)`
  const taken = new Set(rows.map((r) => r.name))
  if (!taken.has(wanted)) return wanted
  const own = / \((\d{1,6})\)(?:\.[^.]*)?$/.exec(file?.name ?? '')
  if (file && own && Number(own[1]) >= 2 && numberedName(wanted, Number(own[1])) === file.name) return file.name
  let n = 2
  while (taken.has(numberedName(wanted, n))) n++
  return numberedName(wanted, n)
}

export interface PushedRow {
  id: string
  kind: 'file' | 'note'
  name: string
  folderId: string | null
  currentVersion: number
  sourceUrl: string | null
  sourceState: string | null
  /** What the source sent as the current version; null when it is gone (an upload that never came is removed after an hour). */
  sha256: string | null
  sizeBytes: number | null
  contentType: string | null
  objectId: string | null
  objectState: string | null
  /** SRC-11: its bytes stay at the source. */
  isAtSource: boolean
  sourceVersion: string | null
  sourceModifiedAt: Date | null
  sourceModifiedBy: string | null
  /** DSI-6: `refused` when the policy refused it, for what was found. */
  personalData: string | null
  personalDataFound: unknown
  /** SRC-15: a label took its text and bytes. */
  isNotCopied: boolean
}

/** The live file of the source with the original's id, locked, or null. */
export async function filePushed(tx: OrgTx, sourceId: string, externalId: string): Promise<PushedRow | null> {
  const [row] = await tx.named('knowledge.sources.pushed')<PushedRow>`
    select f.id, f.kind, f.name, f.folder_id as "folderId", f.current_version as "currentVersion", f.source_url as "sourceUrl", f.source_state as "sourceState",
      coalesce(v.sent_sha256, v.sha256) as sha256, v.size_bytes::float8 as "sizeBytes", v.content_type as "contentType", v.object_id as "objectId", o.state as "objectState", v.original_ref is not null as "isAtSource",
      v.source_version as "sourceVersion", v.source_modified_at as "sourceModifiedAt", v.source_modified_by as "sourceModifiedBy", v.personal_data as "personalData", v.personal_data_found as "personalDataFound",
      f.status = 'refused' and f.refused_reason is not distinct from ${LABEL_REASON} as "isNotCopied"
    from knowledge_files f
      left join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
      left join objects o on o.id = v.object_id and o.org_id = v.org_id
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.external_id = ${externalId} and f.status <> 'deleted'
    for no key update of f`
  return row ?? null
}

type PushFile = KnowledgeUploadBody['files'][number] & { source: NonNullable<KnowledgeUploadBody['files'][number]['source']> }

/** What a push does with one file: nothing to send, the address of its waiting upload again, or bytes to send. */
type Plan = { file: PushFile; row: PushedRow | null; send: 'nothing' | 'again' | 'bytes' }

/** DSI-6: the policy refused the bytes the source sent as the current version, and would again. Its policy is null while nobody looks. */
export function refusedStill(row: PushedRow, policy: PersonalDataPolicy | null): boolean {
  return policy !== null && row.personalData === 'refused' && judgePersonalData(policy, parseFindings(row.personalDataFound), { person: false }).do === 'refuse'
}

/** SRC-15: a label took the file's text and bytes, and would again. */
export const notCopiedStill = async (tx: OrgTx, row: PushedRow): Promise<boolean> => row.isNotCopied && (await mustNotBeHere(tx, row.id))

function planOf(file: PushFile, row: PushedRow | null, policy: PersonalDataPolicy | null, notCopied: boolean): Plan {
  const same = row !== null && row.sha256 === file.sha256 && row.contentType === file.contentType.trim().toLowerCase()
  if (same && (row.objectState === 'ready' || row.objectState === 'verifying')) return { file, row, send: 'nothing' }
  if (same && row.objectState === 'pending') return { file, row, send: 'again' }
  if (same && (notCopied || refusedStill(row, policy))) return { file, row, send: 'nothing' }
  return { file, row, send: 'bytes' }
}

/** Counts `files` sent files on the source; 429 with `Retry-After` when they do not fit in its hour. */
async function countSent(tx: OrgTx, source: { id: string; sentSince: Date | null; sentCount: number }, files: number, now: number, perHour: number): Promise<void> {
  const open = source.sentSince !== null && source.sentSince.getTime() + HOUR_MS > now
  const since = open ? source.sentSince! : new Date(now)
  const before = open ? Number(source.sentCount) : 0
  if (before + files > perHour) {
    const retryAfter = Math.max(1, Math.ceil((since.getTime() + HOUR_MS - now) / 1000))
    throw new ApiError('rate_limited', `A source takes at most ${perHour} files an hour.`, {
      headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(perHour), 'RateLimit-Remaining': String(Math.max(0, perHour - before)), 'RateLimit-Reset': String(retryAfter) },
      details: { retryAfterSeconds: retryAfter },
    })
  }
  await tx.named('knowledge.sources.count_sent')`
    update knowledge_sources set sent_since = ${since}, sent_count = ${before + files} where id = ${source.id} and org_id = ${tx.orgId}`
}

export interface PushOptions {
  now: number
  /** The folder new files go in, for files without a `folderPath`. */
  folderId?: string | null
  /** `SOURCE_FILES_PER_HOUR`, times PLATFORM_RATE_LIMIT_FACTOR in development and test. */
  filesPerHour?: number
}

export interface PushResult {
  files: KnowledgeUploadedFile[]
  uploads: UploadResult['uploads']
}

/**
 * Steps 3 to 5: the upload of files that have a source, in the route's transaction. Every file names a source of the
 * place (404 otherwise). The answer has each file as it is now, and an upload for each one whose bytes are wanted.
 */
export async function pushFiles(tx: OrgTx, ctx: KnowledgeContext, objects: Pick<ObjectsService, 'createUpload' | 'renewUpload'>, actor: KnowledgeActor, projectId: string | null, files: readonly PushFile[], opts: PushOptions): Promise<PushResult> {
  files.forEach(checkUploadFile)
  await lockKnowledge(tx)
  if (opts.folderId) await requirePlaceFolder(tx, projectId, opts.folderId)
  const policy = personalDataOn(tx.orgId) ? await personalDataPolicy(tx) : null
  const plans: Plan[] = []
  const sources = new Map<string, { id: string; sentSince: Date | null; sentCount: number }>()
  for (const [i, given] of files.entries()) {
    const sourceId = given.source.sourceId.toLowerCase()
    const file = { ...given, source: { ...given.source, sourceId } }
    if (!sources.has(sourceId)) {
      const [source] = await tx.named('knowledge.sources.of_push')<{ id: string; kind: string; sentSince: Date | null; sentCount: number }>`
        select id, kind, sent_since as "sentSince", sent_count as "sentCount" from knowledge_sources
        where id = ${sourceId} and org_id = ${tx.orgId} and project_id is not distinct from ${projectId}::uuid`
      if (!source) throw new ApiError('not_found', 'The source is not one of the knowledge sources here.', { details: { field: `files.${i}.source.sourceId` } })
      requireApiSource(source.kind)
      sources.set(sourceId, source)
    }
    const row = await filePushed(tx, sourceId, file.source.externalId)
    plans.push(planOf(file, row, policy, row !== null && (await notCopiedStill(tx, row))))
  }
  await refuseDeletedForGood(tx, plans)
  for (const source of sources.values()) {
    const sent = plans.filter((p) => p.send !== 'nothing' && p.file.source.sourceId === source.id).length
    if (sent > 0) await countSent(tx, source, sent, opts.now, opts.filesPerHour ?? SOURCE_FILES_PER_HOUR)
  }
  const added = plans.filter((p) => p.send === 'bytes')
  // a run that sends nothing passes at a full project too
  if (added.length > 0) checkLimits(ctx, await usageOf(tx, projectId), { newFiles: added.filter((p) => !p.row).length, addBytes: added.reduce((n, p) => n + p.file.sizeBytes, 0) })
  const out: PushResult = { files: [], uploads: [] }
  for (const plan of plans) {
    const { fileId, upload } = await applyPush(tx, ctx, objects, actor, projectId, plan, opts.folderId ?? null)
    out.files.push({ ...fileJson(await requireFile(tx, fileId)), unchanged: plan.send === 'nothing' })
    if (upload) out.uploads.push(upload)
  }
  return out
}

/** SRC-19: 409 for originals that were deleted here for legal reasons; `details.files` are their places in the request. */
async function refuseDeletedForGood(tx: OrgTx, plans: readonly Plan[]): Promise<void> {
  const refused: number[] = []
  for (const sourceId of new Set(plans.map((p) => p.file.source.sourceId))) {
    const never = await neverCopied(tx, sourceId, plans.flatMap((p) => (p.file.source.sourceId === sourceId ? [p.file.source.externalId] : [])))
    plans.forEach((p, i) => {
      if (p.file.source.sourceId === sourceId && never.has(p.file.source.externalId)) refused.push(i)
    })
  }
  if (refused.length === 0) return
  throw new ApiError('conflict', 'Files that were deleted here for legal reasons cannot be sent again.', { details: { reason: 'deleted_for_legal_reasons', files: refused.sort((a, b) => a - b) } })
}

async function applyPush(tx: OrgTx, ctx: KnowledgeContext, objects: Pick<ObjectsService, 'createUpload' | 'renewUpload'>, actor: KnowledgeActor, projectId: string | null, { file, row, send }: Plan, folderId: string | null): Promise<{ fileId: string; upload: UploadResult['uploads'][number] | null }> {
  const { source } = file
  const name = await freeName(tx, projectId, file.name, row)
  const folder = file.folderPath === undefined ? undefined : await ensureFolderPath(tx, ctx, actor, projectId, file.folderPath)
  let fileId = row?.id
  let upload: UploadResult['uploads'][number] | null = null
  if (row && send === 'again') {
    const signed = await objects.renewUpload(tx, row.objectId!)
    // it completed in between: the bytes are here, and the next run finds them
    if (signed) upload = { fileId: row.id, objectId: row.objectId!, version: row.currentVersion, ...signed }
  }
  if (send === 'bytes') {
    const next = await nextVersion(tx, actor, projectId, name, 'file', row, file.description ?? null, folder === undefined ? folderId : folder, { sourceId: source.sourceId, externalId: source.externalId, url: source.url ?? null })
    fileId = next.fileId
    // PLT-17 refuses another type (415), a size above KNOWLEDGE_FILE_MAX_BYTES (413) or past the quota (402).
    const { object, upload: signed } = await objects.createUpload(tx, {
      orgId: tx.orgId,
      class: 'knowledge',
      fileName: name,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      createdBy: actor.userId,
      ownerRef: ownerRefOf(fileId),
    })
    const contentType = object.contentType as KnowledgeContentType
    await insertVersion(tx, actor, {
      fileId,
      version: next.version,
      objectId: object.id,
      contentType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      uploadedBy: actor.userId,
      ask: false,
      sourceVersion: source.version ?? null,
      sourceModifiedAt: source.modifiedAt ? new Date(source.modifiedAt) : null,
    })
    await recordAdded(tx, ctx, actor, { fileId, projectId, version: next.version, kind: 'file', sizeBytes: file.sizeBytes, contentType })
    upload = { fileId, objectId: object.id, version: next.version, ...signed }
  }
  if (!row) return { fileId: fileId!, upload }
  await followOriginal(tx, ctx, actor, row, { name, folder, url: source.url, version: source.version, modifiedAt: source.modifiedAt, description: file.description }, { newVersion: send === 'bytes' })
  return { fileId: row.id, upload }
}

/** What an original is like now; what is undefined stays as it is here. */
export interface OriginalNow {
  name: string
  folder: string | null | undefined
  url: string | null | undefined
  version: string | null | undefined
  modifiedAt: string | null | undefined
  /** SRC-3: the name of who changed it; a script does not say. */
  modifiedBy?: string | null | undefined
  description?: string | undefined
}

/**
 * A file that is here follows its original: name, folder and description as by hand, then what only a source has. With a
 * `newVersion` the version's own origin was written with it. Whether the file itself changed.
 */
export async function followOriginal(tx: OrgTx, ctx: KnowledgeContext, actor: SourceActor, row: PushedRow, now: OriginalNow, opts: { newVersion: boolean }): Promise<boolean> {
  await updateFile(tx, ctx, actor, row.id, { name: now.name, ...(now.folder === undefined ? {} : { folderId: now.folder }), ...(now.description === undefined ? {} : { description: now.description }) }, { bySource: true })
  const url = now.url === undefined ? row.sourceUrl : now.url
  const origin = url !== row.sourceUrl || row.sourceState !== 'current'
  if (origin) await tx.named('knowledge.sources.file_origin')`update knowledge_files set source_url = ${url}::text, ${comesBack(tx, 'current')} where id = ${row.id} and org_id = ${tx.orgId}`
  if (!opts.newVersion) {
    const version = now.version === undefined ? row.sourceVersion : now.version
    const modifiedAt = now.modifiedAt === undefined ? row.sourceModifiedAt : now.modifiedAt === null ? null : new Date(now.modifiedAt)
    const modifiedBy = now.modifiedBy === undefined ? row.sourceModifiedBy : now.modifiedBy
    if (version !== row.sourceVersion || modifiedAt?.getTime() !== row.sourceModifiedAt?.getTime() || modifiedBy !== row.sourceModifiedBy) {
      await tx.named('knowledge.sources.version_origin')`
        update knowledge_versions set source_version = ${version}::text, source_modified_at = ${modifiedAt}::timestamptz, source_modified_by = ${modifiedBy}::text
        where file_id = ${row.id} and org_id = ${tx.orgId} and version = ${row.currentVersion}`
    }
  }
  return origin || now.name !== row.name || (now.folder !== undefined && now.folder !== row.folderId)
}

/** The bytes of a version were sent (what `objects.complete` is for a person): its object goes to PLT-17's checks. */
export async function completeVersion(tx: OrgTx, objects: Pick<ObjectsService, 'complete' | 'find'>, fileId: string, version: number): Promise<{ id: string; state: ObjectState }> {
  const [found] = await tx.named('knowledge.versions.object')<{ objectId: string | null }>`
    select v.object_id as "objectId" from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
    where v.file_id = ${fileId} and v.org_id = ${tx.orgId} and v.version = ${version} and f.status <> 'deleted'`
  const object = found?.objectId ? await objects.find(tx, found.objectId) : null
  if (!object?.createdBy) throw new ApiError('not_found')
  // `complete` is for the one who asked for the upload; whoever manages the file may finish it here
  return objects.complete(tx, object.id, object.createdBy)
}
