/**
 * From an agent's answer to SPC-04 suggestions (SAG-01 step 6). Pure: no database, no clock.
 *
 * - The base (the document's Markdown at the revision the prompt used) and the answer are split into SPC-15's
 *   top-level blocks (`splitSpecBlocks`) and aligned with a longest-common-subsequence diff on each block's text (line
 *   endings as LF, without the blank lines after it). Each run of changed blocks is a hunk: base blocks replaced or
 *   deleted, answer blocks inserted.
 * - A run of inserted blocks is split before each heading of its top level, so an agent that adds three requirements
 *   proposes three suggestions a person can take one by one. When the run starts with a heading of level 2 to 6, that
 *   level is its top and the heading keeps its subheadings (a new "### Requirement 2" with its "#### Acceptance
 *   Criteria" is one suggestion); otherwise (a paragraph, or the document's level-1 title) the top is the smallest
 *   heading level after the first block.
 * - In a requirements document each new requirement is apart in any case (`requirementsApart`): the first draft adds
 *   "## Requirements" with four of them below it, and that is a heading and four suggestions, not all or nothing.
 * - A run that replaces blocks and goes on with new sections (a template's empty criteria filled in, and six more
 *   requirements after them) is the replacement alone, and then an insertion that is split as above.
 * - With a selection (Ask agent), only hunks that touch the selected blocks become suggestions; the others are
 *   counted as skipped.
 * - Each suggestion is placed in the live document when it is written (`placeHunk`): its base blocks must still be
 *   there, unchanged and next to each other (else a person changed them while the agent worked: skipped). An insertion
 *   goes after the base block before it, after this job's own pending blocks there, so a split run keeps its order.
 */
