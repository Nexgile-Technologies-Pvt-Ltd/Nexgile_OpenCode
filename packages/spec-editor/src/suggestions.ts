/**
 * Suggestions in a spec document (SPC-04): pending changes held as marks. Inserted text carries
 * `suggestionInsert { suggestionId }`, text proposed for deletion carries `suggestionDelete { suggestionId }`, and a
 * replacement is both with one id. The Markdown holds the text as if every pending suggestion were rejected
 * (`inline.ts`), so a pending suggestion never reaches an agent, an export or a repository.
 *
 * Plain ProseMirror: the server proposes, accepts and rejects through the CRDT adapter's `edit`, and the browser's
 * Suggesting mode and Suggestions panel read the same marks.
 */
import { Fragment, type Mark, type MarkType, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { N } from './nodes.ts'

export const SUGGESTION_KINDS = ['insert', 'delete', 'replace'] as const
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number]
export type SuggestionDecision = 'accept' | 'reject'
export type SuggestionPartKind = 'insert' | 'delete'

/** One run of marked inline content of a suggestion. */
export interface SuggestionPart {
  kind: SuggestionPartKind
  from: number
  to: number
}

/** A suggestion as its marks are in a document. */
export interface SuggestionInDoc {
  id: string
  /** The start of its first part and the end of its last (document order). */
  from: number
  to: number
  parts: SuggestionPart[]
  /** The text its insertions add, and the text it proposes to delete; parts in different blocks are joined by a line break. */
  inserted: string
  deleted: string
  kind: SuggestionKind
}

/** Why a suggestion cannot be put where it was asked. */
export type SuggestionTargetReason = 'empty' | 'range' | 'not_text' | 'marks_not_allowed'

export class SuggestionTargetError extends Error {
  constructor(readonly reason: SuggestionTargetReason) {
    super(
      {
        empty: 'a suggestion needs text to insert or a range to delete',
        range: 'the range is not in the document',
        not_text: 'the text cannot go there',
        marks_not_allowed: 'suggestions cannot change code blocks, raw blocks or front matter',
      }[reason],
    )
    this.name = 'SuggestionTargetError'
  }
}

/** The part kind of a mark, or null for a mark that is not a suggestion's. */
export function suggestionPartKind(mark: Mark): SuggestionPartKind | null {
  if (mark.type.name === N.suggestionInsert) return 'insert'
  if (mark.type.name === N.suggestionDelete) return 'delete'
  return null
}

/** The suggestion id of a suggestion mark (null for another mark or one without an id). */
export function suggestionIdOf(mark: Mark): string | null {
  if (!suggestionPartKind(mark)) return null
  const id = mark.attrs.suggestionId
  return typeof id === 'string' && id.length > 0 ? id : null
}

export function isSuggestionMark(mark: Mark): boolean {
  return suggestionPartKind(mark) !== null
}

function markTypeOf(schema: Schema, kind: SuggestionPartKind): MarkType {
  const type = schema.marks[kind === 'insert' ? N.suggestionInsert : N.suggestionDelete]
  if (!type) throw new Error(`the schema has no ${kind === 'insert' ? N.suggestionInsert : N.suggestionDelete} mark`)
  return type
}

/** The mark of one part kind of suggestion `id`. */
export function suggestionMark(schema: Schema, kind: SuggestionPartKind, id: string): Mark {
  return markTypeOf(schema, kind).create({ suggestionId: id })
}

/** The text an inline node stands for: its text, a line break for a hard break, U+FFFC for another leaf (an image). */
function inlineText(node: ProseMirrorNode): string {
  if (node.isText) return node.text ?? ''
  return node.type.name === N.hardBreak ? '\n' : '￼'
}

interface Building {
  s: SuggestionInDoc
  /** The block of the last insertion and deletion part, so a part in another block starts on a new line. */
  blocks: { insert: ProseMirrorNode | null; delete: ProseMirrorNode | null }
}

/**
 * Every suggestion whose marks are in `doc`, in document order (by where each starts). With `only`, that one
 * suggestion (or none).
 */
export function suggestionsIn(doc: ProseMirrorNode, only?: string): Map<string, SuggestionInDoc> {
  const found = new Map<string, Building>()
  doc.descendants((node, pos, parent) => {
    if (!node.isInline) return true
    for (const mark of node.marks) {
      const kind = suggestionPartKind(mark)
      const id = kind ? suggestionIdOf(mark) : null
      if (!kind || !id || (only !== undefined && id !== only)) continue
      let b = found.get(id)
      if (!b) {
        b = { s: { id, from: pos, to: pos + node.nodeSize, parts: [], inserted: '', deleted: '', kind }, blocks: { insert: null, delete: null } }
        found.set(id, b)
      }
      const { s } = b
      const last = s.parts[s.parts.length - 1]
      if (last && last.kind === kind && last.to === pos) last.to = pos + node.nodeSize
      else s.parts.push({ kind, from: pos, to: pos + node.nodeSize })
      s.to = Math.max(s.to, pos + node.nodeSize)
      const block = parent ?? doc
      const lineBreak = b.blocks[kind] !== null && b.blocks[kind] !== block ? '\n' : ''
      b.blocks[kind] = block
      if (kind === 'insert') s.inserted += lineBreak + inlineText(node)
      else s.deleted += lineBreak + inlineText(node)
    }
    return false
  })
  const out = new Map<string, SuggestionInDoc>()
  for (const { s } of [...found.values()].sort((x, y) => x.s.from - y.s.from)) {
    s.kind = s.inserted && s.deleted ? 'replace' : s.inserted ? 'insert' : 'delete'
    out.set(s.id, s)
  }
  return out
}

