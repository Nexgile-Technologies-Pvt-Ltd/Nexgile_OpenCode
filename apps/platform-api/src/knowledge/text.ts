/**
 * The text of a knowledge file for `read_knowledge_file` (SAG-02 step 7): its chunks of the last converted version put
 * back together as Markdown, each section under its headings (`#` per level of the path), and the overlap the chunker
 * repeats between two pieces of one section left out. It is the text as indexed, not the original file; secrets the
 * ingest check missed are redacted again on the way out. DRD-1: with it, what was found while the file was read.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileStatus } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { CHUNK_OVERLAP_CHARS, joinPieces, unbreakTags } from './chunker.ts'
import { readingNoteTexts } from './reading-report.ts'
import { readingReportsOf } from './report-store.ts'

export interface KnowledgeFileText {
  fileId: string
  name: string
  status: KnowledgeFileStatus
  /** The version the text is of: the last one converted (the current one when none was). */
  version: number
  markdown: string
  /** DRD-1: the reading report of that version in plain words; empty when there is nothing to say. */
  readingNotes: string[]
}

interface ChunkRow {
  version: number
  headingPath: string[]
  text: string
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether a chunk with `path` is under the heading `section` (one of its headings, or the start of its path). */
export function underSection(path: readonly string[], section: string): boolean {
  const want = norm(section)
  if (!want) return true
  return path.some((h) => norm(h) === want) || norm(path.join(' > ')).startsWith(want)
}

/** Chunks back to Markdown: headings where the path changes, what the pieces of one section repeat left out. */
export function chunksToMarkdown(chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'>>, overlap = CHUNK_OVERLAP_CHARS): string {
  const parts: string[] = []
  let path: readonly string[] = []
  for (let i = 0; i < chunks.length; ) {
    const here = chunks[i]!.headingPath
    const pieces: string[] = []
    for (; i < chunks.length && chunks[i]!.headingPath.length === here.length && here.every((h, k) => h === chunks[i]!.headingPath[k]); i++) pieces.push(chunks[i]!.text)
    let common = 0
    while (common < path.length && common < here.length && path[common] === here[common]) common++
    for (let k = common; k < here.length; k++) parts.push(`${'#'.repeat(Math.min(k + 1, 6))} ${here[k]}`)
    parts.push(joinPieces(pieces, overlap))
    path = here
  }
  return parts.join('\n\n')
}

/** The file's text (of `section` only, when given), or null when the organisation has no such live file. */
export async function knowledgeFileText(tx: OrgTx, fileId: string, section?: string): Promise<KnowledgeFileText | null> {
  const files = await tx.named('knowledge.text.file')<{ name: string; status: KnowledgeFileStatus | 'deleted'; currentVersion: number }>`
    select name, status, current_version as "currentVersion" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted'`
  const file = files[0]
  if (!file) return null
  const chunks = await tx.named('knowledge.text.chunks')<ChunkRow>`
    select version, heading_path as "headingPath", text from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId} order by ordinal`
  const picked = (section ? chunks.filter((c) => underSection(c.headingPath, section)) : chunks).map((c) => ({ ...c, text: unbreakTags(c.text) }))
  const version = chunks[0]?.version ?? file.currentVersion
  const report = (await readingReportsOf(tx, [{ fileId, version }])).get(fileId) ?? []
  return {
    fileId,
    name: file.name,
    status: file.status as KnowledgeFileStatus,
    version,
    markdown: redactSecretsInText(chunksToMarkdown(picked)),
    readingNotes: readingNoteTexts(report),
  }
}
