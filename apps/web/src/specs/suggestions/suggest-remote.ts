/**
 * Suggesting mode for people who may not write (SPC-04 step 4): their edit is never a change of the shared document.
 * It is a draft drawn over the text (the deleted part struck through, the typed text after it) and is sent, 800 ms
 * after typing stops (`DRAFT_SEND_MS`), on blur or when the person starts another edit elsewhere, as
 * `POST …/documents/:documentId/suggestions`. The server writes the marks (SPC-02's `applyServerChange`) and they
 * arrive through the shared document like anyone's change; the draft shows "Sending…" until they do.
 *
 * - A draft is one place: a range to delete and the text that goes after it. Typing at its end adds to it,
 *   Backspace takes back typed text and then strikes the character before it, Delete strikes the one after it (with
 *   Ctrl or Alt a word, with Cmd the line), Escape drops it. What is struck already is passed over, and of a text that
 *   is still on its way the letters go that stand before the caret. Typing elsewhere sends it and starts another.
 * - The anchor is the range's relative positions in the shared document, with its quote when there is one (SPC-15's
 *   `anchorAt`), so the server finds it however the text moved since.
 * - A refused draft stays with the reason (`specs.suggestions.errors.*`) and Retry and Discard. Retry sends the same
 *   body with the same `Idempotency-Key` when nothing changed (a request that reached the server but whose answer was
 *   lost then gives the first suggestion back), else a new one.
 * - A draft that got no answer (no connection, the service away) waits: it is sent again by itself, as a writer's
 *   records are (`registrar.ts`), and at once when the browser is back online. The browser asks before it closes a
 *   page with words that were not sent.
 * - Suggesting turned off (Viewing, a change of role) takes nothing back: a draft the server does not have yet stays
 *   drawn, with Retry and Discard, and goes on being sent. After the person went to another page of the app, what
 *   waits is still sent from there.
 * - Undo (Mod+Z) takes back the last text: what is not sent yet goes, a suggestion that waits is withdrawn; Redo makes
 *   it again (`typed-history.ts`). The history of the shared document has nothing of it, because this person changes
 *   nothing there. One that somebody decided stays as it was decided, and that is said.
 * - Words that correct their own suggestion change that one (`typed`, the server's `proposeTyped`), and are drawn as a
 *   draft until then. What is typed right behind a text of theirs is sent once the server has answered for that one:
 *   before, it does not know it as theirs and would begin a second one.
 * - Line breaks, formatting, drops and code blocks follow the writer's rules (`suggest-plugin.ts`).
 */
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model'
import type { Mapping } from '@tiptap/pm/transform'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import { createRelativePositionFromJSON, type Doc as YDoc, type RelativePosition, type XmlFragment } from 'yjs'
import { SUGGESTION_LIMITS, type CreateSuggestionBody, type SuggestionAnchorInput } from '@nexgile/platform-client'
import { N, replacesNothing, SPEC_COLLAB_FIELD, suggestionsIn, utf8Length, yjsAdapter, type CollabDoc, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { answerHistory } from '../editor/browser-undo'
import { readableLines } from '../editor/pasted-lines'
import { beforeWord } from './beside-struck'
import { enterIn, flattenSlice, formOf, lineBreakIn, losesForm, suggestWriterKey, type SuggestRefusal } from './suggest-plugin'
import { suggestionErrorKey } from './errors'
import { expectedOf, isSame, placeOfText, saidBy, type Expected } from './own-words'
import { REGISTER_BACKOFF_MS, registerRetryable } from './registrar'
import { createTypedHistory, saidAfter, type Making, type Step, type SuggestionAnswer } from './typed-history'
import { statusOf } from '../../shell/errors'

/** What was being typed is finished this long after the text lost the focus. */
export const BLUR_MS = 40

/** A draft is sent this long after the last keystroke in it. */
export const DRAFT_SEND_MS = 800
/** A sent draft whose marks have not arrived after this long is taken away (the panel lists the suggestion). */
export const SENT_DRAFT_MS = 15_000

export type DraftStatus = 'editing' | 'sending' | 'sent' | 'refused'

export interface Draft {
  /** This page's name for the draft. */
  key: string
  /** The range it deletes (`from === to` for an insertion). */
  from: number
  to: number
  /** The text that goes after the range. */
  text: string
  /** So many letters go of the text before `from` that is still on its way; the range has them once they are in the document. */
  eats?: number
  status: DraftStatus
  /** Why it was refused (an i18n key). */
  reason?: string
  /** Refused only because nobody answered: it is sent again by itself. */
  waits?: boolean
  /** Finished, and not asked for yet: a text before it at the same place is still on its way (`isBehind`). */
  held?: boolean
  /** Its change stands in the text, in `from..to`, and the server did not answer yet: it is drawn no more. */
  came?: boolean
  /** The suggestion it became. */
  id?: string
  /** The range in the shared document itself (`placeOf`); none in an editor without one. */
  place?: DraftPlace
  /** The last request, sent again by Retry while the draft is unchanged. */
  request?: DraftRequest
}

export interface DraftRequest {
  body: CreateSuggestionBody
  idempotencyKey: string
  /** What it makes of the suggestions of this person. */
  expects?: Expected
  /** Makes those again that it changes, as they are before it. */
  makes?: ReadonlyMap<string, Making>
}

/** How much one key takes. */
export type DraftUnit = 'letter' | 'word' | 'line'

export type DraftAction =
  | { type: 'type'; from: number; to: number; text: string }
  | { type: 'backspace' | 'delete'; from: number; to: number; unit?: DraftUnit }
  | { type: 'escape' }

export interface DraftEdit {
  drafts: Draft[]
  /** Drafts this action finished, to send now. */
  send: Draft[]
  /** Where the caret goes, or null to leave it. */
  caret: number | null
}

const hasContent = (d: Pick<Draft, 'from' | 'to' | 'text' | 'eats'>) => d.text.length > 0 || d.from < d.to || !!d.eats

/** Whether its text is not in the document yet, and is on its way there. */
const isOnItsWay = (d: Draft): boolean => !d.came && (d.waits === true || d.status === 'sending' || d.status === 'sent')

/** The suggestions of this person that a draft changes. */
const changedBy = (d: Draft): string[] => [...(d.request?.expects?.changed ?? []), ...(d.request?.expects?.otherwise?.changed ?? [])].map((one) => one.id)

/**
 * Whether a draft made before this one touches it, or changes the same suggestion, and is not in the document yet. The server writes each where its anchor
 * says, and this page has no anchor behind a text that it does not have: asked for at the same time, "30 minut", "e" and "s"
 * became "e30 minuts" where the first answer took longer than a pause in typing.
 */
export function isBehind(drafts: readonly Draft[], draft: Draft): boolean {
  const index = drafts.findIndex((d) => d.key === draft.key)
  const changed = new Set(changedBy(draft))
  return drafts.slice(0, Math.max(index, 0)).some((d) => (d.waits || d.status === 'sending' || d.status === 'sent') && ((d.from <= draft.to && d.to >= draft.from) || changedBy(d).some((id) => changed.has(id))))
}

/** A position before the character (a whole surrogate pair) before `pos` in its block, or null at its start, after a non-text node or in a block that takes no marks. */
export function previousCharPos(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.inlineContent || !$pos.parent.type.allowsMarkType(doc.type.schema.marks[N.suggestionDelete]!)) return null
  const before = $pos.nodeBefore
  if (!before?.isText || !before.text) return null
  const text = before.text
  const low = text.charCodeAt(text.length - 1)
  const high = text.length > 1 ? text.charCodeAt(text.length - 2) : 0
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff ? pos - 2 : pos - 1
}

