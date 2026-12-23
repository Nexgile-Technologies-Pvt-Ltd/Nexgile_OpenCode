/** Refusing a file whose text holds a secret (SAG-02 step 5): `refused` with the rule and the line, and nothing of its text stays. */
import type { OrgTx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import { forgetCopies } from './copies/compare-job.ts'
import { forgetOwnWords } from './own-words.ts'
import { forgetPages, type VersionRef } from './page-store.ts'
import { forgetText, keepText } from './version-texts.ts'

/** `rule:line`, or `rule:line@page` for a line of a scanned page, as `knowledge_files.refused_reason` holds it. */
const reasonOf = ({ rule, line, page }: SecretFinding) => `${rule}:${line}${page === undefined ? '' : `@${page}`}`

export interface SecretFinding {
  rule: string
  /** Of the file's text, or of the text of the scanned page `page`. */
  line: number
  page?: number
}

/** In the transaction that holds the file's lock. */
export async function refuseForSecret(tx: OrgTx, audit: Pick<AuditSink, 'record'> | undefined, at: VersionRef, finding: SecretFinding, job: string): Promise<void> {
  await keepText(tx, at)
  await forgetText(tx, at)
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${at.fileId} and org_id = ${tx.orgId}`
  await forgetCopies(tx, at.fileId)
  await forgetOwnWords(tx, at.fileId)
  await forgetPages(tx, at)
  await tx.named('knowledge.ingest.refused')`
    update knowledge_files set status = 'refused', refused_reason = ${reasonOf(finding)}, failed_reason = null, updated_at = now()
    where id = ${at.fileId} and org_id = ${tx.orgId}`
  await audit?.record(
    { action: 'specs.knowledge.file_refused', orgId: tx.orgId, actor: { type: 'system', id: job }, target: { type: 'knowledge_file', id: at.fileId }, outcome: 'success', details: { version: at.version, ...finding } },
    tx,
  )
}
