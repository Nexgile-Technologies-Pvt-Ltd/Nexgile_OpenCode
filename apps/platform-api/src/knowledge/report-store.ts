/** The reading reports in the database (DRD-1, `knowledge_versions.reading_report`; reading-report.ts says what they are). */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { parseReadingReport } from './reading-report.ts'

/** Keeps what reading the version found, and the converter that read it (in the caller's transaction). */
export async function storeReadingReport(tx: OrgTx, input: { fileId: string; version: number; report: readonly KnowledgeReadingNote[]; converterVersion: number | null }): Promise<void> {
  // An object, as Bun binds it to jsonb (an array would be bound as a PostgreSQL array).
  await tx.named('knowledge.versions.reading_report')`
    update knowledge_versions set reading_report = (${{ notes: input.report }}::jsonb) -> 'notes', converter_version = ${input.converterVersion}
    where file_id = ${input.fileId} and org_id = ${tx.orgId} and version = ${input.version}`
}

/** Another report for a version whose converter stays the one that read it (DRD-5: its scanned pages were read). */
export async function replaceReadingReport(tx: OrgTx, input: { fileId: string; version: number; report: readonly KnowledgeReadingNote[] }): Promise<void> {
  await tx.named('knowledge.versions.replace_report')`
    update knowledge_versions set reading_report = (${{ notes: input.report }}::jsonb) -> 'notes'
    where file_id = ${input.fileId} and org_id = ${tx.orgId} and version = ${input.version}`
}

/** The reports of these files' versions that have any note, by file id. */
export async function readingReportsOf(tx: OrgTx, files: ReadonlyArray<{ fileId: string; version: number }>): Promise<Map<string, KnowledgeReadingNote[]>> {
  if (files.length === 0) return new Map()
  const wanted = files.map((f) => ({ file_id: f.fileId, version: f.version }))
  const rows = await tx.named('knowledge.versions.reading_reports')<{ fileId: string; report: unknown }>`
    select v.file_id as "fileId", v.reading_report as report
    from jsonb_to_recordset((${{ files: wanted }}::jsonb) -> 'files') as w(file_id uuid, version int)
    join knowledge_versions v on v.org_id = ${tx.orgId} and v.file_id = w.file_id and v.version = w.version
    where v.reading_report <> '[]'::jsonb`
  return new Map(rows.map((r) => [r.fileId, parseReadingReport(r.report)] as const).filter(([, report]) => report.length > 0))
}