/** The position after the character after `pos`, as `previousCharPos`. */
export function nextCharPos(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.inlineContent || !$pos.parent.type.allowsMarkType(doc.type.schema.marks[N.suggestionDelete]!)) return null
  const after = $pos.nodeAfter
  if (!after?.isText || !after.text) return null
  const high = after.text.charCodeAt(0)
  const low = after.text.length > 1 ? after.text.charCodeAt(1) : 0
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? pos + 2 : pos + 1
}

const LAST: Readonly<Record<DraftUnit, RegExp>> = { letter: /[^]$/u, word: /(?:[\p{L}\p{M}\p{N}_'’]+|[^\p{L}\p{M}\p{N}_'’\s]+)?\s*$/u, line: /(?:[^\n]+|\n)$/u }
const FIRST: Readonly<Record<DraftUnit, RegExp>> = { letter: /^[^]/u, word: /^\s*(?:[\p{L}\p{M}\p{N}_'’]+|[^\p{L}\p{M}\p{N}_'’\s]+)?/u, line: /^(?:[^\n]+|\n)/u }

/** `text` without its last character (a surrogate pair counts as one), word or line. */
const withoutLast = (text: string, unit: DraftUnit): string => text.replace(LAST[unit], '')

/**
 * How many letters of each text on its way are left, for those that stand before `pos`: they come one behind the other, and a draft
 * after them may have taken the last ones back.
 */
function lettersAt(drafts: readonly Draft[], pos: number): { draft: Draft; left: number }[] {
  const texts: { draft: Draft; left: number }[] = []
  for (const d of drafts) {
    let eats = d.from === pos ? (d.eats ?? 0) : 0
    for (const text of texts.toReversed()) {
      const less = Math.min(text.left, eats)
      text.left -= less
      eats -= less
    }
    if (isOnItsWay(d) && d.text && d.to === pos) texts.push({ draft: d, left: d.text.length })
  }
  return texts
}

const underwayAt = (drafts: readonly Draft[], pos: number): string => lettersAt(drafts, pos).map(({ draft, left }) => draft.text.slice(0, left)).join('')

/** The nearest place on the way from `pos` to `end` where letters stand that are on their way; else `end`. */
function upToWords(drafts: readonly Draft[], pos: number, end: number): number {
  const side = end < pos ? -1 : 1
  const places = drafts.map((d) => d.to).filter((at) => (at - pos) * side > 0 && (end - at) * side > 0 && underwayAt(drafts, at) !== '')
  return places.length === 0 ? end : side < 0 ? Math.max(...places) : Math.min(...places)
}

/**
 * `pos`, or the other side of the words beside it that are struck already, in the text or by a draft: nothing is taken there. It ends
 * where letters stand that are on their way.
 */
function pastStruck(drafts: readonly Draft[], doc: ProseMirrorNode, pos: number, side: -1 | 1): number {
  const struck = doc.type.schema.marks[N.suggestionDelete]!
  let at = pos
  for (let was = -1; was !== at && (underwayAt(drafts, at) === '' || (side > 0 && at === pos)); ) {
    was = at
    const over = drafts.find((d) => d.status !== 'editing' && !d.came && d.from < d.to && (side < 0 ? d.from < at && at <= d.to : d.from <= at && at < d.to))
    const beside = side < 0 ? doc.resolve(at).nodeBefore : doc.resolve(at).nodeAfter
    if (over) at = upToWords(drafts, at, side < 0 ? over.from : over.to)
    else if (beside?.isText && struck.isInSet(beside.marks)) at = upToWords(drafts, at, at + side * beside.nodeSize)
  }
  return at
}

/** What one key takes of the document at `pos`, or null at the edge of the block, beside a node that is no text and in a block that takes no marks. */
function besideCaret(drafts: readonly Draft[], doc: ProseMirrorNode, at: number, side: -1 | 1, unit: DraftUnit): { from: number; to: number } | null {
  const letter = side < 0 ? previousCharPos(doc, at) : nextCharPos(doc, at)
  if (letter === null) return null
  if (unit === 'letter') return side < 0 ? { from: letter, to: at } : { from: at, to: letter }
  // up to what is no text, is struck, or stands on the other side of words on their way
  const struck = doc.type.schema.marks[N.suggestionDelete]!
  let end = at
  for (let was = -1; was !== end; ) {
    was = end
    const beside = side < 0 ? doc.resolve(end).nodeBefore : doc.resolve(end).nodeAfter
    if (beside?.isText && !struck.isInSet(beside.marks) && (end === at || underwayAt(drafts, end) === '')) end = upToWords(drafts, end, end + side * beside.nodeSize)
  }
  const text = doc.textBetween(Math.min(at, end), Math.max(at, end))
  const length = (side < 0 ? LAST : FIRST)[unit].exec(text)?.[0].length ?? 0
  if (length === 0) return null
  return side < 0 ? { from: at - length, to: at } : { from: at, to: at + length }
}

/** What a keystroke does to the drafts (pure: the plugin applies the result). */
export function editDrafts(drafts: readonly Draft[], doc: ProseMirrorNode, action: DraftAction, newKey: () => string): DraftEdit {
  const editing = drafts.find((d) => d.status === 'editing')
  const others = drafts.filter((d) => d !== editing)
  const send: Draft[] = []
  // letters struck one by one, and then the whole word they are in: one deletion
  const isWithin = editing !== undefined && action.type !== 'escape' && action.from < action.to && !editing.text && !editing.eats && action.from <= editing.from && editing.to <= action.to
  const finish = (): Draft[] => {
    if (!editing || !hasContent(editing) || isWithin) return others
    const sending: Draft = { ...editing, status: 'sending' }
    send.push(sending)
    return [...others, sending]
  }
  const inEditing = (pos: number) => editing !== undefined && pos >= editing.from && pos <= editing.to
  const done = (list: Draft[], caret: number | null): DraftEdit => ({ drafts: list.filter((d) => d.status !== 'editing' || hasContent(d)), send, caret })

  switch (action.type) {
    case 'escape':
      return done(others, null)
    case 'type': {
      if (editing && action.from === action.to && inEditing(action.from)) {
        const next = { ...editing, text: editing.text + action.text }
        return done([...others, next], next.to)
      }
      const list = finish()
      const draft: Draft = { key: newKey(), from: action.from, to: action.to, text: action.text, status: 'editing' }
      return done([...list, draft], draft.to)
    }
    case 'backspace':
    case 'delete': {
      if (action.from < action.to) {
        const list = finish()
        const draft: Draft = { key: newKey(), from: action.from, to: action.to, text: '', status: 'editing' }
        return done([...list, draft], draft.to)
      }
      const caret = action.from
      const { unit = 'letter' } = action
      const side = action.type === 'backspace' ? -1 : 1
      const open = editing && inEditing(caret) ? editing : null
      if (open?.text && side < 0) {
        const next = { ...open, text: withoutLast(open.text, unit) }
        return done([...others, next], next.to)
      }
      const edge = side < 0 ? (open?.from ?? caret) : (open?.to ?? caret)
      const at = pastStruck(drafts, doc, edge, side)
      const underway = side < 0 || at !== edge ? underwayAt(drafts, at) : ''
      if (underway) {
        // the letter that goes is on its way: it goes when it is there. The first one of a text cannot, and no other goes in its place
        if (side > 0) return done([...others, ...(open ? [open] : [])], null)
        const fewer = underway.length - withoutLast(underway, unit).length
        if (open && at === open.from) return done([...others, { ...open, eats: (open.eats ?? 0) + fewer }], open.to)
        const next: Draft = { key: newKey(), from: at, to: at, text: '', status: 'editing', eats: fewer }
        return done([...finish(), next], at)
      }
      const taken = besideCaret(drafts, doc, at, side, unit)
      const eats = open?.eats ?? 0
      if (open && (!taken || ((!eats || side > 0) && (side < 0 ? taken.to : taken.from) === edge))) {
        const next = taken ? { ...open, from: Math.min(open.from, taken.from), to: Math.max(open.to, taken.to) } : open
        return done([...others, next], next.to)
      }
      const list = finish()
      if (!taken) return done(list, null)
      const draft: Draft = { key: newKey(), ...taken, text: '', status: 'editing' }
      return done([...list, draft], draft.to)
    }
  }
}

