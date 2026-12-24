/**
 * How a change of the server is written into the shared document so that every block that stays keeps its shared type.
 *
 * `updateYFragment` compares the document before with the document after. Where a block went and others changed, it
 * pairs them by their place: the type of item 1 becomes item 2, that of item 2 becomes item 3, and item 3 is deleted.
 * The text is right, but what somebody types in item 2 meanwhile lands in item 3, and an undo brings text back in the
 * wrong item. So a change is written in at most five stages, in each of which the comparison finds every block
 * by itself: first the blocks that went, then the changes in those that stay, then the new blocks.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import type { Mapping } from '@tiptap/pm/transform'

type Same = (a: ProseMirrorNode, b: ProseMirrorNode) => boolean

/** What two nodes share that say the same, whatever their attributes (an item gets another number when one before it goes). */
const wordsOf = (node: ProseMirrorNode): string => `${node.type.name}\u0000${node.textContent}`

/**
 * Adds to `from` what `a[aStart..aEnd)` and `b[bStart..bEnd)` have in common, in document order: the common start and
 * end first, then for each of `b` the first of `a` after the last match with the same words that `same` accepts.
 */
function match(a: readonly ProseMirrorNode[], b: readonly ProseMirrorNode[], from: number[], [aStart, aEnd]: [number, number], [bStart, bEnd]: [number, number], same: Same): void {
  while (aStart < aEnd && bStart < bEnd && same(a[aStart]!, b[bStart]!)) from[bStart++] = aStart++
  while (aStart < aEnd && bStart < bEnd && same(a[aEnd - 1]!, b[bEnd - 1]!)) from[--bEnd] = --aEnd
  if (aStart === aEnd || bStart === bEnd) return
  const byWords = new Map<string, { at: number[]; next: number }>()
  for (let i = aStart; i < aEnd; i++) {
    const words = wordsOf(a[i]!)
    const list = byWords.get(words)
    if (list) list.at.push(i)
    else byWords.set(words, { at: [i], next: 0 })
  }
  let last = aStart - 1
  for (let j = bStart; j < bEnd; j++) {
    const list = byWords.get(wordsOf(b[j]!))
    if (!list) continue
    while (list.next < list.at.length && list.at[list.next]! <= last) list.next++
    for (let k = list.next; k < list.at.length; k++) {
      const i = list.at[k]!
      if (!same(a[i]!, b[j]!)) continue
      from[j] = i
      last = i
      list.next = k + 1
      break
    }
  }
}

/** A block that stays, with what it becomes and which of its children stay (in order; none: its content is written as one). */
interface Plan {
  before: ProseMirrorNode
  after: ProseMirrorNode
  kept: { i: number; j: number; plan: Plan }[]
  /** The node of the stage written last. */
  now: ProseMirrorNode
}

/** Where the two nodes' contents start, and the steps between them; without it the blocks are told by their content. */
interface Moved {
  mapping: Mapping
  before: number
  after: number
}

const childrenOf = (node: ProseMirrorNode): ProseMirrorNode[] => Array.from({ length: node.childCount }, (_, i) => node.child(i))

const startsOf = (at: number, children: readonly ProseMirrorNode[]): number[] => {
  const starts: number[] = []
  for (const child of children) {
    starts.push(at)
    at += child.nodeSize
  }
  return starts
}

/**
 * For each child of `after` the index of the child of `before` it is, or -1 for a new one: the same node, the one the
 * steps moved there, an equal one, one with the same words, else (a changed child between two of them) the one at its
 * place with its type.
 */
