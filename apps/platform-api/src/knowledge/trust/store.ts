/**
 * SRC-16: the level of a source, and of one file.
 *
 * - A source's level is the organisation's Owners' and Admins' to change (`knowledge.connect`, asked by the route), up or down.
 * - So is `approved` for a file: they give it, and only they change a file that is approved. Who keeps the files of a place
 *   (`knowledge.manage`) gives the other levels, and none above the source's own: a wiki that everybody edits does not become
 *   more by the word of one of them.
 * - An audit row has the level and the version, never a name or words of the file.
 */
import type { OrgTx } from '@nexgile/db'
import { countsMore, type KnowledgeFile, type KnowledgeSource, type KnowledgeTrustBody, type KnowledgeTrustLevel } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { changeAuditActor, fileJson, lockKnowledge, requireFile, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { getSource, recordSource, type SourceRights } from '../sources.ts'
import { trustOn } from './switch.ts'

/** 403 with a code of its own, so that the page can say who gives this level. */
const onlyAdmins = () => new ApiError('forbidden', 'Only an Owner or Admin of the organisation gives or changes this level.', { details: { reason: 'level_needs_admin' } })

/** What a person says of one file; `admin`: they are an Owner or Admin of the organisation. */
export async function setFileTrust(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, { level }: KnowledgeTrustBody, admin: boolean): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const next = level ?? file.trustOfSource
  if (!admin && (file.trustLevel === 'approved' || next === 'approved' || countsMore(next, file.trustOfSource))) throw onlyAdmins()
  const [changed] = await tx.named('knowledge.trust.set')<{ projectId: string | null }>`
    update knowledge_files set trust_set = ${level}::text, trust_set_version = case when ${level !== null} then current_version end,
      trust_set_by = case when ${level !== null} then ${actor.userId}::uuid end, trust_set_at = case when ${level !== null} then now() end
    where id = ${fileId} and org_id = ${tx.orgId} and (trust_set is distinct from ${level}::text or (trust_set = 'approved' and trust_set_version is distinct from current_version))
    returning project_id as "projectId"`
  if (!changed) return fileJson(file)
  await audit.record(
    {
      action: 'specs.knowledge.trust_set',
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: { project_id: changed.projectId, level, before: file.trustLevel, version: file.currentVersion },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
  await tellKnowledgeChanged(tx, changed.projectId)
  return fileJson(await requireFile(tx, fileId))
}

/** The level of a source, for an Owner or Admin of the organisation (`admin`). */
export async function setSourceTrust(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, level: KnowledgeTrustLevel, admin: boolean, may: SourceRights): Promise<KnowledgeSource> {
  if (!trustOn(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.knowledge_trust' } })
  if (!admin) throw onlyAdmins()
  await lockKnowledge(tx)
  const before = await getSource(tx, sourceId, may)
  if (before.trust === level) return before
  await tx.named('knowledge.trust.set_source')`update knowledge_sources set trust = ${level}, updated_at = now() where id = ${sourceId} and org_id = ${tx.orgId}`
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_trust_set', before, { project_id: before.projectId, level, before: before.trust ?? 'working' })
  return getSource(tx, sourceId, may)
}
