/** TRC-4: what a person says of the days from and until which a knowledge file holds. An audit row has the days, never the file's words. */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFile, KnowledgeValidityBody } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { changeAuditActor, fileJson, lockKnowledge, requireFile, type KnowledgeActor } from '../files.ts'

/** What a person says of a file whose place they may change (`knowledge.manage`, asked by the route); null: the source's days count again. */
export async function setValidity(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, { validity }: KnowledgeValidityBody): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const [changed] = validity
    ? await tx.named('knowledge.validity.set')<{ projectId: string | null }>`
        update knowledge_files set valid_from = ${validity.from}::date, valid_to = ${validity.to}::date, valid_set_at = now(), valid_set_by = ${actor.userId}, valid_answered = true
        where id = ${fileId} and org_id = ${tx.orgId}
          and (valid_set_at is null or valid_from is distinct from ${validity.from}::date or valid_to is distinct from ${validity.to}::date or (valid_found_words is not null and not valid_answered))
        returning project_id as "projectId"`
    : await tx.named('knowledge.validity.take_back')<{ projectId: string | null }>`
        update knowledge_files set valid_from = valid_source_from, valid_to = valid_source_to, valid_set_at = null, valid_set_by = null, valid_answered = false
        where id = ${fileId} and org_id = ${tx.orgId} and valid_set_at is not null returning project_id as "projectId"`
  if (changed) {
    await audit.record(
      {
        action: 'specs.knowledge.validity_set',
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: fileId },
        outcome: 'success',
        details: { project_id: changed.projectId, by_person: validity !== null, valid_from: validity?.from ?? null, valid_to: validity?.to ?? null, version: file.currentVersion },
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
    await tellKnowledgeChanged(tx, changed.projectId)
  }
  return fileJson(await requireFile(tx, fileId))
}
