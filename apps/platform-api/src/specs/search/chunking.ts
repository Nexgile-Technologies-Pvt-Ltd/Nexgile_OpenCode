/**
 * What SPC-14's search indexes, as chunks (pure; the indexer in `indexer.ts` reads the sources and writes the rows).
 *
 * - **A document** is cut into its top-level blocks with SPC-15's `splitSpecBlocks`, and the blocks are grouped under
 *   their nearest heading into chunks of at most `SEARCH_CHUNK_CHARS` characters. A block longer than that is cut at
 *   line ends (then at spaces). `headingPath` is the headings above the chunk joined with " > ", without the
 *   document's title (an H1 that opens the document). Front matter and fenced code are text like the rest; HTML
 *   comments are not indexed.
 * - **An API contract** is cut by its passages (`@nexgile/spec-model/contracts/passages`): the file, each route or channel
 *   and each component, in the words written there. One that cannot be read as a contract is cut as it is written.
 * - **A comment** is one chunk: its body with mentions written as `@Name`, then the quote of its thread.
 * - **A work item** is one chunk: key, title, purpose, acceptance lines, out of scope and label names.
 *
 * U+E000, U+E001 and U+001F are removed from every text: the query marks matches with the first two (`ts_headline`),
 * so a document cannot forge a mark. Then U+001F (`TAG_BREAK`) goes after each `<` of a chunk's text and inside its paths
 * and addresses (text-search/breaks.ts), so that `<DatePicker>`, `List<Order>` and `src/UserHandler.h` are found by their
 * words, and a snippet keeps them (`marks.ts` drops U+001F again). A chunk's text is therefore longer than the limits
 * below by one character for each break, and at most `SEARCH_TEXT_MAX_CHARS`. `hashChunk` covers the heading path, the anchor and the text, so the indexer compares chunks
 * by hash and rewrites only those that changed: a change to one paragraph rewrites its chunk (and at most the next
 * one of its section, when the paragraph grew past the limit).
 */
import { createHash } from 'node:crypto'
import { COMMENT_MENTION } from '@nexgile/platform-client'
import { splitSpecBlocks, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { ContractPassage } from '@nexgile/spec-model/contracts/passages'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { breakTags as withBreaks } from '../../text-search/breaks.ts'

/** At most this many characters in a document chunk. */
export const SEARCH_CHUNK_CHARS = 2000
/** At most this many characters in a comment or work item chunk (the column allows 65,536). */
export const SEARCH_RECORD_CHARS = 60_000
/** At most this many characters of headings above a chunk. */
export const SEARCH_HEADING_PATH_CHARS = 1000
/** At most this many characters of a chunk's stored text, `TAG_BREAK`s included (the column's limit). */
export const SEARCH_TEXT_MAX_CHARS = 65_536

export type ChunkAnchor = Record<string, string | number | boolean>

export interface SearchChunk {
  chunkIndex: number
  headingPath: string | null
  anchor: ChunkAnchor
  text: string
  textHash: string
}

const PRIVATE_MARKS = /[\uE000\uE001\u001F]/g
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g
const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/
const FRONT_MATTER_BLOCK = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/
const TASK_ID = /^[^\S\r\n\u2028\u2029]*[-*+] \[[ xX~-]\][ \t]+(?:\*\*)?(\d+(?:\.\d+)*)\b/m

/** Text as it is indexed: without the marks (U+E000, U+E001) and the tag break (U+001F). */
export function cleanSearchText(text: string): string {
  return text.replace(PRIVATE_MARKS, '')
}

/** A heading's words: no `#`, emphasis, code ticks or link targets. A name such as `TENANT_USAGE` stays whole. */
export function headingText(raw: string): string {
  return plainHeading(cleanSearchText(raw))
}

export function hashChunk(headingPath: string | null, anchor: ChunkAnchor, text: string): string {
  const keys = Object.keys(anchor).sort()
  const anchorText = JSON.stringify(keys.map((k) => [k, anchor[k]]))
  return createHash('sha256').update(`${headingPath ?? ''}\u0000${anchorText}\u0000${text}`).digest('hex')
}

/** The text with its breaks (text-search/breaks.ts), cut to the column's limit, never inside a surrogate pair. */
export function breakTags(text: string): string {
  const out = withBreaks(text)
  if (out.length <= SEARCH_TEXT_MAX_CHARS) return out
  let cut = SEARCH_TEXT_MAX_CHARS
  if (/[\uD800-\uDBFF]/.test(out[cut - 1]!)) cut -= 1
  return out.slice(0, cut)
}

function chunk(chunkIndex: number, headingPath: string | null, anchor: ChunkAnchor, raw: string): SearchChunk {
  const text = breakTags(raw)
  return { chunkIndex, headingPath, anchor, text, textHash: hashChunk(headingPath, anchor, text) }
}

/** `text` cut into pieces of at most `max` characters, at line ends, else at spaces, else anywhere. */
export function cutText(text: string, max: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let at = window.lastIndexOf('\n')
    if (at < max / 2) at = Math.max(window.lastIndexOf(' '), at)
    if (at < max / 4) at = max - 1
    // never cut a surrogate pair
    const code = rest.charCodeAt(at)
    if (code >= 0xd800 && code <= 0xdbff) at -= 1
    out.push(rest.slice(0, at + 1))
    rest = rest.slice(at + 1)
  }
  if (rest.length > 0) out.push(rest)
  return out
}

