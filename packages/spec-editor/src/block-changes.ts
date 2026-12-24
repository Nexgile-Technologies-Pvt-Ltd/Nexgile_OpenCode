/**
 * SGN-6: one suggestion that turns top-level blocks into others, as small as the change is: where only words of a block
 * change, those words are suggested in their place (`12` struck through, `14` beside it), and a block that changes in any
 * other way is suggested whole (`proposeBlockSuggestion`). Whoever reads a list of ten criteria sees the one number that
 * is new in it, and of a list that got longer the items at its end.
 */
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { serializeSpecDoc } from './codec.ts'
import { GOES_ON, N } from './nodes.ts'
import { blockSuggestionOf, decideSuggestion, proposeBlockSuggestion, proposeSuggestion, suggestionPartKind, type ProposedBlockSuggestion, type SuggestionKind } from './suggestions.ts'

/** A piece of a text block's words, by positions in the document. */
interface WordChange {
  kind: SuggestionKind
  from: number
  to: number
  text: string
}

/** What a block remembers of the text it was read from, and of a suggestion. */
const OF_THE_TEXT = new Set(['src', 'srcHash', 'gap', 'srcNext', 'suggestion'])
const sameAttrs = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => OF_THE_TEXT.has(k) || JSON.stringify(a[k]) === JSON.stringify(b[k]))

