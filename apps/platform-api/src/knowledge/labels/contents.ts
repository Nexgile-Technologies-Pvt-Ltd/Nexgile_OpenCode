/**
 * SRC-15: a label says of a file that nothing of it is copied. Its row stays, `refused` with the rule `label`, so people see
 * that there is such a file, why it cannot be read here and where the original is. What goes, and cannot be brought back from
 * here: the text of every version and all that was made of it, the stored bytes, the earlier versions, and the words that
 * requirements, open points and histories quote from it (as when its original is deleted, SRC-19).
 *
 * - A file attached to an email has no original of its own: it is deleted, and made again if the email may be read again.
 * - A note that people write in the editor is no copy of anything: for it "do not copy" means "not for AI".
 *
 * The job `knowledge.label_contents` looks at every file of the organisation that such a label holds for, `BATCH` in a
 * transaction, whatever made it so: a person's label, a rule, a source, or the file's own bytes. A second run finds nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { forgetOldSpec } from '../../specs/old-specs/store.ts'
import { dropTextsOf } from '../../specs/restricted/held.ts'
import { forgetCopies } from '../copies/compare-job.ts'
import { deleteFile, lockKnowledge } from '../files.ts'
import { forgetOwnWords } from '../own-words.ts'
import { forgetParts } from '../part-store.ts'
import { forgetProposalsOf } from '../proofs.ts'
import { INGEST_MAX_ATTEMPTS, LABEL_CONTENTS_JOB } from '../queue.ts'
import { releaseRecordings } from '../recordings/store.ts'
import { clearQuotes } from '../removal/remove.ts'
import { isKept, standsAs, statusOf, takeOut } from '../tree/deletions.ts'
import { forgetTexts } from '../version-texts.ts'
import { LABEL_REASON, NO_COPY_LABELS } from './read.ts'

/** Files whose contents one transaction takes. */
const BATCH = 25

/** The files `f` with one of `labels`, or attached to one that has, whose text or bytes are here, also while a deleted one can be brought back (KNW-2). */
const WITH_CONTENTS = (tx: OrgTx, labels: ReturnType<OrgTx['fragment']>) => tx.fragment`
  (f.org_id = ${tx.orgId} and ${isKept(tx)} and f.document_id is null and not (${statusOf(tx)} = 'refused' and f.refused_reason = ${LABEL_REASON})
    and (((f.label_id is not null or f.source_label_ids <> '{}' or f.inner_label_ids <> '{}') and labels_among(f.label_id, f.source_label_ids, f.inner_label_ids, ${labels}))
      or f.id in (select unnest(attached_in_labels(${labels})))))`

/** How many files lose their text and bytes if nothing of the files with these labels is kept. */
export async function countContents(tx: OrgTx, labelIds: readonly string[]): Promise<number> {
  if (labelIds.length === 0) return 0
  const labels = tx.fragment`${`{${labelIds.join(',')}}`}::uuid[]`
  return tx.readFilesAs('platform', async () => {
    const [row] = await tx.named('knowledge.labels.count_contents')<{ n: number }>`select count(*)::int as n from knowledge_files f where ${WITH_CONTENTS(tx, labels)}`
    return Number(row!.n)
  })
}

