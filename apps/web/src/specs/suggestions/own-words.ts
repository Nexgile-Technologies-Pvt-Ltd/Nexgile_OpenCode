/**
 * What a person who may only suggest has suggested in this document already, and what a draft of theirs makes of it. The server
 * writes it (`proposeTyped`): words typed in their own suggestion belong to it, and taken back they are gone. The page works the
 * same out before it asks, to know the change when it arrives in the text, and what Undo has to bring back (`typed-history.ts`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Transform } from '@tiptap/pm/transform'
import { ownTextIn, proposeTyped, suggestionsIn, type SuggestionInDoc } from '@nexgile/spec-editor'

/** So many letters say where a place is. */
const CONTEXT = 64

/** An edit of the text: `from..to` goes, and `text` comes behind it. */
export interface TextEdit {
  from: number
  to: number
  text: string
}

/** What a suggestion says: the words that it proposes, and those that it strikes. */
export interface Said {
  inserted: string
  deleted: string
}

export interface OwnChange {
  id: string
  before: Said
  /** Null when nothing of the suggestion is left. */
  after: Said | null
}

export interface Expected {
  /** What every suggestion in the text said when the server was asked. */
  knew: ReadonlyMap<string, SuggestionInDoc>
  /** The suggestions of this person that change. */
  changed: OwnChange[]
  /** The one of them that this edit goes into, or null when it is a new suggestion. */
  into: string | null
  /** Where `text` ends in the words of that one. */
  end: number
  /** The same where the server begins a new one, because they wrote `into` longer ago. */
  otherwise?: Pick<Expected, 'changed'>
}

export const isSame = (one: Said | null | undefined, other: Said | null | undefined): boolean => (one ? one.inserted === other?.inserted && one.deleted === other?.deleted : !other)

interface Run {
  from: number
  to: number
  /** Where it begins in the words of the suggestion. */
  at: number
}

/** Where the words stand that a suggestion proposes (`inserted`), which has a line break between those of two blocks. */
function runsOf(doc: ProseMirrorNode, s: SuggestionInDoc): Run[] {
  const runs: Run[] = []
  let at = 0
  let block: ProseMirrorNode | null = null
  for (const part of s.parts) {
    if (part.kind !== 'insert' || part.block) continue
    const { parent } = doc.resolve(part.from)
    if (block && parent !== block) at += 1
    block = parent
    runs.push({ from: part.from, to: part.to, at })
    at += part.to - part.from
  }
  return runs
}

/** The place of a letter in the words of a suggestion: before the letter that begins there, or behind the one that ends there. */
function placeOfLetter(runs: readonly Run[], offset: number, side: 'before' | 'behind'): number | null {
  const run = runs.find(({ from, to, at }) => (side === 'before' ? offset >= at && offset < at + to - from : offset > at && offset <= at + to - from))
  return run ? run.from + offset - run.at : null
}

/** How many of the words of a suggestion stand before `pos`. */
const lettersBefore = (runs: readonly Run[], pos: number): number => {
  const last = runs.findLast((run) => run.from < pos)
  return last ? last.at + Math.min(last.to, pos) - last.from : 0
}

const said = (s: Said | undefined): Said | null => (s ? { inserted: s.inserted, deleted: s.deleted } : null)

/** What suggestion `id` says now, or null when it is not in the text. */
export const saidBy = (doc: ProseMirrorNode, id: string): Said | null => said(suggestionsIn(doc, id).get(id))

/** The edit that suggestion `id` is, made in one go: what it strikes, and its words behind that. Null when it is not in the text. */
export function editOf(doc: ProseMirrorNode, id: string): TextEdit | null {
  const s = suggestionsIn(doc, id).get(id)
  const struck = s?.parts.filter((part) => part.kind === 'delete' && !part.block) ?? []
  const [from, to] = struck.length > 0 ? [struck[0]!.from, struck.at(-1)!.to] : [s?.from, s?.from]
  return s && from !== undefined && to !== undefined ? { from, to, text: s.inserted } : null
}

/** The words around a suggestion in its line, and those that it strikes. */
export interface Around {
  before: string
  struck: string
  after: string
}

const lineAt = (doc: ProseMirrorNode, pos: number) => {
  const $pos = doc.resolve(pos)
  return { start: $pos.start(), text: $pos.parent.textBetween(0, $pos.parent.content.size, '\n', '\ufffc') }
}

/** What stands around suggestion `id`; null when it is not in one place of one line. */
export function aroundOf(doc: ProseMirrorNode, id: string): Around | null {
  const s = suggestionsIn(doc, id).get(id)
  if (!s || s.parts.some((part) => part.block) || !doc.resolve(s.from).sameParent(doc.resolve(s.to))) return null
  const { start, text } = lineAt(doc, s.from)
  const between = s.parts.map((part, i) => text.slice((s.parts[i - 1]?.to ?? part.from) - start, part.from - start)).join('')
  return between ? null : { before: text.slice(0, s.from - start), struck: s.deleted, after: text.slice(s.to - start) }
}