interface Section {
  path: string | null
  /** Each block of the section: its number in the document (from 0, as SPC-15's `splitSpecBlocks` and the editor count the top-level blocks) and its text. */
  blocks: Array<{ block: number; text: string }>
}

interface ReadBlock {
  /** Its number in the document. */
  block: number
  /** The text that is searched. */
  text: string
  /** `title`: the one H1 that nothing but front matter stands before. */
  heading: { level: number; text: string; title: boolean } | null
}

/** The top-level blocks of the document, each heading read. */
function readBlocks(markdown: string, kind: SpecDocumentKind): ReadBlock[] {
  // the blocks joined are the document, so a block is front matter when it starts inside it
  const frontMatter = FRONT_MATTER_BLOCK.exec(markdown)
  const frontMatterEnd = frontMatter ? frontMatter[0].length : 0
  // nothing but front matter so far: an H1 here is the document's title
  let atStart = true
  let offset = 0
  return splitSpecBlocks(markdown, kind).map((raw, block) => {
    // the block of the front matter has the empty lines after it too
    const isFrontMatter = offset < frontMatterEnd
    offset += raw.length
    const text = cleanSearchText(raw).replace(HTML_COMMENT, '')
    const heading = isFrontMatter ? null : ATX_HEADING.exec(raw.split(/\r?\n/, 1)[0] ?? '')
    const level = heading ? heading[1]!.length : 0
    const title = level === 1 && atStart
    if (!isFrontMatter && text.trim() !== '') atStart = false
    return { block, text, heading: heading ? { level, text: headingText(heading[2] ?? ''), title } : null }
  })
}

/** DOC-7: the headings of a document in their order, without its title, each with the block its page opens at (`?block=`). */
export function documentHeadings(markdown: string, kind: SpecDocumentKind): Array<{ level: number; text: string; block: number }> {
  return readBlocks(markdown, kind).flatMap(({ block, heading }) => (heading && !heading.title && heading.text !== '' ? [{ level: heading.level, text: heading.text, block }] : []))
}

/** The document's sections: the blocks under each heading (a heading starts its own section). */
function sectionsOf(markdown: string, kind: SpecDocumentKind): Section[] {
  const sections: Section[] = []
  const stack: Array<{ level: number; text: string }> = []
  let current: Section = { path: null, blocks: [] }
  for (const { block, text, heading } of readBlocks(markdown, kind)) {
    if (heading) {
      if (current.blocks.length > 0) sections.push(current)
      while (stack.length > 0 && stack[stack.length - 1]!.level >= heading.level) stack.pop()
      // the document's title is not part of the path
      if (!heading.title) stack.push({ level: heading.level, text: heading.text })
      const path = stack.map((h) => h.text).filter(Boolean).join(' > ').slice(0, SEARCH_HEADING_PATH_CHARS) || null
      current = { path, blocks: [] }
    }
    if (text.trim() !== '') current.blocks.push({ block, text })
  }
  if (current.blocks.length > 0) sections.push(current)
  return sections
}

/** A document's chunks, in document order. */
export function documentChunks(markdown: string, kind: SpecDocumentKind): SearchChunk[] {
  const out: SearchChunk[] = []
  for (const section of sectionsOf(markdown, kind)) {
    let text = ''
    let start: { block: number; part?: number } | null = null
    const flush = () => {
      if (start === null || text.trim() === '') return
      const anchor: ChunkAnchor = { block: start.block, ...(start.part !== undefined ? { part: start.part } : {}) }
      const task = TASK_ID.exec(text)
      if (task) anchor.taskId = task[1]!
      out.push(chunk(out.length, section.path, anchor, text))
      text = ''
      start = null
    }
    for (const b of section.blocks) {
      if (b.text.length > SEARCH_CHUNK_CHARS) {
        flush()
        cutText(b.text, SEARCH_CHUNK_CHARS).forEach((piece, part) => {
          start = { block: b.block, part }
          text = piece
          flush()
        })
        continue
      }
      if (text.length + b.text.length > SEARCH_CHUNK_CHARS) flush()
      if (start === null) start = { block: b.block }
      text += b.text
    }
    flush()
  }
  return out
}