/** The two ends of a range, each tied to the character beside it: the first and the last of the range, or the one before an insertion. */
export interface DraftPlace {
  start: RelativePosition
  end: RelativePosition
}

type Binding = { doc: YDoc; type: XmlFragment; mapping: Map<unknown, unknown> } | null | undefined
const bindingOf = (state: EditorState): Binding => (ySyncPluginKey.getState(state) as { binding?: Binding } | undefined)?.binding

/**
 * Where `from..to` is in the shared document. The binding replaces the block that somebody changed, and the whole text
 * when a plugin comes or goes or a connection brings what was missed: ProseMirror's mapping then puts every place in it
 * at its end, and the words of a draft stood behind the text, where the server refuses them.
 */
export function placeOf(state: EditorState, from: number, to: number): DraftPlace | undefined {
  const binding = bindingOf(state)
  if (!binding) return undefined
  const at = (pos: number) => absolutePositionToRelativePosition(pos, binding.type, binding.mapping as never) as RelativePosition
  try {
    const end = at(to)
    if (from === to) return { start: end, end }
    // before the first character of the range, not after the one before it: what others type there stays outside
    const first = at(from + 1)
    return { start: first.item ? { ...first, assoc: 0 } : at(from), end }
  } catch {
    return undefined
  }
}

/** The range of a place now, or null when the shared document does not have it any more. */
export function rangeOfPlace(state: EditorState, place: DraftPlace): { from: number; to: number } | null {
  const binding = bindingOf(state)
  if (!binding) return null
  const at = (pos: RelativePosition) => relativePositionToAbsolutePosition(binding.doc, binding.type, pos, binding.mapping as never) as number | null
  try {
    const from = at(place.start)
    const to = at(place.end)
    return from === null || to === null ? null : { from, to: Math.max(from, to) }
  } catch {
    return null
  }
}

/** Where the shared document has a draft now, `gone` with the line it stood in, or null when it cannot say (the change's mapping does). */
type PlacedNow = { from: number; to: number } | 'gone' | null

const NO_PLACE = { status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound', waits: false } as const

/**
 * The drafts after a change of the shared document: ranges shrink rather than take in text typed at their edges; a
 * range whose text is all gone leaves the typed text as an insertion there and refuses the draft (the person decides
 * whether to send it again), and so does an insertion whose line is gone. Sent drafts whose marks arrived are taken away.
 */
export function mapDrafts(drafts: readonly Draft[], mapping: Mapping, doc: ProseMirrorNode, placed: (draft: Draft) => PlacedNow = () => null): Draft[] {
  const out: Draft[] = []
  let present: Map<string, unknown> | null = null
  for (const d of drafts) {
    if (d.status === 'sent' && d.id && d.request?.expects?.into !== d.id) {
      present ??= suggestionsIn(doc)
      if (present.has(d.id)) continue
    }
    const found = placed(d)
    const now = found === 'gone' ? null : found
    const isOpen = !d.came && (d.status === 'editing' || d.status === 'refused')
    if (d.from === d.to) {
      const at = now?.to ?? mapping.map(d.from, 1)
      out.push({ ...d, from: at, to: at, ...(found === 'gone' && isOpen ? NO_PLACE : {}) })
      continue
    }
    const from = now?.from ?? mapping.map(d.from, 1)
    const to = now?.to ?? Math.max(from, mapping.map(d.to, -1))
    if (from === to && isOpen) {
      if (!d.text) continue
      out.push({ ...d, from, to, ...NO_PLACE })
      continue
    }
    out.push({ ...d, from, to })
  }
  return out
}

interface Came {
  draft: Draft
  /** Where its words stand now, or null when it only took some away. */
  text: { from: number; to: number } | null
}

/** The drafts whose change stands in the document since this one, each with the place of its first run of letters. */
function whatCame(drafts: readonly Draft[], was: ProseMirrorNode, is: ProseMirrorNode): Came[] {
  const waiting = drafts.filter((d) => !d.held && !d.came && (d.waits || d.status === 'sending' || d.status === 'sent'))
  if (waiting.length === 0) return []
  const before = suggestionsIn(was)
  const after = suggestionsIn(is)
  const out: Came[] = []
  for (const draft of waiting) {
    const { into, changed, end } = draft.request?.expects ?? {}
    const words = changed?.find((one) => one.id === into)
    if (!into || !words || !isSame(before.get(into), words.before) || !isSame(after.get(into), words.after)) continue
    out.push({ draft, text: placeOfText(is, into, draft.text, end!) })
  }
  for (const s of after.values()) {
    const draft = before.has(s.id) ? undefined : waiting.find((d) => d.text && (d.id ? d.id === s.id : d.text === s.inserted) && !out.some((one) => one.draft === d))
    const inserts = s.parts.filter((part) => part.kind === 'insert' && !part.block)
    if (!draft || inserts.length === 0) continue
    let to = inserts[0]!.to
    for (const part of inserts.slice(1)) {
      if (part.from !== to) break
      to = part.to
    }
    out.push({ draft, text: { from: inserts[0]!.from, to } })
  }
  return out
}

/** The lines of a document, each with the place where it begins. */
function linesOf(doc: ProseMirrorNode): { start: number; text: string }[] {
  const lines: { start: number; text: string }[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) lines.push({ start: pos + 1, text: node.textBetween(0, node.content.size, '\n', '\ufffc') })
  })
  return lines
}

/**
 * Where a place in the line of a change that came is now, when nothing else changed in this line: so far from its beginning or its end
 * as before. The shared document cannot always say it: of two letters that are the same it takes the wrong one for the one that went.
 * Null where the change does not tell on which side of it the place is.
 */
function besideWhatCame(came: readonly Came[], was: ProseMirrorNode, is: ProseMirrorNode): (from: number, to: number) => { from: number; to: number } | null {
  if (came.length === 0) return () => null
  const [before, after] = [linesOf(was), linesOf(is)]
  if (before.length !== after.length) return () => null
  const known = came.flatMap(({ draft, text }) => {
    const index = before.findLastIndex((line) => line.start <= draft.from)
    const [old, now] = [before[index], after[index]]
    if (!old || !now || draft.to > old.start + old.text.length) return []
    const [head, tail] = [old.text.slice(0, draft.from - old.start), old.text.slice(draft.to - old.start)]
    if (now.text.length < head.length + tail.length || !now.text.startsWith(head) || !now.text.endsWith(tail)) return []
    return [{ draft, text, start: old.start, end: old.start + old.text.length, fromStart: now.start - old.start, fromEnd: now.start + now.text.length - (old.start + old.text.length) }]
  })
  return (from, to) => {
    const one = known.find(({ start, end }) => start <= from && to <= end)
    if (!one) return null
    const { draft, text, fromStart, fromEnd } = one
    const isRange = from < to
    const isStruck = draft.from < draft.to
    /** `side`: the letter that the place belongs to is behind it, or before it. */
    const place = (at: number, side: 'behind' | 'before' | null) => {
      if (at < draft.from || (at === draft.from && (side === 'before' || isStruck))) return at + fromStart
      if (at > draft.to || (at === draft.to && (side === 'behind' || (side === null && isStruck && !text)))) return at + fromEnd
      return null
    }
    const [a, b] = [place(from, isRange ? 'behind' : null), place(to, isRange ? 'before' : null)]
    return a === null || b === null ? null : { from: a, to: b }
  }
}

