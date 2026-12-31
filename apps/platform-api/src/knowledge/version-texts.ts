/**
 * TRC-2: the texts of a file's versions, and which files' quotes have to be looked at again.
 *
 * `knowledge_chunks` hold the text of the last version that was read. Before a later version takes its place, `keepText`
 * copies it to `knowledge_version_texts`, where it stays as long as its version does. So a passage can be followed from the
 * version a requirement was written from to the one that counts today, and two versions can be compared.
 *
 * `sourcesDue` marks a file for the job `knowledge.source_changed` (specs/source-changes/job.ts): its text changed, a
 * requirement names it for the first time, or another file counts instead of it. Whoever caused it, every such file is
 * marked, also one that they may not read (SRC-6).
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_COMPARE_MAX_CHARS, type KnowledgeComparison, type KnowledgeContentType } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { QuotePassage } from '@nexgile/spec-model'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import { recordSpecsEvent, type SpecsEventSource } from '../specs/activity.ts'
import { forgetInRuns } from '../specs/recovery/source-store.ts'
import { sourceChangesOn } from '../specs/source-changes/switch.ts'
import { compareMarkdown } from '../specs/versions/compare.ts'
import { unbreakTags } from './chunker.ts'
import { leaveOutFor } from './left-out/leave-out.ts'
import type { VersionRef } from './page-store.ts'
import { forgetOutline } from './outline/reads.ts'
import { forgetCited } from './passages/store.ts'
import { chunksToMarkdown, chunksToPassages, knowledgeFileText } from './text.ts'

/** Before the text of `next` takes its place, or that version turns out to have none: the text of an earlier version is kept. */
export async function keepText(tx: OrgTx, next: VersionRef): Promise<void> {
  if (!sourceChangesOn(tx.orgId)) return
  await tx.named('knowledge.version_texts.keep')`
    insert into knowledge_version_texts (org_id, file_id, version, passages)
    select c.org_id, c.file_id, c.version, jsonb_agg(jsonb_build_object('h', to_jsonb(c.heading_path), 't', c.text, 'p', c.page) || case when c.left_out is null then '{}'::jsonb else jsonb_build_object('l', c.left_out) end order by c.ordinal)
    from knowledge_chunks c join knowledge_versions v on v.file_id = c.file_id and v.version = c.version and v.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.file_id = ${next.fileId} and c.version < ${next.version}
    group by c.org_id, c.file_id, c.version
    on conflict (file_id, version) do update set passages = excluded.passages, created_at = now()`
}

/** The version is refused: what was kept of its text goes, with the passages of the file, and the files it counted instead of count again. */
export async function forgetText(tx: OrgTx, at: VersionRef): Promise<void> {
  await tx.named('knowledge.version_texts.forget')`delete from knowledge_version_texts where org_id = ${tx.orgId} and file_id = ${at.fileId} and version = ${at.version}`
  await forgetPassages(tx, at.fileId)
  await replacedDue(tx, [at.fileId])
}

/**
 * The passages of the file that are kept with the sources of requirements, and what agents found in it: of its chapters, what a
 * meeting decided (KNW-4), what a long recovery run found only on paper (SOU-1), its entries as change requests (SOU-5),
 * and what follows from it in other systems (NXT-1).
 */
export async function forgetPassages(tx: OrgTx, fileId: string): Promise<void> {
  await forgetInRuns(tx, fileId)
  await forgetCited(tx, fileId)
  await forgetOutline(tx, fileId)
  await forgetDecided(tx, fileId)
  await forgetActions(tx, fileId)
  await forgetWishes(tx, fileId)
  await forgetFollowed(tx, [fileId])
}

/** What an agent found that a meeting decided. */
export async function forgetDecided(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('knowledge.meeting_points.forget')`delete from spec_meeting_readings where org_id = ${tx.orgId} and file_id = ${fileId}`)
}

/** The list of what follows from it in other systems. What was done there stays done, and the audit log says so. */
export async function forgetActions(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('knowledge.outside_actions.forget')`delete from outside_action_lists where org_id = ${tx.orgId} and file_id = ${fileId}`)
}

/** Its entries as change requests, with what was compared with them: the sentence that fits a rule is one of the file's. */
export async function forgetWishes(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.rule_wishes.forget')`delete from rule_wishes where org_id = ${tx.orgId} and file_id = ${fileId}`
}

/** What became of the words that requirements quote from these files: `sourcesDue` has it found out again. */
export async function forgetFollowed(tx: OrgTx, fileIds: readonly string[]): Promise<void> {
  await tx.named('knowledge.source_passages.forget')`
    delete from requirement_source_files where org_id = ${tx.orgId} and (file_id = any(${ids(fileIds)}::uuid[]) or now_file_id = any(${ids(fileIds)}::uuid[]))`
}

/** The file is deleted: nothing of its text stays, and the files it counted instead of count again. */
export async function forgetTexts(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', async () => {
    await tx.named('knowledge.version_texts.forget_all')`delete from knowledge_version_texts where org_id = ${tx.orgId} and file_id = ${fileId}`
    await forgetPassages(tx, fileId)
    await replacedDue(tx, [fileId])
  })
}