/** The ids of the suggestions at a position: the marks of the inline nodes before and after it. */
export function suggestionIdsAt(doc: ProseMirrorNode, pos: number): string[] {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  const ids = new Set<string>()
  for (const node of [$pos.nodeBefore, $pos.nodeAfter]) {
    for (const mark of node?.marks ?? []) {
      const id = suggestionIdOf(mark)
      if (id) ids.add(id)
    }
  }
  return [...ids]
}

/**
 * Accepts or rejects suggestion `id` in `tr`: accepting keeps its inserted text without the mark and deletes the
 * text it proposed to delete; rejecting deletes the inserted text and keeps the other without the mark. False when
 * none of its marks is in the document (the suggestion is outdated).
 */
export function decideSuggestion(tr: Transaction, id: string, decision: SuggestionDecision): boolean {
  const s = suggestionsIn(tr.doc, id).get(id)
  if (!s) return false
  const schema = tr.doc.type.schema
  const keep: SuggestionPartKind = decision === 'accept' ? 'insert' : 'delete'
  // Removing a mark moves nothing; the deletions then go from the end, so the earlier positions stay right.
  for (const p of s.parts) if (p.kind === keep) tr.removeMark(p.from, p.to, suggestionMark(schema, p.kind, id))
  for (const p of s.parts.filter((x) => x.kind !== keep).sort((x, y) => y.from - x.from)) tr.delete(p.from, p.to)
  return true
}

/** What `proposeSuggestion` writes: for `insert` the text goes at `to` (`from` is ignored); `replace` deletes `from..to` and inserts after it. */
export interface ProposedSuggestion {
  id: string
  kind: SuggestionKind
  from: number
  to: number
  /** The text to insert (insert and replace); a line break stays in the text (a soft line break in the Markdown). */
  text?: string
}

/** The marks of the first inline node of a range (the text a replacement takes the formatting of). */
function marksOfRange(doc: ProseMirrorNode, from: number, to: number): readonly Mark[] {
  let marks: readonly Mark[] | null = null
  doc.nodesBetween(from, to, (node) => {
    if (marks) return false
    if (node.isInline) {
      marks = node.marks
      return false
    }
    return true
  })
  return marks ?? []
}

/**
 * Writes the marks (and inserted text) of a new suggestion into `tr`. Throws `SuggestionTargetError` when it cannot
 * be put there: an empty range or text, a range outside the document, a place that holds no text, or a block that
 * takes no marks (a code block, a raw block, front matter).
 */
export function proposeSuggestion(tr: Transaction, input: ProposedSuggestion): void {
  const { id, kind } = input
  const text = input.text ?? ''
  const doc = tr.doc
  const schema = doc.type.schema
  const from = kind === 'insert' ? input.to : input.from
  const to = input.to
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > doc.content.size) throw new SuggestionTargetError('range')
  if (kind !== 'insert' && from === to) throw new SuggestionTargetError('empty')
  if (kind !== 'delete' && text === '') throw new SuggestionTargetError('empty')
  if (kind !== 'insert') {
    const del = markTypeOf(schema, 'delete')
    let marked = 0
    let refused = false
    doc.nodesBetween(from, to, (node, _pos, parent) => {
      if (!node.isInline) return true
      if (parent && !parent.type.allowsMarkType(del)) refused = true
      else marked++
      return false
    })
    if (refused) throw new SuggestionTargetError('marks_not_allowed')
    if (marked === 0) throw new SuggestionTargetError('empty')
    tr.addMark(from, to, suggestionMark(schema, 'delete', id))
  }
  if (kind !== 'delete') {
    const $at = tr.doc.resolve(to)
    if (!$at.parent.inlineContent) throw new SuggestionTargetError('not_text')
    if (!$at.parent.type.allowsMarkType(markTypeOf(schema, 'insert'))) throw new SuggestionTargetError('marks_not_allowed')
    const base = (kind === 'replace' ? marksOfRange(tr.doc, from, to) : $at.marks()).filter((m) => !isSuggestionMark(m))
    const marks = suggestionMark(schema, 'insert', id).addToSet(base)
    // One text node, line breaks included (a soft line break once accepted): the CRDT keeps marks on text only, so a
    // hard break node would lose its mark and show in the Markdown while the suggestion is pending.
    const content = Fragment.from(schema.text(text, marks))
    const index = $at.index()
    if (!$at.parent.canReplace(index, index, content)) throw new SuggestionTargetError('not_text')
    tr.insert(to, content)
  }
}
