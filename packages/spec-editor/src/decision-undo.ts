/**
 * RVW-4: what it takes to undo an accepted suggestion later. The marks are gone then, and with them the text that it
 * replaced, so what stood there is kept when it is accepted: for each place that the suggestion changed, what stands there
 * now and what stood there before. An undo puts the old text back only where the new one still stands word for word:
 * nobody's later work is written over.
 *
 * A place is some words of a paragraph (or of any other block of text), so that work beside them does not matter; or
 * whole blocks that came or went (a criterion, a row, a paragraph). Where neither says it all (the first criterion of a
 * list went, and the list begins with another number), it is the top-level blocks that are different.
 */
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import type { Mapping } from '@tiptap/pm/transform'
import { decideSuggestion, overtakenBy, suggestionPartKind, suggestionsIn, type SuggestionPartKind } from './suggestions.ts'

/** One place of a document after a decision, and what it takes to have it as it was. */
export interface UndoPlace {
  from: number
  to: number
  /** The nodes that stand there, and those that stood there: siblings of one parent. */
  after: Fragment
  before: Fragment
  /** Of whole blocks that went: the text of the blocks they stood between; null at the end of what holds them. */
  between?: Beside
}

interface Beside {
  left: string | null
  right: string | null
}

/** `UndoPlace` as it is stored, its nodes as JSON. */
export interface StoredUndoPlace {
  after: unknown[]
  before: unknown[]
  /** Words of a line, and no whole blocks. */
  words: boolean
  /** What stands beside it: the text of the line before and after the words, or that of the blocks around (`UndoPlace.between`). */
  beside: Beside | null
}

/** So many characters beside the words of a line, or of a block, say where nothing is left of them. */
const EDGE = 16
const BLOCK_EDGE = 200
/** Stands for what is no text, so that a character is a position. */
const OBJECT = '\ufffc'

const asMade = (doc: ProseMirrorNode): Transaction => EditorState.create({ doc }).tr

/** `doc` with `ids` accepted as a decision accepts them: what they overtake is rejected first. */
function accepted(doc: ProseMirrorNode, ids: readonly string[]): Transaction {
  const tr = asMade(doc)
  const marks = suggestionsIn(doc)
  for (const id of overtakenBy(marks, new Set(ids))) decideSuggestion(tr, id, 'reject')
  for (const id of ids) decideSuggestion(tr, id, 'accept')
  return tr
}

const survives = (mapping: Mapping, at: number): boolean => !mapping.mapResult(at, 1).deletedAfter

/** The words that are different between two blocks of text, whole nodes of `after` and `before` between the same neighbours. */
function wordsPlace(after: ProseMirrorNode, before: ProseMirrorNode, start: number): UndoPlace | null {
  const from = after.content.findDiffStart(before.content)
  if (from === null) return null
  const ends = after.content.findDiffEnd(before.content)!
  // repeated letters can make the two ends pass the start (`11` and `111`)
  const passed = Math.max(0, from - Math.min(ends.a, ends.b))
  const [toAfter, toBefore] = [ends.a + passed, ends.b + passed]
  // whole words, so that `12` which became `120` later is no `12`
  const text = after.textBetween(0, after.content.size, undefined, OBJECT)
  let [left, right] = [0, 0]
  while (from - left > 0 && isWord(text[from - left - 1]!)) left++
  while (toAfter + right < text.length && isWord(text[toAfter + right]!)) right++
  return {
    from: start + from - left,
    to: start + toAfter + right,
    after: after.content.cut(from - left, toAfter + right),
    before: before.content.cut(from - left, toBefore + right),
  }
}

const isWord = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(char)

/** The top-level blocks that are different, one that stays with them where nothing is left of them. */
function blocksPlace(after: ProseMirrorNode, before: ProseMirrorNode): UndoPlace {
  let first = 0
  while (first < after.childCount && first < before.childCount && after.child(first).eq(before.child(first))) first++
  let last = 0
  while (last < after.childCount - first && last < before.childCount - first && after.child(after.childCount - 1 - last).eq(before.child(before.childCount - 1 - last))) last++
  if (first === after.childCount - last) {
    if (first > 0) first--
    else if (last > 0) last--
  }
  const cut = (doc: ProseMirrorNode) => {
    let from = 0
    for (let i = 0; i < first; i++) from += doc.child(i).nodeSize
    let to = doc.content.size
    for (let i = 0; i < last; i++) to -= doc.child(doc.childCount - 1 - i).nodeSize
    return { from, to, nodes: Fragment.fromArray(doc.children.slice(first, doc.childCount - last)) }
  }
  const [now, was] = [cut(after), cut(before)]
  return { from: now.from, to: now.to, after: now.nodes, before: was.nodes }
}

