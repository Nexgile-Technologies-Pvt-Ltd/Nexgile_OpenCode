/** TRC-3: what a person says of an uploaded file or a note whose original is not looked after by a source: it is withdrawn, or it counts again. */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS, type KnowledgeFile, type KnowledgeMarkWithdrawnBody } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { changeAuditActor, fileHasSource, fileJson, lockKnowledge, requireFile, type KnowledgeActor } from '../files.ts'
import { enforceText } from '../personal-data/texts.ts'
import { comesBack, goes } from './store.ts'

/**
 * What a person says of a file that has no source, and whose place they may change (`knowledge.manage`, asked by the
 * route): it is withdrawn, or counts again. A file with a source is what its source says. The audit row has the reason,
 * never the note. What a colleague said since the person looked (`was`) is not replaced in silence.
 */
export async function markWithdrawn(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, body: KnowledgeMarkWithdrawnBody): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  if (file.sourceId) throw fileHasSource('The source of this file says whether it is still there.')
  const { withdrawn } = body
  const note = withdrawn?.note === undefined ? null : await enforceText(tx, withdrawn.note, KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS)
  const reason = withdrawn?.reason ?? null
  const now = file.withdrawnAt ? { reason: file.withdrawnReason, note: file.withdrawnNote } : null
  refuseOverwriting<{ withdrawn: { reason: string | null; note: string | null } | null }>({ withdrawn: now }, { withdrawn: withdrawn && { reason: withdrawn.reason, note } }, body.was)
  const [changed] = withdrawn
    ? await tx.named('knowledge.withdrawals.mark')<{ projectId: string | null }>`
        update knowledge_files f set ${goes(tx, withdrawn.reason, { userId: actor.userId, note })}
        where f.id = ${fileId} and f.org_id = ${tx.orgId} and (f.source_state is distinct from 'withdrawn' or f.withdrawn_reason is distinct from ${withdrawn.reason} or f.withdrawn_note is distinct from ${note}::text)
        returning f.project_id as "projectId"`
    : await tx.named('knowledge.withdrawals.take_back')<{ projectId: string | null }>`
        update knowledge_files f set ${comesBack(tx, null)} where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.source_state = 'withdrawn' returning f.project_id as "projectId"`
  if (changed) {
    await audit.record(
      {
        action: 'specs.knowledge.withdrawal_set',
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: fileId },
        outcome: 'success',
        details: { project_id: changed.projectId, withdrawn: withdrawn !== null, reason, version: file.currentVersion },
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