async function keptChunks(tx: OrgTx, at: VersionRef): Promise<Array<{ headingPath: string[]; text: string }> | null> {
  const [row] = await tx.named('knowledge.version_texts.read')<{ passages: Array<{ h: string[]; t: string }> }>`
    select passages from knowledge_version_texts where org_id = ${tx.orgId} and file_id = ${at.fileId} and version = ${at.version}`
  // SRC-16: a text that was kept before what speaks to an AI was left out
  return row ? row.passages.map((p) => ({ headingPath: p.h, text: leaveOutFor(tx.orgId, unbreakTags(p.t)).text })) : null
}

/** The passages of a version that a later one replaced (secrets redacted, as `knowledgeFilePassages`); null when its text is not kept. */
export async function versionPassages(tx: OrgTx, at: VersionRef): Promise<QuotePassage[] | null> {
  const chunks = await keptChunks(tx, at)
  return chunks && chunksToPassages(chunks).map((p) => ({ headingPath: p.headingPath, text: redactSecretsInText(p.text) }))
}

/** Where the text of a version differs from a later one's, or from the text of today, as they are searched. 404 without the file. */
export async function compareVersions(tx: OrgTx, fileId: string, from: number, to?: number): Promise<KnowledgeComparison> {
  const now = await knowledgeFileText(tx, fileId)
  if (!now) throw new ApiError('not_found')
  const read = async (version: number) => {
    const chunks = version === now.version ? null : await keptChunks(tx, { fileId, version })
    const markdown = version === now.version ? now.markdown : chunks && redactSecretsInText(chunksToMarkdown(chunks))
    if (!markdown) throw new ApiError('conflict', `The text of version ${version} is not kept, so there is nothing to compare.`, { details: { reason: 'text_not_kept', version } })
    return { file: { id: fileId, name: now.name, version, cut: markdown.length > KNOWLEDGE_COMPARE_MAX_CHARS }, text: markdown.slice(0, KNOWLEDGE_COMPARE_MAX_CHARS) }
  }
  const [older, newer] = [await read(from), await read(to ?? now.version)]
  const { hunks, stats } = compareMarkdown(older.text, newer.text, 'steering')
  return { from: older.file, to: newer.file, agreement: null, hunks, stats }
}

const ids = (values: readonly string[]) => `{${values.join()}}`

/** Has the job look at what requirements quote from these files; for a file that counts instead of others, at theirs too. */
export async function sourcesDue(tx: OrgTx, fileIds: readonly string[]): Promise<void> {
  if (fileIds.length === 0) return
  await tx.readFilesAs('platform', () => tx.named('knowledge.sources_due.mark')`
    update knowledge_files f set sources_due_at = clock_timestamp()
    where f.org_id = ${tx.orgId} and f.id = any(${ids(fileIds)}::uuid[]) and f.status <> 'deleted'
      and (exists (select 1 from requirement_sources r where r.org_id = f.org_id and r.file_id = f.id and r.removed_at is null)
        or exists (select 1 from knowledge_files o where o.org_id = f.org_id and o.superseded_by = f.id))`)
}

/** The same for the files that these count instead of. */
export async function replacedDue(tx: OrgTx, fileIds: readonly string[]): Promise<void> {
  const replaced = await tx.readFilesAs('platform', () => tx.named('knowledge.sources_due.replaced')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and superseded_by = any(${ids(fileIds)}::uuid[]) and status <> 'deleted' order by id for no key update`)
  await sourcesDue(tx, replaced.map((f) => f.id))
}

type Follower = (tx: OrgTx, fileId: string) => Promise<void>
const followers = new Set<Follower>()
/** RUL-9: has `follow` run once the text of a later version was read, of a project's or the organisation's file, in the transaction that kept it. Returns the function that removes it. */
export function onTextChanged(follow: Follower): () => void {
  followers.add(follow)
  return () => void followers.delete(follow)
}

/**
 * `specs.knowledge.file_changed`, once for each new version of a project's file: its text was read, so that an automation
 * which waits for it finds the new words. It is told as the change of whoever added the version.
 */
export async function tellChanged(tx: OrgTx, ctx: { audit: AuditSink | undefined; onActivityJob?: (subscriber: string) => void }, at: VersionRef & { contentType: string }): Promise<void> {
  const [row] = await tx.named('knowledge.versions.untold')<{ projectId: string | null; kind: 'file' | 'note'; userId: string | null; source: SpecsEventSource }>`
    select f.project_id as "projectId", f.kind, v.uploaded_by as "userId", v.change_untold as source from knowledge_versions v join knowledge_files f on f.id = v.file_id and f.org_id = v.org_id
    where v.org_id = ${tx.orgId} and v.file_id = ${at.fileId} and v.version = ${at.version} and v.change_untold is not null`
  if (!row) return
  await tx.named('knowledge.versions.told')`update knowledge_versions set change_untold = null where org_id = ${tx.orgId} and file_id = ${at.fileId} and version = ${at.version}`
  for (const follow of followers) await follow(tx, at.fileId)
  if (!row.projectId || !ctx.audit || !sourceChangesOn(tx.orgId)) return
  await recordSpecsEvent(tx, { audit: ctx.audit, ...(ctx.onActivityJob ? { onActivityJob: ctx.onActivityJob } : {}) }, {
    projectId: row.projectId,
    verb: 'specs.knowledge.file_changed',
    objectType: 'knowledge_file',
    objectId: at.fileId,
    eventType: 'knowledge_file.changed',
    source: row.source,
    actorUserId: row.userId,
    auditActor: { type: 'system', id: 'knowledge.ingest' },
    data: { project_id: row.projectId, version: at.version, kind: row.kind, content_type: at.contentType as KnowledgeContentType },
  })
}