import type { SuggestedSources } from '../requirement-sources.ts'
import { requirementIdOfHeading } from '@nexgile/spec-editor/requirement-place'
import { blockSuggestionOf, kindHasLanguageOnly, serializeSpecDoc, splitSpecBlocks, yjsAdapter, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { countedCriteria } from '@nexgile/spec-model/requirement-form'
import { plainTaskMetaLines } from '@nexgile/spec-model/tasks-md'
import { keepLanguageFrontMatter } from '@nexgile/spec-model/writing-language'

/** A ProseMirror document as SPC-15's adapter reads it. */
export type LiveDoc = ReturnType<CollabDocAdapter['read']>

/** Base blocks `[baseFrom, baseTo)` replaced or deleted (none for an insertion) by answer blocks `[replyFrom, replyTo)` (none for a deletion). */
export interface BlockHunk {
  baseFrom: number
  baseTo: number
  replyFrom: number
  replyTo: number
}

/** One suggestion to make: its hunk and the Markdown of the blocks it inserts (empty for a deletion). */
export interface PlannedSuggestion {
  hunk: BlockHunk
  markdown: string
  /** GRN-6.1: the suggestion's note (the citations of the person's sources in its text). */
  note?: string
  /** TRC-1: what its text rests on, as the agent named it, checked (document-kinds.ts). */
  sources?: SuggestedSources
}

export interface SuggestionPlan {
  /** In document order. */
  suggestions: PlannedSuggestion[]
  /** Suggestions left out: outside the selection, or a selection that is no longer in the base. */
  skipped: number
  /** The base's block keys, for `placeHunk`. */
  baseKeys: string[]
}

/** The selected passage of an Ask agent job, as SPC-04 anchors a quote. */
export interface SelectionQuote {
  exact: string
  prefix?: string
  suffix?: string
}

/** Beyond this many cells the diff keeps only the common start and end (one hunk for the middle). */
export const LCS_MAX_CELLS = 4_000_000

/** A block's text for comparing: line endings as LF, without the blank lines and spaces after it. */
export function blockKey(block: string): string {
  return block.replace(/\r\n?/g, '\n').replace(/(?<!\s)\s+$/, '')
}

/** Pairs `[i, j]` of equal elements of `a` and `b` in a longest common subsequence (increasing in both). */
export function alignKeys(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const out: Array<[number, number]> = []
  for (let k = 0; k < pre; k++) out.push([k, k])
  const n = a.length - pre - suf
  const m = b.length - pre - suf
  if (n > 0 && m > 0 && n * m <= LCS_MAX_CELLS) {
    // lengths[i * (m + 1) + j]: the LCS of a[pre + i ..] and b[pre + j ..]
    const w = m + 1
    const lengths = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lengths[i * w + j] = a[pre + i] === b[pre + j] ? lengths[(i + 1) * w + j + 1]! + 1 : Math.max(lengths[(i + 1) * w + j]!, lengths[i * w + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[pre + i] === b[pre + j]) {
        out.push([pre + i, pre + j])
        i++
        j++
      } else if (lengths[(i + 1) * w + j]! >= lengths[i * w + j + 1]!) i++
      else j++
    }
  }
  for (let k = suf; k > 0; k--) out.push([a.length - k, b.length - k])
  return out
}

/** The hunks between `base` and `reply` (block texts), in order. */
export function diffBlocks(base: readonly string[], reply: readonly string[]): BlockHunk[] {
  const pairs = alignKeys(base.map(blockKey), reply.map(blockKey))
  const hunks: BlockHunk[] = []
  let i = 0
  let j = 0
  for (const [pi, pj] of [...pairs, [base.length, reply.length] as [number, number]]) {
    if (pi > i || pj > j) hunks.push({ baseFrom: i, baseTo: pi, replyFrom: j, replyTo: pj })
    i = pi + 1
    j = pj + 1
  }
  return hunks
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/

/** The ATX heading level of a block, or 0. */
export function headingLevel(block: string): number {
  return HEADING.exec(blockKey(block))?.[1]?.length ?? 0
}

/**
 * The replacement of a run apart from the new sections after it: as many sections as the replaced blocks have headings
 * belong to the replacement, at the level of these headings. Where they have none, it ends before the first heading, or
 * before the second one when it starts with a heading.
 */
export function splitReplacement(hunk: BlockHunk, base: readonly string[], reply: readonly string[]): BlockHunk[] {
  if (hunk.baseTo === hunk.baseFrom || hunk.replyTo - hunk.replyFrom < 2) return [hunk]
  const levels = base.slice(hunk.baseFrom, hunk.baseTo).map(headingLevel).filter((level) => level > 0)
  const first = headingLevel(reply[hunk.replyFrom]!)
  const top = levels.length > 0 ? Math.min(...levels) : first || 6
  let left = levels.length > 0 ? levels.filter((level) => level === top).length : first > 0 ? 1 : 0
  for (let k = hunk.replyFrom; k < hunk.replyTo; k++) {
    const level = headingLevel(reply[k]!)
    if (level === 0 || level > top) continue
    if (left-- > 0) continue
    return [{ ...hunk, replyTo: k }, { baseFrom: hunk.baseTo, baseTo: hunk.baseTo, replyFrom: k, replyTo: hunk.replyTo }]
  }
  return [hunk]
}

/**
 * A run of inserted blocks split before each heading of its top level (its first block's level when that is a heading
 * of level 2 to 6, else the smallest heading level after it); a replacement or deletion stays whole.
 */
export function splitInsertion(hunk: BlockHunk, reply: readonly string[]): BlockHunk[] {
  if (hunk.baseTo > hunk.baseFrom || hunk.replyTo - hunk.replyFrom < 2) return [hunk]
  const first = headingLevel(reply[hunk.replyFrom]!)
  let top = first >= 2 ? first : 0
  for (let k = hunk.replyFrom + 1; first < 2 && k < hunk.replyTo; k++) {
    const level = headingLevel(reply[k]!)
    if (level > 0 && (top === 0 || level < top)) top = level
  }
  if (top === 0) return [hunk]
  const out: BlockHunk[] = []
  let start = hunk.replyFrom
  for (let k = hunk.replyFrom + 1; k < hunk.replyTo; k++) {
    const level = headingLevel(reply[k]!)
    if (level === 0 || level > top) continue
    out.push({ ...hunk, replyFrom: start, replyTo: k })
    start = k
  }
  out.push({ ...hunk, replyFrom: start, replyTo: hunk.replyTo })
  return out
}

/** Whether a block is the heading of a requirement (`### Requirement 2: Sign in`, `### REQ-CHK-002`), in any language. */
const isRequirement = (block: string): boolean => {
  const level = headingLevel(block)
  return level >= 2 && level <= 4 && requirementIdOfHeading(blockKey(block).replace(/^ {0,3}#+[ \t]*/, '').replace(/(?<![ \t])[ \t]+#+$/, '')) !== null
}

/**
 * Inserted blocks with several requirements, cut before each of them. What stands before the first one, such as the heading
 * "Requirements", is apart too: whoever turns the first requirement down keeps the heading of the others.
 */
export function requirementsApart(hunk: BlockHunk, reply: readonly string[]): BlockHunk[] {
  if (hunk.baseTo > hunk.baseFrom) return [hunk]
  const found: number[] = []
  for (let k = hunk.replyFrom; k < hunk.replyTo; k++) if (isRequirement(reply[k]!)) found.push(k)
  // a numbered heading inside a requirement is a part of it
  const level = Math.min(...found.map((k) => headingLevel(reply[k]!)))
  const starts = found.filter((k) => headingLevel(reply[k]!) === level)
  if (starts.length < 2) return [hunk]
  const cuts = [...new Set([hunk.replyFrom, ...starts])]
  return cuts.map((from, i) => ({ ...hunk, replyFrom: from, replyTo: cuts[i + 1] ?? hunk.replyTo }))
}

/** A section of a new requirements document as the suggestions it becomes: each of several requirements is one. */
export function sectionApart(section: string): string[] {
  const blocks = textBlocks(section, 'requirements')
  const parts = requirementsApart({ baseFrom: 0, baseTo: 0, replyFrom: 0, replyTo: blocks.length }, blocks)
  return parts.length < 2 ? [section] : parts.map((part) => blocks.slice(part.replyFrom, part.replyTo).join('').trim())
}

/**
 * The top-level blocks of `markdown` that hold text (`splitSpecBlocks` without the blank lines at the start of a
 * document, which SPC-15 keeps as an empty block of their own).
 */
export function textBlocks(markdown: string, kind: SpecDocumentKind): string[] {
  return splitSpecBlocks(markdown, kind).filter((block) => blockKey(block) !== '')
}

/** The base blocks (indices of `textBlocks`) the selection touches, or null when it is not in the base once. */
export function selectedBlocks(base: string, kind: SpecDocumentKind, selection: SelectionQuote): { first: number; last: number } | null {
  const doc = yjsAdapter.fromMarkdown(base, kind)
  const found = yjsAdapter.findQuote(doc, kind, { exact: selection.exact, prefix: selection.prefix ?? '', suffix: selection.suffix ?? '' })
  if (found.count !== 1 || found.from === undefined || found.to === undefined) return null
  let index = -1
  let first = -1
  let last = -1
  yjsAdapter.read(doc, kind).forEach((block, offset) => {
    // the blocks textBlocks counts: those that hold their source, and some text
    if (typeof block.attrs.src !== 'string' || blockKey(String(block.attrs.src)) === '') return
    index++
    const end = offset + block.nodeSize
    if (end > found.from! && offset < found.to!) {
      if (first < 0) first = index
      last = index
    }
  })
  return first < 0 ? null : { first, last }
}

function touches(h: BlockHunk, s: { first: number; last: number }): boolean {
  if (h.baseTo > h.baseFrom) return h.baseFrom <= s.last && h.baseTo - 1 >= s.first
  return h.baseFrom >= s.first && h.baseFrom <= s.last + 1
}

const hasCriteria = (kind: SpecDocumentKind): boolean => kind === 'requirements' || kind === 'feature'

/**
 * The suggestions an answer makes on a base. `reply` is the parsed answer (LF line endings); the Markdown of each
 * suggestion takes the base's line ending, and ends with one when the base does. In a `tasks.md`, a metadata line the
 * agent wrote in backticks is one again (`plainTaskMetaLines`), and criteria that it numbered `1.1.` are a list
 * (`countedCriteria`), unless the page has such lines already: those stay a person's to change.
 */
export function planSuggestions(input: { base: string; reply: string; kind: SpecDocumentKind; selection?: SelectionQuote }): SuggestionPlan {
  const base = textBlocks(input.base, input.kind)
  const answer = input.kind === 'tasks' ? plainTaskMetaLines(input.reply) : hasCriteria(input.kind) && countedCriteria(input.base) === input.base ? countedCriteria(input.reply) : input.reply
  // LNG-3: the front matter that says the document's language stays as it is, whatever the answer has in its place
  const reply = textBlocks(kindHasLanguageOnly(input.kind) ? keepLanguageFrontMatter(input.base, answer) : answer, input.kind)
  const eol = input.base.includes('\r\n') ? '\r\n' : '\n'
  const hunks = diffBlocks(base, reply).flatMap((h) => splitReplacement(h, base, reply)).flatMap((h) => splitInsertion(h, reply)).flatMap((h) => (input.kind === 'requirements' ? requirementsApart(h, reply) : [h]))
  let kept = hunks
  let skipped = 0
  if (input.selection) {
    const s = selectedBlocks(input.base, input.kind, input.selection)
    kept = s ? hunks.filter((h) => touches(h, s)) : []
    skipped = hunks.length - kept.length
  }
  const suggestions = kept.map((hunk) => {
    // one line ending after the last block: the serializer puts the blank line before the next block
    let markdown = reply.slice(hunk.replyFrom, hunk.replyTo).join('').replace(/(?<!\s)\s+$/, '')
    if (markdown) markdown += '\n'
    if (hasCriteria(input.kind)) markdown = countedCriteria(markdown)
    if (eol === '\r\n') markdown = markdown.replace(/\r?\n/g, '\r\n')
    return { hunk, markdown }
  })
  return { suggestions, skipped, baseKeys: base.map(blockKey) }
}

/** A top-level block of a live document. */
export interface LiveBlock {
  node: ReturnType<LiveDoc['child']>
  from: number
  to: number
  /** Its text as the Markdown has it, or null when it is not in the Markdown (a pending inserted block, an empty paragraph). */
  key: string | null
  pendingInsertOf: string | null
}

export function liveBlocks(doc: LiveDoc): LiveBlock[] {
  const out: LiveBlock[] = []
  doc.forEach((block, offset) => {
    const s = blockSuggestionOf(block)
    const pendingInsertOf = s?.kind === 'insert' ? s.id : null
    let key: string | null = null
    if (!pendingInsertOf) {
      const text = textOf([block])
      key = text.trim() === '' ? null : blockKey(text)
    }
    out.push({ node: block, from: offset, to: offset + block.nodeSize, key, pendingInsertOf })
  })
  return out
}

/** Blocks of a live document that are one block in its Markdown. */
interface WrittenBlock {
  nodes: Array<LiveBlock['node']>
  from: number
  to: number
  key: string
}

const textOf = (nodes: ReadonlyArray<LiveBlock['node']>) => serializeSpecDoc({ type: 'doc', content: nodes.map((n) => n.toJSON()) }, { eol: '\n', finalNewline: true })

const LISTS = new Set(['bulletList', 'orderedList', 'specTaskList'])

/** Whether the Markdown has two lists that stand next to each other as one: between items of a list a blank line may stand. */
const joinedInMarkdown = (a: LiveBlock['node'], b: LiveBlock['node']): boolean =>
  LISTS.has(a.type.name) && LISTS.has(b.type.name) && textBlocks(textOf([a, b]), 'requirements').length === 1

/**
 * The live blocks as the base has them, which was read from the Markdown: rules that somebody accepted one by one stand
 * there as a list each, and in the Markdown as one list.
 */
function writtenBlocks(live: readonly LiveBlock[]): WrittenBlock[] {
  const out: WrittenBlock[] = []
  for (const { node, from, to, key } of live) {
    if (key === null) continue
    const last = out.at(-1)
    if (last && joinedInMarkdown(last.nodes.at(-1)!, node)) {
      last.nodes.push(node)
      last.to = to
    } else out.push({ nodes: [node], from, to, key })
  }
  for (const b of out) if (b.nodes.length > 1) b.key = blockKey(textOf(b.nodes))
  return out
}

/**
 * Where a suggestion goes in the live document (`from`..`to` between top-level blocks, for SPC-04's
 * `proposeBlockSuggestion`), or null when a base block it needs changed or moved since the base (skipped).
 * `ownIds` are the suggestions this job already wrote.
 */
export function placeHunk(doc: LiveDoc, baseKeys: readonly string[], hunk: BlockHunk, ownIds: ReadonlySet<string>): { from: number; to: number } | null {
  const live = liveBlocks(doc)
  const written = writtenBlocks(live)
  const toWritten = new Map<number, number>()
  for (const [i, j] of alignKeys(baseKeys, written.map((b) => b.key))) toWritten.set(i, j)
  if (hunk.baseTo > hunk.baseFrom) {
    const first = toWritten.get(hunk.baseFrom)
    if (first === undefined) return null
    for (let i = hunk.baseFrom + 1; i < hunk.baseTo; i++) if (toWritten.get(i) !== first + (i - hunk.baseFrom)) return null
    return { from: written[first]!.from, to: written[first + (hunk.baseTo - hunk.baseFrom) - 1]!.to }
  }
  let at: number
  if (hunk.baseFrom > 0) {
    const before = toWritten.get(hunk.baseFrom - 1)
    if (before === undefined) return null
    at = written[before]!.to
  } else if (baseKeys.length > 0) {
    const firstBlock = toWritten.get(0)
    if (firstBlock === undefined) return null
    at = written[firstBlock]!.from
  } else {
    at = doc.content.size
  }
  // after this job's own blocks already inserted there, so a split run keeps its order
  for (const b of live) {
    if (b.from === at && b.pendingInsertOf && ownIds.has(b.pendingInsertOf)) at = b.to
  }
  return { from: at, to: at }
}