/** What came is with the server: a draft goes when its answer is here too, and else stays, not drawn, where its words are. */
function settled(drafts: readonly Draft[], came: readonly Came[], placed: (from: number, to: number) => DraftPlace | undefined): Draft[] {
  return drafts.flatMap((d) => {
    const one = came.find(({ draft }) => draft.key === d.key)
    if (!one) return [d]
    if (d.status === 'sent') return []
    // what is typed beside it waits for the answer
    const [from, to] = [Math.min(d.from, one.text?.from ?? d.from), Math.max(d.to, one.text?.to ?? d.to)]
    return [{ ...d, from, to, came: true, place: placed(from, to) }]
  })
}

/** Those that took letters of a text on its way: once all of it is in the document, their range has these letters. */
function eaten(drafts: readonly Draft[], doc: ProseMirrorNode, placed: (from: number, to: number) => DraftPlace | undefined): Draft[] {
  /** What drafts before take of the same letters. */
  const taken = new Map<number, number>()
  return drafts.map((d, index) => {
    if (!d.eats || drafts.slice(0, index).some((one) => isOnItsWay(one) && one.text && one.to === d.from)) return d
    const last = d.from - (taken.get(d.from) ?? 0)
    taken.set(d.from, d.from - last + d.eats)
    const from = Math.max(last - d.eats, doc.resolve(d.from).start())
    const to = d.from === d.to ? Math.max(last, from) : d.to
    return { ...d, from, to, eats: 0, place: placed(from, to) }
  })
}

/**
 * The drafts of `next` behind the texts that just came, where they stood behind them in `was`. The shared document cannot say
 * it: what is typed on stands at the same character as the text before it, and where the text that came begins like the
 * words after it, the shared document takes the letters of the one for those of the other.
 */
function behindWhatCame(next: readonly Draft[], was: readonly Draft[], came: readonly Came[], placed: (from: number, to: number) => DraftPlace | undefined): Draft[] {
  const out: Draft[] = []
  for (const d of next) {
    const at = was.findIndex((one) => one.key === d.key)
    const old = was[at]!
    let { from, to } = d
    for (const { draft, text } of came) {
      if (!text) continue
      const end = text.to
      const [first, edge] = [was.indexOf(draft), draft.to]
      const isInsertion = old.from === old.to
      const isBehindIt = old.from === edge && at > first && (isInsertion || !!old.eats)
      if (isBehindIt) {
        // right behind it, whatever the server put between it and what stood there
        from = end
        if (isInsertion) to = end
      }
      if ((isBehindIt && isInsertion) || first === at || (isInsertion && old.from === edge && at < first)) continue
      // the letter that it is tied to is taken for one of those that came
      const isTaken = (letter: number) => letter >= text.from && letter < end
      const size = end - text.from
      if (isInsertion) {
        if (old.from >= edge && isTaken(from - 1)) from = to = from + size
        continue
      }
      if (!isBehindIt && old.from >= edge && isTaken(from)) from += size
      if (old.to > edge && isTaken(to - 1)) to += size
    }
    if (old.from === old.to || old.eats) {
      // of several texts at one place, it stands behind the last one, which may still be on its way
      const last = was.slice(0, at).findLast((one) => one.to === old.from && isOnItsWay(one) && one.text)
      const now = last && !came.some(({ draft }) => draft === last) ? out.find((one) => one.key === last.key) : undefined
      if (now) {
        from = now.to
        if (old.from === old.to) to = from
      }
    }
    out.push(from === d.from && to === d.to ? d : { ...d, from, to, place: placed(from, to) })
  }
  return out
}

/** The kind and body of a draft's suggestion: typed in the text, so that a correction of the person's own suggestion changes that one. */
export function draftBody(draft: Pick<Draft, 'from' | 'to' | 'text'>, anchor: SuggestionAnchorInput): CreateSuggestionBody {
  const kind = draft.text ? (draft.from < draft.to ? 'replace' : 'insert') : 'delete'
  return { kind, anchor, ...(kind === 'delete' ? {} : { text: draft.text }), typed: true }
}

/** The anchor of `from..to` in the shared document behind `state` (SPC-15's `anchorAt`), its quote when it has one. */
export function collabAnchor(kind: SpecDocumentKind, state: EditorState, from: number, to: number): SuggestionAnchorInput {
  const ystate = ySyncPluginKey.getState(state) as { doc?: CollabDoc } | undefined
  const doc = ystate?.doc
  if (!doc || !doc.getXmlFragment(SPEC_COLLAB_FIELD)) throw new Error('the editor is not bound to a shared document')
  const relative = (a: { start: unknown; end: unknown }) => ({ start: a.start, end: a.end }) as Extract<SuggestionAnchorInput, { relative: unknown }>['relative']
  try {
    const a = yjsAdapter.anchorAt(doc, kind, from, to)
    return a.quote.exact ? { relative: relative(a), quote: a.quote } : { relative: relative(a) }
  } catch (error) {
    if (!(error instanceof RangeError) || from === to) throw error
    // a range longer than a quote holds: its two ends
    return { relative: relative({ start: yjsAdapter.anchorAt(doc, kind, from, from).start, end: yjsAdapter.anchorAt(doc, kind, to, to).end }) }
  }
}

export interface RemoteApi {
  create(body: CreateSuggestionBody, idempotencyKey: string): Promise<SuggestionAnswer>
  /** Takes a suggestion of this person back that nobody decided. */
  withdraw(id: string): Promise<unknown>
}

export interface SuggestRemoteOptions {
  api: RemoteApi
  /** The anchor of a range (`collabAnchor` in the page; tests pass their own). */
  anchor: (state: EditorState, from: number, to: number) => SuggestionAnchorInput
  t: Translate
  /** Whether a suggestion is this person's own, from before this page was opened, and waits. */
  isOwn?: (id: string) => boolean
  onRefused: (reason: SuggestRefusal | 'drop') => void
  /** Undo or Redo could not be done; the key of the sentence that says why. */
  onNotUndone?: (key: string) => void
  newKey?: () => string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** The window, for `online` and for asking before a page with unsent words closes. */
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
}

/** Undo (Mod+Z) or Redo (Mod+Shift+Z, Ctrl+Y), by the letter, or by the place of the key where the letters are not Latin. */
function historyKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return null
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : (event.code ?? '').replace(/^Key/, '').toLowerCase()
  return key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : null
}

/** The reason of a draft that nobody answered yet. */
export const NOT_SENT_YET = 'specs.suggestions.errors.notSentYet'

/** Whether nobody answered a request: no connection, a timeout, or the service away. */
function unanswered(error: unknown): boolean {
  const status = statusOf(error)
  return registerRetryable(error) && status !== 401 && status !== 429
}

/** Whether a draft goes on by itself. Of an editor that is gone only these are kept: nobody sees a refusal there. */
const isUnderway = (draft: Draft): boolean => draft.waits === true || draft.status === 'sending'

/** Whether its words would be lost with the page. */
const isUnsent = (draft: Draft): boolean => draft.status !== 'sent' && !draft.came && hasContent(draft)

interface RemoteState {
  drafts: Draft[]
  /** False once Suggesting is off and the drafts left are only sent. */
  on: boolean
}

export const suggestRemoteKey = new PluginKey<RemoteState>('specSuggestRemote')

/** Whether what this person types is a draft for the server: Suggesting is on for someone who may not write. */
export function suggestsRemotely(state: EditorState): boolean {
  return suggestRemoteKey.getState(state)?.on === true
}

