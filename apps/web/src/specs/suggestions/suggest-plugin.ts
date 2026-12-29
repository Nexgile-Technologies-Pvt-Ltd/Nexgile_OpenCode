/**
 * Suggesting mode for people who may write (SPC-04 step 3): what they type becomes `suggestionInsert` text and what
 * they delete stays in the document with a `suggestionDelete` mark, written straight into the shared document like
 * any edit of theirs. The record of a new suggestion is registered with its first mark (`registrar.ts`).
 *
 * - The editor's dispatch is wrapped while Suggesting is on (`installSuggestWriter`): a person's change is rewritten
 *   by `trackTransaction` before any plugin sees it, so the shared document never holds the plain edit. Changes from
 *   the shared document (other people, the person's own undo) pass unchanged.
 * - One suggestion per run of typing: the same id while the caret stays in it and less than 30 s pass since its last
 *   keystroke (`SUGGESTION_MERGE_MS`), else a new one. What the person changes in the words of an own suggestion that
 *   nobody decided belongs to it, however old it is.
 * - Deleting your own pending insertion removes it; deleting text already proposed for deletion leaves it as it is;
 *   deleting across paragraphs keeps the paragraphs and marks their text.
 * - Text only: a formatting change (bold, a heading level, a task's state) is refused with
 *   `specs.suggestions.refused.formatting`, a new paragraph is a line break in the text (Enter), a paste or drop of
 *   several paragraphs is its text with line breaks, and code blocks, raw blocks and front matter cannot be changed
 *   (`specs.suggestions.refused.code`). Input rules (`## ` makes a heading) do not run.
 */