/** Takes away what is here of the file, in the caller's transaction, which holds the knowledge lock; answers the objects to purge after the commit. */
export async function takeContents(tx: OrgTx, deps: { objects: Pick<ObjectsService, 'delete'>; audit?: Pick<AuditSink, 'record'> | undefined }, fileId: string, now: Date): Promise<string[]> {
  const [file] = await tx.named('knowledge.labels.take')<{ version: number; projectId: string | null; ofEmail: boolean }>`
    select current_version as version, project_id as "projectId", attached_to is not null and source_id is null and deleted_from ->> 'source_id' is null as "ofEmail" from knowledge_files f
    where id = ${fileId} and org_id = ${tx.orgId} and ${isKept(tx)} for update`
  if (!file) return []
  const quotes = await clearQuotes(tx, fileId, now, false)
  await dropTextsOf(tx, fileId, now)
  const told = (deleted: boolean, versions: number) =>
    deps.audit?.record(
      { action: 'specs.knowledge.label_contents_removed', orgId: tx.orgId, actor: { type: 'system', id: LABEL_CONTENTS_JOB }, target: { type: 'knowledge_file', id: fileId }, outcome: 'success', details: { project_id: file.projectId, versions, quotes_cleared: quotes, deleted } },
      tx,
    )
  if (file.ofEmail) {
    await takeOut(tx, fileId)
    const { versions } = await deleteFile(tx, fileId)
    await told(true, versions)
    // its objects go with its rows (`knowledge.purge`)
    return []
  }
  const versions = await tx.named('knowledge.labels.versions')<{ objectId: string | null }>`select object_id as "objectId" from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId}`
  const recordings = await releaseRecordings(tx, deps.objects, fileId)
  // with what is written down of it so far; who said that everyone agreed is in the audit log
  await tx.named('knowledge.labels.recordings')`delete from knowledge_recordings where file_id = ${fileId} and org_id = ${tx.orgId}`
  await forgetProposalsOf(tx, fileId)
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId}`
  await forgetOwnWords(tx, fileId)
  await forgetCopies(tx, fileId)
  await forgetTexts(tx, fileId)
  await forgetParts(tx, fileId)
  await forgetOldSpec(tx, fileId)
  await tx.named('knowledge.labels.pages')`delete from knowledge_pages where file_id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.labels.pictures')`delete from knowledge_picture_descriptions where file_id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.labels.standard')`delete from design_standards where file_id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.labels.earlier')`delete from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version <> ${file.version}`
  await tx.named('knowledge.labels.version')`
    update knowledge_versions set object_id = null, original_ref = null, text_bytes = default, reading_report = default, pictures = default where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${file.version}`
  await tx.named('knowledge.labels.refused')`
    update knowledge_files f set ${standsAs(tx, 'refused')}, refused_reason = ${LABEL_REASON}, failed_reason = null, description = null, languages = default, updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
  const objects = versions.flatMap((v) => (v.objectId ? [v.objectId] : []))
  for (const id of objects) await deps.objects.delete(tx, tx.orgId, id)
  await told(false, versions.length)
  return [...objects, ...recordings]
}

export interface LabelContentsDeps {
  objects: Pick<ObjectsService, 'delete' | 'purge'>
  auditSink?: AuditSink
}

export function createLabelContentsHandler(deps: LabelContentsDeps | (() => LabelContentsDeps), options: { batch?: number } = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const batch = options.batch ?? BATCH
  return async function run(_payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now'>): Promise<{ files: number }> {
    const { orgId } = ctx
    if (!orgId) throw new TypeError(`${LABEL_CONTENTS_JOB}: the job has no organisation`)
    const d = get()
    let files = 0
    for (;;) {
      ctx.signal.throwIfAborted()
      const taken = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          await lockKnowledge(tx)
          const rows = await tx.named('knowledge.labels.with_contents')<{ id: string }>`
            select f.id from knowledge_files f where ${WITH_CONTENTS(tx, NO_COPY_LABELS(tx))} order by f.id limit ${batch}`
          const objects: string[] = []
          for (const { id } of rows) objects.push(...(await takeContents(tx, { objects: d.objects, audit: d.auditSink }, id, ctx.now())))
          return { files: rows.length, objects }
        },
        { name: 'knowledge.labels.contents', files: 'platform' },
      )
      for (const id of taken.objects) await d.objects.purge(orgId, id)
      files += taken.files
      if (taken.files === batch) continue
      if (files > 0) ctx.log.info('The contents of files that a label says not to copy were removed', { event: 'knowledge.label_contents_removed', files })
      return { files }
    }
  }
}

export function registerLabelContentsJob(registry: JobRegistry, deps: LabelContentsDeps | (() => LabelContentsDeps)): void {
  const run = createLabelContentsHandler(deps)
  registry.register(LABEL_CONTENTS_JOB, {
    samplePayload: {},
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await run(payload, ctx)
    },
  })
}
