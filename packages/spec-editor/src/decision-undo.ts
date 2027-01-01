/**
 * RVW-4: what it takes to undo an accepted suggestion later. The marks are gone then, and with them the text that it
 * replaced, so what stood there is kept when it is accepted: for each place that the suggestion changed, what stands there
 * now and what stood there before. An undo puts the old text back only where the new one still stands word for word:
 * nobody's later work is written over.
 *
 * A place is some words of a paragraph (or of any other block of text), so that work beside them does not matter; or
 * whole blocks that came or went (a criterion, a row, a paragraph). Where neither says it all (the first criterion of a
 * list went, and the list begins with another number), it is the top-level blocks that are different. The numbers that the platform gives to
 * new requirements a moment later (DPH-1) are nobody's work: whole blocks go with the numbers that they got.
 *
 * LIV-5: a decision can also be undone so that its suggestions wait again, marks and all (`reopenPlaces`), whether they were
 * accepted or rejected, one or many at once. Its places are found and put back in the same way.
 */
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import type { Mapping } from '@tiptap/pm/transform'
import { isLineButNumbers } from '@nexgile/spec-model/feature-rule-ids'
import { N } from './nodes.ts'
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

type Typed = Pick<ReadonlySet<string>, 'has'>

/** `doc` with `ids` accepted as a decision accepts them: what they overtake is rejected first. */
function accepted(doc: ProseMirrorNode, ids: readonly string[], typed: Typed): Transaction {
  const tr = asMade(doc)
  const marks = suggestionsIn(doc)
  for (const id of overtakenBy(marks, new Set(ids))) decideSuggestion(tr, id, 'reject')
  for (const id of ids) decideSuggestion(tr, id, 'accept', typed.has(id))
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
 * as if `id` alone had been rejected. Null when nothing would be different, or it cannot be said. `typed`: those that a person wrote
 * in the text (`decideSuggestion`).
 */
export function undoPlaces(doc: ProseMirrorNode, id: string, ids: readonly string[] = [id], typed: Typed = new Set()): UndoPlace[] | null {
  // the document in which only `id` still waits
  const others = ids.filter((one) => one !== id)
  const waiting = others.length > 0 ? accepted(doc, others, typed).doc : doc
  const marks = suggestionsIn(waiting, id).get(id)
  if (!marks) return null
  const [kept, taken] = [accepted(waiting, [id], typed), asMade(waiting)]
  for (const one of overtakenBy(suggestionsIn(waiting), new Set([id]))) decideSuggestion(taken, one, 'reject')
  decideSuggestion(taken, id, 'reject')
  const [after, before] = [kept.doc, taken.doc]
  // decided in another order, a list can have other numbers
  const now = others.length > 0 ? accepted(doc, ids, typed).doc : after
  if (now.eq(before)) return null
  // what a line stood between, before any of them was accepted: the line beside it may go as well
  const around = others.length > 0 ? betweensOf(doc, id, typed) : undefined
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

/** The lines that said something about the one at `top` and went with it (`_Quality target: …_`). */
function wentAlong(doc: ProseMirrorNode, top: number, mapping: Mapping): Fragment {
  const $top = doc.resolve(top)
  const lines: ProseMirrorNode[] = []
  let at = top + $top.nodeAfter!.nodeSize
  for (let i = $top.index() + 1; i < $top.parent.childCount; i++) {
    const line = $top.parent.child(i)
    if (line.type.name !== N.specMetaLine || survives(mapping, at)) break
    lines.push(line)
    at += line.nodeSize
  }
  return Fragment.from(lines)
}

function betweenOf(doc: ProseMirrorNode, top: number, mapping: Mapping): Beside {
  const $top = doc.resolve(top)
  return { left: textAfterwards($top.nodeBefore), right: textAfterwards($top.parent.maybeChild($top.index() + 1 + wentAlong(doc, top, mapping).childCount)) }
}

/** What each block stands between that goes when `id` is accepted in `doc`. */
function betweensOf(doc: ProseMirrorNode, id: string, typed: Typed): Beside[] {
  const marks = suggestionsIn(doc, id).get(id)
  const { mapping } = accepted(doc, [id], typed)
  const tops = marks ? unitsOf(doc, marks.parts).filter((at) => !survives(mapping, at)).map((at) => goesWith(doc, at, mapping)) : []
  return [...new Set(tops)].map((top) => betweenOf(doc, top, mapping))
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
      const between = around?.[gone.size - 1] ?? betweenOf(doc, top, kept.mapping)
      places.push({ from, to: from, after: Fragment.empty, before: Fragment.from(node).append(wentAlong(doc, top, kept.mapping)), between })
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

/** Whether both are the same nodes. Two suggestions on the same words have their marks in either order: it says nothing. */
function isSame(a: Fragment, b: Fragment): boolean {
  if (a.childCount !== b.childCount || a.size !== b.size) return false
  return a.eq(b) || a.content.every((node, i) => isSameNode(node, b.child(i)))
}

function isSameNode(a: ProseMirrorNode, b: ProseMirrorNode): boolean {
  if (a.eq(b)) return true
  return a.hasMarkup(b.type, b.attrs, a.marks) && a.text === b.text && a.marks.length === b.marks.length && a.marks.every((mark) => mark.isInSet(b.marks)) && isSame(a.content, b.content)
}

/** The attributes that hold the numbers of a list. */
const LIST_NUMBERS: Readonly<Record<string, string>> = { [N.orderedList]: 'start', [N.listItem]: 'number' }

/** Whether `now` is `was` with nothing but the numbers of requirements and criteria that the platform gave since (`isLineButNumbers`). */
function isSameButNumbers(was: Fragment, now: Fragment, given = new Map<string, string>()): boolean {
  return was.childCount === now.childCount && was.content.every((node, i) => isBlockButNumbers(node, now.child(i), given))
}

function isBlockButNumbers(was: ProseMirrorNode, now: ProseMirrorNode, given: Map<string, string>): boolean {
  if (isSameNode(was, now)) return true
  const number = LIST_NUMBERS[was.type.name]
  if (was.isLeaf || !was.hasMarkup(now.type, number === undefined ? now.attrs : { ...now.attrs, [number]: was.attrs[number] }, now.marks)) return false
  if (!was.isTextblock) return isSameButNumbers(was.content, now.content, given)
  const isLine = (a: ProseMirrorNode, b: ProseMirrorNode, i: number) =>
    a.isText && b.isText && a.hasMarkup(b.type, b.attrs, b.marks) && isLineButNumbers(a.text!, b.text!, was.type.name === N.heading && i === 0, given)
  return was.childCount === now.childCount && was.children.every((node, i) => isSameNode(node, now.child(i)) || isLine(node, now.child(i), i))
}

/** The `count` blocks that stand behind `$at`, as they are now; null when there are fewer. */
const blocksBehind = ($at: ResolvedPos, count: number): Fragment | null => ($at.index() + count > $at.parent.childCount ? null : Fragment.fromArray($at.parent.children.slice($at.index(), $at.index() + count)))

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
  // with the numbers that its requirements got since
  const now = !stored.words && after.childCount > 0 ? blocksBehind($at, after.childCount) : null
  if (now && isSameButNumbers(after, now)) after = now
  const to = at.from + after.size
  const [line, offset] = [$at.parent.content, $at.parentOffset]
  const stands = (from: number, nodes: Fragment) => from >= 0 && from + nodes.size <= line.size && isSame(line.cut(from, from + nodes.size), nodes)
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

/** A place of a decision that is undone as a whole, and the suggestions that waited there. */
export interface ReopenPlace extends UndoPlace {
  ids: string[]
}

/** What stands on both sides of `at`, between blocks. */
function besideOf(doc: ProseMirrorNode, at: number): Beside {
  const $at = doc.resolve(at)
  return { left: textAfterwards($at.nodeBefore), right: textAfterwards($at.nodeAfter) }
}

const nodePlace = (from: number, after: ProseMirrorNode, before: ProseMirrorNode, ids: string[]): ReopenPlace => ({ from, to: from + after.nodeSize, after: Fragment.from(after), before: Fragment.from(before), ids })

/**
 * The places that `tr` changed, which decided the suggestions `ids` and did nothing else: put back, the document is as it was
 * and they wait again. `ids` names those that an accepted one took along as well (`overtakenBy`). Null when nothing is different, or it
 * cannot be said.
 */
export function reopenPlaces(tr: Transaction, ids: Iterable<string>): ReopenPlace[] | null {
  const [before, after, mapping] = [tr.before, tr.doc, tr.mapping]
  if (after.eq(before)) return null
  const marks = suggestionsIn(before)
  // the lines and whole blocks that they are in, by where these begin, and whether a whole block is marked
  const units = new Map<number, { ids: Set<string>; block: boolean }>()
  for (const id of ids) {
    for (const part of marks.get(id)?.parts ?? []) {
      const at = part.block ? part.from : before.resolve(part.from).before()
      const unit = units.get(at) ?? { ids: new Set<string>(), block: false }
      unit.ids.add(id)
      unit.block ||= part.block === true
      units.set(at, unit)
    }
  }
  const places: ReopenPlace[] = []
  const inOrder = [...units].sort(([a], [b]) => a - b)
  for (let i = 0; i < inOrder.length; ) {
    // the top-level block with all that was decided in it
    const top = before.resolve(inOrder[i]![0])
    const at = top.depth === 0 ? top.pos : top.before(1)
    const block = before.nodeAt(at)!
    const here: typeof inOrder = []
    while (i < inOrder.length && inOrder[i]![0] < at + block.nodeSize) here.push(inOrder[i++]!)
    places.push(...placesInBlock(before, after, mapping, at, block, here))
  }
  const joined = joinPlaces(places, after)
  if (joined.length > 0 && fits(after, joined, before)) return joined
  const whole = { ...blocksPlace(after, before), ids: [...new Set(ids)] }
  return fits(after, [whole], before) ? [whole] : null
}

/** Those of one top-level block: its lines and what came or went in it; the block as a whole where that does not say it. */
function placesInBlock(before: ProseMirrorNode, after: ProseMirrorNode, mapping: Mapping, at: number, block: ProseMirrorNode, units: ReadonlyArray<[number, { ids: Set<string>; block: boolean }]>): ReopenPlace[] {
  const all = [...new Set(units.flatMap(([, unit]) => [...unit.ids]))]
  const gone = (top: number, nodes: Fragment, ids: string[]): ReopenPlace => {
    const from = mapping.map(top, 1)
    return { from, to: from, after: Fragment.empty, before: nodes, between: besideOf(after, from), ids }
  }
  if (!survives(mapping, at)) return [gone(at, Fragment.from(block), all)]
  const start = mapping.map(at, 1)
  const now = after.nodeAt(start)
  if (!now) return []
  const places: ReopenPlace[] = []
  // up to where the last one reaches: what is in a whole block that is put back comes with it
  let until = 0
  for (const [unitAt, { ids, block: isBlock }] of units) {
    if (unitAt < until) {
      places.at(-1)!.ids.push(...ids)
      continue
    }
    if (!survives(mapping, unitAt)) {
      const top = goesWith(before, unitAt, mapping)
      const nodes = Fragment.from(before.nodeAt(top)!).append(wentAlong(before, top, mapping))
      places.push(gone(top, nodes, [...ids]))
      until = top + nodes.size
      continue
    }
    const from = mapping.map(unitAt, 1)
    const [is, was] = [after.nodeAt(from), before.nodeAt(unitAt)!]
    if (!is) continue
    if (isBlock || !is.isTextblock || is.type !== was.type) {
      places.push(nodePlace(from, is, was, [...ids]))
      until = unitAt + was.nodeSize
    } else {
      const words = wordsPlace(is, was, from + 1)
      if (words) places.push({ ...words, ids: [...ids] })
    }
  }
  const joined = joinPlaces(places, after)
  const back = putBackIn(after, joined, start, now)
  return back?.eq(block) ? joined : [nodePlace(start, now, block, all)]
}

/** The block at `start` with `places` as they were; null when they do not go there. */
function putBackIn(after: ProseMirrorNode, places: readonly UndoPlace[], start: number, now: ProseMirrorNode): ProseMirrorNode | null {
  if (places.some((place) => place.from < start || place.to > start + now.nodeSize)) return null
  try {
    return putBack(asMade(after), places).doc.nodeAt(start)
  } catch {
    return null
  }
}

/** Blocks that went one after the other are one place, or nobody could say which comes first. */
function joinPlaces(places: readonly ReopenPlace[], after: ProseMirrorNode): ReopenPlace[] {
  const out: ReopenPlace[] = []
  for (const place of places) {
    const last = out.at(-1)
    if (last?.between && place.between && last.from === place.from) out[out.length - 1] = { ...last, before: last.before.append(place.before), between: besideOf(after, place.from), ids: [...last.ids, ...place.ids] }
    else out.push(place)
  }
  return out.map((place) => ({ ...place, ids: [...new Set(place.ids)] }))
}

/**
 * Where a stored place is when its anchor does not say it any more: the line was deleted and came back with the undo of a later
 * decision. It is the one place where the same stands with the same on both sides of it; null when there is none, or several.
 */
function searchUndo(doc: ProseMirrorNode, stored: StoredUndoPlace): UndoPlace | null {
  const { beside, words } = stored
  if (stored.after.length === 0 && !beside?.left && !beside?.right) return null
  const found: UndoPlace[] = []
  const look = (at: number) => {
    const place = findUndo(doc, stored, { from: at, to: at })
    const $at = doc.resolve(at)
    // the end of an item says the same as the end of its last line
    if (!place || (!words && !$at.parent.canReplace($at.index(), $at.index() + place.after.childCount, place.before))) return
    const now = beside && (words ? lineBeside(doc, place.from, place.to) : besideOf(doc, place.from))
    if (!beside || (now!.left === beside.left && now!.right === beside.right)) found.push(place)
  }
  const inside = (parent: ProseMirrorNode, start: number) => {
    if (parent.isTextblock) {
      if (words) for (let at = 0; at <= parent.content.size; at++) look(start + at)
      return
    }
    parent.forEach((child, offset) => {
      if (!words) look(start + offset)
      if (!child.isLeaf) inside(child, start + offset + 1)
    })
    if (!words) look(start + parent.content.size)
  }
  inside(doc, 0)
  return found.length === 1 ? found[0]! : null
}

/**
 * Puts back what can be put back of a decision's `places` in `tr`, and answers whose suggestions wait again. One whose text
 * somebody changed since stays as it was decided, and with it every other one of the same place.
 */
export function reopen(tr: Transaction, places: ReadonlyArray<{ stored: StoredUndoPlace; ids: readonly string[]; at: { from: number; to: number } | null }>): Set<string> {
  const found = places.map(({ stored, ids, at }) => ({ ids, place: findUndo(tr.doc, stored, at && { from: tr.mapping.map(at.from), to: tr.mapping.map(at.to) }) ?? searchUndo(tr.doc, stored) }))
  const lost = new Set(found.flatMap(({ ids, place }) => (place ? [] : ids)))
  for (let size = -1; size !== lost.size; ) {
    size = lost.size
    for (const { ids } of found) if (ids.some((id) => lost.has(id))) for (const id of ids) lost.add(id)
  }
  const back = found.filter(({ ids }) => !ids.some((id) => lost.has(id)))
  applyUndo(tr, back.map(({ place }) => place!))
  return new Set(back.flatMap(({ ids }) => ids))
}
