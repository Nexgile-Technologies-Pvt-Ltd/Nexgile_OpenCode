/**
 * The text of a knowledge file for `read_knowledge_file` (SAG-02 step 7): its chunks of the last converted version put
 * back together as Markdown, each section under its headings (`#` per level of the path), and the overlap the chunker
 * repeats between two pieces of one section left out. It is the text as indexed, not the original file; secrets the
 * ingest check missed are redacted again on the way out. DRD-1: with it, what was found while the file was read.
 * SRC-1: and where its original is.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileStatus, KnowledgeStateMark, KnowledgeTrustLevel } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { QuotePassage } from '@nexgile/spec-model'
import type { DemandSourcePiece } from '@nexgile/spec-model/demands'
import { CHUNK_OVERLAP_CHARS, joinPieces, unbreakTags } from './chunker.ts'
import type { FileSection } from './outline/sections.ts'
import { originsOf, type KnowledgeOrigin } from './origins.ts'
import { stateMarksOf } from './states/read.ts'
import { trustOf } from './trust/read.ts'
import { readingNoteTexts } from './reading-report.ts'
import { readingReportsOf } from './report-store.ts'

export interface KnowledgeFileText {
  fileId: string
  name: string
  status: KnowledgeFileStatus
  /** The version the text is of: the last one converted (the current one when none was). */
  version: number
  markdown: string
  /** TRC-8: which reading of the file that is (outline/sections.ts); null without any text. */
  reading: string | null
  /** TRC-8: its parts in order, each with where it ends in `markdown`. */
  parts: PartEnd[]
  /** DRD-1: the reading report of that version in plain words; empty when there is nothing to say. */
  readingNotes: string[]
  /** SRC-1: where its original is; null for a file without a source. */
  origin: KnowledgeOrigin | null
  /** REG-3: whether it is a draft, valid or replaced; null while nothing says so. */
  state: KnowledgeStateMark | null
  /** SRC-16: its level; null while the kill switch is off. */
  trust: KnowledgeTrustLevel | null
}

