/**
 * TRC-8: the outline of a knowledge file, for the tool `read_knowledge_outline`, for what an answer read, and for the job that
 * describes the chapters of a long file.
 *
 * It is made from the headings and lengths of the file's search chunks (`outlineOf` of `@nexgile/spec-model`) each time it is asked
 * for: reading them takes milliseconds, also for a file of thousands of parts, and nothing has to be kept up to date. The texts
 * are read only where a piece without a heading is named by its first line and by the numbered headings in it.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { chaptersOf, firstLineOf, numberedHeadingsOf, outlineOf, type OutlineEntry } from '@nexgile/spec-model'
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

/** The numbered headings that stand in a piece, without the line that names it: the first of them, and how many more there are. */
export interface NumberedHeadings {
  shown: string[]
  more: number
}

/**
 * What a piece says of its own parts: a PDF whose "Section 72: Lockout" is no heading for its format is cut into pieces of three
 * sections, each named by the first, and whoever looks for the lockout would not find it. At most `max` lines for all entries;
 * each piece gets the same share. An empty list for a heading, which is no piece.
 */
export async function numberedHeadingsIn(tx: OrgTx, fileId: string, entries: readonly OutlineEntry[], titles: readonly string[], max: number): Promise<NumberedHeadings[]> {
  const pieces = entries.filter((e) => e.kind === 'piece')
  if (pieces.length === 0) return entries.map(() => ({ shown: [], more: 0 }))
  const ranges = `{${pieces.map((e) => `[${e.from},${e.to})`).join()}}`
  // the database looks through the text, of which most is prose; numberedHeadingsOf decides
  const rows = await tx.named('knowledge.outline.numbered')<{ ordinal: number; lines: string }>`
    select c.ordinal, string_agg(l.line, chr(10) order by l.at) as lines
    from knowledge_chunks c, string_to_table(c.text, chr(10)) with ordinality as l(line, at)
    where c.org_id = ${tx.orgId} and c.file_id = ${fileId} and c.ordinal <@ ${ranges}::int4multirange
      and length(l.line) between 3 and 200 and l.line ~ '^[[:space:]>#*_]*(§|第|[0-9]{1,3}[.]|[[:alpha:]]{3,12}[.]?[[:space:]]+([0-9]|[A-Z]))'
    group by c.ordinal`
  const linesOf = new Map(rows.map((r) => [r.ordinal, r.lines]))
  let before: readonly string[] = []
  const found = entries.map((e, i) => {
    if (e.kind !== 'piece') return []
    const lines: string[] = []
    for (let at = e.from; at < e.to; at++) if (linesOf.has(at)) lines.push(linesOf.get(at)!)
    const all = numberedHeadingsOf(unbreakTags(lines.join('\n')))
    // a piece repeats the end of the one before it, and a page its running title
    const own = all.filter((line) => !before.includes(line) && firstLineOf(line) !== titles[i])
    before = all
    return own
  })
  const share = Math.max(1, Math.floor(max / Math.max(1, found.filter((lines) => lines.length > 0).length)))
  return found.map((lines) => ({ shown: lines.slice(0, share).map((line) => redactSecretsInText(firstLineOf(line))), more: Math.max(0, lines.length - share) }))
}