import type { Editor } from '@tiptap/core'
import { Fragment, Slice, type MarkType, type Node as ProseMirrorNode, type NodeType } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import type { EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { N, ownAround, SPEC_QUOTE_LIMITS, suggestionIdsAt, suggestionsIn, type SuggestionKind } from '@nexgile/spec-editor'
import { typeOverHint } from '../editor/hints'
import { indentOf } from '../editor/line-breaks'
import { beforeWord, marksOfWriting } from './beside-struck'

/** Keystrokes of one person go into one suggestion while the caret stays in it and less than this passes. */
export const SUGGESTION_MERGE_MS = 30_000

/** Why a change cannot be suggested. */
export type SuggestRefusal = 'formatting' | 'tick' | 'structure' | 'pasted' | 'code'

/** Set on the transactions this file writes, so they are not tracked again. */
export const SUGGEST_TRACKED_META = 'specSuggestTracked'

export interface TrackOptions {
  /** The suggestion the change goes into. */
  id: string
  /** Suggestions of this person: deleting their pending insertion removes it instead of marking it. */
  mine: ReadonlySet<string>
}

export type TrackResult = { tr: Transaction; refusedDeletion: boolean; marked: boolean } | { refused: SuggestRefusal }

/** What a change of the form is: a box that was ticked or emptied, or anything else that is no text. */
export function formOf(tr: Transaction): 'formatting' | 'tick' {
  const states = (doc: Transaction['doc']) => {
    const all: unknown[] = []
    doc.descendants((node) => void (node.type.name === N.specTaskItem && all.push(node.attrs.state)))
    return all
  }
  const [before, after] = [states(tr.before), states(tr.doc)]
  return before.length === after.length && before.some((state, i) => state !== after[i]) ? 'tick' : 'formatting'
}

/** A change of the person's (not one from the shared document, and not one this file wrote). */
export function isPersonEdit(tr: Transaction): boolean {
  return tr.docChanged && tr.getMeta(ySyncPluginKey) === undefined && tr.getMeta(SUGGEST_TRACKED_META) === undefined
}

function suggestionTypes(state: EditorState): { ins: MarkType; del: MarkType } {
  const ins = state.schema.marks[N.suggestionInsert]
  const del = state.schema.marks[N.suggestionDelete]
  if (!ins || !del) throw new Error('the schema has no suggestion marks')
  return { ins, del }
}

interface Kept {
  slice: Slice
  /** Text that cannot carry a deletion mark (a code block) was put back as it was. */
  refused: boolean
  /** Some text got the deletion mark. */
  marked: boolean
}

/**
 * What of a deleted slice stays in the document: text gets the deletion mark of `id`; the person's own pending
 * insertions go; text already proposed for deletion, leaves (images, line breaks) and text of blocks that take no
 * marks stay as they were; the blocks around stay (a deletion across paragraphs keeps the paragraphs).
 */
function keepDeleted(deleted: Slice, parentType: NodeType, types: { ins: MarkType; del: MarkType }, opts: TrackOptions): Kept {
  let refused = false
  let marked = false
  const map = (fragment: Fragment, parent: NodeType): Fragment => {
    const nodes: ProseMirrorNode[] = []
    fragment.forEach((node) => {
      if (node.isText) {
        const own = node.marks.some((m) => m.type === types.ins && opts.mine.has(String(m.attrs.suggestionId)))
        if (own) return
        if (node.marks.some((m) => m.type === types.del)) {
          nodes.push(node)
          return
        }
        if (!parent.allowsMarkType(types.del)) {
          refused = true
          nodes.push(node)
          return
        }
        marked = true
        nodes.push(node.mark(types.del.create({ suggestionId: opts.id }).addToSet(node.marks)))
        return
      }
      if (node.isLeaf) {
        nodes.push(node)
        return
      }
      nodes.push(node.copy(map(node.content, node.type)))
    })
    return Fragment.fromArray(nodes)
  }
  const content = map(deleted.content, parentType)
  return { slice: new Slice(content, deleted.openStart, deleted.openEnd), refused, marked }
}

function copyMeta(from: Transaction, to: Transaction): void {
  const meta = (from as unknown as { meta?: Record<string, unknown> }).meta
  if (!meta) return
  for (const key of Object.keys(meta)) to.setMeta(key, meta[key])
}

/**
 * The person's change `tr` (made on `state`) as a suggestion: the same steps, then the inserted text marked as an
 * insertion of `opts.id` and the deleted content put back with its deletion mark (from the end of the document, so
 * the earlier positions stay right). A Backspace leaves the caret before the text it marked, a Delete after it.
 */
export function trackTransaction(state: EditorState, tr: Transaction, opts: TrackOptions): TrackResult {
  // a change made on another state fails as it always does (ProseMirror refuses a mismatched transaction)
  if (tr.before !== state.doc) return { tr, refusedDeletion: false, marked: false }
  const types = suggestionTypes(state)
  const out = state.tr
  const edits: Array<{ index: number; from: number; to: number; inserted: number; deleted: Slice; parent: NodeType }> = []
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]!
    if (!(step instanceof ReplaceStep)) return { refused: formOf(tr) }
    const before = tr.docs[i]!
    const { from, to, slice } = step as unknown as { from: number; to: number; slice: Slice }
    if (out.maybeStep(step).failed) return { refused: 'structure' }
    if (slice.size > 0) {
      // text only: an insertion that adds or removes a block boundary is not a suggestion, nor is an image or a
      // line break node (the shared document keeps marks on text only)
      const $a = out.doc.resolve(from)
      const $b = out.doc.resolve(from + slice.size)
      if (!$a.sameParent($b) || !$a.parent.inlineContent) return { refused: 'structure' }
      if (!$a.parent.type.allowsMarkType(types.ins)) return { refused: 'code' }
      let leaf = false
      out.doc.nodesBetween(from, from + slice.size, (node) => {
        if (node.isInline && !node.isText) leaf = true
        return !leaf
      })
      if (leaf) return { refused: 'structure' }
    }
    edits.push({ index: i, from, to, inserted: slice.size, deleted: before.slice(from, to), parent: before.resolve(from).parent.type })
  }
  const steps = out.steps.length
  // where each change is in the document after all the person's steps
  const placed = edits.map((e) => {
    const after = out.mapping.slice(e.index + 1)
    return { ...e, at: after.map(e.from, -1), insFrom: after.map(e.from, 1), insTo: after.map(e.from + e.inserted, -1) }
  })
  let marked = false
  for (const e of placed) {
    if (e.insTo <= e.insFrom) continue
    marked = true
    out.removeMark(e.insFrom, e.insTo, types.ins)
    out.removeMark(e.insFrom, e.insTo, types.del)
    out.addMark(e.insFrom, e.insTo, types.ins.create({ suggestionId: opts.id }))
  }
  let refusedDeletion = false
  const putBack: Array<{ at: number; size: number; index: number }> = []
  for (const e of [...placed].sort((a, b) => b.at - a.at || b.index - a.index)) {
    if (e.deleted.size === 0) continue
    const kept = keepDeleted(e.deleted, e.parent, types, opts)
    refusedDeletion ||= kept.refused
    marked ||= kept.marked
    if (kept.slice.content.size === 0) continue
    const size = out.doc.content.size
    out.replace(e.at, e.at, kept.slice)
    putBack.push({ at: e.at, size: out.doc.content.size - size, index: e.index })
  }
  const fixes = out.mapping.slice(steps)
  let selection = tr.selection.map(out.doc, fixes)
  const only = placed.length === 1 ? placed[0]! : null
  const back = only ? putBack.find((p) => p.index === only.index) : undefined
  if (only && back && only.inserted === 0) {
    const was = state.selection
    // Delete forward leaves the caret after what it marked; Backspace and a deleted selection before it
    const caret = was.empty && was.head === only.from ? back.at + back.size : back.at
    selection = TextSelection.create(out.doc, Math.min(caret, out.doc.content.size))
  }
  out.setSelection(selection)
  copyMeta(tr, out)
  out.setMeta(SUGGEST_TRACKED_META, opts.id)
  if (tr.storedMarksSet) out.setStoredMarks(tr.storedMarks ? tr.storedMarks.filter((m) => m.type !== types.ins && m.type !== types.del) : null)
  if (tr.scrolledIntoView) out.scrollIntoView()
  return { tr: out, refusedDeletion, marked }
}