/** TRC-8: a part of a file (`knowledge_chunks.ordinal`) and the character of the text after its last. */
export interface PartEnd {
  part: number
  end: number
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

/**
 * The sections of the chunks, in the file's order: the headings a reader meets before each (the ones that are new after
 * the section before it, with their depth), and its text with what its pieces repeat left out.
 */
function chunkSections(chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'>>, overlap: number, shortTwice = false): Array<{ path: readonly string[]; headings: Array<{ depth: number; text: string }>; text: string; pieces: number }> {
  const out: ReturnType<typeof chunkSections> = []
  let path: readonly string[] = []
  for (let i = 0; i < chunks.length; ) {
    const here = chunks[i]!.headingPath
    const pieces: string[] = []
    for (; i < chunks.length && chunks[i]!.headingPath.length === here.length && here.every((h, k) => h === chunks[i]!.headingPath[k]); i++) pieces.push(chunks[i]!.text)
    let common = 0
    while (common < path.length && common < here.length && path[common] === here[common]) common++
    out.push({ path: here, headings: here.slice(common).map((text, k) => ({ depth: common + k + 1, text })), text: joinPieces(pieces, overlap, shortTwice), pieces: pieces.length })
    path = here
  }
  return out
}

/** Chunks back to Markdown: headings where the path changes, what the pieces of one section repeat left out. */
export function chunksToMarkdown(chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'>>, overlap = CHUNK_OVERLAP_CHARS): string {
  return chunkSections(chunks, overlap)
    .flatMap((s) => [...s.headings.map((h) => `${'#'.repeat(Math.min(h.depth, 6))} ${h.text}`), s.text])
    .join('\n\n')
}

/**
 * TRC-8: `chunksToMarkdown` with where each part ends. Secrets are redacted, which moves what comes after one: an end behind
 * the first that was changed is then close, not exact.
 */
export function chunksToText(chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'> & { ordinal: number }>, overlap = CHUNK_OVERLAP_CHARS): { markdown: string; parts: PartEnd[] } {
  const text = chunksToMarkdown(chunks, overlap)
  const markdown = redactSecretsInText(text)
  const scale = text.length === 0 ? 1 : markdown.length / text.length
  const parts: PartEnd[] = []
  let at = 0
  let next = 0
  for (const section of chunkSections(chunks, overlap)) {
    for (const h of section.headings) at += Math.min(h.depth, 6) + 1 + h.text.length + 2
    const pieces = chunks.slice(next, next + section.pieces)
    let joined = 0
    pieces.forEach((piece, i) => {
      joined = i === 0 ? piece.text.length : joined + joinPieces([pieces[i - 1]!.text, piece.text], overlap).length - pieces[i - 1]!.text.length
      parts.push({ part: piece.ordinal, end: Math.round((at + joined) * scale) })
    })
    at += section.text.length + 2
    next += section.pieces
  }
  return { markdown, parts }
}

/** TRC-1: what a quote is looked for in: the sections of a text with the headings above each, the headings themselves too. */
export function chunksToPassages(chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'>>, overlap = CHUNK_OVERLAP_CHARS): QuotePassage[] {
  return chunkSections(chunks, overlap).flatMap((s) => [...s.headings.map((h) => ({ headingPath: s.path.slice(0, h.depth), text: h.text })), { headingPath: s.path, text: s.text }])
}

export interface KnowledgeFilePassages {
  /** The version the passages are of: the last one converted. */
  version: number
  passages: QuotePassage[]
}

/** The passages of a live file's last converted version (secrets redacted, as `knowledgeFileText`); null without any text. */
export async function knowledgeFilePassages(tx: OrgTx, fileId: string): Promise<KnowledgeFilePassages | null> {
  const chunks = await tx.named('knowledge.text.passages')<ChunkRow>`
    select c.version, c.heading_path as "headingPath", c.text from knowledge_chunks c
    join knowledge_files f on f.id = c.file_id and f.org_id = c.org_id and f.status <> 'deleted'
    where c.file_id = ${fileId} and c.org_id = ${tx.orgId} order by c.ordinal`
  if (!chunks[0]) return null
  const text = chunks.map((c) => ({ ...c, text: unbreakTags(c.text) }))
  return { version: chunks[0].version, passages: chunksToPassages(text).map((p) => ({ headingPath: p.headingPath, text: redactSecretsInText(p.text) })) }
}

/** SCP-1: the sections of a text, each with the headings that are new before it (secrets redacted); `shortTwice` as `ownPiece` has it. */
export const piecesOf = (chunks: ReadonlyArray<Pick<ChunkRow, 'headingPath' | 'text'>>, shortTwice = false): DemandSourcePiece[] =>
  chunkSections(chunks, CHUNK_OVERLAP_CHARS, shortTwice).map((s) => ({ headingPath: s.path, headings: s.headings, text: redactSecretsInText(s.text) }))

export interface KnowledgeFileSections {
  /** The version the sections are of: the last one converted. */
  version: number
  sections: DemandSourcePiece[]
}

/** SCP-1: the sections of a live file's last converted version ({@link piecesOf}); null without any text. */
export async function knowledgeFileSections(tx: OrgTx, fileId: string, shortTwice = false): Promise<KnowledgeFileSections | null> {
  const chunks = await tx.named('knowledge.text.sections')<ChunkRow>`
    select c.version, c.heading_path as "headingPath", c.text from knowledge_chunks c
    join knowledge_files f on f.id = c.file_id and f.org_id = c.org_id and f.status <> 'deleted'
    where c.file_id = ${fileId} and c.org_id = ${tx.orgId} order by c.ordinal`
  if (!chunks[0]) return null
  return { version: chunks[0].version, sections: piecesOf(chunks.map((c) => ({ ...c, text: unbreakTags(c.text) })), shortTwice) }
}

/**
 * The file's text (of `section` only, when given: what is under a heading, or a run of parts, which is empty when the file
 * was read anew since), or null when the organisation has no such live file.
 */
export async function knowledgeFileText(tx: OrgTx, fileId: string, section?: string | FileSection): Promise<KnowledgeFileText | null> {
  const files = await tx.named('knowledge.text.file')<{ name: string; status: KnowledgeFileStatus | 'deleted'; currentVersion: number }>`
    select name, status, current_version as "currentVersion" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted'`
  const file = files[0]
  if (!file) return null
  const chunks = await tx.named('knowledge.text.chunks')<ChunkRow & { id: string; ordinal: number }>`
    select id::text as id, version, ordinal, heading_path as "headingPath", text from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId} order by ordinal`
  const isWanted = (c: (typeof chunks)[number]) => (typeof section === 'object' ? chunks[0]!.id === section.reading && c.ordinal >= section.from && c.ordinal < section.to : !section || underSection(c.headingPath, section))
  const picked = chunks.filter(isWanted).map((c) => ({ ...c, text: unbreakTags(c.text) }))
  const version = chunks[0]?.version ?? file.currentVersion
  const report = (await readingReportsOf(tx, [{ fileId, version }])).get(fileId) ?? []
  return {
    fileId,
    name: file.name,
    status: file.status as KnowledgeFileStatus,
    version,
    reading: chunks[0]?.id ?? null,
    ...chunksToText(picked),
    readingNotes: readingNoteTexts(report),
    origin: (await originsOf(tx, [fileId])).get(fileId) ?? null,
    state: (await stateMarksOf(tx, [fileId])).get(fileId) ?? null,
    trust: (await trustOf(tx, [fileId])).get(fileId) ?? null,
  }
}
