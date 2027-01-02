/**
 * SRC-11 (#914): whether the files of a connected source are copied, or stay there and only their text and address are kept
 * (originals.ts reads them when somebody needs them). An Admin chooses it with the numbers of the count
 * (connections/choose.ts), and can change it later:
 *
 * - **To text and link only**: from then on nothing of the source is stored but text. The copies that are here are deleted by the
 *   job `knowledge.let_originals_go`, `LET_GO_BATCH` at a time, also those of earlier versions, whose text stays.
 * - **To copies**: the next sync lists everything and reads each original once more. A file whose original is still the one its
 *   text is from gets its copy and is not converted again.
 *
 * After each sync of a source in this mode the files that it did not give for their first reading are asked for again, and
 * those that an older converter read are read once more (source-files.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeOriginals, KnowledgeSource } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { QuotaService } from '../modules/usage/quotas.ts'
import { refuseReadOnly } from '../specs/authz.ts'
import type { KnowledgeConfig } from './config.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from './files.ts'
import { AT_SOURCE, ATTACHED, COPIED } from './originals.ts'
import { enqueueLetGo, INGEST_MAX_ATTEMPTS, LET_GO_JOB } from './queue.ts'
import { filesOfSource } from './source-files.ts'
import { API_SOURCE } from './source-kind.ts'
import { getSource, recordSource } from './sources.ts'
import { syncSoon } from './sync.ts'

/** Copies one transaction deletes. */
export const LET_GO_BATCH = 100
export interface OriginalsChange {
  source: KnowledgeSource
  changed: boolean
  files: number
  bytes: number
}

/** Sets the mode of a source. The same one again changes and records nothing. */
export async function setOriginals(
  tx: OrgTx,
  d: { config: Pick<KnowledgeConfig, 'sourceMaxBytes'>; quotas: Pick<QuotaService, 'check' | 'refusal'>; textOnly(orgId: string): boolean },
  ctx: KnowledgeContext,
  caller: KnowledgeActor,
  sourceId: string,
  originals: KnowledgeOriginals,
  now: Date,
): Promise<OriginalsChange> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.originals.source')<{ id: string; projectId: string | null; kind: string; state: string; originals: KnowledgeOriginals }>`
    select id, project_id as "projectId", kind, state, originals from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  if (!source || source.kind === API_SOURCE) throw new ApiError('not_found')
  const answer = async (more: Omit<OriginalsChange, 'source'>): Promise<OriginalsChange> => ({ source: await getSource(tx, sourceId, { connects: true, decides: true }), ...more })
  if (source.originals === originals) return answer({ changed: false, files: 0, bytes: 0 })
  // its copies stay as they were on the day on which its system was switched off (RPL-9)
  if (source.projectId) await refuseReadOnly(tx, source.projectId)
  if (source.state !== 'active') throw new ApiError('conflict', 'This source is not being synced.', { details: { reason: 'source_paused' } })
  if (originals === AT_SOURCE && !d.textOnly(tx.orgId)) throw new ApiError('feature_disabled')
  const [found] = await tx.named('knowledge.originals.bytes')<{ files: number; bytes: number }>`
    select count(*)::int as files, coalesce(sum(v.size_bytes), 0)::float8 as bytes
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted' and ${originals === COPIED ? tx.fragment`v.original_ref is not null` : tx.fragment`v.object_id is not null`}`
  const { files, bytes } = { files: Number(found!.files), bytes: Number(found!.bytes) }
  if (originals === COPIED) {
    if (bytes > d.config.sourceMaxBytes) {
      const limit = 'knowledge_source_bytes'
      ctx.onLimit?.(limit)
      throw new ApiError('limit_reached', `The limit ${limit} (${d.config.sourceMaxBytes}) is reached.`, { details: { limit, max: d.config.sourceMaxBytes } })
    }
    const room = await d.quotas.check(tx, 'storage.bytes.max', { adding: bytes })
    if (bytes > 0 && !room.allowed) throw await d.quotas.refusal(tx, 'storage.bytes.max', room, { requestId: caller.meta?.requestId ?? null })
  }
  await tx.named('knowledge.originals.set')`
    update knowledge_sources set originals = ${originals}, originals_at = ${now}, updated_at = now()
    where id = ${sourceId} and org_id = ${tx.orgId}`
  if (originals === COPIED) await syncSoon(tx, sourceId, now, { all: true })
  else await enqueueLetGo(tx, sourceId)
  await recordSource(tx, ctx, caller, 'specs.knowledge.source_originals_set', source, { project_id: source.projectId, kind: source.kind, originals, files, bytes })
  return answer({ changed: true, files, bytes })
}

