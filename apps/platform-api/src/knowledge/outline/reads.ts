/**
 * TRC-8: which chapters of a file the agent read for an answer or a job, and which not.
 *
 * `read_knowledge_file` notes the parts it hands out while the answer streams or the job runs (`knowledge_reads`): what an agent
 * says of itself is not asked for. At the end `readsOf` compares them with the chapters of each file. An answer keeps the result
 * (`spec_agent_chat_messages.knowledge_read`), a job writes it below its suggestions (`readNote`), and the parts are forgotten.
 *
 * A file that was read whole, and one with a single chapter, is not listed: there is nothing to say of it.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_READ_FILES_MAX, KNOWLEDGE_READ_NAMED_MAX, type KnowledgeRead } from '@nexgile/platform-client'
import { chaptersRead, mergeRanges } from '@nexgile/spec-model'
import { fileOutline, titlesOf } from './outline.ts'

/** Who read: the streaming answer of a chat, or a job. */
export type KnowledgeReader = { messageId: string } | { jobId: string }

const idOf = (reader: KnowledgeReader) => ('messageId' in reader ? reader.messageId : reader.jobId)

/** Notes that the parts of a file were handed to the agent. Nothing for an answer that ended meanwhile. */
export async function noteRead(tx: OrgTx, reader: KnowledgeReader, fileId: string, reading: string, ordinals: readonly number[]): Promise<void> {
  const parts = `{${mergeRanges(ordinals.map((at) => ({ from: at, to: at + 1 }))).map((r) => `[${r.from},${r.to})`).join()}}`
  const [messageId, jobId] = 'messageId' in reader ? [reader.messageId, null] : [null, reader.jobId]
  await tx.named('knowledge.reads.note')`
    insert into knowledge_reads (org_id, reader_id, message_id, job_id, file_id, reading, parts)
    select ${tx.orgId}, ${idOf(reader)}, ${messageId}::uuid, ${jobId}::uuid, ${fileId}, ${reading}::bigint, ${parts}::int4multirange
    where exists (select 1 from spec_agent_chat_messages m where m.id = ${messageId}::uuid and m.org_id = ${tx.orgId} and m.status = 'streaming')
       or exists (select 1 from agent_jobs j where j.id = ${jobId}::uuid and j.org_id = ${tx.orgId} and j.status in ('dispatched', 'running'))
    on conflict (reader_id, file_id, reading) do update set parts = knowledge_reads.parts + excluded.parts, read_at = now()`
}

/** What was read of each file of which something was not, in the order the files were read. */
export async function readsOf(tx: OrgTx, reader: KnowledgeReader): Promise<KnowledgeRead[]> {
  const rows = await tx.named('knowledge.reads.of')<{ fileId: string; name: string; reading: string; ranges: Array<{ from: number; to: number }> }>`
    select r.file_id as "fileId", f.name, r.reading::text as reading,
      (select jsonb_agg(jsonb_build_object('from', lower(p), 'to', upper(p)) order by lower(p)) from unnest(r.parts) as p) as ranges
    from knowledge_reads r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.status <> 'deleted'
    where r.org_id = ${tx.orgId} and r.reader_id = ${idOf(reader)} order by r.read_at, r.file_id limit ${KNOWLEDGE_READ_FILES_MAX * 3}`
  const out: KnowledgeRead[] = []
  for (const row of rows) {
    const outline = await fileOutline(tx, row.fileId)
    // a file that was read anew meanwhile has other parts
    if (!outline || outline.reading !== row.reading || outline.chapters.length < 2) continue
    const { read, partly, unread } = chaptersRead(outline.chapters, row.ranges)
    if (partly.length + unread.length === 0) continue
    out.push({
      fileId: row.fileId,
      name: row.name,
      version: outline.version,
      chapters: outline.chapters.length,
      read: read.length,
      partly: partly.length,
      unread: (await titlesOf(tx, row.fileId, unread.slice(0, KNOWLEDGE_READ_NAMED_MAX))).map((title) => title.slice(0, 200)),
      unreadMore: Math.max(0, unread.length - KNOWLEDGE_READ_NAMED_MAX),
    })
    if (out.length === KNOWLEDGE_READ_FILES_MAX) break
  }
  return out
}

/** The answer or the job ended: its parts are not needed any more. */
export async function forgetReader(tx: OrgTx, reader: KnowledgeReader): Promise<void> {
  await tx.readFilesAs('platform', () => tx.named('knowledge.reads.forget_reader')`delete from knowledge_reads where org_id = ${tx.orgId} and reader_id = ${idOf(reader)}`)
}

/**
 * The file is refused or deleted, or values in it were hidden: what agents wrote of its chapters goes, and the names of its
 * chapters go from the answers that read it.
 */
export async function forgetOutline(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', async () => {
    await tx.named('knowledge.outline.forget_chapters')`delete from knowledge_chapters where org_id = ${tx.orgId} and file_id = ${fileId}`
  })
  await tx.named('knowledge.outline.forget_named')`
    update spec_agent_chat_messages set knowledge_read = nullif((
      select coalesce(jsonb_agg(r), '[]'::jsonb) from jsonb_array_elements(knowledge_read) r where r ->> 'fileId' <> ${fileId}), '[]'::jsonb)
    where org_id = ${tx.orgId} and knowledge_read @> ${[{ fileId }] as unknown as Record<string, unknown>}::jsonb`
  // after the answers: one that ends holds its own row, and then what it read goes
  await tx.readFilesAs('platform', () => tx.named('knowledge.outline.forget_reads')`delete from knowledge_reads where org_id = ${tx.orgId} and file_id = ${fileId}`)
}

const quoted = (titles: readonly string[]) => titles.map((title) => `"${title}"`).join(', ')

/** The line below a job's suggestions: "Read 6 of 31 chapters of Manual.pdf (2 more in part). Not read: …". */
export function readNote(reads: readonly KnowledgeRead[]): string | null {
  if (reads.length === 0) return null
  return reads
    .map(({ name, chapters, read, partly, unread, unreadMore }) => {
      const left = [quoted(unread.filter((title) => title !== '')), ...(unreadMore > 0 ? [`${unreadMore} more`] : [])].filter((part) => part !== '').join(' and ')
      return `Read ${read} of ${chapters} chapters of ${name}${partly > 0 ? ` (${partly} more in part)` : ''}.${left ? ` Not read: ${left}.` : ''}`
    })
    .join('\n')
}