/** The text of an inline range of one block, for a quote. */
function blockText(doc: ProseMirrorNode, from: number, to: number): string {
  return doc.textBetween(from, to, '\n', '￼')
}

/**
 * The quote a writer's suggestion is registered with: the text it deletes (or, for an insertion, the text it
 * inserts), with up to 64 characters before and after it in its block.
 */
export function quoteOf(doc: ProseMirrorNode, s: { from: number; to: number; inserted: string; deleted: string }): { exact: string; prefix: string; suffix: string } {
  const exact = (s.deleted || s.inserted).slice(0, SPEC_QUOTE_LIMITS.exact) || '￼'
  const $from = doc.resolve(s.from)
  const $to = doc.resolve(s.to)
  const prefix = blockText(doc, $from.start(), s.from).slice(-SPEC_QUOTE_LIMITS.prefix)
  const suffix = blockText(doc, s.to, $to.end()).slice(0, SPEC_QUOTE_LIMITS.suffix)
  return { exact, prefix, suffix }
}

/** What a writer's new suggestion is registered with. */
export interface NewSuggestion {
  id: string
  kind: SuggestionKind
  anchor: { quote: { exact: string; prefix: string; suffix: string } }
}

export interface SuggestWriterOptions {
  /** Ids of this person's pending suggestions (grows with the ones made here). */
  mine: Set<string>
  /** Called once per new suggestion, after its first mark is in the document. */
  onNew: (suggestion: NewSuggestion) => void
  onRefused: (reason: SuggestRefusal) => void
  newId?: () => string
  now?: () => number
}

/** The suggestion a change at `from..to` of `doc` goes into: the current one while the caret is in it and under 30 s, else the one of `mine` that it is in. */
export function pickSuggestionId(doc: ProseMirrorNode, from: number, to: number, current: { id: string; at: number } | null, now: number, newId: () => string, mine: ReadonlySet<string> = new Set()): string {
  if (current && now - current.at < SUGGESTION_MERGE_MS) {
    const near = new Set([...suggestionIdsAt(doc, from), ...suggestionIdsAt(doc, to)])
    if (near.has(current.id)) return current.id
  }
  return ownAround(doc, from, to, mine) ?? newId()
}

