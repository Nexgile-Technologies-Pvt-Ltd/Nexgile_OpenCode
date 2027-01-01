/**
 * The D5 adapter (ADR 0005): a spec document as a Yjs document, through `@tiptap/y-tiptap`. This is
 * the only file of the package that imports `yjs` and `@tiptap/y-tiptap`; everything else works on
 * the editor's JSON or ProseMirror nodes. The co-editing service (SPC-02) stores and syncs the Yjs
 * document, the browser editor (SPC-03) binds it with `Collaboration.configure({ field:
 * SPEC_COLLAB_FIELD })`, and the server edits it here without an editor (SPC-02, SPC-04, SPC-10, SPC-13).
 */

import type { JSONContent } from '@tiptap/core'
import type { ContentMatch, NodeType, Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import { Fragment } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import {
  absolutePositionToRelativePosition,
  initProseMirrorDoc,
  prosemirrorJSONToYDoc,
  relativePositionToAbsolutePosition,
  updateYFragment,
  yDocToProsemirrorJSON,
  ySyncPluginKey,
  type ProsemirrorMapping,
} from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { endOfWord, isWordChar, replacedIn, sentenceAround, standsIn, startOfWord } from './replaced-text.ts'
import { stagesBetween, stagesOfSteps } from './stages.ts'
import { withUnsaid } from './unsaid.ts'
import { kindIsSource, type SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { SpecSerializeError } from '../serialize.ts'
import { lineChanges, writeSourceText } from '../source-text.ts'
import { N, NODE_ATTRS } from '../nodes.ts'
import { blockSuggestionOf, decideSuggestion, suggestionPartKind, suggestionsIn, type SuggestionPartKind } from '../suggestions.ts'

/** The `Y.XmlFragment` that holds the document: passed to the converters (default `'prosemirror'`) and to `Collaboration.configure({ field })` (default `'default'`). */
export const SPEC_COLLAB_FIELD = 'doc'

/**
 * Whether an editor transaction came from the shared document: someone else's change, or the person's own undo through
 * it. Plugins that repair the document (EDT-4's tables) leave these alone, so that two editors never both repair the
 * same change.
 */
export function isSharedChange(tr: Transaction): boolean {
  const meta = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined
  return meta?.isChangeOrigin === true
}

/** A spec document as a Yjs document; opaque outside this file. */
export type CollabDoc = Y.Doc

/** The longest quote an anchor holds: the quoted text, and the text before and after it. */
export const SPEC_QUOTE_LIMITS = { exact: 4000, prefix: 64, suffix: 64 } as const

/** Where a comment or suggestion points (stored by SPC-04 and SPC-05 as jsonb). */
export interface SpecAnchor {
  /** `Y.relativePositionToJSON` of the start. */
  start: unknown
  /** `Y.relativePositionToJSON` of the end. */
  end: unknown
  quote: SpecQuote
  /** What of it stood at another place too when the anchor was made; absent when nothing did (and in an anchor from before 31 December 2026). */
  alike?: SpecAlike
}

/**
 * How much of a quote was no single one: its words, the whole sentence they are in, or all that is quoted around them. Once such words are
 * deleted, the others are not them: a comment goes only to a place that says more than what stood twice.
 */
export type SpecAlike = 'words' | 'sentence' | 'whole'

export interface SpecQuote {
  exact: string
  prefix: string
  suffix: string
}

export interface PlacedComment {
  from: number
  to: number
  /** What stands there now, where it is not what the comment was written for. */
  textNow: string | null
  /** The words went to another place: they were found there again, and the anchor's own positions do not lead to it. */
  isMoved: boolean
}

export type ValidateUpdateResult =
  | { ok: true }
  | { ok: false; reason: 'decode_failed' | 'unknown_node' | 'unknown_mark' | 'unknown_attribute' | 'wrong_field'; name?: string }

export interface CollabDocAdapter {
  createDoc(): CollabDoc
  /** Seeds a new document. */
  fromMarkdown(markdown: string, kind: SpecDocumentKind): CollabDoc
  /** The document's Markdown (SPC-02's materializer). */
  toMarkdown(doc: CollabDoc, kind: SpecDocumentKind): string
  /** The ProseMirror document it holds, read without changing it (SPC-04 reads suggestion marks); throws `SpecSerializeError` like `toMarkdown`. */
  read(doc: CollabDoc, kind: SpecDocumentKind): ProseMirrorNode
  /** Changes the document to `markdown`, replacing only the blocks and task lines that differ (SPC-06 restore, SPC-13 import). */
  applyMarkdown(doc: CollabDoc, markdown: string, kind: SpecDocumentKind, origin: unknown): void
  encodeState(doc: CollabDoc): Uint8Array
  applyUpdate(doc: CollabDoc, update: Uint8Array, origin?: unknown): void
  /** Server-side edits without an editor (SPC-02 applyServerChange, SPC-04 accept and reject, SPC-10 `_Item:` lines, SPC-13). */
  edit(doc: CollabDoc, kind: SpecDocumentKind, change: (tr: Transaction) => void, origin: unknown): void
  /** An anchor for the range between two ProseMirror positions. */
  anchorAt(doc: CollabDoc, kind: SpecDocumentKind, from: number, to: number): SpecAnchor
  /** `anchorAt` of each range, reading the document once (SGN-3.3: the comments of a returned Word file). */
  anchorsAt(doc: CollabDoc, kind: SpecDocumentKind, ranges: ReadonlyArray<{ from: number; to: number }>): SpecAnchor[]
  /**
   * LIV-5: where each range is, without the words that stand there: an anchor quotes 4,000 characters at most, and what somebody may
   * want to undo can be longer. `resolveAnchors` finds them with an empty quote.
   */
  placesAt(doc: CollabDoc, kind: SpecDocumentKind, ranges: ReadonlyArray<{ from: number; to: number }>): Array<Pick<SpecAnchor, 'start' | 'end'>>
  /**
   * Relative positions first, then the unique quote (with its prefix and suffix, or, when they
   * changed, the one occurrence of the quoted text that keeps most of them); null when the text is gone.
   */
  resolveAnchor(doc: CollabDoc, kind: SpecDocumentKind, anchor: SpecAnchor | { quote: SpecQuote }): { from: number; to: number } | null
  /** `resolveAnchor` of each anchor, reading the document once (SPC-05's orphan check of a document's threads). */
  resolveAnchors(doc: CollabDoc, kind: SpecDocumentKind, anchors: ReadonlyArray<SpecAnchor | { quote: SpecQuote }>): Array<{ from: number; to: number } | null>
  /**
   * RVW-4: where the words of each anchor still stand as they were quoted, for a change that was offered for these words.
   * Null when they changed, went or became a part of longer words: `resolveAnchor` answers the place of a changed text
   * too, and a repeated text that is only like it, which is right for a comment and wrong for a change.
   */
  unchangedPassages(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<{ from: number; to: number } | null>
  /**
   * RVW-5: what stands in the place of each anchor today, to write something else for it: the passage while its words are unchanged, else all
   * that stands there before the words that stood behind it. Null when it is gone. Of words that somebody typed anew, `resolveAnchor` answers no more
   * than the letters that the old and the new ones share, which is enough to show a comment and too little to replace.
   */
  passagesNow(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<{ from: number; to: number } | null>
  /**
   * Where each comment is about: its words, wherever they stand now, or what somebody wrote in their place (`textNow`), so that a question stays at
   * its line when the answer changes the line. Null when the words, or the line with them, were deleted. Similar words elsewhere are
   * no place for it: the ones it was on have to be recognised by their whole sentence.
   */
  commentPlaces(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<PlacedComment | null>
  /**
   * RVW-4: whether the document has got the text yet that each anchor was made on, also where that is deleted since. A page that opens reads
   * its text in parts: until then nothing can be said of a passage, neither that it changed nor that it went.
   */
  hasArrived(doc: CollabDoc, anchors: readonly SpecAnchor[]): boolean[]
  findQuote(doc: CollabDoc, kind: SpecDocumentKind, quote: SpecQuote): { count: number; from?: number; to?: number }
  /**
   * Server-side check of an incoming update before it is applied (SPC-02 step 4). Its cost grows with
   * the update. `doc`, the room's document, lets it check a change to existing content against the
   * node that holds it; without it such a change is checked by its content alone.
   */
  validateUpdate(update: Uint8Array, kind: SpecDocumentKind, doc?: CollabDoc): ValidateUpdateResult
}

function fragmentOf(doc: CollabDoc): Y.XmlFragment {
  return doc.getXmlFragment(SPEC_COLLAB_FIELD)
}

/** The first node of `json` (children first) that does not fit the schema, for the error: its type name, at most 64 characters. */
function misfitOf(json: JSONContent, schema: Schema): string {
  const name = String(json?.type ?? 'unknown').slice(0, 64)
  if (!json || typeof json !== 'object' || !schema.nodes[name]) return name
  for (const child of Array.isArray(json.content) ? json.content : []) {
    try {
      schema.nodeFromJSON(child).check()
    } catch {
      return misfitOf(child, schema)
    }
  }
  return name
}

/**
 * The ProseMirror document the Yjs document holds, read without changing it. Content that does not
 * fit the kind's schema throws `SpecSerializeError` naming the node type (no document text): reading
 * through `initProseMirrorDoc` alone would delete that content from the shared document.
 */
function projectDoc(doc: CollabDoc, kind: SpecDocumentKind): ProseMirrorNode {
  const schema = specSchema(kind)
  let json: JSONContent
  try {
    json = yDocToProsemirrorJSON(doc, SPEC_COLLAB_FIELD) as JSONContent
  } catch {
    throw new SpecSerializeError('unknown', 'the shared document holds content that is not an element or text')
  }
  // A new room, or one whose blocks were all deleted: the empty document.
  if (Array.isArray(json.content) && json.content.length === 0) return schema.topNodeType.createAndFill()!
  try {
    const node = schema.nodeFromJSON(json)
    node.check()
    return node
  } catch {
    throw new SpecSerializeError(misfitOf(json, schema), `it does not fit the ${kind} schema`)
  }
}

/** The ProseMirror document the Yjs document holds, with the mapping of its Yjs types to its nodes (checked first, so the read deletes nothing). */
function readDoc(doc: CollabDoc, kind: SpecDocumentKind) {
  projectDoc(doc, kind)
  return initProseMirrorDoc(fragmentOf(doc), specSchema(kind))
}

// ─────────────────────────────────────────────────────────────────────────────
// applyMarkdown of a contract (DSI-1): the lines that differ, in the one text it is

/**
 * Makes `next` of a contract's document by changing only the lines that differ, so comments on the other lines keep
 * their places. Pending suggestions go first, as they do in a Markdown block that is written over: their text is not
 * in the file the new text was made from.
 */
function applySource(doc: CollabDoc, current: ProseMirrorNode, next: ProseMirrorNode, meta: ReturnType<typeof readDoc>['meta'], origin: unknown): void {
  const wanted = next.firstChild!
  const pending = [...suggestionsIn(current).keys()]
  if (pending.length === 0 && writeSourceText(current.toJSON() as JSONContent) === writeSourceText(next.toJSON() as JSONContent)) return
  doc.transact(() => {
    if (pending.length > 0) {
      const tr = EditorState.create({ schema: current.type.schema, doc: current }).tr
      for (const id of pending) decideSuggestion(tr, id, 'reject')
      updateYFragment(doc, fragmentOf(doc), tr.doc, meta)
    }
    const element = fragmentOf(doc).get(0)
    const text = element instanceof Y.XmlElement && element.length === 1 ? element.get(0) : null
    // an empty contract has no text to change yet
    if (!(element instanceof Y.XmlElement) || !(text instanceof Y.XmlText)) {
      updateYFragment(doc, fragmentOf(doc), next, readDoc(doc, 'contract').meta)
      return
    }
    for (const change of lineChanges((text.toDelta() as Array<{ insert: string }>).map((part) => part.insert).join(''), wanted.textContent)) {
      if (change.remove > 0) text.delete(change.at, change.remove)
      if (change.insert !== '') text.insert(change.at, change.insert)
    }
    for (const name of Object.keys(NODE_ATTRS[N.specSource]!)) {
      const value = wanted.attrs[name] as string | boolean | null
      if (value === null) element.removeAttribute(name)
      else if (element.getAttribute(name) !== (value as never)) element.setAttribute(name, value as never)
    }
  }, origin)
}

// ─────────────────────────────────────────────────────────────────────────────
// Anchors: relative positions, and the document's text for quotes

/** The document's text: text nodes joined, a line ending between blocks, and the position of each character. */
interface DocText {
  text: string
  /** The ProseMirror position before each character; -1 for a character between blocks. */
  pos: number[]
}

/** `without`: leaves out what pending suggestions add, as the Markdown does, or what they delete. */
function docText(doc: ProseMirrorNode, without: SuggestionPartKind | null = null): DocText {
  let text = ''
  const pos: number[] = []
  let first = true
  doc.descendants((node, at) => {
    if (without && isPart(node, without)) return false
    if (node.isTextblock) {
      if (!first) {
        text += '\n'
        pos.push(-1)
      }
      first = false
      return true
    }
    if (node.isText) {
      const value = node.text ?? ''
      text += value
      for (let k = 0; k < value.length; k++) pos.push(at + k)
      return false
    }
    if (node.isInline) {
      // An inline leaf (an image, a line break) is one position and no text.
      text += node.type.name === 'hardBreak' ? '\n' : '￼'
      pos.push(at)
      return false
    }
    return true
  })
  return { text, pos }
}

/** The index in `text` of the character at ProseMirror position `at` (or the first after it). */
function indexAt(t: DocText, at: number): number {
  let lo = 0
  let hi = t.pos.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const p = t.pos[mid]!
    // Characters between blocks take the position of the character before them for ordering.
    let q = p
    for (let k = mid; q === -1 && k > 0; k--) q = t.pos[k - 1]!
    if (q < at) lo = mid + 1
    else hi = mid
  }
  while (lo < t.pos.length && t.pos[lo] === -1) lo++
  return lo
}

function checkQuote(quote: SpecQuote): void {
  if (typeof quote?.exact !== 'string' || typeof quote.prefix !== 'string' || typeof quote.suffix !== 'string') throw new TypeError('a quote has exact, prefix and suffix strings')
  if (quote.exact.length > SPEC_QUOTE_LIMITS.exact || quote.prefix.length > SPEC_QUOTE_LIMITS.prefix || quote.suffix.length > SPEC_QUOTE_LIMITS.suffix) {
    throw new RangeError(`a quote holds at most ${SPEC_QUOTE_LIMITS.exact} characters, with ${SPEC_QUOTE_LIMITS.prefix} before and ${SPEC_QUOTE_LIMITS.suffix} after`)
  }
}

/** The ProseMirror range of `length` characters of the text from `at`; a line ending between blocks at either end is not in it. */
function rangeAt(t: DocText, at: number, length: number): { from: number; to: number } | undefined {
  let first = at
  let last = at + length - 1
  while (first <= last && t.pos[first] === -1) first++
  while (last >= first && t.pos[last] === -1) last--
  return first > last ? undefined : { from: t.pos[first]!, to: t.pos[last]! + 1 }
}

/**
 * UX-1: where a quote is in a ProseMirror document of the spec schema (the document a transaction of `edit` holds), as
 * `findQuote` finds it in the collaborative document: how often it occurs, and its range when once.
 */
export function findQuoteInDoc(pm: ProseMirrorNode, quote: SpecQuote): { count: number; from?: number; to?: number } {
  return findQuoteIn(textsOf(pm), quote)
}

/** Whether a pending suggestion adds or deletes this block or this text. */
const isPart = (node: ProseMirrorNode, kind: SuggestionPartKind) => (node.isInline ? node.marks.some((m) => suggestionPartKind(m) === kind) : blockSuggestionOf(node)?.kind === kind)

/** A document's text, each reading of it made once: as it stands there, then as other readers have it while suggestions wait. */
interface DocTexts {
  all: DocText
  others: () => DocText[]
}
function textsOf(pm: ProseMirrorNode): DocTexts {
  const all = docText(pm)
  let others: DocText[] | undefined
  return {
    all,
    others: () =>
      (others ??= (['insert', 'delete'] as const).flatMap((without) => {
        const text = docText(pm, without)
        return text.text === all.text ? [] : [text]
      })),
  }
}

function findQuoteIn(texts: DocTexts, quote: SpecQuote): { count: number; from?: number; to?: number } {
  checkQuote(quote)
  if (!quote.exact) return { count: 0 }
  const found = findIn(texts.all, quote)
  if (found.count > 0) return found
  // an agent quotes the Markdown, which has nothing that a suggestion adds between the words it quotes; or the text it
  // suggests, which has nothing of what goes
  for (const text of texts.others()) {
    const there = findIn(text, quote)
    if (there.count > 0) return there
  }
  return found
}

function findIn(text: DocText, quote: SpecQuote): { count: number; from?: number; to?: number } {
  const needle = quote.prefix + quote.exact + quote.suffix
  let count = 0
  let found = -1
  for (let at = text.text.indexOf(needle); at !== -1; at = text.text.indexOf(needle, at + 1)) {
    count++
    if (count === 1) found = at
  }
  if (count !== 1) return { count }
  const range = rangeAt(text, found + quote.prefix.length, quote.exact.length)
  return range ? { count: 1, ...range } : { count: 0 }
}

/** The context characters an occurrence must keep to stand for a quote whose context changed. */
const MOVED_QUOTE_CONTEXT = 8
/** A quoted text at least this long that occurs once stands for the quote whatever its context. */
const MOVED_QUOTE_UNIQUE = 16

/**
 * The quote's text when its context changed (a block split or joined next to it, words typed near
 * it): the only occurrence of `exact` when it is at least 16 characters long; else the occurrence
 * whose text before and after keeps the most characters of `prefix` (from its end) and `suffix`
 * (from its start), when no other occurrence keeps as many and it keeps at least 8 of them (all of
 * them when there are fewer). A short text with no context left is not told from another copy, and no text of which another copy stood
 * there from the beginning (`alike`).
 */
function findMovedQuote(t: DocText, quote: SpecQuote, alike?: SpecAlike): { from: number; to: number } | undefined {
  if (alike === 'sentence' || alike === 'whole') return undefined
  const context = quote.prefix.length + quote.suffix.length
  if (!quote.exact) return undefined
  let best = -1
  let second = -1
  let bestAt = -1
  for (let at = t.text.indexOf(quote.exact); at !== -1; at = t.text.indexOf(quote.exact, at + 1)) {
    let kept = 0
    while (kept < quote.prefix.length && at - 1 - kept >= 0 && t.text[at - 1 - kept] === quote.prefix[quote.prefix.length - 1 - kept]) kept++
    const after = at + quote.exact.length
    let next = 0
    while (next < quote.suffix.length && t.text[after + next] === quote.suffix[next]) next++
    const score = kept + next
    if (score > best) {
      second = best
      best = score
      bestAt = at
    } else if (score > second) second = score
  }
  if (bestAt === -1) return undefined
  const only = second === -1 && !alike
  if (!(only && quote.exact.length >= MOVED_QUOTE_UNIQUE) && (best === second || best < Math.min(context, MOVED_QUOTE_CONTEXT))) return undefined
  // some of the words beside it are no proof where another copy stood from the beginning
  if (alike && !standsIn(t.text, bestAt, bestAt + quote.exact.length, sentenceAround(quote))) return undefined
  return rangeAt(t, bestAt, quote.exact.length)
}

/** `SpecAnchor.alike` of the words at `first` in `t`. */
function alikeOf(t: DocText, first: number, quote: SpecQuote): SpecAlike | undefined {
  if (quote.exact === '') return undefined
  const sentence = sentenceAround(quote)
  // a cell that says 10 is no sentence that stands wherever a 10 does
  const isSentence = quote.exact.length >= MOVED_QUOTE_UNIQUE || sentence.start.length + sentence.rest.length >= MOVED_QUOTE_CONTEXT
  let alike: SpecAlike | undefined
  for (let at = t.text.indexOf(quote.exact); at !== -1; at = t.text.indexOf(quote.exact, at + 1)) {
    if (at === first) continue
    const after = at + quote.exact.length
    if (standsIn(t.text, at, after, { start: quote.prefix, rest: quote.suffix })) return 'whole'
    if (isSentence && standsIn(t.text, at, after, sentence)) alike = 'sentence'
    alike ??= 'words'
  }
  return alike
}

const NOWHERE: { count: number; from?: number; to?: number } = { count: 0 }
const NO_QUOTE: SpecQuote = { exact: '', prefix: '', suffix: '' }
const withoutEdges = (text: string): string => text.replace(/^\n+|\n+$/g, '')

/** Whether the words of `quote` stand at `from`..`to`, in one of the readings of the text, on their own as they did. */
function saysQuote(texts: DocTexts, { from, to }: { from: number; to: number }, quote: SpecQuote): boolean {
  const wanted = withoutEdges(quote.exact)
  return [texts.all, ...texts.others()].some((t) => {
    let first = indexAt(t, from)
    let after = indexAt(t, to)
    while (after > first && t.text[after - 1] === '\n') after--
    while (first < after && t.text[first] === '\n') first++
    if (t.text.slice(first, after) !== wanted) return false
    // `100` that became `1000` is no `100`
    const joinsBefore = isWordChar(wanted[0]) && isWordChar(t.text[first - 1]) && !isWordChar(quote.prefix.at(-1))
    const joinsAfter = isWordChar(wanted.at(-1)) && isWordChar(t.text[after]) && !isWordChar(quote.suffix[0])
    return !joinsBefore && !joinsAfter
  })
}

/**
 * The relative position of the start: before the first character when it is text (so text typed
 * just before the range stays outside it), else y-tiptap's position.
 */
function startPosition(pm: ProseMirrorNode, fragment: Y.XmlFragment, mapping: ProsemirrorMapping, from: number, to: number): Y.RelativePosition {
  const $from = pm.resolve(from)
  const after = $from.parent.childAfter($from.parentOffset).node
  if (from < to && after?.isText) {
    // y-tiptap gives the position after the character at `from` (attached to that character); attach it before it instead.
    const right = absolutePositionToRelativePosition(from + 1, fragment, mapping)
    if (right.item) return Y.createRelativePositionFromJSON({ ...Y.relativePositionToJSON(right), assoc: 0 })
  }
  return absolutePositionToRelativePosition(from, fragment, mapping)
}

// ─────────────────────────────────────────────────────────────────────────────
// validateUpdate

interface SchemaNames {
  nodes: Set<string>
  /** The attributes each node declares. */
  attrs: Map<string, Set<string>>
  /** Every attribute some node declares (for an element the check cannot name). */
  anyAttr: Set<string>
  /** The attributes each mark declares. */
  marks: Map<string, Set<string>>
  /** The nodes each node may hold ('text' for text), the top node's under its own name. */
  children: Map<string, Set<string>>
  /** The marks the text of each node may carry. */
  textMarks: Map<string, Set<string>>
}

const schemaNames = new Map<SpecDocumentKind, SchemaNames>()

/** Every node type a content expression can hold, read from its automaton. */
function childTypes(type: NodeType): Set<string> {
  const out = new Set<string>()
  const seen = new Set<ContentMatch>()
  const stack = [type.contentMatch]
  while (stack.length) {
    const match = stack.pop()!
    if (seen.has(match)) continue
    seen.add(match)
    for (let k = 0; k < match.edgeCount; k++) {
      const edge = match.edge(k)
      out.add(edge.type.name)
      stack.push(edge.next)
    }
  }
  return out
}

function namesOf(kind: SpecDocumentKind): SchemaNames {
  let names = schemaNames.get(kind)
  if (!names) {
    const schema = specSchema(kind)
    const attrs = new Map<string, Set<string>>()
    const anyAttr = new Set<string>()
    const nodes = new Set<string>()
    const children = new Map<string, Set<string>>()
    const textMarks = new Map<string, Set<string>>()
    for (const [name, type] of Object.entries(schema.nodes)) {
      if (type.isText) continue
      children.set(name, childTypes(type))
      textMarks.set(name, new Set(Object.values(schema.marks).filter((mark) => type.allowsMarkType(mark)).map((mark) => mark.name)))
      // The top node is the fragment itself, and text is Yjs text: neither is ever an element.
      if (type === schema.topNodeType) continue
      nodes.add(name)
      const own = new Set(Object.keys(type.spec.attrs ?? {}))
      attrs.set(name, own)
      for (const attr of own) anyAttr.add(attr)
    }
    const marks = new Map<string, Set<string>>()
    for (const [name, type] of Object.entries(schema.marks)) marks.set(name, new Set(Object.keys(type.spec.attrs ?? {})))
    names = { nodes, attrs, anyAttr, marks, children, textMarks }
    schemaNames.set(kind, names)
  }
  return names
}

/** A mark's name from its formatting key (y-tiptap writes an overlapping mark as `<name>--<hash>`). */
function markName(key: string): string {
  return /^(.*)--[a-zA-Z0-9+/=]{8}$/.exec(key)?.[1] ?? key
}

/** The name a refusal reports: what the update wrote, cut to 64 characters (it is not trusted text). */
function shown(name: string): string {
  return name.length > 64 ? name.slice(0, 64) : name
}

/**
 * What holds an item: the root type of that name, an element of that node (null when the check
 * cannot name it), a text inside such an element, or nothing the check can name.
 */
type Holder = { root: string } | { element: string | null } | { text: string | null } | { unknown: true }

interface Place {
  holder: Holder
  /** The attribute the item is the value of, null for list content, undefined when not known. */
  sub: string | null | undefined
}

const UNKNOWN: Place = { holder: { unknown: true }, sub: undefined }

/** The holder of a type of the room's document. */
function holderOfType(type: unknown): Holder {
  if (type instanceof Y.XmlElement) return { element: type.nodeName }
  if (type instanceof Y.XmlText) {
    const parent = type._item?.parent
    return { text: parent instanceof Y.XmlElement ? parent.nodeName : null }
  }
  if (type instanceof Y.AbstractType && type._item === null && type.doc) {
    try {
      return { root: Y.findRootTypeKey(type) }
    } catch {
      return { unknown: true }
    }
  }
  return { unknown: true }
}

type Struct = Y.Item | Y.GC | Y.Skip

/** The structs of an update by client, in clock order, for finding the struct an id points into. */
function structIndex(structs: Struct[]): Map<number, Struct[]> {
  const byClient = new Map<number, Struct[]>()
  for (const struct of structs) {
    const list = byClient.get(struct.id.client)
    if (list) list.push(struct)
    else byClient.set(struct.id.client, [struct])
  }
  for (const list of byClient.values()) list.sort((a, b) => a.id.clock - b.id.clock)
  return byClient
}

function findStruct(index: Map<number, Struct[]>, id: Y.ID): Struct | undefined {
  const list = index.get(id.client)
  if (!list) return undefined
  let lo = 0
  let hi = list.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const struct = list[mid]!
    if (id.clock < struct.id.clock) hi = mid - 1
    else if (id.clock >= struct.id.clock + struct.length) lo = mid + 1
    else return struct
  }
  return undefined
}

/** The item of the room's document an id points into, if the document has it. */
function itemInDoc(doc: CollabDoc | undefined, id: Y.ID): Y.Item | undefined {
  if (!doc) return undefined
  try {
    const struct = Y.getItem(doc.store, id)
    return struct instanceof Y.Item ? struct : undefined
  } catch {
    return undefined
  }
}

/** A reader of version 1 updates that keeps its byte decoder, so the check can see bytes left over after the update. */
const reading: { decoder?: { pos: number } } = {}
class CheckedDecoderV1 extends Y.UpdateDecoderV1 {
  constructor(decoder: ConstructorParameters<typeof Y.UpdateDecoderV1>[0]) {
    super(decoder)
    reading.decoder = decoder as unknown as { pos: number }
  }
}

function decode(update: Uint8Array): Struct[] | undefined {
  if (!(update instanceof Uint8Array)) return undefined
  reading.decoder = undefined
  try {
    const { structs } = Y.decodeUpdateV2(update, CheckedDecoderV1)
    // Yjs ignores bytes after the delete set; an update that has them was not written by Yjs.
    const decoder = reading.decoder as { pos: number } | undefined
    if (decoder?.pos !== update.length) return undefined
    return structs
  } catch {
    return undefined
  } finally {
    reading.decoder = undefined
  }
}

/**
 * Checks every struct of an update against the kind's schema (the rules are in `README.md`, "Update
 * validation"). Yjs leaves out an item's parent when the item has a left or right neighbour, which
 * then gives it: a neighbour in the update is read there, one in `doc` (the room's document, when
 * given) is read there, and an item whose neighbour is in neither is checked by its content alone.
 */
function validate(update: Uint8Array, kind: SpecDocumentKind, doc?: CollabDoc): ValidateUpdateResult {
  const structs = decode(update)
  if (!structs) return { ok: false, reason: 'decode_failed' }
  const names = namesOf(kind)
  const top = specSchema(kind).topNodeType.name
  const index = structIndex(structs)
  const places = new Map<Y.Item, Place>()
  const resolving = new Set<Y.Item>()

  /** The holder of the type that the item with this id holds. */
  const holderOfParent = (id: Y.ID): Holder => {
    const inUpdate = findStruct(index, id)
    if (inUpdate instanceof Y.Item && inUpdate.content instanceof Y.ContentType) {
      const type = inUpdate.content.type
      if (type instanceof Y.XmlElement) return { element: type.nodeName }
      if (type instanceof Y.XmlText) {
        const outer = placeOf(inUpdate).holder
        return { text: 'element' in outer ? outer.element : null }
      }
      return { unknown: true }
    }
    if (inUpdate) return { unknown: true }
    const item = itemInDoc(doc, id)
    return item?.content instanceof Y.ContentType ? holderOfType(item.content.type) : { unknown: true }
  }

  /** Where a neighbour of an item sits: the item takes its parent and attribute from it. */
  const placeOfNeighbour = (id: Y.ID): Place => {
    const inUpdate = findStruct(index, id)
    if (inUpdate instanceof Y.Item) return placeOf(inUpdate)
    if (inUpdate) return UNKNOWN
    const item = itemInDoc(doc, id)
    return item ? { holder: holderOfType(item.parent), sub: item.parentSub } : UNKNOWN
  }

  const placeOf = (item: Y.Item): Place => {
    const known = places.get(item)
    if (known) return known
    // A cycle of neighbours names no parent: Yjs cannot integrate such an update.
    if (resolving.has(item)) return UNKNOWN
    resolving.add(item)
    let place: Place
    const parent = item.parent as unknown
    if (typeof parent === 'string') place = { holder: { root: parent }, sub: item.parentSub }
    else if (parent instanceof Y.ID) place = { holder: holderOfParent(parent), sub: item.parentSub }
    else if (item.origin) place = placeOfNeighbour(item.origin)
    else if (item.rightOrigin) place = placeOfNeighbour(item.rightOrigin)
    else place = UNKNOWN
    resolving.delete(item)
    places.set(item, place)
    return place
  }

  /** An element or a text inside `holder` (a node name, or null when the check cannot name it). */
  const checkChild = (type: Y.AbstractType<unknown>, holder: string | null): ValidateUpdateResult | undefined => {
    const allowed = holder === null ? undefined : names.children.get(holder)
    if (type instanceof Y.XmlText) return allowed && !allowed.has('text') ? { ok: false, reason: 'unknown_node', name: 'text' } : undefined
    if (!(type instanceof Y.XmlElement)) return { ok: false, reason: 'unknown_node', name: type.constructor.name }
    if (!names.nodes.has(type.nodeName) || (allowed && !allowed.has(type.nodeName))) return { ok: false, reason: 'unknown_node', name: shown(type.nodeName) }
    return undefined
  }

  /** The formatting of a mark on the text of `holder`. */
  const checkFormat = (content: Y.ContentFormat, holder: string | null): ValidateUpdateResult | undefined => {
    const name = markName(content.key)
    const mark = names.marks.get(name)
    if (!mark || (holder !== null && !names.textMarks.get(holder)?.has(name))) return { ok: false, reason: 'unknown_mark', name: shown(content.key) }
    const value = content.value as unknown
    if (value === null) return undefined
    if (typeof value !== 'object' || Array.isArray(value)) return { ok: false, reason: 'unknown_mark', name: shown(content.key) }
    for (const attr of Object.keys(value)) if (!mark.has(attr)) return { ok: false, reason: 'unknown_attribute', name: shown(attr) }
    return undefined
  }

  for (const struct of structs) {
    if (!(struct instanceof Y.Item)) continue
    const content = struct.content
    if (content instanceof Y.ContentDeleted) continue
    const { holder, sub } = placeOf(struct)
    let refused: ValidateUpdateResult | undefined
    if ('root' in holder) {
      // Only the spec fragment, and only elements at its top level.
      if (holder.root !== SPEC_COLLAB_FIELD || sub !== null) return { ok: false, reason: 'wrong_field', name: shown(holder.root) }
      refused = content instanceof Y.ContentType ? checkChild(content.type, top) : { ok: false, reason: 'unknown_node', name: content.constructor.name }
    } else if (sub !== null && sub !== undefined) {
      // An attribute: a plain value, of an attribute the element's node declares (any node's when the element is not known).
      const allowed = 'element' in holder ? (holder.element === null ? names.anyAttr : names.attrs.get(holder.element)) : 'unknown' in holder ? names.anyAttr : undefined
      if (!allowed?.has(sub) || !(content instanceof Y.ContentAny)) refused = { ok: false, reason: 'unknown_attribute', name: shown(sub) }
    } else if ('element' in holder) {
      // An element's children: elements and texts its node may hold.
      refused = content instanceof Y.ContentType ? checkChild(content.type, holder.element) : { ok: false, reason: 'unknown_node', name: content.constructor.name }
    } else if ('text' in holder) {
      // A text's content: characters, and the formatting of marks its node allows.
      if (content instanceof Y.ContentFormat) refused = checkFormat(content, holder.text)
      else if (!(content instanceof Y.ContentString)) refused = { ok: false, reason: 'unknown_node', name: content.constructor.name }
    } else {
      // A neighbour neither the update nor the document has: content y-tiptap writes anywhere passes
      // (a value written over an older attribute value is one: Yjs names its attribute from that value).
      if (content instanceof Y.ContentType) refused = checkChild(content.type, null)
      else if (content instanceof Y.ContentFormat) refused = checkFormat(content, null)
      else if (!(content instanceof Y.ContentString || content instanceof Y.ContentAny)) refused = { ok: false, reason: 'unknown_node', name: content.constructor.name }
    }
    if (refused) return refused
  }
  return { ok: true }
}

// ─────────────────────────────────────────────────────────────────────────────

/** `resolveAnchor` of each anchor, reading the document (and its text, when a quote decides) once. */
function resolveAll(doc: CollabDoc, kind: SpecDocumentKind, anchors: ReadonlyArray<SpecAnchor | { quote: SpecQuote }>): Array<{ from: number; to: number } | null> {
  const fragment = fragmentOf(doc)
  const { doc: pm, mapping } = readDoc(doc, kind)
  let texts: DocTexts | undefined
  return anchors.map((anchor) => {
    checkQuote(anchor.quote)
    if ('start' in anchor && anchor.start && anchor.end) {
      try {
        const from = relativePositionToAbsolutePosition(doc, fragment, Y.createRelativePositionFromJSON(anchor.start), mapping)
        const to = relativePositionToAbsolutePosition(doc, fragment, Y.createRelativePositionFromJSON(anchor.end), mapping)
        // A range whose text is all gone collapses: then the quote decides.
        if (from !== null && to !== null && from <= to && to <= pm.content.size && (from < to || anchor.quote.exact === '')) return { from, to }
      } catch {
        // A position from another document, or not a relative position: the quote decides.
      }
    }
    texts ??= textsOf(pm)
    const alike = 'alike' in anchor ? anchor.alike : undefined
    const found = alike === 'whole' ? NOWHERE : findQuoteIn(texts, anchor.quote)
    if (found.count === 1) return { from: found.from!, to: found.to! }
    // Repeated with its whole context, nothing can tell the copies apart.
    if (found.count > 1) return null
    return findMovedQuote(texts.all, anchor.quote, alike) ?? null
  })
}

/**
 * `unchangedPassages`: by the relative positions; where these are gone (its text was cut and pasted), by the quote with all that stood
 * around it. Words that were changed and put back as they were (an accepted change that is taken back) are new text to the positions,
 * which hold what stayed of them: there the quote decides too, at this place and at no other.
 */
function unchangedOf(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<{ from: number; to: number } | null> {
  if (anchors.length === 0) return []
  const texts = textsOf(projectDoc(doc, kind))
  const places = resolveAll(doc, kind, anchors.map((anchor) => ({ ...anchor, quote: NO_QUOTE })))
  return anchors.map(({ quote, alike }, i) => {
    if (!quote.exact) return null
    const own = places[i]
    const isStanding = own != null && own.from < own.to
    if (isStanding && saysQuote(texts, own, quote)) return own
    if (alike === 'whole' && !isStanding) return null
    const found = findQuoteIn(texts, quote)
    if (found.count !== 1 || (isStanding && (found.from! > own.to || found.to! < own.from))) return null
    return { from: found.from!, to: found.to! }
  })
}

/** `passagesNow`: the unchanged passage, else the resolved range, to the words that stood behind it. */
function passagesOf(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<{ from: number; to: number } | null> {
  const unchanged = unchangedOf(doc, kind, anchors)
  if (unchanged.every((place) => place !== null)) return unchanged
  const places = resolveAll(doc, kind, anchors)
  const t = docText(projectDoc(doc, kind))
  return anchors.map(({ quote }, i) => {
    const place = places[i]
    if (unchanged[i] || !place || place.to <= place.from) return unchanged[i] ?? null
    let first = indexAt(t, place.from)
    let after = indexAt(t, place.to)
    while (after > first && t.text[after - 1] === '\n') after--
    while (first < after && t.text[first] === '\n') first++
    first = startOfWord(t.text, first)
    after = endOfChanged(t.text, after, quote.suffix)
    return rangeAt(t, first, after - first) ?? place
  })
}

/**
 * Where a changed passage ends: before what stood behind it in its paragraph, else at the end of its word. What is typed at its end lies
 * outside of its relative positions, unlike what is typed at its start.
 */
function endOfChanged(text: string, after: number, suffix: string): number {
  const next = text.indexOf('\n', after)
  const line = text.slice(after, next === -1 ? text.length : next)
  const [behind = ''] = suffix.split('\n', 1)
  if (behind === '') return after + line.length
  if (behind.length < MOVED_QUOTE_CONTEXT) return line.endsWith(behind) ? after + line.length - behind.length : endOfWord(text, after)
  for (let kept = behind.length; kept >= MOVED_QUOTE_CONTEXT; kept--) {
    const at = line.indexOf(behind.slice(0, kept))
    if (at !== -1) return after + at
  }
  return endOfWord(text, after)
}

/** `commentPlaces`. */
function commentPlacesOf(doc: CollabDoc, kind: SpecDocumentKind, anchors: readonly SpecAnchor[]): Array<PlacedComment | null> {
  if (anchors.length === 0) return []
  const fragment = fragmentOf(doc)
  const { doc: pm, mapping } = readDoc(doc, kind)
  const texts = textsOf(pm)
  const t = texts.all
  return anchors.map((anchor) => {
    const { quote, alike } = anchor
    checkQuote(quote)
    const [start, end] = [livePlace(doc, fragment, mapping, anchor.start), livePlace(doc, fragment, mapping, anchor.end)]
    const own = start !== null && end !== null && start <= end && end <= pm.content.size ? { from: start, to: end } : null
    const stands = { textNow: null, isMoved: false }
    if (own && own.from < own.to && (quote.exact === '' || saysQuote(texts, own, quote))) return { ...own, ...stands }
    const line = own && linesAt(pm, t, own)
    const now = line && replacedIn(line.text, line, quote)
    const inPlace = (): PlacedComment | null => {
      const at = now && now.from < now.to ? rangeAt(t, line!.at + now.from, now.to - now.from) : undefined
      return at ? { ...at, textNow: saysQuote(texts, at, quote) ? null : line!.text.slice(now!.from, now!.to), isMoved: false } : null
    }
    if (own && own.from < own.to) return inPlace() ?? { ...own, textNow: pm.textBetween(own.from, own.to, '\n'), isMoved: false }
    if (now?.isSure && now.from < now.to) return inPlace()
    const found = alike === 'whole' ? NOWHERE : findQuoteIn(texts, quote)
    const elsewhere = { textNow: null, isMoved: true }
    if (found.count === 1) return { from: found.from!, to: found.to!, ...elsewhere }
    const moved = found.count === 0 ? findMovedQuote(t, quote, alike) : undefined
    if (moved) {
      const at = indexAt(t, moved.from)
      const isTheOnlyOne = !alike && quote.exact.length >= MOVED_QUOTE_UNIQUE && t.text.indexOf(quote.exact) === t.text.lastIndexOf(quote.exact)
      if (isTheOnlyOne || standsIn(t.text, at, at + quote.exact.length, sentenceAround(quote))) return { ...moved, ...elsewhere }
    }
    return now?.isSure ? null : inPlace()
  })
}

/**
 * A relative position as a place in a text that is still there. In a text that is gone it is no place: the page of whoever deleted it could
 * still tell where that was, for the undo, and every other page could not.
 */
function livePlace(doc: CollabDoc, fragment: Y.XmlFragment, mapping: ProsemirrorMapping, json: unknown): number | null {
  try {
    const relative = Y.createRelativePositionFromJSON(json)
    const type = Y.createAbsolutePositionFromRelativePosition(relative, doc)?.type
    if (!type || (type !== fragment && type._item?.deleted !== false)) return null
    return relativePositionToAbsolutePosition(doc, fragment, relative, mapping)
  } catch {
    // a position from another document, or no relative position
    return null
  }
}

/** The text of the lines that `from`..`to` reaches into, where it begins in `t`, and the range in it; null outside of a text. */
function linesAt(pm: ProseMirrorNode, t: DocText, { from, to }: { from: number; to: number }): { text: string; at: number; from: number; to: number } | null {
  const [$from, $to] = [pm.resolve(from), pm.resolve(to)]
  if (!$from.parent.isTextblock || !$to.parent.isTextblock || $from.parent.content.size === 0) return null
  const block = indexAt(t, $from.start())
  const behind = (place: number, first: number) => {
    let k = first
    while (k < t.pos.length && t.pos[k] !== -1 && t.pos[k]! < place) k++
    return k
  }
  const last = $to.start() === $from.start() ? block : indexAt(t, $to.start())
  const [first, after, end] = [behind(from, block), behind(to, last), behind($to.end(), last)]
  // a line break in the block, and the lines of a file
  const at = first > block ? Math.max(block, t.text.lastIndexOf('\n', first - 1) + 1) : block
  const next = t.text.indexOf('\n', after)
  return { text: t.text.slice(at, next === -1 ? end : Math.min(next, end)), at, from: first - at, to: after - at }
}

/** `hasArrived`: Yjs numbers what each client wrote, and has all of it up to a number. A place that names no text is there with the first text. */
function arrivedOf(doc: CollabDoc, anchors: readonly SpecAnchor[]): boolean[] {
  const isThere = (json: unknown): boolean => {
    try {
      const { item } = Y.createRelativePositionFromJSON(json)
      return item === null ? doc.store.clients.size > 0 : Y.getState(doc.store, item.client) > item.clock
    } catch {
      return doc.store.clients.size > 0
    }
  }
  return anchors.map(({ start, end }) => isThere(start) && isThere(end))
}

function checkRange(pm: ProseMirrorNode, { from, to }: { from: number; to: number }): void {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > pm.content.size) throw new RangeError(`no range ${from}..${to} in a document of size ${pm.content.size}`)
}

function placesAll(doc: CollabDoc, { doc: pm, mapping }: Pick<ReturnType<typeof readDoc>, 'doc' | 'mapping'>, ranges: ReadonlyArray<{ from: number; to: number }>): Array<Pick<SpecAnchor, 'start' | 'end'>> {
  const fragment = fragmentOf(doc)
  return ranges.map((range) => {
    checkRange(pm, range)
    return {
      start: Y.relativePositionToJSON(startPosition(pm, fragment, mapping, range.from, range.to)),
      end: Y.relativePositionToJSON(absolutePositionToRelativePosition(range.to, fragment, mapping)),
    }
  })
}

/** `anchorAt` of each range, reading the document and its text once. */
function anchorAll(doc: CollabDoc, kind: SpecDocumentKind, ranges: ReadonlyArray<{ from: number; to: number }>): SpecAnchor[] {
  const read = readDoc(doc, kind)
  const t = docText(read.doc)
  const places = placesAll(doc, read, ranges)
  return ranges.map(({ from, to }, i) => {
    const first = indexAt(t, from)
    // The line ending after the last block of the range is not in it.
    let after = indexAt(t, to)
    while (after > first && t.pos[after - 1] === -1) after--
    const quote = {
      // a cut in the middle of an emoji leaves half a character, which no database takes as JSON
      exact: t.text.slice(first, after).replace(/[\uD800-\uDBFF]$/, ''),
      prefix: t.text.slice(Math.max(0, first - SPEC_QUOTE_LIMITS.prefix), first).replace(/^[\uDC00-\uDFFF]/, ''),
      suffix: t.text.slice(after, after + SPEC_QUOTE_LIMITS.suffix).replace(/[\uD800-\uDBFF]$/, ''),
    }
    checkQuote(quote)
    const alike = alikeOf(t, first, quote)
    return { ...places[i]!, quote, ...(alike && { alike }) }
  })
}

export const yjsAdapter: CollabDocAdapter = {
  createDoc() {
    return new Y.Doc()
  },

  fromMarkdown(markdown, kind) {
    const { doc } = parseSpecMarkdown(markdown, kind)
    return prosemirrorJSONToYDoc(specSchema(kind), doc, SPEC_COLLAB_FIELD)
  },

  toMarkdown(doc, kind) {
    // Without meta: the line ending and the final newline are read from the blocks' sources.
    return serializeSpecDoc(projectDoc(doc, kind))
  },

  read(doc, kind) {
    return projectDoc(doc, kind)
  },

  applyMarkdown(doc, markdown, kind, origin) {
    const schema = specSchema(kind)
    const fragment = fragmentOf(doc)
    const { doc: current, meta } = readDoc(doc, kind)
    const said = schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)
    if (kindIsSource(kind)) {
      applySource(doc, current, said, meta, origin)
      return
    }
    // what somebody types right now and the text cannot say stays, as long as the document then says this text
    const kept = withUnsaid(current, said)
    const text = kept === said ? null : serializeSpecDoc(kept)
    const next = text !== null && (text === markdown || text === serializeSpecDoc(said)) ? kept : said
    if (current.eq(next)) return
    doc.transact(() => {
      for (const stage of stagesBetween(current, next)) updateYFragment(doc, fragment, stage, meta)
    }, origin)
  },

  encodeState(doc) {
    return Y.encodeStateAsUpdate(doc)
  },

  applyUpdate(doc, update, origin) {
    Y.applyUpdate(doc, update, origin)
  },

  edit(doc, kind, change, origin) {
    const schema = specSchema(kind)
    const fragment = fragmentOf(doc)
    const { doc: current, meta } = readDoc(doc, kind)
    const tr = EditorState.create({ schema, doc: current }).tr
    change(tr)
    if (!tr.docChanged) return
    try {
      tr.doc.check()
    } catch {
      // ProseMirror's message quotes the content; this one names the node only.
      throw new SpecSerializeError(misfitOf(tr.doc.toJSON() as JSONContent, schema), `the change leaves a document that does not fit the ${kind} schema`)
    }
    doc.transact(() => {
      for (const stage of stagesOfSteps(tr)) updateYFragment(doc, fragment, stage, meta)
    }, origin)
  },

  anchorAt(doc, kind, from, to) {
    return anchorAll(doc, kind, [{ from, to }])[0]!
  },

  anchorsAt(doc, kind, ranges) {
    return anchorAll(doc, kind, ranges)
  },

  placesAt(doc, kind, ranges) {
    return placesAll(doc, readDoc(doc, kind), ranges)
  },

  resolveAnchor(doc, kind, anchor) {
    return resolveAll(doc, kind, [anchor])[0] ?? null
  },

  resolveAnchors(doc, kind, anchors) {
    return resolveAll(doc, kind, anchors)
  },

  unchangedPassages(doc, kind, anchors) {
    return unchangedOf(doc, kind, anchors)
  },

  passagesNow(doc, kind, anchors) {
    return passagesOf(doc, kind, anchors)
  },

  commentPlaces(doc, kind, anchors) {
    return commentPlacesOf(doc, kind, anchors)
  },

  hasArrived(doc, anchors) {
    return arrivedOf(doc, anchors)
  },

  findQuote(doc, kind, quote) {
    return findQuoteInDoc(projectDoc(doc, kind), quote)
  },

  validateUpdate(update, kind, doc) {
    return validate(update, kind, doc)
  },
}
