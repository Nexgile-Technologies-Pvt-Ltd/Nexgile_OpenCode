/**
 * Suggestions in a spec document (SPC-04): pending changes held as marks. Inserted text carries
 * `suggestionInsert { suggestionId }`, text proposed for deletion carries `suggestionDelete { suggestionId }`, and a
 * replacement is both with one id. The Markdown holds the text as if every pending suggestion were rejected
 * (`inline.ts`), so a pending suggestion never reaches an agent, an export or a repository.
 *
 * Plain ProseMirror: the server proposes, accepts and rejects through the CRDT adapter's `edit`, and the browser's
 * Suggesting mode and Suggestions panel read the same marks.
 */
import { Fragment, type Mark, type MarkType, type Node as ProseMirrorNode, type ResolvedPos, type Schema } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { criterionLanguage } from '@nexgile/spec-model/ears-languages'
import { parseInline } from './inline.ts'
import { isSafeHref } from './links.ts'
import { lastBelow, toItems } from './new-items.ts'
import { BLOCK_SUGGESTION_NODES, N } from './nodes.ts'

export const SUGGESTION_KINDS = ['insert', 'delete', 'replace'] as const
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number]
export type SuggestionDecision = 'accept' | 'reject'
export type SuggestionPartKind = 'insert' | 'delete'

