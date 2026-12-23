/**
 * TRC-8: what an agent wrote of the chapters of a long file (`knowledge_chapters`), one sentence each.
 * It helps an agent and a person to find the right chapter; it is never a text of the file and cannot be quoted.
 */
import type { OrgTx } from '@nexgile/db'
import type { OutlineEntry } from '@nexgile/spec-model'
import { chaptersOn } from './switch.ts'

/** The sentence of each chapter that has one, by `chapterKey`; `reading` null: of the file as it was read last. */
export async function chapterWords(tx: OrgTx, fileId: string, reading: string | null): Promise<Map<string, string>> {
  if (!chaptersOn(tx.orgId)) return new Map()
  const rows = await tx.named('knowledge.chapters.read')<{ from: number; to: number; about: string }>`
    select part_from as "from", part_to as "to", about from knowledge_chapters
    where org_id = ${tx.orgId} and file_id = ${fileId}
      and reading = coalesce(${reading}::bigint, (select id from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} and ordinal = 0 limit 1))`
  return new Map(rows.map((r) => [chapterKey(r), r.about]))
}

export const chapterKey = ({ from, to }: Pick<OutlineEntry, 'from' | 'to'>): string => `${from}-${to}`

/** Keeps what an agent wrote of the chapters, unless a job did so before; how many are new. What was written of an earlier reading goes. */
export async function keepChapterWords(tx: OrgTx, at: { fileId: string; reading: string; jobId: string; now: Date }, chapters: ReadonlyArray<{ from: number; to: number; about: string }>): Promise<number> {
  if (chapters.length === 0) return 0
  await tx.named('knowledge.chapters.forget_earlier')`delete from knowledge_chapters where org_id = ${tx.orgId} and file_id = ${at.fileId} and reading <> ${at.reading}::bigint`
  const rows = await tx.named('knowledge.chapters.keep')<{ from: number }>`
    insert into knowledge_chapters (org_id, file_id, reading, part_from, part_to, about, job_id, created_at)
    select ${tx.orgId}, ${at.fileId}, ${at.reading}::bigint, c."from", c."to", c.about, ${at.jobId}, ${at.now}
    from jsonb_to_recordset(${{ list: chapters }}::jsonb -> 'list') as c("from" int, "to" int, about text)
    on conflict do nothing returning part_from as "from"`
  return rows.length
}