/**
 * The place between these words, the nearest to `near` in its line; null when neither what stood before nor what stood behind is
 * there. The shared document knows a place by a letter: where that went and came back, or a letter beside it is the same, it
 * answers the place of another one, or none (`near` is null): then it is the only line that has all these words.
 */
export function placeBetween(doc: ProseMirrorNode, near: number | null, { before, struck, after }: Around): { from: number; to: number } | null {
  const placesIn = (text: string, isPlace: (at: number) => boolean) => Array.from({ length: Math.max(0, text.length - struck.length + 1) }, (_, at) => at).filter((at) => text.startsWith(struck, at) && isPlace(at))
  const isBehind = (text: string) => (at: number) => text.slice(0, at).endsWith(before.slice(-CONTEXT))
  const isBefore = (text: string) => (at: number) => text.startsWith(after.slice(0, CONTEXT), at + struck.length)
  const between = (text: string) => placesIn(text, (at) => isBehind(text)(at) && isBefore(text)(at))
  const place = (from: number) => ({ from, to: from + struck.length })
  if (near === null) {
    const found: number[] = []
    if (before || after) {
      doc.descendants((node, pos) => {
        if (node.isTextblock) found.push(...between(lineAt(doc, pos + 1).text).map((at) => pos + 1 + at))
      })
    }
    return found.length === 1 ? place(found[0]!) : null
  }
  const { start, text } = lineAt(doc, near)
  for (const found of [between(text), placesIn(text, isBehind(text)), placesIn(text, isBefore(text))]) {
    const [at] = found.sort((a, b) => Math.abs(a + start - near) - Math.abs(b + start - near))
    if (at !== undefined) return place(start + at)
  }
  return null
}

function changesOf(doc: ProseMirrorNode, edit: TextEdit, own: ReadonlySet<string>, recent: ReadonlySet<string>, knew: Expected['knew']): Pick<Expected, 'changed' | 'into'> {
  const tr = new Transform(doc)
  const ids = proposeTyped(tr, { id: '', ...edit, own, recent })
  const now = suggestionsIn(tr.doc)
  return { changed: ids.filter(Boolean).map((id): OwnChange => ({ id, before: said(knew.get(id))!, after: said(now.get(id)) })), into: ids.at(-1) || null }
}

/** What the server makes of `edit`, for a person whose own waiting suggestions are `isOwn`. */
export function expectedOf(doc: ProseMirrorNode, edit: TextEdit, isOwn: (id: string) => boolean): Expected {
  const knew = suggestionsIn(doc)
  const own = new Set([...knew.keys()].filter(isOwn))
  const nothing: Expected = { knew, changed: [], into: null, end: 0 }
  if (own.size === 0) return nothing
  try {
    // whether they wrote it just now is the server's to say
    const { changed, into } = changesOf(doc, edit, own, own, knew)
    const end = into ? lettersBefore(runsOf(doc, knew.get(into)!), edit.from) + edit.text.length : 0
    return { knew, changed, into, end, ...(into ? { otherwise: changesOf(doc, edit, own, new Set(), knew) } : {}) }
  } catch {
    // it says no to this one
    return nothing
  }
}

/** Where `text` stands that ends at `end` in the words of suggestion `id`, or null when it does not. */
export function placeOfText(doc: ProseMirrorNode, id: string, text: string, end: number): { from: number; to: number } | null {
  const s = suggestionsIn(doc, id).get(id)
  if (!s || !text || s.inserted.slice(end - text.length, end) !== text) return null
  const runs = runsOf(doc, s)
  const [from, to] = [placeOfLetter(runs, end - text.length, 'before'), placeOfLetter(runs, end, 'behind')]
  return from === null || to === null ? null : { from, to }
}

const isInsideLetter = (text: string, at: number): boolean => at > 0 && at < text.length && /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1))

/**
 * The edit that makes suggestion `id` propose `after` where it proposes `before`; null when it is not in the text, proposes
 * something else by now, or somebody else's words stand between. It always takes words of the suggestion (or what it strikes),
 * never only a place beside them: there, the server would begin a new one after a while.
 */
export function correctionOf(doc: ProseMirrorNode, id: string, before: string, after: string): TextEdit | null {
  const s = suggestionsIn(doc, id).get(id)
  if (!s || s.inserted !== before) return null
  if (before === '') {
    const struck = s.parts.findLast((part) => part.kind === 'delete' && !part.block)
    return struck ? { from: struck.from, to: struck.to, text: after } : null
  }
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let same = 0
  while (same < shorter - start && before.at(-1 - same) === after.at(-1 - same)) same++
  if (start === before.length - same) {
    if (start > 0) start--
    else same--
  }
  if (isInsideLetter(before, start)) start--
  if (isInsideLetter(before, before.length - same)) same--
  const runs = runsOf(doc, s)
  const [from, to] = [placeOfLetter(runs, start, 'before'), placeOfLetter(runs, before.length - same, 'behind')]
  if (from === null || to === null || ownTextIn(doc, from, to, { has: (one) => one === id }).some((piece) => piece.put === null)) return null
  return { from, to, text: after.slice(start, after.length - same) }
}