/** One run of marked inline content of a suggestion, or one top-level block of a whole-block suggestion. */
export interface SuggestionPart {
  kind: SuggestionPartKind
  from: number
  to: number
  /** A whole top-level block (its `suggestion` attribute): deciding keeps or removes the block itself. */
  block?: true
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
export type SuggestionTargetReason = 'empty' | 'range' | 'not_text' | 'marks_not_allowed' | 'unchanged'

export class SuggestionTargetError extends Error {
  constructor(readonly reason: SuggestionTargetReason) {
    super(
      {
        empty: 'a suggestion needs text to insert or a range to delete',
        range: 'the range is not in the document',
        not_text: 'the text cannot go there',
        marks_not_allowed: 'suggestions cannot change code blocks, raw blocks or front matter',
        unchanged: 'the text is what stands there already, so nothing would change',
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

/** The suggestion a top-level block, or a row of a table, stands for as a whole (its `suggestion` attribute), or null. */
export function blockSuggestionOf(node: ProseMirrorNode): { kind: SuggestionPartKind; id: string } | null {
  const value = node.attrs.suggestion
  const m = typeof value === 'string' ? /^(insert|delete):(.+)$/.exec(value) : null
  return m ? { kind: m[1] as SuggestionPartKind, id: m[2]! } : null
}

/** The text of a whole block as the Suggestions panel shows it: its lines, a leaf as its own text, an embed as its name, a row's cells side by side. */
function blockText(block: ProseMirrorNode): string {
  if (block.type.name === N.specTableRow) return block.children.map((cell) => cell.textBetween(0, cell.content.size, '\n', inlineText)).join(' | ')
  if (block.type.name === N.specEmbed) return String(block.attrs.label || block.attrs.href || '\ufffc')
  if (block.isLeaf) return block.type.name === N.horizontalRule ? '---' : '\ufffc'
  return block.textBetween(0, block.content.size, '\n', (leaf) => {
    if (leaf.type.name === N.specMetaLine) return `${String(leaf.attrs.key ?? '')}: ${String(leaf.attrs.value ?? '')}`
    return inlineText(leaf)
  })
}

function addPart(found: Map<string, Building>, id: string, kind: SuggestionPartKind, from: number, to: number, text: string, block: ProseMirrorNode, whole: boolean): void {
  let b = found.get(id)
  if (!b) {
    b = { s: { id, from, to, parts: [], inserted: '', deleted: '', kind }, blocks: { insert: null, delete: null } }
    found.set(id, b)
  }
  const { s } = b
  const last = s.parts[s.parts.length - 1]
  if (!whole && last && !last.block && last.kind === kind && last.to === from) last.to = to
  else s.parts.push({ kind, from, to, ...(whole ? { block: true as const } : {}) })
  s.from = Math.min(s.from, from)
  s.to = Math.max(s.to, to)
  const lineBreak = b.blocks[kind] !== null && b.blocks[kind] !== block ? '\n' : ''
  b.blocks[kind] = block
  if (kind === 'insert') s.inserted += lineBreak + text
  else s.deleted += lineBreak + text
}

/**
 * Every suggestion whose marks (or whole-block attributes) are in `doc`, in document order (by where each starts).
 * With `only`, that one suggestion (or none). A whole block or row is one part; the marks on its text are not parts again.
 */
export function suggestionsIn(doc: ProseMirrorNode, only?: string): Map<string, SuggestionInDoc> {
  const found = new Map<string, Building>()
  // The suggestions of the whole block being walked and of its row (their own marks inside are that one part).
  const whole: Array<{ kind: SuggestionPartKind; id: string; end: number }> = []
  doc.descendants((node, pos, parent) => {
    while (whole.length > 0 && pos >= whole.at(-1)!.end) whole.pop()
    if (parent === doc || node.type.name === N.specTableRow) {
      const b = blockSuggestionOf(node)
      if (b) {
        whole.push({ ...b, end: pos + node.nodeSize })
        if (only === undefined || b.id === only) addPart(found, b.id, b.kind, pos, pos + node.nodeSize, blockText(node), node, true)
      }
    }
    if (!node.isInline) return true
    for (const mark of node.marks) {
      const kind = suggestionPartKind(mark)
      const id = kind ? suggestionIdOf(mark) : null
      if (!kind || !id || (only !== undefined && id !== only)) continue
      if (whole.some((w) => w.id === id && w.kind === kind)) continue
      addPart(found, id, kind, pos, pos + node.nodeSize, inlineText(node), parent ?? doc, false)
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

/** `node` without what suggestions other than `id` put into it; null when nothing of it is left. */
function withoutOthers(node: ProseMirrorNode, id: string): ProseMirrorNode | null {
  if (node.isInline) return node.marks.some((m) => suggestionPartKind(m) === 'insert' && suggestionIdOf(m) !== id) ? null : node
  if (node.childCount === 0) return node
  const kept: ProseMirrorNode[] = []
  node.forEach((child) => {
    const own = withoutOthers(child, id)
    if (own) kept.push(own)
  })
  return kept.length === 0 ? null : node.copy(Fragment.fromArray(kept))
}

/**
 * Those of `ids` that add to a section whose heading waits in a suggestion that is not among them. Accepted alone, their text would stand where no
 * heading says what it belongs to.
 */
export function withoutTheirHeading(doc: ProseMirrorNode, ids: ReadonlySet<string>): string[] {
  const headings: Array<{ pos: number; addedBy: string | null; removedBy: string | null }> = []
  doc.forEach((node, pos) => {
    if (node.type.name !== N.heading) return
    const suggested = blockSuggestionOf(node)
    const by = (kind: SuggestionPartKind) => (suggested?.kind === kind ? suggested.id : null)
    const added = by('insert')
    // in other words than the one before it, which stands there as long as nobody decided
    headings.push({ pos, addedBy: added !== null && headings.at(-1)?.removedBy === added ? null : added, removedBy: by('delete') })
  })
  return [...suggestionsIn(doc).values()].flatMap((s) => {
    const over = ids.has(s.id) ? headings.findLast((h) => h.pos <= s.from && h.addedBy !== s.id) : undefined
    return over?.addedBy && !ids.has(over.addedBy) ? [s.id] : []
  })
}

/**
 * The text a suggestion in `doc` inserts, as `inserted` has it, without what other pending suggestions propose inside
 * it: a suggestion made on the text of another one is a proposal of its own and changes nothing of that one yet.
 */
export function ownInsertedText(doc: ProseMirrorNode, s: Pick<SuggestionInDoc, 'id' | 'parts'>): string {
  const b: Building = { s: { id: s.id, from: 0, to: 0, parts: [], inserted: '', deleted: '', kind: 'insert' }, blocks: { insert: null, delete: null } }
  const found = new Map([[s.id, b]])
  for (const p of s.parts) {
    if (p.kind !== 'insert') continue
    if (p.block) {
      const block = doc.nodeAt(p.from)
      const own = block && withoutOthers(block, s.id)
      if (own) addPart(found, s.id, 'insert', p.from, p.to, blockText(own), block, true)
      continue
    }
    doc.nodesBetween(p.from, p.to, (node, pos, parent) => {
      if (!node.isInline) return true
      if (withoutOthers(node, s.id)) addPart(found, s.id, 'insert', pos, pos + node.nodeSize, inlineText(node), parent ?? doc, false)
      return false
    })
  }
  return b.s.inserted
}

/**
 * Whether `tr` may have brought a suggestion into its document. False only when each of its steps replaces content
 * with a slice that holds no suggestion mark and no block `suggestion` attribute, as typing, deleting and splitting a
 * block do: such a step keeps or removes the suggestions there were and makes none, so a document without suggestions
 * is still without after it, and the views that list them need not walk it again (SPC-03 AC8: each walk of a 200 KB
 * document is about a millisecond of every key).
 */
export function mayAddSuggestions(tr: Pick<Transaction, 'steps'>): boolean {
  return tr.steps.some((step) => !(step instanceof ReplaceStep) || sliceHasSuggestion(step.slice.content))
}

function sliceHasSuggestion(content: Fragment): boolean {
  let found = false
  content.descendants((node) => {
    if (found) return false
    found = blockSuggestionOf(node) !== null || node.marks.some((mark) => suggestionPartKind(mark) !== null)
    return !found
  })
  return found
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
 * text it proposed to delete; rejecting deletes the inserted text and keeps the other without the mark. A paragraph, a
 * heading, a list item or a row of a table whose whole text an accepted suggestion deletes goes with it, so none of
 * them stays behind empty. False when none of its marks is in the document (the suggestion is outdated).
 *
 * `typed`: a person wrote it in the text. Lines that they added below a list item are items of their own then (`toItems`); a program
 * writes Markdown, where one line break goes on with the item.
 */
export function decideSuggestion(tr: Transaction, id: string, decision: SuggestionDecision, typed = false): boolean {
  const s = suggestionsIn(tr.doc, id).get(id)
  if (!s) return false
  const schema = tr.doc.type.schema
  const keep: SuggestionPartKind = decision === 'accept' ? 'insert' : 'delete'
  // Removing a mark or an attribute moves nothing; the deletions then go from the end, so the earlier positions stay right.
  const words: Range[] = []
  for (const p of s.parts) {
    if (p.kind !== keep) continue
    const holder = decision === 'accept' && !p.block ? insertionAround(tr.doc, p, id) : null
    tr.removeMark(p.from, p.to, suggestionMark(schema, p.kind, id))
    // Accepted inside the text of a suggestion that still waits: the words belong to that one, not yet to the document.
    if (holder) tr.addMark(p.from, p.to, suggestionMark(schema, 'insert', holder))
    if (p.block) tr.setNodeAttribute(p.from, 'suggestion', null)
    else if (typed && decision === 'accept' && !holder) words.push({ from: p.from, to: p.to })
  }
  // A whole block that goes takes its marked text with it; inline parts go as before.
  const going = s.parts.filter((x) => x.kind !== keep)
  const lines = decision === 'accept' ? [...new Set(going.filter((p) => !p.block).map((p) => lineOf(tr.doc.resolve(p.from))))] : []
  const before = tr.steps.length
  for (const p of going.sort((x, y) => y.from - x.from)) tr.delete(p.from, p.to)
  const moved = tr.mapping.slice(before)
  const added = tr.steps.length
  for (const { from, to } of joined(words.map((run) => ({ from: moved.map(run.from, 1), to: moved.map(run.to, -1) }))).reverse()) toItems(tr, from, to)
  const last = tr.mapping.slice(added)
  for (const at of lines.map((pos) => last.map(moved.map(pos), -1)).sort((x, y) => y - x)) deleteEmptyLine(tr, at)
  return true
}

type Range = { from: number; to: number }

/** `ranges` in document order, with those that touch as one. */
function joined(ranges: readonly Range[]): Range[] {
  const out: Range[] = []
  for (const { from, to } of [...ranges].sort((x, y) => x.from - y.from)) {
    const last = out.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else out.push({ from, to })
  }
  return out
}

const within = (p: Range, ranges: readonly Range[]): boolean => ranges.some((r) => r.from <= p.from && p.to <= r.to)

/**
 * The suggestions of `marks` that change nothing but text that those of `ids` take away: once these are accepted there
 * is no text left that they are about, and a replacement would only write its words beside. One that also writes
 * somewhere else is none of them.
 */
export function overtakenBy(marks: ReadonlyMap<string, SuggestionInDoc>, ids: ReadonlySet<string>): string[] {
  const all = [...marks.values()]
  const gone = joined(all.filter((s) => ids.has(s.id)).flatMap((s) => s.parts.filter((p) => p.kind === 'delete')))
  if (gone.length === 0) return []
  // the words of a replacement stand behind the text it replaces, or behind the words of another one of that text
  const places = joined([...gone, ...all.flatMap((s) => s.parts.filter((p) => p.kind === 'insert'))]).filter((place) => gone.some((g) => within(g, [place])))
  return all.filter((s) => !ids.has(s.id) && s.kind !== 'insert' && s.parts.every((p) => within(p, p.kind === 'delete' ? gone : places))).map((s) => s.id)
}

/**
 * Those of `ids` that write other words for the same text as another one of them: accepted together, all of their words
 * would stand there. Two that only delete the same text are none. Words that one writes inside text which another one
 * takes away are: they would go with it, or stand alone where it was. A deletion of nothing but such words is none, since
 * it is about them.
 */
export function rivalsAmong(marks: ReadonlyMap<string, SuggestionInDoc>, ids: Iterable<string>): Set<string> {
  const taken = [...ids]
    .flatMap((id) => {
      const s = marks.get(id)
      // `behind`: whose struck text the words stand behind, and `run`: the words that stand there one after the other
      return s ? s.parts.map((p) => ({ ...p, id, writes: s.kind === 'replace', behind: new Set<string>(), run: new Set([id]) })) : []
    })
    .sort((x, y) => x.from - y.from || y.to - x.to)
  type Taken = (typeof taken)[number]
  const out = new Set<string>()
  const compete = (...them: string[]) => them.forEach((id) => out.add(id))
  const isInside = (words: Taken, gone: Taken) => within(words, [gone]) && !within(gone, [words])
  // those that may still reach into the next part, or end where it begins
  let open: Taken[] = []
  for (const part of taken) {
    open = open.filter((o) => o.to >= part.from)
    for (const o of open) {
      if (o.to === part.from) {
        if (o.block || part.block || o.kind === part.kind && o.kind === 'delete') continue
        if (part.kind === 'delete') {
          if (o.behind.has(part.id)) compete(part.id, ...[...o.run].filter((id) => id !== part.id))
        } else if (o.kind === 'delete') part.behind.add(o.id)
        else {
          o.behind.forEach((id) => part.behind.add(id))
          o.run.forEach((id) => part.run.add(id))
        }
      } else if (o.id === part.id || (o.kind === 'insert' && part.kind === 'insert')) continue
      else if (o.kind === part.kind ? o.writes || part.writes : o.kind === 'insert' ? isInside(o, part) : isInside(part, o)) compete(o.id, part.id)
    }
    open.push(part)
  }
  return out
}

/** The other suggestion whose inserted text stands right before and right after the inline part `p` of `id`, or null. */
function insertionAround(doc: ProseMirrorNode, p: SuggestionPart, id: string): string | null {
  const line = doc.resolve(p.from).parent
  const start = doc.resolve(p.from).start()
  const other = (node: ProseMirrorNode): string | null => {
    const mark = node.marks.find((m) => suggestionPartKind(m) === 'insert' && suggestionIdOf(m) !== id)
    return mark ? suggestionIdOf(mark) : null
  }
  const own = (node: ProseMirrorNode) => node.marks.some((m) => suggestionPartKind(m) === 'insert' && suggestionIdOf(m) === id)
  let before: string | null = null
  let after: string | null | undefined
  let replaces: string | null = null
  line.forEach((node, offset) => {
    const at = start + offset
    if (at + node.nodeSize <= p.from) {
      before = other(node)
      // the text this suggestion deletes is the text its words replace
      replaces = node.marks.some((m) => suggestionPartKind(m) === 'delete' && suggestionIdOf(m) === id) ? before : null
    } else if (at >= p.to && after === undefined && !own(node)) after = other(node)
  })
  return replaces ?? (before !== null && before === after ? before : null)
}

/** The place of the line a position is in: its paragraph or heading, in a table its row. */
const lineOf = ($at: ResolvedPos): number => (isRow($at.node($at.depth - 1)) ? $at.before($at.depth - 1) : $at.before())
const isRow = (node: ProseMirrorNode | null) => node?.type.name === N.specTableRow

/** What goes when the only thing it holds goes. A table's cell is not one: its row needs it. */
const GOES_WHEN_EMPTY: ReadonlySet<string> = new Set([N.blockquote, N.bulletList, N.orderedList, N.listItem, N.specTaskList, N.specTaskItem])

/** A rule's own ID at the start of its item: `REQ-PAY-003: …`. */
const RULE_ID = /^\p{Lu}[\p{Lu}\p{N}]*(?:-[\p{Lu}\p{N}]+)*-\d+\b/u
/** Whether an item is named by its ID, or, in a numbered list, by its number: a criterion, and no step of a sequence. */
export const isNamedItem = (text: string, numbered: boolean): boolean => RULE_ID.test(text) || (numbered && criterionLanguage(text) !== null)

/** The number each item of an ordered list has in the Markdown: the first is the list's, a new one goes on from the one before it. */
export function numbersOf(list: ProseMirrorNode): number[] {
  const out: number[] = []
  list.forEach((item, _offset, i) => out.push(i === 0 ? Number(list.attrs.start ?? 1) : typeof item.attrs.number === 'number' ? item.attrs.number : out[i - 1]! + 1))
  return out
}

/** The lines of a task list that go with the line at `$at.index()`: what says something about it (`_Quality target: …_`); null when others stand below it. */
function goingLines($at: ResolvedPos): { from: number; to: number } | null {
  const list = $at.parent
  const [index, last] = [$at.index(), lastBelow(list, $at.index(), (line) => line.type.name === N.specMetaLine)]
  if (lastBelow(list, index) > last) return null
  return { from: $at.pos, to: $at.pos + list.children.slice(index, last + 1).reduce((size, line) => size + line.nodeSize, 0) }
}

/** Deletes the paragraph, heading, line or row at `at` when it holds nothing, with the list item, list and quote that then hold nothing. */
function deleteEmptyLine(tr: Transaction, at: number): void {
  const line = tr.doc.nodeAt(at)
  // the first row names the columns, so it stays
  if (line && isRow(line) && tr.doc.resolve(at).index() > 0 && line.children.every((cell) => cell.content.size === 0)) {
    tr.delete(at, at + line.nodeSize)
    return
  }
  if (!line || line.content.size > 0) return
  const $at = tr.doc.resolve(at)
  let depth = $at.depth
  if (line.type.name === N.specListLine || line.type.name === N.specTaskItem) {
    const going = goingLines($at)
    if (!going) return
    if (going.to - going.from < $at.parent.content.size) {
      tr.delete(going.from, going.to)
      return
    }
    depth--
  } else if (line.type.name !== N.paragraph && line.type.name !== N.heading) return
  while (depth > 0 && $at.node(depth).childCount === 1 && GOES_WHEN_EMPTY.has($at.node(depth).type.name)) depth--
  const index = $at.index(depth)
  // an item whose sub-list stays keeps its empty line, and so does a cell
  if (!$at.node(depth).canReplace(index, index + 1)) return
  const from = depth === $at.depth ? at : $at.before(depth + 1)
  const list = $at.node(depth)
  // a list counts from its own start: without its first criterion it starts at the number that the next one has
  const next = index === 0 && list.type.name === N.orderedList && list.childCount > 1 && isNamedItem(list.child(1).textContent, true) ? numbersOf(list)[1] : undefined
  tr.delete(from, from + list.child(index).nodeSize)
  if (next !== undefined) tr.setNodeAttribute($at.before(depth), 'start', next)
}

/** Proposes under `id` that the row at `pos` goes; the first one names the columns, and one that waits already is another suggestion's. */
export function proposeRowDeletion(tr: Transaction, id: string, pos: number): void {
  const row = tr.doc.nodeAt(pos)
  if (!row || !isRow(row) || tr.doc.resolve(pos).index() === 0 || blockSuggestionOf(row)) throw new SuggestionTargetError('range')
  tr.setNodeAttribute(pos, 'suggestion', `delete:${id}`)
  tr.addMark(pos, pos + row.nodeSize, suggestionMark(tr.doc.type.schema, 'delete', id))
}

/** Proposes under `id` that `rows` are added at `pos`, below a row of their table. */
export function proposeRowInsertion(tr: Transaction, id: string, pos: number, rows: readonly ProseMirrorNode[]): void {
  const $at = tr.doc.resolve(pos)
  if (rows.length === 0) throw new SuggestionTargetError('empty')
  if (!isRow($at.nodeBefore) || !rows.every(isRow)) throw new SuggestionTargetError('range')
  const content = Fragment.fromArray(rows.map((row) => row.type.create({ ...row.attrs, suggestion: `insert:${id}` }, row.content)))
  tr.insert(pos, content)
  tr.addMark(pos, pos + content.size, suggestionMark(tr.doc.type.schema, 'insert', id))
}

/**
 * A suggestion of whole top-level blocks (SAG-01's agent jobs): the blocks between `from` and `to` (positions between
 * top-level blocks; equal for none) are proposed for deletion, and `blocks` are inserted at `to`. Each such block
 * carries the suggestion in its `suggestion` attribute (`delete:<id>`, `insert:<id>`) and on every piece of its text
 * that takes marks, so the editor shows it as any suggestion; a block whose text takes no marks (a code block, a table
 * kept as raw Markdown, a horizontal rule, a task's `_Requirements:_` line) is still proposed whole. The Markdown leaves
 * an inserted block out while it is pending; accepting or rejecting keeps or removes each block whole.
 */
export interface ProposedBlockSuggestion {
  id: string
  from: number
  to: number
  /** Top-level blocks of the document's schema (for example from `parseSpecMarkdown`). */
  blocks: readonly ProseMirrorNode[]
}

/**
 * Whether a top-level block can stand for a whole-block suggestion: a block of `BLOCK_SUGGESTION_NODES`, not one
 * already, and (to be inserted) not empty. An empty paragraph among deleted blocks goes with them.
 */
function wholeBlockRefusal(block: ProseMirrorNode, inserted: boolean): SuggestionTargetReason | null {
  if (!BLOCK_SUGGESTION_NODES.includes(block.type.name)) return 'marks_not_allowed'
  if (blockSuggestionOf(block)) return 'range'
  if (inserted && !block.isLeaf && block.childCount === 0) return 'empty'
  return null
}

/**
 * Writes a whole-block suggestion into `tr`. Throws `SuggestionTargetError`: `range` when `from` or `to` is not
 * between two top-level blocks or a block in the range is another whole-block suggestion's, `empty` when it would
 * neither delete nor insert anything or a block to insert is empty, `marks_not_allowed` for front matter or a node
 * that is not a top-level block, `not_text` when the blocks cannot go there (before front matter).
 */
export function proposeBlockSuggestion(tr: Transaction, input: ProposedBlockSuggestion): void {
  const { id, from, to, blocks } = input
  const doc = tr.doc
  const schema = doc.type.schema
  if (!id) throw new SuggestionTargetError('empty')
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > doc.content.size) throw new SuggestionTargetError('range')
  if (doc.resolve(from).depth !== 0 || doc.resolve(to).depth !== 0) throw new SuggestionTargetError('range')
  if (from === to && blocks.length === 0) throw new SuggestionTargetError('empty')
  const deleted: { pos: number; node: ProseMirrorNode }[] = []
  let refused: SuggestionTargetReason | null = null
  doc.nodesBetween(from, to, (block, pos) => {
    refused ??= wholeBlockRefusal(block, false)
    deleted.push({ pos, node: block })
    return false
  })
  for (const block of blocks) refused ??= wholeBlockRefusal(block, true)
  if (refused) throw new SuggestionTargetError(refused)
  const inserted = blocks.map((block) => block.type.create({ ...block.attrs, suggestion: `insert:${id}` }, block.content, block.marks))
  const content = Fragment.fromArray(inserted)
  const $at = doc.resolve(to)
  if (!doc.canReplace($at.index(), $at.index(), content)) throw new SuggestionTargetError('not_text')
  for (const d of deleted) tr.setNodeAttribute(d.pos, 'suggestion', `delete:${id}`)
  if (from < to) tr.addMark(from, to, suggestionMark(schema, 'delete', id))
  if (content.size > 0) {
    tr.insert(to, content)
    tr.addMark(to, to + content.size, suggestionMark(schema, 'insert', id))
  }
}

/**
 * One suggestion that inserts a short plain text at several places (RUL-1: the ids of a feature's rules): accepted or
 * rejected as one. `at`: positions inside text blocks, any order. The text takes no formatting of its neighbours.
 */
export function proposeInsertions(tr: Transaction, input: { id: string; at: ReadonlyArray<{ pos: number; text: string }> }): void {
  if (input.at.length === 0 || input.at.some((p) => p.text === '')) throw new SuggestionTargetError('empty')
  const schema = tr.doc.type.schema
  const mark = suggestionMark(schema, 'insert', input.id)
  // from the end, so that the earlier positions stay right
  for (const { pos, text } of [...input.at].sort((a, b) => b.pos - a.pos)) {
    if (!Number.isInteger(pos) || pos < 0 || pos > tr.doc.content.size) throw new SuggestionTargetError('range')
    const $at = tr.doc.resolve(pos)
    if (!$at.parent.inlineContent) throw new SuggestionTargetError('not_text')
    if (!$at.parent.type.allowsMarkType(mark.type)) throw new SuggestionTargetError('marks_not_allowed')
    tr.insert(pos, schema.text(text, [mark]))
  }
}

/**
 * What `proposeSuggestion` writes: for `insert` the text goes at `to` (`from` counts with `afterOthers` alone); `replace` deletes
 * `from..to` and inserts after it.
 */
export interface ProposedSuggestion {
  id: string
  kind: SuggestionKind
  from: number
  to: number
  /** The text to insert (insert and replace); a line break stays in the text (a soft line break in the Markdown). */
  text?: string
  /** `text` as it is to stand, with its formatting: it takes none of its place then. */
  nodes?: readonly ProseMirrorNode[]
  /** A program wrote `text` as Markdown: names in backticks become code, a link a link. A person's text stays as typed. */
  markdown?: boolean
  /** `from..to` is a quote, and an insertion comes after what others suggested to insert there already (`afterInsertions`). */
  afterOthers?: boolean
}

/** A text and the formatting its words brought along. */
interface FormattedText {
  text: string
  runs: { from: number; to: number; marks: readonly Mark[] }[]
}

/**
 * `markdown` as words with their formatting; null when it holds more than words (a picture, a hard line break) or nothing
 * formatted. `upright`: it replaces a line of guidance, whose italics a program copies (`replacementNodes`).
 */
function formattedText(schema: Schema, markdown: string, upright: boolean): FormattedText | null {
  const out: FormattedText = { text: '', runs: [] }
  for (const node of parseInline(markdown)) {
    if (node.type !== N.text || !node.text) return null
    const marks = (node.marks ?? []).filter((m) => (m.type === N.link ? isSafeHref(String(m.attrs?.href ?? '')) : !(upright && m.type === N.italic))).map((m) => schema.markFromJSON(m))
    if (marks.length > 0) out.runs.push({ from: out.text.length, to: out.text.length + node.text.length, marks })
    out.text += node.text
  }
  return out.text === markdown ? null : out
}

/** `nodes`, whose text is `formatted.text`, with the formatting of its runs on top of their own. */
function withRuns(nodes: readonly ProseMirrorNode[], formatted: FormattedText): ProseMirrorNode[] {
  const out: ProseMirrorNode[] = []
  let at = 0
  for (const node of nodes) {
    const start = at
    at += node.text!.length
    const cuts = [start, ...formatted.runs.flatMap((run) => [run.from, run.to]).filter((cut) => cut > start && cut < at), at]
    for (let i = 1; i < cuts.length; i++) {
      const own = formatted.runs.find((run) => run.from <= cuts[i - 1]! && run.to >= cuts[i]!)?.marks ?? []
      if (cuts[i]! > cuts[i - 1]!) out.push(node.type.schema.text(node.text!.slice(cuts[i - 1]! - start, cuts[i]! - start), own.reduce((marks, m) => m.addToSet(marks), node.marks)))
    }
  }
  return out
}

/** Whether the range is a line of guidance: a paragraph all in italics, replaced whole. */
function isGuidanceLine(doc: ProseMirrorNode, from: number, to: number): boolean {
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  const block = $from.parent
  if (block.type.name !== N.paragraph || !$from.sameParent($to) || $from.parentOffset !== 0 || $to.parentOffset !== block.content.size) return false
  let guidance = block.childCount > 0
  block.forEach((child) => {
    if (!child.isText || !child.marks.some((m) => m.type.name === N.italic)) guidance = false
  })
  return guidance
}

/** Whether `text` stands at `at` in `words` on its own, not as a part of a longer word. */
function isWholeWord(words: string, at: number, text: string): boolean {
  const joins = (a: string | undefined, b: string | undefined) => !!a && !!b && /[\p{L}\p{N}_]/u.test(a) && /[\p{L}\p{N}_]/u.test(b)
  return !joins(words[at - 1], text[0]) && !joins(text.at(-1), words[at + text.length])
}

/**
 * The text of a replacement with its formatting. It takes what the whole range has. Words that only a part of the range
 * had formatted (a name of the code, a link) keep that where the new text has them again, in the same order; the rest of
 * the new text does not take it. What replaces a line of guidance is the section's text, so it is not in italics (BRN-3.3).
 */
function replacementNodes(doc: ProseMirrorNode, from: number, to: number, text: string, inserted: Mark): ProseMirrorNode[] {
  const runs: { text: string; marks: readonly Mark[] }[] = []
  let common: readonly Mark[] | null = null
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true
    const marks = node.marks.filter((m) => !isSuggestionMark(m))
    common = common ? common.filter((m) => m.isInSet(marks)) : marks
    if (node.isText) runs.push({ text: node.text!.slice(Math.max(0, from - pos), to - pos).trim(), marks })
    return false
  })
  const all: readonly Mark[] = common ?? []
  const base = inserted.addToSet(isGuidanceLine(doc, from, to) ? all.filter((m) => m.type.name !== N.italic) : all)
  const nodes: ProseMirrorNode[] = []
  let written = 0
  for (const run of runs) {
    const own = run.marks.filter((m) => !m.isInSet(all))
    if (own.length === 0 || !/[\p{L}\p{N}]/u.test(run.text)) continue
    let at = text.indexOf(run.text, written)
    while (at >= 0 && !isWholeWord(text, at, run.text)) at = text.indexOf(run.text, at + 1)
    if (at < 0) continue
    if (at > written) nodes.push(doc.type.schema.text(text.slice(written, at), base))
    nodes.push(doc.type.schema.text(run.text, own.reduce((marks, m) => m.addToSet(marks), base)))
    written = at + run.text.length
  }
  if (written < text.length) nodes.push(doc.type.schema.text(text.slice(written), base))
  return nodes
}

/** What a replacement puts in: its words with the formatting of the range (`replacementNodes`) and their own. */
function replacement(doc: ProseMirrorNode, input: Pick<ProposedSuggestion, 'from' | 'to' | 'markdown'> & { text: string }, mark: Mark): ProseMirrorNode[] {
  const formatted = input.markdown ? formattedText(doc.type.schema, input.text, isGuidanceLine(doc, input.from, input.to)) : null
  const nodes = replacementNodes(doc, input.from, input.to, formatted?.text ?? input.text, mark)
  return formatted ? withRuns(nodes, formatted) : nodes
}

/** The words of a replacement with the formatting of the text that they replace, for `ProposedSuggestion.nodes`. */
export function replacementOf(doc: ProseMirrorNode, input: { from: number; to: number; text: string }): ProseMirrorNode[] {
  return replacement(doc, input, suggestionMark(doc.type.schema, 'insert', 'none')).map((node) => node.mark(node.marks.filter((m) => !isSuggestionMark(m))))
}

/** What an insertion puts in at `$at`: its words with the formatting that stands there and their own. */
function inserted($at: ResolvedPos, input: Pick<ProposedSuggestion, 'markdown'> & { text: string }, mark: Mark): ProseMirrorNode[] {
  const schema = $at.doc.type.schema
  const formatted = input.markdown ? formattedText(schema, input.text, false) : null
  const nodes = [schema.text(formatted?.text ?? input.text, mark.addToSet($at.marks().filter((m) => !isSuggestionMark(m))))]
  return formatted ? withRuns(nodes, formatted) : nodes
}

/**
 * Where the insertions end that wait right behind the quote `from..to`: two sentences for one quote keep the order they were suggested
 * in, as new blocks do (`afterBlock` in `new-lines.ts`). An insertion that the quote ends in goes on behind it, and is not "there".
 */
function afterInsertions(doc: ProseMirrorNode, from: number, to: number): number {
  const insertionsOf = (node: ProseMirrorNode) => node.marks.filter((m) => suggestionPartKind(m) === 'insert').map(suggestionIdOf)
  const around = new Set<string | null>()
  doc.nodesBetween(from, to, (node) => {
    if (node.isInline) for (const id of insertionsOf(node)) around.add(id)
  })
  let end = to
  for (let next = doc.resolve(end).nodeAfter; next?.isInline; next = doc.resolve(end).nodeAfter) {
    const ids = insertionsOf(next)
    if (ids.length === 0 || ids.some((id) => around.has(id))) break
    end += next.nodeSize
  }
  return end
}

/** Whether a replacement would leave the text as it stands, its formatting too: nobody could decide on it. */
export function replacesNothing(doc: ProseMirrorNode, input: Pick<ProposedSuggestion, 'from' | 'to' | 'text' | 'markdown'>): boolean {
  const { from, to, text } = input
  if (!text || from >= to || !doc.resolve(from).sameParent(doc.resolve(to)) || !doc.resolve(from).parent.inlineContent) return false
  const plain = (nodes: readonly ProseMirrorNode[]) => Fragment.fromArray(nodes.map((n) => n.mark(n.marks.filter((m) => !isSuggestionMark(m)))))
  return plain(replacement(doc, { ...input, text }, suggestionMark(doc.type.schema, 'insert', 'none'))).eq(plain(doc.slice(from, to).content.content))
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
    const mark = suggestionMark(schema, 'insert', id)
    // Text nodes only, line breaks included (a soft line break once accepted): the CRDT keeps marks on text only, so a
    // hard break node would lose its mark and show in the Markdown while the suggestion is pending.
    const content = Fragment.fromArray(input.nodes ? input.nodes.map((node) => node.mark(mark.addToSet(node.marks))) : kind === 'replace' ? replacement(tr.doc, { ...input, text }, mark) : inserted($at, { ...input, text }, mark))
    const at = kind === 'insert' && input.afterOthers ? afterInsertions(tr.doc, input.from, to) : to
    const index = tr.doc.resolve(at).index()
    if (!$at.parent.canReplace(index, index, content)) throw new SuggestionTargetError('not_text')
    tr.insert(at, content)
  }
}