function changedRange(tr: Transaction): { from: number; to: number } {
  const step = tr.steps[0] as unknown as { from?: number; to?: number } | undefined
  const from = typeof step?.from === 'number' ? step.from : tr.selection.from
  const to = typeof step?.to === 'number' ? step.to : from
  return { from, to }
}

/** The lines that blocks stand for: an item of a list with its bullet or number, a row of a table as one line. */
function linesOf(blocks: Fragment): string[] {
  const words = (content: Fragment) => content.textBetween(0, content.size, '', (leaf) => (leaf.type.name === N.hardBreak ? '\n' : ''))
  if (blocks.firstChild?.isInline) return words(blocks).split('\n')
  const lines: string[] = []
  blocks.forEach((block) => {
    const { name } = block.type
    if (name === N.bulletList || name === N.orderedList) {
      block.forEach((item, _at, index) => {
        const marker = block.childCount < 2 ? '' : name === N.orderedList ? `${Number(block.attrs.start ?? 1) + index}. ` : '• '
        lines.push(...linesOf(item.content).map((line, i) => (i === 0 ? marker : line && ' '.repeat(marker.length)) + line))
      })
    } else if (name === N.specTable) block.forEach((row) => lines.push(Array.from({ length: row.childCount }, (_, i) => words(row.child(i).content).replace(/\n/g, ' ')).join(' | ')))
    else if (block.isTextblock) lines.push(...words(block.content).split('\n'))
    else lines.push(...linesOf(block.content))
  })
  return lines
}

/** The text a pasted or dropped slice stands for (line breaks between blocks; images left out). */
export function flattenSlice(slice: Slice, lineBreak: string): Slice {
  const text = lineBreak === '\n' ? linesOf(slice.content).join('\n').replace(/\n+$/, '') : slice.content.textBetween(0, slice.content.size, lineBreak, (leaf) => (leaf.type.name === N.hardBreak ? lineBreak : ''))
  return text ? new Slice(Fragment.from(slice.content.firstChild?.type.schema.text(text) ?? []), 0, 0) : Slice.empty
}

const FORMS: ReadonlySet<string> = new Set([N.heading, N.bulletList, N.orderedList, N.specTaskList, N.specTable, N.specCodeBlock, N.blockquote])

/** Whether a paste loses a form that a suggestion cannot hold: a heading, a list or a table among other blocks, or one of more than one line. */
export function losesForm(slice: Slice): boolean {
  const { content } = slice
  const only = content.childCount === 1 ? content.firstChild! : null
  // one item, one cell, one line of code are their words
  if (only && only.childCount < 2 && (only.type.name !== N.specTable || (only.firstChild?.childCount ?? 0) < 2)) return false
  let found = false
  content.forEach((block) => {
    if (FORMS.has(block.type.name) && !(content.childCount === 1 && block.isTextblock)) found = true
  })
  return found
}

/**
 * Line breaks go into paragraphs, into an API contract, which is text of many lines, and into an item of a list with tasks or quality
 * targets, where the new line is an item once it is accepted; a heading, a task title or a line without a bullet keeps one line.
 */
export function lineBreakIn(state: EditorState): string | null {
  const { type, attrs } = state.selection.$from.parent
  return type.name === N.paragraph || type.name === N.specSource || (type.name === N.specListLine && attrs.marker) ? '\n' : null
}

/** What Enter writes: in an API contract the next line starts where this one starts, as in Editing. `drafted` stands behind the text before the caret. */
export function enterIn(state: EditorState, drafted = ''): string | null {
  const { $from } = state.selection
  const lineBreak = lineBreakIn(state)
  return lineBreak && $from.parent.type.name === N.specSource ? lineBreak + indentOf($from.parent.textBetween(0, $from.parentOffset) + drafted) : lineBreak
}