/**
 * Whether Suggesting is on for this editor, for a writer (`suggest-plugin.ts`) or for someone who may not write (this
 * file): a suggestion holds text only, so EDT-3's embeds are neither dropped, pasted as files nor replaced then.
 */
export function isSuggesting(state: EditorState): boolean {
  return suggestWriterKey.get(state) !== undefined || suggestsRemotely(state)
}

/** The drafts on an editor in Suggesting mode without write access. */
export function draftsOf(state: EditorState): readonly Draft[] {
  return suggestRemoteKey.getState(state)?.drafts ?? []
}

function draftWidget(draft: Draft, t: Translate, act: { retry(key: string): void; discard(key: string): void }): HTMLElement {
  const wrap = document.createElement('span')
  wrap.className = 'spec-suggest-draft'
  wrap.setAttribute('data-suggest-draft', draft.status)
  if (draft.text) {
    const ins = document.createElement('ins')
    ins.className = 'spec-suggest-draft-insert'
    ins.textContent = draft.text
    ins.setAttribute('aria-description', t('specs.suggestions.draft.insertion'))
    wrap.appendChild(ins)
  }
  if (draft.status === 'sending' || draft.status === 'sent') {
    const label = document.createElement('span')
    label.className = 'spec-suggest-draft-status'
    label.setAttribute('role', 'status')
    label.textContent = t('specs.suggestions.draft.sending')
    wrap.appendChild(label)
  }
  if (draft.status === 'refused') {
    const label = document.createElement('span')
    label.className = 'spec-suggest-draft-status'
    label.setAttribute('role', 'alert')
    label.setAttribute('data-suggest-draft-reason', draft.reason ?? '')
    label.textContent = t(draft.reason ?? 'specs.suggestions.errors.notApplied')
    wrap.appendChild(label)
    for (const [name, label, run] of [
      ['retry', t('specs.suggestions.draft.retry'), act.retry],
      ['discard', t('specs.suggestions.draft.discard'), act.discard],
    ] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'spec-suggest-draft-button'
      button.setAttribute('data-suggest-draft-action', name)
      button.textContent = label
      button.addEventListener('mousedown', (e) => e.preventDefault())
      button.addEventListener('click', (e) => {
        e.preventDefault()
        run(draft.key)
      })
      wrap.appendChild(button)
    }
  }
  return wrap
}

/** Chrome passes over an element with nothing in it, so it holds a sign that is not seen (WORD JOINER). */
function endOfStruck(): HTMLElement {
  const end = document.createElement('span')
  end.setAttribute('aria-hidden', 'true')
  end.textContent = '\u2060'
  return end
}

/** The drafts as they are drawn: a text on its way without the letters that were taken back since. */
function withoutEaten(drafts: readonly Draft[]): readonly Draft[] {
  const left = new Map([...new Set(drafts.map((d) => d.to))].flatMap((pos) => lettersAt(drafts, pos).map((one) => [one.draft, one.left])))
  return drafts.map((d) => (left.has(d) ? { ...d, text: d.text.slice(0, left.get(d)) } : d))
}

function decorationsOf(state: EditorState, t: Translate, act: { retry(key: string): void; discard(key: string): void }): DecorationSet {
  const drafts = withoutEaten(draftsOf(state))
  if (drafts.length === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const d of drafts) {
    // it stands in the text; its words came first, or it only took some away and is nothing by now
    if (d.came || (d.status !== 'refused' && !hasContent(d))) continue
    if (d.from < d.to) decos.push(Decoration.inline(d.from, d.to, { class: 'spec-suggest-draft-delete', 'data-suggest-draft': d.status, 'aria-description': t('specs.suggestions.draft.deletion') }))
    if (d.status === 'editing' && !d.text) {
      // the caret stands behind it, and a word that is put together there is not drawn struck through
      decos.push(Decoration.widget(d.to, endOfStruck, { side: -1, key: `${d.key}:end`, ignoreSelection: true }))
    } else {
      decos.push(
        Decoration.widget(d.to, () => draftWidget(d, t, act), {
          side: -1,
          key: `${d.key}:${d.status}:${d.reason ?? ''}:${d.text}`,
          ignoreSelection: true,
          stopEvent: (event) => (event.target as Element | null)?.closest?.('button') != null,
        }),
      )
    }
  }
  return DecorationSet.create(state.doc, decos)
}

/** Whether a slice puts in a block or a leaf, not only words. */
function holdsMoreThanText(slice: Slice): boolean {
  let found = false
  slice.content.descendants((node) => {
    if (!node.isText) found = true
    return !found
  })
  return found
}

/**
 * The range from the first text in it to the last. With everything chosen (Ctrl+A) a selection starts and ends around
 * the blocks, where no text is.
 */
function rangeOfText(doc: ProseMirrorNode, from: number, to: number): { from: number; to: number } {
  if (from === to) return { from, to }
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  const first = $from.parent.inlineContent ? from : (Selection.findFrom($from, 1, true)?.from ?? from)
  const last = $to.parent.inlineContent ? to : (Selection.findFrom($to, -1, true)?.to ?? to)
  return first < last ? { from: first, to: last } : { from, to }
}

/** Whether the range is in text that a suggestion can change: a code block takes no marks, and the server refuses it. */
function takesSuggestions({ doc }: EditorState, from: number, to: number): boolean {
  const mark = doc.type.schema.marks[N.suggestionInsert]!
  let takes = doc.resolve(from).parent.type.allowsMarkType(mark)
  doc.nodesBetween(from, to, (node) => {
    if (node.isTextblock) takes &&= node.type.allowsMarkType(mark)
    return takes && !node.isTextblock
  })
  return takes
}

/** What is pasted as text: a page as the editor read it, without what its program hides (`pasted-page.ts`), or the plain text; in an API contract the plain text as it is. */
function pastedText(slice: Slice, clipboard: DataTransfer | null, state: EditorState): string {
  const plain = clipboard?.getData('text/plain') ?? ''
  const lineBreak = lineBreakIn(state)
  const isSource = state.selection.$from.parent.type.name === N.specSource
  const text = plain && (isSource || !clipboard?.getData('text/html')) ? (isSource ? plain : readableLines(plain)) : flattenSlice(slice, '\n').content.firstChild?.text || plain
  const normal = text.replace(/\r\n?/g, '\n')
  return lineBreak ? normal : normal.replace(/\n+/g, ' ')
}

/** What ProseMirror notes at an element that it drew. */
interface Drawn {
  dom: Node
  node?: ProseMirrorNode
  innerDeco?: unknown
  update(node: ProseMirrorNode, outerDeco: unknown, innerDeco: unknown, view: EditorView, pos: number): boolean
  markDamage(damage: number): void
}
/** The parts of ProseMirror's view that have no public name. A later version may not have them: then a word is read letter by letter. */
interface ViewParts {
  /** What reads the changes that the browser made in the page. */
  domObserver?: { flush(readSelection?: boolean): void; pendingRecords(): MutationRecord[] }
  /** What puts the selection of the text into the page. */
  domSel?: { sync(force?: boolean): void }
}
/** How often it is asked whether a word that rests is done. */
const REST_MS = 250
/** Draws the element and all in it anew. */
const DRAW_ANEW = 4

/** The line of text that `node` stands in. */
function lineAround(view: EditorView, node: Node | undefined): Drawn | null {
  for (let at: Node | null | undefined = node; at && at !== view.dom; at = at.parentNode) {
    const drawn = (at as { pmViewDesc?: Drawn }).pmViewDesc
    if (drawn?.node?.isTextblock) return drawn
  }
  return null
}