/**
 * One batch: the versions whose bytes are stored are the source's from now on. The current one can be read there again; of an
 * earlier one the text stays. Answers the objects to purge after the commit, or null when the source keeps copies again.
 */
async function letGo(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, sourceId: string, batch: number): Promise<string[] | null> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.originals.mode')<{ originals: string }>`select originals from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
  if (source?.originals !== AT_SOURCE) return null
  const rows = await tx.named('knowledge.originals.stored')<{ fileId: string; version: number; objectId: string }>`
    with recursive ${filesOfSource(tx, sourceId)}
    select v.file_id as "fileId", v.version, v.object_id as "objectId" from mine join knowledge_versions v on v.org_id = ${tx.orgId} and v.file_id = mine.id
    where v.object_id is not null order by v.file_id, v.version limit ${batch}`
  if (rows.length === 0) return []
  await tx.named('knowledge.originals.let_go')`
    update knowledge_versions v set object_id = null,
      original_ref = case when v.version = f.current_version and coalesce(v.personal_data, '') <> 'refused' then case when f.source_id is null then ${ATTACHED} else f.external_id end end,
      text_bytes = case when v.version = f.current_version then coalesce((select sum(octet_length(c.heading_text) + octet_length(c.text)) from knowledge_chunks c where c.org_id = v.org_id and c.file_id = v.file_id and c.version = v.version), 0) end
    from knowledge_files f
    where v.org_id = ${tx.orgId} and f.org_id = v.org_id and f.id = v.file_id
      and (v.file_id, v.version) in (select r.file_id, r.version from jsonb_to_recordset((${{ rows: rows.map((r) => ({ file_id: r.fileId, version: r.version })) }}::jsonb) -> 'rows') as r(file_id uuid, version int))`
  for (const r of rows) await objects.delete(tx, tx.orgId, r.objectId)
  return rows.map((r) => r.objectId)
}

export interface LetGoDeps {
  objects: Pick<ObjectsService, 'delete' | 'purge'>
}

export function createLetGoHandler(deps: LetGoDeps | (() => LetGoDeps), options: { batch?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const batch = options.batch ?? LET_GO_BATCH
  return async function run(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal'>): Promise<{ deleted: number }> {
    const { orgId } = ctx
    const { sourceId } = payload
    if (!orgId || typeof sourceId !== 'string') throw new TypeError(`${LET_GO_JOB}: payload needs sourceId`)
    const d = get()
    let deleted = 0
    for (;;) {
      ctx.signal.throwIfAborted()
      const gone = await ctx.db.withOrg(orgId, (tx) => letGo(tx, d.objects, sourceId, batch), { name: 'knowledge.originals.let_go', files: 'platform' })
      for (const id of gone ?? []) await d.objects.purge(orgId, id)
      deleted += gone?.length ?? 0
      if (gone && gone.length === batch) continue
      ctx.log.info('The copies of a source that keeps the text only were deleted', { event: 'knowledge.originals_let_go', source_id: sourceId, objects: deleted, stopped: gone === null })
      return { deleted }
    }
  }
}

export function registerLetGoJob(registry: JobRegistry, deps: LetGoDeps | (() => LetGoDeps)): void {
  const run = createLetGoHandler(deps)
  registry.register(LET_GO_JOB, {
    samplePayload: { sourceId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await run(payload, ctx)
    },
  })
}
