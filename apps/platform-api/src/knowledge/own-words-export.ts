/**
 * QAL-4 (#2107): what a person said about knowledge and about what an automation asked, in their personal export: the part
 * `knowledge_words` writes `knowledge-words.json`, organisation by organisation, with the words that they typed themselves:
 * which documents they asked the organisation for, why they took a mark for restricted sources away, how they described a
 * picture, for which recordings they said that everybody agreed, why a file no longer counts, what they wrote in place of what
 * was read of a scan, why personal data may stay in a file, and what they noted when they let an automation do something or not.
 *
 * What is about a file that they may not open any more is left out: the database hides the file from them, and its rows.
 * The columns are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const KNOWLEDGE_WORDS_EXPORT_PART = 'knowledge_words'

const wordsOf = async (tx: OrgTx, userId: string) => ({
  askedFor: await tx.named('knowledge.own_words.asks')`
    select project_id as "projectId", note, asked_at as "askedAt"
    from knowledge_source_asks where org_id = ${tx.orgId} and asked_by = ${userId} order by asked_at, project_id`,
  marksRemoved: await tx.named('knowledge.own_words.marks')`
    select document_id as "documentId", reason, removed_at as "removedAt"
    from document_mark_removals where org_id = ${tx.orgId} and removed_by = ${userId} order by removed_at, document_id`,
  pictures: await tx.named('knowledge.own_words.pictures')`
    select file_id as "fileId", description, decided_at as "decidedAt"
    from knowledge_picture_descriptions where org_id = ${tx.orgId} and decided_by = ${userId} and state = 'confirmed' order by decided_at, file_id, picture_key`,
  recordings: await tx.named('knowledge.own_words.recordings')`
    select file_id as "fileId", version, agreed_at as "everybodyAgreedAt"
    from knowledge_recordings where org_id = ${tx.orgId} and agreed_by = ${userId} order by agreed_at, file_id, version`,
  withdrawals: await tx.named('knowledge.own_words.withdrawals')`
    select id as "fileId", withdrawn_note as note, withdrawn_at as "withdrawnAt"
    from knowledge_files where org_id = ${tx.orgId} and withdrawn_by = ${userId} order by withdrawn_at, id`,
  scans: await tx.named('knowledge.own_words.scans')`
    select file_id as "fileId", version, page, corrected_text as "correctedText", corrected_at as "correctedAt"
    from knowledge_pages where org_id = ${tx.orgId} and corrected_by = ${userId} and corrected_text is not null order by corrected_at, file_id, version, page`,
  personalData: await tx.named('knowledge.own_words.personal_data')`
    select file_id as "fileId", version, personal_data_decision as decision, personal_data_at as "decidedAt"
    from knowledge_versions where org_id = ${tx.orgId} and personal_data_by = ${userId} order by personal_data_at, file_id, version`,
  automations: await tx.named('knowledge.own_words.automations')`
    select tool, status, note, decided_at as "decidedAt"
    from automation_pending_calls where org_id = ${tx.orgId} and decided_by = ${userId} order by decided_at, id`,
})

export async function knowledgeWordsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('knowledge.own_words.orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'knowledge.own_words.orgs' },
  )
  const all: Array<{ orgId: string } & Awaited<ReturnType<typeof wordsOf>>> = []
  let said = 0
  for (const { orgId } of orgs) {
    const own = await ctx.db.withOrg(orgId, (tx) => wordsOf(tx, userId), { name: 'knowledge.own_words.export', userId, files: { userId } })
    const rows = Object.values(own).reduce((n, list) => n + list.length, 0)
    if (rows > 0) all.push({ orgId, ...own })
    said += rows
  }
  ctx.archive.addJson('knowledge-words.json', all)
  ctx.count('knowledge_words', said)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerKnowledgeWordsExportPart(): void {
  if (registered) return
  registerExportPart('personal', KNOWLEDGE_WORDS_EXPORT_PART, knowledgeWordsPart)
  registered = true
}