/** Present while Suggesting runs on this editor for a writer (EDT-5's smart paste stays out of the way). */
export const suggestWriterKey = new PluginKey('specSuggestWriter')

/** The keys and input this mode handles before the editor's own (Enter, Backspace at a block's edge, input rules). */
function writerPlugin(onRefused: (reason: SuggestRefusal) => void): Plugin {
  return new Plugin({
    key: suggestWriterKey,
    props: {
      handleKeyDown(view, event) {
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const written = enterIn(view.state)
          if (written) view.dispatch(view.state.tr.insertText(written).scrollIntoView())
          else onRefused('structure')
          return true
        }
        const { selection } = view.state
        if (!selection.empty || !(selection instanceof TextSelection)) return false
        const $at = selection.$from
        // joining or lifting blocks is not a suggestion
        if (event.key === 'Backspace' && $at.parentOffset === 0) return true
        if (event.key === 'Delete' && $at.parentOffset === $at.parent.content.size) return true
        return false
      },
      handleTextInput(view, from, to, text) {
        if (view.composing) return false
        view.dispatch(typeOverHint(view.state, from, to, text) ?? view.state.tr.insertText(text, from, to))
        return true
      },
      transformPasted(slice, view) {
        const lineBreak = lineBreakIn(view.state) ?? ' '
        if (!view.dragging && losesForm(slice)) onRefused('pasted')
        return flattenSlice(slice, lineBreak)
      },
      // A word of an input method takes the place of the marked text, which stays here, struck through. Drawn again under the word
      // it would end the word at its first letter: so the text is struck before the word begins. The word stands in front of it,
      // not behind it as typed letters do, because Chromium counts from where the marked text began.
      handleDOMEvents: beforeWord((view) => {
        const { selection, tr } = view.state
        if (selection instanceof TextSelection && !selection.empty) view.dispatch(tr.deleteSelection().setStoredMarks(marksOfWriting(selection)))
      }),
    },
  })
}

/**
 * Turns Suggesting on for a writer on `editor`; the function returned turns it off. The editor's dispatch is wrapped
 * (and given back on removal), and a plugin goes before the editor's own for Enter, Backspace, typing and paste.
 */
export function installSuggestWriter(editor: Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, options: SuggestWriterOptions): () => void {
  const view: EditorView = editor.view
  const newId = options.newId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => Date.now())
  const original = view.props.dispatchTransaction ?? ((tr: Transaction) => view.updateState(view.state.apply(tr)))
  let current: { id: string; at: number } | null = null
  const known = new Set<string>()

  const dispatch = function (this: unknown, tr: Transaction): void {
    if (!isPersonEdit(tr)) return original.call(view, tr)
    const state = view.state
    const range = changedRange(tr)
    const id = pickSuggestionId(state.doc, range.from, range.to, current, now(), newId, options.mine)
    const result = trackTransaction(state, tr, { id, mine: options.mine })
    if ('refused' in result) {
      options.onRefused(result.refused)
      // the page may already show what was typed: draw the document again as it is
      original.call(view, state.tr)
      return
    }
    if (result.refusedDeletion) options.onRefused('code')
    original.call(view, result.tr)
    if (!result.marked) return
    current = { id, at: now() }
    // one of theirs from before this page was opened has its record already
    if (known.has(id) || options.mine.has(id)) return
    // the first mark of a new suggestion: its record is registered (the document is read once per suggestion)
    const made = suggestionsIn(view.state.doc, id).get(id)
    if (!made) return
    known.add(id)
    options.mine.add(id)
    options.onNew({ id, kind: made.kind, anchor: { quote: quoteOf(view.state.doc, made) } })
  }

  view.setProps({ dispatchTransaction: dispatch })
  editor.registerPlugin(writerPlugin(options.onRefused), (plugin, plugins) => [plugin, ...plugins])
  return () => {
    if (editor.isDestroyed) return
    if (view.props.dispatchTransaction === dispatch) view.setProps({ dispatchTransaction: original })
    editor.unregisterPlugin(suggestWriterKey)
  }
}
