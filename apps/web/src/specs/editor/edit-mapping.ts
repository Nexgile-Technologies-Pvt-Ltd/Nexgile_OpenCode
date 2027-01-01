/**
 * Where the positions of a document are after a transaction, for the decorations that follow it.
 *
 * What somebody else changes comes through the collaboration binding, which puts the whole block of the text in the place of the one
 * that was there: a list of forty criteria for one letter in one of them, or, whenever a plugin comes or goes (a change to Suggesting
 * does that), all of the document with the same content, without an `update` of the editor. Mapped through such a step every decoration
 * of the block would be deleted, and come back only once nobody has written for a moment. So for these the mapping has what is really
 * different: the items that came, went or changed, and in a line the words.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { Mapping, StepMap, type Mappable } from '@tiptap/pm/transform'
import { Decoration, type DecorationSet } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'

/** The transaction's mapping, or, for one of the collaboration binding, that of what differs; an empty one when nothing does. */
export function editMapping(tr: Transaction): Mapping {
  if (!tr.docChanged) return tr.mapping
  if (tr.getMeta(ySyncPluginKey) === undefined) return tr.before.eq(tr.doc) ? new Mapping() : tr.mapping
  const ranges: number[] = []
  differences(tr.before, tr.doc, 0, ranges)
  return new Mapping(ranges.length > 0 ? [new StepMap(ranges)] : [])
}

/** Where the end of some words is after an edit, with what was written there; null when the words went. What went after them, as a new line that was only suggested, takes nothing of theirs with it. */
export function endAfter(mapping: Mappable, pos: number): number | null {
  const withNext = mapping.mapResult(pos, 1)
  if (!withNext.deleted) return withNext.pos
  const withWords = mapping.mapResult(pos, -1)
  return withWords.deleted ? null : withWords.pos
}

/** A mark behind words: an element with a `side` above 0 that `followWords` keeps at them. */
export const markBehind = (pos: number, draw: () => HTMLElement, spec: { side: number; key: string; [name: string]: unknown }): Decoration => Decoration.widget(pos, draw, { ...spec, draw })

/** Marks of `markBehind` after an edit. Mapped by ProseMirror alone, one would go with the text behind it, and come back only when the text is read again. */
export function followWords(marks: DecorationSet, mapping: Mapping, doc: ProseMirrorNode): DecorationSet {
  const lost = new Set<unknown>()
  const mapped = marks.map(mapping, doc, { onRemove: (spec) => lost.add(spec) })
  if (lost.size === 0) return mapped
  const kept = marks.find(undefined, undefined, (spec) => lost.has(spec)).flatMap(({ from, spec }) => {
    const pos = endAfter(mapping, from)
    return pos === null ? [] : [Decoration.widget(pos, spec.draw, spec)]
  })
  return mapped.add(doc, kept)
}

/**
 * Whether the text comes with this transaction: there was an empty line at most. What is drawn beside it is read at once then. The wait for
 * the end of the typing would show a page that moves a moment after it opened.
 */
export const isFirstText = (tr: Transaction): boolean => tr.docChanged && tr.before.content.size <= 2 && tr.doc.content.size > 2
/** How long to wait after an `update` of the editor before the text is read: `ms`, or not at all when the text comes with it. */
export const waitAfter = (event: { transaction?: Transaction } | undefined, ms: number): number => (event?.transaction && isFirstText(event.transaction) ? 0 : ms)

const childrenOf = (node: ProseMirrorNode): ProseMirrorNode[] => Array.from({ length: node.childCount }, (_, i) => node.child(i))
const sizeOf = (nodes: readonly ProseMirrorNode[]): number => nodes.reduce((size, node) => size + node.nodeSize, 0)
const isSame = (a: ProseMirrorNode, b: ProseMirrorNode): boolean => a === b || a.eq(b)

/** Adds to `ranges` where `after` differs from `before`, whose content begins at `start`: position, old size and new size of each place. */
function differences(before: ProseMirrorNode, after: ProseMirrorNode, start: number, ranges: number[]): void {
  if (before.isTextblock || after.isTextblock) return wordsBetween(before, after, start, ranges)
  const were = childrenOf(before)
  const are = childrenOf(after)
  let pos = start
  let first = 0
  while (first < were.length && first < are.length && isSame(were[first]!, are[first]!)) pos += were[first++]!.nodeSize
  let last = were.length
  let lastNow = are.length
  while (last > first && lastNow > first && isSame(were[last - 1]!, are[lastNow - 1]!)) {
    last--
    lastNow--
  }
  // of what is between, the binding keeps the object of each node that nobody changed: those stay, and the others lie between them
  const places = new Map(were.slice(first, last).map((node, i) => [node, first + i]))
  let now = first
  for (let j = first; j < lastNow; j++) {
    const i = places.get(are[j]!)
    if (i === undefined || i < first) continue
    between(were.slice(first, i), are.slice(now, j), pos, ranges)
    pos += sizeOf(were.slice(first, i + 1))
    first = i + 1
    now = j + 1
  }
  between(were.slice(first, last), are.slice(now, lastNow), pos, ranges)
}

/** The nodes `were` at `pos` that `are` now: as many of the same kinds are the same ones with other content, else all of them are others. */
function between(were: readonly ProseMirrorNode[], are: readonly ProseMirrorNode[], pos: number, ranges: number[]): void {
  if (were.length === 0 && are.length === 0) return
  if (were.length !== are.length && isBeginning(were[0], are[0])) {
    differences(were[0]!, are[0]!, pos + 1, ranges)
    return between(were.slice(1), are.slice(1), pos + were[0]!.nodeSize, ranges)
  }
  if (were.length !== are.length || were.some((node, i) => node.type !== are[i]!.type || node.isLeaf)) {
    ranges.push(pos, sizeOf(were), sizeOf(are))
    return
  }
  for (const [i, node] of were.entries()) {
    differences(node, are[i]!, pos + 1, ranges)
    pos += node.nodeSize
  }
}

/** One that was split in two, as a suggested criterion is when it is accepted, or two that became one: the first one begins with the same words. */
function isBeginning(was: ProseMirrorNode | undefined, is: ProseMirrorNode | undefined): boolean {
  if (!was || !is || was.type !== is.type || was.isLeaf) return false
  const [short, long] = [was.textContent, is.textContent].sort((a, b) => a.length - b.length) as [string, string]
  return short !== '' && long.startsWith(short)
}

function wordsBetween(before: ProseMirrorNode, after: ProseMirrorNode, start: number, ranges: number[]): void {
  const from = before.content.findDiffStart(after.content)
  if (from === null) return
  const { a, b } = before.content.findDiffEnd(after.content)!
  // "aa" that became "aaa": the ends met before the place where the two begin to differ
  const met = Math.max(0, from - Math.min(a, b))
  ranges.push(start + from, a + met - from, b + met - from)
}

/** A mark that only CSS draws. The arrow keys do not get past one with nothing in it: ProseMirror sets the caret behind it again (`setSelFocus`). So it holds an element. */
export function passable<E extends HTMLElement>(mark: E, doc: Document = document): E {
  if (!mark.hasChildNodes()) mark.append(doc.createElement('span'))
  return mark
}