/** Longer names are found, but nothing opens at them: a chunk's anchor and a result's address have a limit. */
const CONTRACT_PLACE_CHARS = 300

/** An API contract's chunks; `passages` is null for a text that cannot be read as one. */
export function contractChunks(name: string, text: string, passages: readonly ContractPassage[] | null): SearchChunk[] {
  const out: SearchChunk[] = []
  const whole: ContractPassage = { heading: '', text: `${name}\n${text}` }
  for (const { heading, route, component, text: words } of passages ?? [whole]) {
    const path = cleanSearchText(heading).replace(/\s+/g, ' ').trim().slice(0, SEARCH_HEADING_PATH_CHARS) || null
    const place: ChunkAnchor = {
      ...(route !== undefined && route.length <= CONTRACT_PLACE_CHARS ? { route } : {}),
      ...(component !== undefined && component.length <= CONTRACT_PLACE_CHARS ? { component } : {}),
    }
    for (const [part, piece] of cutText(cleanSearchText(words), SEARCH_CHUNK_CHARS).entries()) if (piece.trim() !== '') out.push(chunk(out.length, path, part > 0 ? { ...place, part } : place, piece))
  }
  return out
}

/** A comment body as it is searched: mentions as `@Name`. */
export function commentSearchText(body: string): string {
  return body.replace(new RegExp(COMMENT_MENTION.source, 'g'), (_m, name: string) => `@${name}`)
}

/** A comment's one chunk, or none for a deleted (empty) comment. */
export function commentChunk(input: { body: string; quote: string | null; threadId: string; resolved: boolean }): SearchChunk | null {
  const body = cleanSearchText(commentSearchText(input.body)).trim()
  if (!body) return null
  const quote = input.quote ? cleanSearchText(input.quote).trim() : ''
  const text = (quote ? `${body}\n\n> ${quote.replace(/\n/g, '\n> ')}` : body).slice(0, SEARCH_RECORD_CHARS)
  return chunk(0, null, { threadId: input.threadId, resolved: input.resolved }, text)
}

export interface WorkItemSource {
  key: string
  title: string
  purpose: string
  acceptance: readonly string[]
  outOfScope: string
  labels: readonly string[]
}

/** A test case (TST-1): one chunk of its key and title; nothing else of it is searched. */
export function testCaseChunk(c: { key: string; title: string }): SearchChunk {
  const text = cleanSearchText(`${c.key} ${c.title}`.trim()).slice(0, SEARCH_RECORD_CHARS)
  return chunk(0, null, { key: c.key }, text)
}

/** An open point (REG-1): its key, title, note, what an assumption says (REG-4), who relies on what looks wrong (IMP-7) and the decision; never what a side says, which not everyone may read. */
export function openPointChunk(p: { key: string; title: string; note: string | null; decision: string | null; reason: string | null; assumed?: string | null; howToCheck?: string | null; ifWrong?: string | null; reliedOnBy?: string | null }): SearchChunk {
  const text = cleanSearchText([`${p.key} ${p.title}`, p.assumed, p.note, p.reliedOnBy, p.decision, p.reason, p.howToCheck, p.ifWrong].map((t) => t?.trim()).filter(Boolean).join('\n\n')).slice(0, SEARCH_RECORD_CHARS)
  return chunk(0, null, { key: p.key }, text)
}

/** A message of Feedback (EAS-5): one chunk of its key, its title and its text. Who sent it is no part of it. */
export function feedbackChunk(m: { key: string; title: string; body: string }): SearchChunk {
  const text = cleanSearchText([`${m.key} ${m.title}`, m.body].map((t) => t.trim()).filter(Boolean).join('\n\n')).slice(0, SEARCH_RECORD_CHARS)
  return chunk(0, null, { key: m.key }, text)
}

/** A work item's one chunk. */
export function workItemChunk(item: WorkItemSource): SearchChunk {
  const parts = [`${item.key} ${item.title}`, item.purpose, item.acceptance.map((line) => `- ${line}`).join('\n'), item.outOfScope, item.labels.join(', ')]
  const text = cleanSearchText(parts.map((p) => p.trim()).filter(Boolean).join('\n\n')).slice(0, SEARCH_RECORD_CHARS)
  return chunk(0, null, { key: item.key }, text)
}