/**
 * Leaves `line` and the selection as they stand in the page while a word is put together in it: drawn again, for a colleague's caret or
 * words in the same line, the word was gone from the page, and the input method had forgotten it. The function returned ends that, and
 * says whether the line is another one by now.
 */
function holdStill(view: EditorView, line: Drawn): () => boolean {
  const { domSel } = view as unknown as ViewParts
  let isBehind = false
  const letGo = () => {
    // what is of the line itself goes, and what ProseMirror does for every line is there again
    delete (line as Partial<Drawn>).update
    if (domSel) delete (domSel as Partial<typeof domSel>).sync
  }
  line.update = (node, _outerDeco, innerDeco) => {
    isBehind = true
    if (view.composing && node.sameMarkup(line.node!)) {
      line.node = node
      line.innerDeco = innerDeco
      return true
    }
    letGo()
    return false
  }
  if (domSel) domSel.sync = () => undefined
  return () => {
    letGo()
    if (isBehind && view.dom.contains(line.dom)) line.markDamage(DRAW_ANEW)
    return isBehind
  }
}

/**
 * ProseMirror reads each letter of a word that an input method puts together, and draws the text again without it: nobody saw the word
 * before it was done, and it was gone where a press elsewhere ended it. The keyboard of a phone puts every word together so. While
 * `isOn` the word stays in the page as the browser wrote it, and is read when it is done. Where the line changed meanwhile, the page
 * says no more what is new in it: `write` writes the word at the caret then. `readIfDone` reads one that is done already; `end` ends all this.
 */
function readWordsWhenDone(view: EditorView, isOn: () => boolean, write: () => void, setTimer: (fn: () => void, ms: number) => unknown): { readIfDone(): void; end(): void } {
  const { domObserver: reader } = view as unknown as ViewParts
  if (!reader) return { readIfDone: () => undefined, end: () => undefined }
  const flush = reader.flush.bind(reader)
  let release: (() => boolean) | null = null
  const isOtherLine = () => {
    const isOther = release?.() ?? false
    release = null
    return isOther
  }
  const readIfDone = () => {
    if (release && !view.composing && !view.isDestroyed) reader.flush()
  }
  // on a phone with Android ProseMirror takes a word that rests for a few seconds as done, and nothing else says so
  const askAgain = () => {
    readIfDone()
    if (release && !view.isDestroyed) setTimer(askAgain, REST_MS)
  }
  reader.flush = (readSelection) => {
    if (isOn() && view.composing) {
      const line = release ? null : lineAround(view, reader.pendingRecords().at(-1)?.target)
      if (!line) return
      release = holdStill(view, line)
      setTimer(askAgain, REST_MS)
      return
    }
    if (!isOtherLine()) return flush(readSelection)
    reader.pendingRecords().length = 0
    write()
    // without a word nothing drew the line yet
    view.updateState(view.state)
  }
  return {
    readIfDone,
    end() {
      isOtherLine()
      reader.flush = flush
    },
  }
}

/**
 * Turns Suggesting off; `retry` and `discard` are what a refused draft's buttons do. `resume` turns it on again with the
 * drafts that are still there, and says false when none were left and it has to be installed anew.
 */
export type SuggestRemoteHandle = (() => void) & { retry(key: string): void; discard(key: string): void; resume(options: SuggestRemoteOptions): boolean }

/**
 * Turns Suggesting on for a person without write access on `editor`; the function returned turns it off (a draft
 * being typed is sent first, and one the server does not have yet stays until it does).
 */