function pairs(a: readonly ProseMirrorNode[], b: readonly ProseMirrorNode[], moved: Moved | null): number[] {
  const from = new Array<number>(b.length).fill(-1)
  /** Each run of `b` without a match, with the run of `a` that stands at its place. */
  const gaps = (visit: (inA: [number, number], inB: [number, number]) => void): void => {
    const open: [[number, number], [number, number]][] = []
    let aLow = 0
    let bLow = 0
    for (let j = 0; j <= b.length; j++) {
      const i = j === b.length ? a.length : from[j]!
      if (i < 0) continue
      if (bLow < j && aLow < i) open.push([[aLow, i], [bLow, j]])
      aLow = i + 1
      bLow = j + 1
    }
    for (const [inA, inB] of open) visit(inA, inB)
  }
  if (moved) {
    match(a, b, from, [0, a.length], [0, b.length], (x, y) => x === y)
    const starts = startsOf(moved.before, a)
    const at = new Map(startsOf(moved.after, b).map((pos, j) => [pos, j]))
    gaps(([aLow, aEnd], [bLow, bEnd]) => {
      let last = bLow - 1
      for (let i = aLow; i < aEnd; i++) {
        const place = moved.mapping.mapResult(starts[i]!, 1)
        const j = place.deletedAfter ? undefined : at.get(place.pos)
        if (j === undefined || j <= last || j >= bEnd || a[i]!.type !== b[j]!.type) continue
        from[j] = i
        last = j
      }
    })
  }
  gaps((inA, inB) => match(a, b, from, inA, inB, (x, y) => x.eq(y)))
  gaps((inA, inB) => match(a, b, from, inA, inB, (x, y) => x.type === y.type && x.textContent !== '' && x.textContent === y.textContent))
  gaps(([aLow, aEnd], [bLow, bEnd]) => {
    let i = aLow
    for (let j = bLow; j < bEnd && i < aEnd; j++) if (a[i]!.type === b[j]!.type) from[j] = i++
  })
  return from
}

function planOf(before: ProseMirrorNode, after: ProseMirrorNode, moved: Moved | null): Plan {
  if (before === after || before.eq(after)) return { before, after: before, kept: [], now: before }
  if (before.isTextblock || before.isLeaf) return { before, after, kept: [], now: before }
  const a = childrenOf(before)
  const b = childrenOf(after)
  const beforeStarts = moved ? startsOf(moved.before, a) : []
  const afterStarts = moved ? startsOf(moved.after, b) : []
  const kept: Plan['kept'] = []
  pairs(a, b, moved).forEach((i, j) => {
    if (i < 0) return
    const inside = moved ? { mapping: moved.mapping, before: beforeStarts[i]! + 1, after: afterStarts[j]! + 1 } : null
    kept.push({ i, j, plan: planOf(a[i]!, b[j]!, inside) })
  })
  return { before, after, kept, now: before }
}

/** The stages: the blocks that went, the changes in those that stay, the new blocks. */
const CHANGED = 3
const LAST = 5

/**
 * The node of a stage: the very node of the stage before where nothing changes, which is how the comparison knows it.
 * It needs two blocks it knows to find the others by them, so beside a single one the blocks after it go (1) and come
 * (4) on their own, before those in front of it (2 and 5).
 */
function nodeAt(plan: Plan, stage: number): ProseMirrorNode {
  const { before, after, kept, now } = plan
  if (kept.length === 0) return (plan.now = stage >= (before.isTextblock || before.isLeaf ? CHANGED : LAST) ? after : before)
  const children: ProseMirrorNode[] = []
  let i = 0
  let j = 0
  const upTo = (iEnd: number, jEnd: number): void => {
    const inFront = kept.length === 1 && i === 0 && j === 0 && children.length === 0 && iEnd === kept[0]!.i && jEnd === kept[0]!.j
    if (stage === 1 && inFront) for (; i < iEnd; i++) children.push(before.child(i))
    if (stage === LAST || (stage === LAST - 1 && !inFront)) for (; j < jEnd; j++) children.push(after.child(j))
  }
  for (const one of kept) {
    upTo(one.i, one.j)
    children.push(nodeAt(one.plan, stage))
    i = one.i + 1
    j = one.j + 1
  }
  upTo(before.childCount, after.childCount)
  const { attrs, marks } = stage >= CHANGED ? after : before
  if ((stage !== CHANGED || before.sameMarkup(after)) && children.length === now.childCount && children.every((child, k) => child === now.child(k))) return now
  return (plan.now = before.type.create(attrs, children, marks))
}

function stagesOf(plan: Plan): ProseMirrorNode[] {
  const stages: ProseMirrorNode[] = []
  for (let stage = 1; stage <= LAST; stage++) {
    const { now } = plan
    const node = nodeAt(plan, stage)
    if (node !== now) stages.push(node)
  }
  return stages
}

/** The documents to write one after the other for `tr`: the last one is what it makes of the document. */
export function stagesOfSteps(tr: Transaction): ProseMirrorNode[] {
  return stagesOf(planOf(tr.before, tr.doc, { mapping: tr.mapping, before: 0, after: 0 }))
}

/** The same from `current` to a text written anew: its blocks are told by their content. */
export function stagesBetween(current: ProseMirrorNode, next: ProseMirrorNode): ProseMirrorNode[] {
  return stagesOf(planOf(current, next, null))
}