/** `doc` with each of `places` as it was, from the end so that the earlier positions stay right. */
function putBack(tr: Transaction, places: readonly UndoPlace[]): Transaction {
  for (const place of [...places].sort((a, b) => a.from - b.from || a.to - b.to).reverse()) tr.replaceWith(place.from, place.to, place.before)
  return tr
}

/**
 * The places of `doc` once `ids` are accepted there that hold what `id`, one of them, changed: put back, the document is
 * as if `id` alone had been rejected. Null when nothing would be different, or it cannot be said.
 */
export function undoPlaces(doc: ProseMirrorNode, id: string, ids: readonly string[] = [id]): UndoPlace[] | null {
  // the document in which only `id` still waits
  const others = ids.filter((one) => one !== id)
  const waiting = others.length > 0 ? accepted(doc, others).doc : doc
  const marks = suggestionsIn(waiting, id).get(id)
  if (!marks) return null
  const [kept, taken] = [accepted(waiting, [id]), asMade(waiting)]
  for (const one of overtakenBy(suggestionsIn(waiting), new Set([id]))) decideSuggestion(taken, one, 'reject')
  decideSuggestion(taken, id, 'reject')
  const [after, before] = [kept.doc, taken.doc]
  // decided in another order, a list can have other numbers
  const now = others.length > 0 ? accepted(doc, ids).doc : after
  if (now.eq(before)) return null
  // what a line stood between, before any of them was accepted: the line beside it may go as well
  const around = others.length > 0 ? betweensOf(doc, id) : undefined
  const places = now.eq(after) ? placesOf(waiting, marks.parts, kept, taken, around) : null
  if (places && fits(now, places, before)) return places
  const whole = blocksPlace(now, before)
  return fits(now, [whole], before) ? [whole] : null
}

function fits(after: ProseMirrorNode, places: readonly UndoPlace[], before: ProseMirrorNode): boolean {
  try {
    return putBack(asMade(after), places).doc.eq(before)
  } catch {
    // the blocks do not go there without what is around them
    return false
  }
}

/** The text of a block once what waits in it is accepted; of one that goes as a whole, what it was. Null for none. */
function textAfterwards(block: ProseMirrorNode | null): string | null {
  if (!block) return null
  const read = (without: SuggestionPartKind) => {
    let text = ''
    block.descendants((node) => {
      if (node.isText && !node.marks.some((mark) => suggestionPartKind(mark) === without)) text += node.text
    })
    return text
  }
  return (read('delete') || read('insert')).slice(0, BLOCK_EDGE)
}

type Parts = ReadonlyArray<{ from: number; to: number; block?: true }>

/** Where the lines and the whole blocks begin that these parts of a suggestion change. */
const unitsOf = (doc: ProseMirrorNode, parts: Parts): number[] => [...new Set(parts.map((part) => (part.block ? part.from : doc.resolve(part.from).before())))]

/** Where the outermost node begins that goes with the one at `at`: a line takes the item around it along. */
function goesWith(doc: ProseMirrorNode, at: number, mapping: Mapping): number {
  let top = at
  for (let $at = doc.resolve(top); $at.depth > 0 && !survives(mapping, $at.before()); $at = doc.resolve(top)) top = $at.before()
  return top
}

function betweenOf(doc: ProseMirrorNode, top: number): Beside {
  const $top = doc.resolve(top)
  return { left: textAfterwards($top.nodeBefore), right: textAfterwards($top.parent.maybeChild($top.index() + 1)) }
}

/** What each block stands between that goes when `id` is accepted in `doc`. */
function betweensOf(doc: ProseMirrorNode, id: string): Beside[] {
  const marks = suggestionsIn(doc, id).get(id)
  const { mapping } = accepted(doc, [id])
  const tops = marks ? unitsOf(doc, marks.parts).filter((at) => !survives(mapping, at)).map((at) => goesWith(doc, at, mapping)) : []
  return [...new Set(tops)].map((top) => betweenOf(doc, top))
}

