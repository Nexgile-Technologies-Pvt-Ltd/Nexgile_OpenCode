/**
 * TRC-8: the outline of a knowledge file, for the tool `read_knowledge_outline`, for what an answer read, and for the job that
 * describes the chapters of a long file.
 *
 * It is made from the headings and lengths of the file's search chunks (`outlineOf` of `@nexgile/spec-model`) each time it is asked
 * for: reading them takes milliseconds, also for a file of thousands of parts, and nothing has to be kept up to date. The texts
 * are read only where a piece without a heading is named by its first line.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { chaptersOf, firstLineOf, outlineOf, type OutlineEntry } from '@nexgile/spec-model'
import { CHUNK_OVERLAP_CHARS, ownPiece, unbreakTags } from '../chunker.ts'

/** A file whose text is longer has its chapters described by an agent job. */
export const DESCRIBED_FROM_CHARS = 100_000

export interface FileOutline {
  /** Which reading of the file the parts are of (sections.ts). */
  reading: string
  version: number
  /** Characters of the whole text, about. */
  chars: number
  /** The characters of each part. */
  parts: number[]
  entries: OutlineEntry[]
  chapters: OutlineEntry[]
}

const samePath = (a: readonly string[], b: readonly string[] | undefined) => b !== undefined && a.length === b.length && a.every((heading, i) => heading === b[i])

/** The outline of the last version of a live file that was read; null without any text. */
export async function fileOutline(tx: OrgTx, fileId: string): Promise<FileOutline | null> {
  const rows = await tx.named('knowledge.outline.parts')<{ id: string; version: number; headingPath: string[]; page: number | null; length: number }>`
    select c.id::text as id, c.version, c.heading_path as "headingPath", c.page, char_length(c.text) as length from knowledge_chunks c
    join knowledge_files f on f.id = c.file_id and f.org_id = c.org_id and f.status <> 'deleted'
    where c.org_id = ${tx.orgId} and c.file_id = ${fileId} order by c.ordinal`
  if (!rows[0]) return null
  const parts = rows.map((r, i) => ({
    headingPath: r.headingPath,
    page: r.page,
    // a part repeats the end of the one before it in its section
    chars: Math.max(1, samePath(r.headingPath, rows[i - 1]?.headingPath) ? r.length - CHUNK_OVERLAP_CHARS : r.length),
  }))
  const entries = outlineOf(parts)
  return { reading: rows[0].id, version: rows[0].version, chars: parts.reduce((sum, p) => sum + p.chars, 0), parts: parts.map((p) => p.chars), entries, chapters: chaptersOf(entries) }
}

/** What each entry is called: its heading, or the first line of a piece without one. Secrets are redacted. */
export async function titlesOf(tx: OrgTx, fileId: string, entries: readonly OutlineEntry[]): Promise<string[]> {
  const starts = entries.filter((e) => e.kind === 'piece').map((e) => e.from)
  const parts = new Map<number, { headingPath: string[]; text: string }>()
  if (starts.length > 0) {
    // the part before a piece says what the piece only repeats of it
    const wanted = [...new Set(starts.flatMap((from) => [from - 1, from]))]
    const rows = await tx.named('knowledge.outline.first_lines')<{ ordinal: number; headingPath: string[]; text: string }>`
      select ordinal, heading_path as "headingPath", text from knowledge_chunks
      where org_id = ${tx.orgId} and file_id = ${fileId} and ordinal = any(${`{${wanted.join()}}`}::int[])`
    for (const r of rows) parts.set(r.ordinal, { headingPath: r.headingPath, text: unbreakTags(r.text) })
  }
  const firstLine = (from: number) => {
    const [here, before] = [parts.get(from), parts.get(from - 1)]
    return here ? firstLineOf(ownPiece(before && samePath(here.headingPath, before.headingPath) ? before.text : null, here.text).text) : ''
  }
  return entries.map((e) => redactSecretsInText(e.kind === 'heading' ? e.title : firstLine(e.from)))
}