/** What stands in a text for what is no text: every position of a block is one character of `textOf`. */
const OBJECT = '\ufffc'
const textOf = (block: ProseMirrorNode) => block.textBetween(0, block.content.size, undefined, OBJECT)
/** Whether a word goes on across the place `at` of a text: `1.2`, `sign-in`, `don't` and `src/billing/invoice.ts` are one. */
function inWord(text: string, at: number): boolean {
  const [before, after] = [text.slice(Math.max(0, at - 3), at), text.slice(at, at + 3)]
  // a path, and a unit such as `km/h`: one that is cut at a slash says too little beside the text
  if (/\/$/u.test(before) ? /^[^\s\ufffc]/u.test(after) : /^\//u.test(after) && /[^\s\ufffc]$/u.test(before)) return true
  return /[\p{L}\p{M}\p{N}_][.,'’-]?$/u.test(before) && /^[.,'’-]?[\p{L}\p{M}\p{N}_]/u.test(after) && !/[.,'’-]{2}/.test(text.slice(Math.max(0, at - 1), at + 1))
}

/** The words of a text block as the Markdown has them while its suggestions wait; null when none waits in it. */
function whileWaiting(block: ProseMirrorNode): Fragment | null {
  const words: ProseMirrorNode[] = []
  let waits = false
  block.forEach((node) => {
    const of = node.marks.filter((mark) => suggestionPartKind(mark) !== null)
    if (of.length > 0) waits = true
    if (!of.some((mark) => suggestionPartKind(mark) === 'insert')) words.push(node.mark(node.marks.filter((mark) => !of.includes(mark))))
  })
  return waits ? Fragment.fromArray(words) : null
}

/** The changed words between two blocks of the same shape, from the first; null when more than words changed. */
function wordChanges(a: ProseMirrorNode, b: ProseMirrorNode, at: number): WordChange[] | null {
  if (a.type.name !== b.type.name || !sameAttrs(a.attrs, b.attrs)) return null
  if (!a.isTextblock) {
    if (a.childCount !== b.childCount) return null
    const out: WordChange[] = []
    let refused = false
    a.forEach((child, offset, i) => {
      const inside = refused ? null : wordChanges(child, b.child(i), at + 1 + offset)
      if (inside) out.push(...inside)
      else refused = true
    })
    return refused ? null : out
  }
  // another suggestion that waits in a line which stays is no change of this one
  if (whileWaiting(a)?.eq(b.content)) return []
  const start = a.content.findDiffStart(b.content)
  if (start === null) return []
  const ends = a.content.findDiffEnd(b.content)!
  // repeated letters can make the two ends pass the start (`11` and `111`)
  const passed = Math.max(0, start - Math.min(ends.a, ends.b))
  let [from, toA, toB] = [start, ends.a + passed, ends.b + passed]
  // whole words: `12` and `14`, not `2` and `4`
  const [was, now] = [textOf(a), textOf(b)]
  while (inWord(was, from) || inWord(now, from)) from--
  while (inWord(was, toA) || inWord(now, toB)) {
    toA++
    toB++
  }
  const added = now.slice(from, toB)
  if (added.includes(OBJECT)) return null
  return [{ kind: from === toA ? 'insert' : added === '' ? 'delete' : 'replace', from: at + 1 + from, to: at + 1 + toA, text: added }]
}

const markdownOf = (block: ProseMirrorNode) => serializeSpecDoc({ type: 'doc', content: [block.toJSON()] }, { eol: '\n', finalNewline: true }).trimEnd()

/** Whether `changes`, once accepted, make `block` say `wanted`: marks that stand differently, or a mark of somebody else, do not. */
function comesTo(block: ProseMirrorNode, changes: readonly WordChange[], from: number, wanted: ProseMirrorNode, id: string): boolean {
  const { schema } = block.type
  const tr = EditorState.create({ doc: schema.topNodeType.create(null, [block]) }).tr
  try {
    for (const c of [...changes].reverse()) proposeSuggestion(tr, { ...c, id, from: c.from - from, to: c.to - from })
    decideSuggestion(tr, id, 'accept')
    return tr.doc.childCount === 1 && markdownOf(tr.doc.child(0)) === markdownOf(wanted)
  } catch {
    return false
  }
}

const LISTS: ReadonlySet<string> = new Set([N.bulletList, N.orderedList, N.specTaskList])
const isList = (node: ProseMirrorNode | undefined): node is ProseMirrorNode => node !== undefined && LISTS.has(node.type.name)
/** Whether list `b`, right after list `a`, goes on with it, as the Markdown reads the two. */
const follows = (a: ProseMirrorNode, b: ProseMirrorNode | undefined) => isList(b) && b.type === a.type && (['marker', 'delimiter'] as const).every((k) => b.attrs[k] === a.attrs[k])

/** `items` of `list` from `from` on, as a list of its own that goes on counting. */
function partOf(list: ProseMirrorNode, from: number, to: number, start: unknown, srcHash: string | null = null): ProseMirrorNode {
  const items: ProseMirrorNode[] = []
  for (let i = from; i < to; i++) items.push(list.child(i))
  return list.type.create({ ...list.attrs, src: null, srcHash, gap: null, srcNext: null, ...(typeof start === 'number' ? { start } : {}) }, items)
}

/**
 * `blocks` cut as `old` is, so that they can be compared one by one: lists next to each other are one in the Markdown that
 * `blocks` were read from (items that were accepted one after the other), and a list may have got more items at its end:
 * `added`, by the block they come after.
 */
function cutAlike(old: readonly ProseMirrorNode[], blocks: readonly ProseMirrorNode[]): { blocks: ProseMirrorNode[]; added: Map<number, ProseMirrorNode> } | null {
  const out: ProseMirrorNode[] = []
  const added = new Map<number, ProseMirrorNode>()
  for (const block of blocks) {
    const first = old[out.length]
    if (!first) return null
    if (!isList(block) || !isList(first)) {
      out.push(block)
      continue
    }
    const lists = [first]
    while (follows(first, old[out.length + lists.length])) lists.push(old[out.length + lists.length]!)
    const items = lists.reduce((n, list) => n + list.childCount, 0)
    if (block.childCount < items || (lists.length === 1 && block.childCount === items)) {
      out.push(block)
      continue
    }
    let at = 0
    for (const list of lists) {
      out.push(partOf(block, at, at + list.childCount, list.attrs.start))
      at += list.childCount
    }
    const start = typeof block.attrs.start === 'number' ? block.attrs.start + at : undefined
    if (at === block.childCount) continue
    // an item that stands further down now did not get other words: something came before it
    const wanted = new Set(block.children.map((item) => item.textContent))
    if (lists.flatMap((list) => list.children).some((item, i) => item.textContent !== block.child(i).textContent && wanted.has(item.textContent))) return null
    // the lines of a task list keep what stood between them
    const goesOn = block.type.name !== N.specTaskList || !/\n[^\S\n]*\r?\n/.test(String(block.child(at - 1).attrs.gap ?? ''))
    added.set(out.length - 1, partOf(block, at, block.childCount, start, goesOn ? GOES_ON : null))
  }
  return out.length === old.length ? { blocks: out, added } : null
}

/**
 * Suggests under `id` that the top-level blocks between `from` and `to` become `blocks`. Throws `SuggestionTargetError` as
 * `proposeBlockSuggestion` does; `tr` may have some of the change then.
 */
export function proposeBlocksChange(tr: Transaction, { id, from, to, blocks }: ProposedBlockSuggestion): void {
  const old: Array<{ node: ProseMirrorNode; pos: number }> = []
  if (from < to) tr.doc.nodesBetween(from, to, (node, pos) => (old.push({ node, pos }), false))
  const cut = cutAlike(old.map((o) => o.node), blocks)
  const changes = cut ? old.map(({ node, pos }, i) => {
    const found = blockSuggestionOf(node) ? null : wordChanges(node, cut.blocks[i]!, pos)
    return found && comesTo(node, found, pos, cut.blocks[i]!, id) ? found : null
  }) : [null]
  if (!cut || changes.some((c) => c === null)) return proposeBlockSuggestion(tr, { id, from, to, blocks })
  // from the end, so that the earlier positions stay right
  for (let i = old.length - 1; i >= 0; i--) {
    const { node, pos } = old[i]!
    const more = cut.added.get(i)
    if (more) proposeBlockSuggestion(tr, { id, from: pos + node.nodeSize, to: pos + node.nodeSize, blocks: [more] })
    for (const change of changes[i]!.reverse()) proposeSuggestion(tr, { ...change, id })
  }
}
