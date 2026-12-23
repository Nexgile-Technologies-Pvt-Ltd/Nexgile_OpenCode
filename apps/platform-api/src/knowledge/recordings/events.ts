/** The audit rows of recorded meetings (DRD-14): versions, lengths, sizes and counts, never a name or a word of the text. */
import type { OrgTx } from '@nexgile/db'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { changeAuditActor, type KnowledgeActor } from '../files.ts'

export type RecordingAction = `specs.knowledge.recording_${'agreed' | 'transcribed' | 'deleted'}` | 'specs.knowledge.speakers_named'

/** `actor`: the person or their API token, or the name of a job. */
export async function recordRecording<A extends RecordingAction>(tx: OrgTx, audit: Pick<AuditSink, 'record'> | undefined, action: A, actor: KnowledgeActor | string, fileId: string, details: AuditDetailsOf<A>): Promise<void> {
  const isJob = typeof actor === 'string'
  await audit?.record(
    {
      action,
      orgId: tx.orgId,
      actor: isJob ? { type: 'system', id: actor } : changeAuditActor(actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details,
      ...(isJob ? {} : { requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null }),
    },
    tx,
  )
}