/** The changed words of each line and the blocks that came or went; null when a line is another one now. */
function placesOf(doc: ProseMirrorNode, parts: Parts, kept: Transaction, taken: Transaction, around?: Beside[]): UndoPlace[] | null {
  const units = unitsOf(doc, parts)
  const places: UndoPlace[] = []
  const gone = new Set<number>()
  for (const at of units) {
    const [stays, stayed] = [survives(kept.mapping, at), survives(taken.mapping, at)]
    if (stays && stayed) {
      const [from, was] = [kept.mapping.map(at, 1), taken.mapping.map(at, 1)]
      const [a, b] = [kept.doc.nodeAt(from), taken.doc.nodeAt(was)]
      if (!a?.isTextblock || !b?.isTextblock || a.type !== b.type) return null
      const place = wordsPlace(a, b, from + 1)
      if (place) places.push(place)
    } else if (stays) {
      const from = kept.mapping.map(at, 1)
      const node = kept.doc.nodeAt(from)
      if (!node) return null
      places.push({ from, to: from + node.nodeSize, after: Fragment.from(node), before: Fragment.empty })
    } else if (stayed) {
      const top = goesWith(doc, at, kept.mapping)
      if (gone.has(top)) continue
      gone.add(top)
      const node = taken.doc.nodeAt(taken.mapping.map(top, 1))
      if (!node) return null
      const from = kept.mapping.map(top, 1)
      const between = around?.[gone.size - 1] ?? betweenOf(doc, top)
      places.push({ from, to: from, after: Fragment.empty, before: Fragment.from(node), between })
    }
  }
  // blocks that went one after the other are one place, or nobody could say which comes first
  const out: UndoPlace[] = []
  for (const place of places) {
    const last = out.at(-1)
    if (last?.between && place.between && last.from === place.from) {
      last.before = last.before.append(place.before)
      last.between.right = place.between.right
    } else out.push(place)
  }
  return out.length > 0 ? out : null
}

/** The text of the line at `from`..`to` on both sides of it. */
function lineBeside(doc: ProseMirrorNode, from: number, to: number): { left: string; right: string } {
  const $from = doc.resolve(from)
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, OBJECT)
  const [left, right] = [$from.parentOffset, to - $from.start()]
  return { left: text.slice(Math.max(0, left - EDGE), left), right: text.slice(right, right + EDGE) }
}

/** `place` of `doc` as it is stored. */
export function storedUndo(doc: ProseMirrorNode, place: UndoPlace): StoredUndoPlace {
  const words = doc.resolve(place.from).parent.isTextblock
  return {
    after: (place.after.toJSON() as unknown[] | null) ?? [],
    before: (place.before.toJSON() as unknown[] | null) ?? [],
    words,
    beside: words ? lineBeside(doc, place.from, place.to) : (place.between ?? null),
  }
}

/**
 * Where a stored place is in `doc`, which others may have changed since: `at` is what its anchor says (null when that is
 * gone). Null when something else stands there now.
 */
export function findUndo(doc: ProseMirrorNode, stored: StoredUndoPlace, at: { from: number; to: number } | null): UndoPlace | null {
  if (!at || at.from > doc.content.size) return null
  const { schema } = doc.type
  let [after, before] = [Fragment.empty, Fragment.empty]
  try {
    after = Fragment.fromJSON(schema, stored.after)
    before = Fragment.fromJSON(schema, stored.before)
  } catch {
    // it was kept by a version whose blocks were others
    return null
  }
  const $at = doc.resolve(at.from)
  if ($at.parent.isTextblock !== stored.words) return null
  const to = at.from + after.size
  const [line, offset] = [$at.parent.content, $at.parentOffset]
  const stands = (from: number, nodes: Fragment) => from >= 0 && from + nodes.size <= line.size && line.cut(from, from + nodes.size).eq(nodes)
  if (!stands(offset, after)) return null
  // somebody wrote again what went
  if (before.size > after.size && (stands(offset, before) || stands(offset + after.size - before.size, before))) return null
  const { beside } = stored
  if (beside && stored.words) {
    const now = lineBeside(doc, at.from, to)
    // the words became a part of longer ones
    if (after.size > 0 && (isWord(now.left.at(-1)) !== isWord(beside.left?.at(-1)) || isWord(now.right[0]) !== isWord(beside.right?.[0]))) return null
    // nothing is left of them: one side still says where they were, and an empty one says it only with the other
    const [isLeft, isRight] = [now.left === beside.left, now.right === beside.right]
    if (after.size === 0 && !(isLeft && isRight) && !(isLeft && now.left !== '') && !(isRight && now.right !== '')) return null
  }
  if (beside && !stored.words && textAfterwards($at.nodeBefore) !== beside.left && textAfterwards($at.nodeAfter) !== beside.right) return null
  return { from: at.from, to, after, before }
}

/** Puts `places` of the transaction's document back as they were. */
export function applyUndo(tr: Transaction, places: readonly UndoPlace[]): void {
  putBack(tr, places)
}