export function installSuggestRemote(editor: Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>, asked: SuggestRemoteOptions): SuggestRemoteHandle {
  let options = asked
  const view: EditorView = editor.view
  const newKey = options.newKey ?? (() => crypto.randomUUID())
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let sendTimer: unknown = null
  const sentTimers = new Map<string, unknown>()
  let on = true
  let removed = false
  /** The drafts of an editor that is gone, still to be sent. */
  let left: readonly Draft[] | null = null
  let resendTimer: unknown = null
  let resendDelay: number = REGISTER_BACKOFF_MS.first
  /** Taken back while the server had not answered: told what it did, or null when it did nothing. */
  const takenBack = new Map<string, (step: Step | null) => void>()
  /** The drafts that the server was asked for and that take all words of a suggestion: that one stays when it is refused. */
  const takesOut = new Map<string, (() => void)[]>()
  /** Told after each change of the text. */
  const onChange = new Set<() => void>()

  /** The word that an input method puts together, as far as it is. */
  let word = ''
  const words = readWordsWhenDone(view, () => on, () => {
    const { doc, selection: { from, to } } = view.state
    // the keyboard of a phone often gives a word back as it was
    if (word !== doc.textBetween(from, to)) act({ type: 'type', from, to, text: word })
  }, setTimer)
  const current = (): readonly Draft[] => (editor.isDestroyed ? (left ??= draftsOf(view.state).filter(isUnderway)) : draftsOf(view.state))
  const setDrafts = (drafts: Draft[], caret: number | null = null) => {
    if (removed) return
    if (editor.isDestroyed) {
      left = drafts.filter(isUnderway)
      queueMicrotask(sendHeld)
    } else {
      let tr = view.state.tr.setMeta(suggestRemoteKey, { drafts, on } satisfies RemoteState)
      if (caret !== null) tr = tr.setSelection(TextSelection.create(tr.doc, Math.max(0, Math.min(caret, tr.doc.content.size))))
      view.dispatch(tr)
    }
    rest()
  }
  /** Takes the plugin and the listeners away once Suggesting is off and nothing is left to send. */
  const rest = () => {
    if (removed || (on && !editor.isDestroyed) || current().length > 0) return
    removed = true
    options.target?.removeEventListener('online', onOnline)
    options.target?.removeEventListener('beforeunload', onBeforeUnload)
    if (resendTimer !== null) clearTimer(resendTimer)
    if (sendTimer !== null) clearTimer(sendTimer)
    for (const h of sentTimers.values()) clearTimer(h)
    sentTimers.clear()
    words.end()
    if (!editor.isDestroyed) editor.unregisterPlugin(suggestRemoteKey)
  }
  const patch = (key: string, change: Partial<Draft> | null) => {
    const drafts = current()
    if (!drafts.some((d) => d.key === key)) return rest()
    setDrafts(change === null ? drafts.filter((d) => d.key !== key) : drafts.map((d) => (d.key === key ? { ...d, ...change } : d)))
  }

  const history = createTypedHistory({
    doc: () => view.state.doc,
    create: (body) => options.api.create(body, newKey()),
    withdraw: (id) => options.api.withdraw(id),
    placeOf: (anchor) => {
      const binding = bindingOf(view.state)
      if (!binding || !('relative' in anchor)) return null
      try {
        return relativePositionToAbsolutePosition(binding.doc, binding.type, createRelativePositionFromJSON(anchor.relative.start), binding.mapping as never) as number | null
      } catch {
        return null
      }
    },
    bodyOf: (edit) => draftBody(edit, options.anchor(view.state, edit.from, edit.to)),
    shown: (isShown, ms) =>
      new Promise<void>((resolve) => {
        const done = () => {
          onChange.delete(look)
          clearTimer(timer)
          resolve()
        }
        const look = () => {
          if (isShown()) done()
        }
        const timer = setTimer(done, ms)
        onChange.add(look)
      }),
    onWithdrawn: (id) => patch(current().find((d) => d.id === id)?.key ?? '', null),
    isUnanswered: unanswered,
    onNotDone: (key) => options.onNotUndone?.(key),
  })
  const isOwn = (id: string) => history.has(id) || options.isOwn?.(id) === true

  /** The request for a draft as it stands in the text of now. */
  const requestFor = (draft: Draft): DraftRequest => {
    if (utf8Length(draft.text) > SUGGESTION_LIMITS.textBytes) throw Object.assign(new Error('too long'), { localReason: 'specs.suggestions.errors.tooLong' })
    const { state } = view
    const body = draftBody(draft, options.anchor(state, draft.from, draft.to))
    const same = draft.request && JSON.stringify(draft.request.body) === JSON.stringify(body)
    const expects = expectedOf(state.doc, draft, isOwn)
    // of several beside it, the server takes the one that they wrote last
    const makes = new Map<string, Making>()
    for (const { id, from, to } of expects.knew.values()) {
      const making = from <= draft.to && to >= draft.from && isOwn(id) ? history.makingOf(id) : null
      if (making) makes.set(id, making)
    }
    return { body, idempotencyKey: same ? draft.request!.idempotencyKey : newKey(), expects, makes }
  }

  /** Those that a draft took out stay, when it is refused. */
  const staysAll = (key: string) => {
    for (const stays of takesOut.get(key) ?? []) stays()
    takesOut.delete(key)
  }

  const send = (asked: Draft) => {
    let held = !asked.came && isBehind(current(), asked)
    // the text never came of which it took letters
    const draft: Draft = held || !asked.eats ? asked : { ...asked, eats: 0 }
    // the same words again, too
    if (!draft.came && (!hasContent(draft) || (!editor.isDestroyed && !draft.waits && replacesNothing(view.state.doc, draft)))) return patch(draft.key, null)
    let request: DraftRequest
    try {
      // The same request while nobody answered: the server may have it. An editor that is gone has no place to work one out.
      request = (editor.isDestroyed || draft.waits) && draft.request ? draft.request : requestFor(draft)
    } catch (error) {
      patch(draft.key, { status: 'refused', reason: (error as { localReason?: string }).localReason ?? 'specs.suggestions.errors.anchorNotFound' })
      return
    }
    held ||= !draft.came && isBehind(current().map((d) => (d.key === draft.key ? { ...draft, request } : d)), { ...draft, request })
    patch(draft.key, { status: 'sending', waits: false, held, request, eats: draft.eats })
    if (held) return
    const { body, idempotencyKey, expects = { knew: new Map(), changed: [], into: null, end: 0 }, makes = new Map() } = request
    if (!takesOut.has(draft.key)) takesOut.set(draft.key, expects.changed.filter((one) => one.after === null).map((one) => history.takesOut(one.id)))
    options.api.create(body, idempotencyKey).then(
      (answer) => {
        resendDelay = REGISTER_BACKOFF_MS.first
        takesOut.delete(draft.key)
        const step = history.stepOf(body, expects, makes, answer)
        const back = takenBack.get(draft.key)
        if (back) {
          takenBack.delete(draft.key)
          back(step)
          return
        }
        history.add(step)
        const { id } = answer
        const { doc } = view.state
        const isCorrection = expects.knew.has(id)
        const after = saidAfter(expects, answer)
        // the server sends the marks before it answers: they may be here already
        if (editor.isDestroyed || current().find((d) => d.key === draft.key)?.came || (isCorrection ? isSame(saidBy(doc, id), after) || !isSame(saidBy(doc, id), expects.knew.get(id)) : suggestionsIn(doc, id).has(id))) {
          patch(draft.key, null)
          return
        }
        // what it waits for is what the answer says
        const waitsFor: Expected = isCorrection ? { ...expects, into: id, changed: [{ id, before: saidBy(doc, id) ?? { inserted: '', deleted: '' }, after }] } : { ...expects, into: null }
        patch(draft.key, { status: 'sent', id, request: { ...request, expects: waitsFor } })
        // marks normally arrive within a second; the panel lists the suggestion either way
        sentTimers.set(
          draft.key,
          setTimer(() => {
            sentTimers.delete(draft.key)
            patch(draft.key, null)
          }, SENT_DRAFT_MS),
        )
      },
      (error) => {
        const back = takenBack.get(draft.key)
        if (back || !unanswered(error)) staysAll(draft.key)
        if (back) {
          takenBack.delete(draft.key)
          return back(null)
        }
        if (!unanswered(error)) return patch(draft.key, { status: 'refused', reason: suggestionErrorKey(error) })
        patch(draft.key, { status: 'refused', reason: NOT_SENT_YET, waits: true })
        armResend()
      },
    )
  }

  /** Words that were taken back before the server had them, once more where they were. */
  const writeAgain = ({ from, to, text, place }: Draft) => {
    if (editor.isDestroyed) return
    const range = place ? rangeOfPlace(view.state, place) : { from, to }
    if (!range) return options.onNotUndone?.('specs.suggestions.errors.anchorNotFound')
    const draft: Draft = { key: newKey(), ...range, text, status: 'sending', place: placeOf(view.state, range.from, range.to) }
    setDrafts([...current(), draft])
    send(draft)
  }

  /** Takes back the last text of this person: the one that is not sent, or the last suggestion. False: there is none. */
  const undo = (): boolean => {
    const draft = current().findLast((d) => d.status === 'editing' || d.status === 'sending' || d.waits)
    if (!draft) return history.undo()
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    const write = () => writeAgain(draft)
    // the server has it, or may have it: what came of it goes when it says so
    if ((draft.status === 'sending' && !draft.held) || draft.came) takenBack.set(draft.key, history.takesBack(write))
    else history.tookBack(write)
    if (draft.waits && draft.came) send(draft)
    patch(draft.key, null)
    return true
  }

  /** Sends what stood behind a text that has arrived now, or that was refused or taken away. */
  const sendHeld = () => {
    if (removed) return
    for (const d of current()) if (d.held && !isBehind(current(), d)) send(d)
    if (on && !editor.isDestroyed && sendTimer === null) flushEditing()
  }

  const sendWaiting = () => {
    if (resendTimer !== null) clearTimer(resendTimer)
    resendTimer = null
    for (const d of current()) if (d.waits) send(d)
    rest()
  }

  const armResend = () => {
    if (removed || resendTimer !== null) return
    resendTimer = setTimer(sendWaiting, resendDelay)
    resendDelay = Math.min(resendDelay * 2, REGISTER_BACKOFF_MS.max)
  }

  const onOnline = () => {
    resendDelay = REGISTER_BACKOFF_MS.first
    sendWaiting()
  }
  const onBeforeUnload = (event: Event) => {
    if (current().some(isUnsent)) event.preventDefault()
  }
  options.target?.addEventListener('online', onOnline)
  options.target?.addEventListener('beforeunload', onBeforeUnload)

  const armSend = () => {
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    if (!draftsOf(view.state).some((d) => d.status === 'editing')) return
    sendTimer = setTimer(() => {
      sendTimer = null
      // a word that is being put together belongs to the draft
      if (view.composing) armSend()
      else flushEditing()
    }, DRAFT_SEND_MS)
  }

  /** Sends the draft being typed; behind a text that is on its way it stays open, and takes the next letters too. */
  const flushEditing = () => {
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing && !isBehind(draftsOf(view.state), editing)) send(editing)
  }

  /** The person writes no more here: what they were typing is finished. */
  const finishEditing = () => {
    const editing = draftsOf(view.state).find((d) => d.status === 'editing')
    if (editing) send(editing)
  }

  const act = (asked: DraftAction) => {
    const action = asked.type === 'escape' ? asked : { ...asked, ...rangeOfText(view.state.doc, asked.from, asked.to) }
    if (action.type !== 'escape' && !takesSuggestions(view.state, action.from, action.to)) return options.onRefused('code')
    history.forgetUndone()
    const before = draftsOf(view.state)
    const edit = editDrafts(before, view.state.doc, action, newKey)
    const isWhereItWas = (d: Draft) => before.some((b) => b.key === d.key && b.from === d.from && b.to === d.to)
    setDrafts(edit.drafts.map((d) => (isWhereItWas(d) ? d : { ...d, place: placeOf(view.state, d.from, d.to) })), edit.caret)
    for (const d of edit.send) send(d)
    armSend()
  }

  const controls = {
    retry: (key: string) => {
      const draft = current().find((d) => d.key === key)
      if (draft) send(draft)
    },
    discard: (key: string) => patch(key, null),
  }

  // The keyboard of a phone writes a word anew that stands in the text, also for one Backspace: the word is struck, and what
  // the keyboard writes behind it is taken when it is done. A word that takes the place of marked text finds it struck too, and
  // stands in front of it until then: were it still marked, a caret of a colleague in the line, drawn meanwhile, marked it again.
  const wordEvents = beforeWord((v, isChange) => {
    const { from, to } = v.state.selection
    if (!on || from === to) return
    act({ type: 'backspace', from, to })
    if (!isChange) v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, from)))
  })

  const plugin = new Plugin<RemoteState>({
    key: suggestRemoteKey,
    state: {
      init: () => ({ drafts: [], on: true }),
      apply(tr, value, old, state) {
        const meta = tr.getMeta(suggestRemoteKey) as RemoteState | undefined
        if (meta) return meta
        if (!tr.docChanged || value.drafts.length === 0) return value
        // the binding is one object, and has the new text before it is drawn
        const came = whatCame(value.drafts, old.doc, state.doc)
        const drafts = value.drafts.map((d) => (came.some((one) => one.draft === d) ? { ...d, came: true } : d))
        const beside = besideWhatCame(came, old.doc, state.doc)
        const next = mapDrafts(drafts, tr.mapping, state.doc, (d) => (d.came ? null : beside(d.from, d.to)) ?? (d.place ? (rangeOfPlace(old, d.place) ?? 'gone') : null))
        const placed = (from: number, to: number) => placeOf(old, from, to)
        return { ...value, drafts: came.length === 0 ? next : eaten(settled(behindWhatCame(next, value.drafts, came, placed), came, placed), state.doc, placed) }
      },
    },
    view: () => ({
      update: (v) => {
        for (const look of [...onChange]) look()
        if (draftsOf(v.state).some((d) => d.held || d.status === 'editing')) queueMicrotask(sendHeld)
      },
    }),
    // The server writes a sent draft's text where the caret is, and the shared document's selection restore keeps the
    // caret before it: the next keystroke went in front of the person's own text (a sentence typed with a pause came
    // out in the wrong order) and Backspace struck the character before it (CMT-029 of the corner-case scenarios,
    // 2026-12-21). A caret at the start of the text of this person's draft that just arrived goes after it.
    appendTransaction(trs, oldState, newState) {
      const caret = newState.selection
      const caretAt = (at: number) => (newState.doc.resolve(at).parent.inlineContent ? newState.tr.setSelection(TextSelection.create(newState.doc, at)) : null)
      if (!caret.empty || !trs.some((tr) => tr.docChanged && tr.getMeta(ySyncPluginKey) !== undefined)) return null
      const was = oldState.selection
      // where the person writes, the caret stays with what they write
      const open = was.empty ? draftsOf(oldState).find((d) => d.status === 'editing' && d.to === was.from) : undefined
      const now = open && draftsOf(newState).find((d) => d.key === open.key)
      if (now) return now.to === caret.from ? null : caretAt(now.to)
      const came = whatCame(draftsOf(oldState), oldState.doc, newState.doc)
      const beside = was.empty ? besideWhatCame(came, oldState.doc, newState.doc)(was.from, was.from) : null
      if (beside) return beside.to === caret.from ? null : caretAt(beside.to)
      for (const { draft, text } of came) {
        // of a word that is corrected a part can stand there already, and the caret behind it
        if (text && caret.from !== text.to && (text.from === caret.from || (was.empty && was.from === draft.to))) return caretAt(text.to)
      }
      return null
    },
    // the shared document changes only through the server for this person
    filterTransaction(tr: Transaction) {
      if (!on || !tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined) return true
      if (tr.steps.some((s) => !(s instanceof ReplaceStep))) options.onRefused(formOf(tr))
      // blocks a command puts in (a table, a list item) say so instead of doing nothing
      else if (tr.steps.some((s) => s instanceof ReplaceStep && holdsMoreThanText(s.slice))) options.onRefused('structure')
      return false
    },
    props: {
      decorations: (state) => decorationsOf(state, options.t, controls),
      handleTextInput(v, from, to, text) {
        if (!on) return false
        // an input method's text is taken when it is done
        if (v.composing) return true
        act({ type: 'type', from, to, text })
        return true
      },
      handleKeyDown(v, event) {
        if (!on) return false
        const step = historyKey(event)
        if (step) {
          if (step === 'undo') undo()
          else history.redo()
          return true
        }
        const { from, to } = v.state.selection
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const written = enterIn(v.state, draftsOf(v.state).find((d) => d.status === 'editing' && from === to && d.from <= from && from <= d.to)?.text)
          if (written) act({ type: 'type', from, to, text: written })
          else options.onRefused('structure')
          return true
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          act({ type: event.key === 'Backspace' ? 'backspace' : 'delete', from, to, unit: event.metaKey ? 'line' : event.ctrlKey || event.altKey ? 'word' : 'letter' })
          return true
        }
        if (event.key === 'Escape' && draftsOf(v.state).some((d) => d.status === 'editing')) {
          act({ type: 'escape' })
          return true
        }
        return false
      },
      handlePaste(v, event, slice) {
        if (!on) return false
        const { from, to } = v.state.selection
        const text = pastedText(slice, event.clipboardData, v.state)
        if (text) act({ type: 'type', from, to, text })
        if (text && losesForm(slice)) options.onRefused('pasted')
        return true
      },
      handleDrop() {
        if (!on) return false
        options.onRefused('drop')
        return true
      },
      handleDOMEvents: {
        // Undo and Redo of the browser's own menu, and of a phone
        beforeinput: (_view, event) => on && answerHistory(event, (step) => (step === 'undo' ? undo() : history.redo())),
        // the last word of an input method is read a moment after the focus went; one that is back by then ends nothing
        blur: (v) => {
          setTimer(() => {
            if (!removed && !editor.isDestroyed && !v.hasFocus()) finishEditing()
          }, BLUR_MS)
          return false
        },
        compositionstart(v, event) {
          words.readIfDone()
          return wordEvents.compositionstart!.call(this, v, event)
        },
        compositionupdate(v, event) {
          words.readIfDone()
          word = event.data
          return wordEvents.compositionupdate!.call(this, v, event)
        },
        compositionend(_view, event) {
          word = event.data
          return false
        },
        cut: (v) => {
          const { from, to } = v.state.selection
          // the browser copies first; the deletion it then asks for is refused above and drafted here
          if (on && from < to) queueMicrotask(() => act({ type: 'backspace', from, to }))
          return false
        },
      },
    },
  })
  editor.registerPlugin(plugin, (p, plugins) => [p, ...plugins])

  const turnOff = () => {
    if (!on) return
    // what was being typed is sent; it stays, as every draft does that the server has not taken yet
    if (!editor.isDestroyed) finishEditing()
    on = false
    if (sendTimer !== null) clearTimer(sendTimer)
    sendTimer = null
    setDrafts(current().filter((d) => d.status !== 'sent' && (d.came || hasContent(d))))
  }
  const resume = (again: SuggestRemoteOptions): boolean => {
    if (removed || editor.isDestroyed) return false
    options = again
    on = true
    setDrafts([...current()])
    return true
  }
  return Object.assign(turnOff, controls, { resume })
}
