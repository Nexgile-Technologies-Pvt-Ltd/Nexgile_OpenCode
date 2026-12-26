/**
 * SGN-6: one suggestion that turns top-level blocks into others, as small as the change is: where only words of a block
 * change, those words are suggested in their place (`12` struck through, `14` beside it), and a block that changes in any
 * other way is suggested whole (`proposeBlockSuggestion`). Whoever reads a list of ten criteria sees the one number that
 * is new in it, of a list that got longer the new items, and of one that got shorter the items that go. A table whose
 * rows come or go keeps the others: the change stands at these rows, and what else waits in the table goes on waiting.
 */
import { Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { serializeSpecDoc } from './codec.ts'
import { GOES_ON, N } from './nodes.ts'
import {
  blockSuggestionOf,
  decideSuggestion,
  isNamedItem,
  numbersOf,
  proposeBlockSuggestion,
  proposeRowDeletion,
  proposeRowInsertion,
  proposeSuggestion,
  suggestionPartKind,
  type ProposedBlockSuggestion,
  type SuggestionKind,
} from './suggestions.ts'

/** A piece of a text block's words, by positions in the document. */
interface WordChange {
  kind: SuggestionKind
  from: number
  to: number
  text: string
  /** The words as they are to stand, with their formatting; without them they take that of their place. */
  nodes?: readonly ProseMirrorNode[]
}

/** A row of a table that goes, or rows that come below the one that ends at `from`. */
type RowChange = { kind: 'row_goes'; from: number } | { kind: 'rows_come'; from: number; rows: ProseMirrorNode[] }

type Change = WordChange | RowChange

function propose(tr: Transaction, id: string, change: Change, moved = 0): void {
  if (change.kind === 'row_goes') proposeRowDeletion(tr, id, change.from - moved)
  else if (change.kind === 'rows_come') proposeRowInsertion(tr, id, change.from - moved, change.rows)
  else proposeSuggestion(tr, { ...change, id, from: change.from - moved, to: change.to - moved })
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

/** The changed words between two blocks of the same shape, from the first; null when more than words changed. `formatted`: with the formatting they have in `b`. */
function wordChanges(a: ProseMirrorNode, b: ProseMirrorNode, at: number, formatted = false): WordChange[] | null {
  if (a.type.name !== b.type.name || !sameAttrs(a.attrs, b.attrs)) return null
  if (!a.isTextblock) {
    if (a.childCount !== b.childCount) return null
    const out: WordChange[] = []
    let refused = false
    a.forEach((child, offset, i) => {
      const inside = refused ? null : wordChanges(child, b.child(i), at + 1 + offset, formatted)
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
  return [{ kind: from === toA ? 'insert' : added === '' ? 'delete' : 'replace', from: at + 1 + from, to: at + 1 + toA, text: added, ...(formatted ? { nodes: b.content.cut(from, toB).content } : {}) }]
}

/** A block's Markdown; a table's in the style of the editor, however its columns are spaced in the text it was read from. */
function markdownOf(block: ProseMirrorNode): string {
  const json = block.toJSON()
  return serializeSpecDoc({ type: 'doc', content: [block.type.name === N.specTable ? { ...json, attrs: { ...json.attrs, src: null } } : json] }, { eol: '\n', finalNewline: true }).trimEnd()
}

/** Whether `changes`, once accepted, make `block` say `wanted`: marks that stand differently, or a mark of somebody else, do not. */
function comesTo(block: ProseMirrorNode, changes: readonly Change[], from: number, wanted: ProseMirrorNode, id: string): boolean {
  const { schema } = block.type
  const tr = EditorState.create({ doc: schema.topNodeType.create(null, [block]) }).tr
  try {
    for (const c of [...changes].reverse()) propose(tr, id, c, from)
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

/** `items` as a list like `list`, which counts on from `start`. */
function listOf(list: ProseMirrorNode, items: readonly ProseMirrorNode[], start: unknown, srcHash: string | null = null): ProseMirrorNode {
  return list.type.create({ ...list.attrs, src: null, srcHash, gap: null, srcNext: null, ...(typeof start === 'number' ? { start } : {}) }, items)
}

/** `now`, which stands at `i` of `list`, with the number that the item there remembers where the Markdown writes the same one: the first item of a list has the list's number, whatever its own is. */
function numberedAs(list: ProseMirrorNode, i: number, now: ProseMirrorNode): ProseMirrorNode {
  if (list.type.name !== N.orderedList || now.attrs.number === list.child(i).attrs.number || now.attrs.number !== numbersOf(list)[i]) return now
  return now.type.create({ ...now.attrs, number: list.child(i).attrs.number }, now.content)
}

/** How much two items say the same, from 0 to 1, by the words they share. */
function likeness(a: string, b: string): number {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const left = new Map<string, number>()
  for (const word of words(a)) left.set(word, (left.get(word) ?? 0) + 1)
  let shared = 0
  for (const word of words(b)) {
    const n = left.get(word) ?? 0
    if (n === 0) continue
    left.set(word, n - 1)
    shared++
  }
  const all = words(a).length + words(b).length
  return all === 0 ? 1 : (2 * shared) / all
}

/** Beyond this many pairs of items they are not looked at one by one. */
const MAX_ITEM_PAIRS = 250_000

/**
 * Which of the `now` items each of the `old` ones became (-1 for none): the longest run of items that say the same, then,
 * between two of these, one after the other where there are as many, else those that share the most of their words.
 */
function itemsAlike(old: readonly string[], now: readonly string[]): number[] | null {
  if (old.length * now.length > MAX_ITEM_PAIRS) return null
  const w = now.length + 1
  const same = new Uint32Array((old.length + 1) * w)
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) same[i * w + j] = old[i] === now[j] ? same[(i + 1) * w + j + 1]! + 1 : Math.max(same[(i + 1) * w + j]!, same[i * w + j + 1]!)
  }
  const became = old.map(() => -1)
  const between = (i: number, toI: number, j: number, toJ: number) => {
    if (toI - i === toJ - j) for (; i < toI; i++, j++) became[i] = j
    const [rows, columns] = [toI - i, toJ - j]
    if (rows <= 0 || columns <= 0) return
    const shares = Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => likeness(old[i + r]!, now[j + c]!)))
    const best = Array.from({ length: rows + 1 }, () => new Float64Array(columns + 1))
    const pair = (r: number, c: number) => (shares[r]![c]! > 0.5 ? shares[r]![c]! + best[r + 1]![c + 1]! : -1)
    for (let r = rows - 1; r >= 0; r--) for (let c = columns - 1; c >= 0; c--) best[r]![c] = Math.max(best[r + 1]![c]!, best[r]![c + 1]!, pair(r, c))
    for (let r = 0, c = 0; r < rows && c < columns; ) {
      if (pair(r, c) >= best[r]![c]!) became[i + r++] = j + c++
      else if (best[r + 1]![c]! >= best[r]![c + 1]!) r++
      else c++
    }
  }
  let [i, j, fromI, fromJ] = [0, 0, 0, 0]
  while (i < old.length && j < now.length) {
    if (old[i] === now[j]) {
      between(fromI, i, fromJ, j)
      became[i] = j
      ;[fromI, fromJ] = [++i, ++j]
    } else if (same[(i + 1) * w + j]! >= same[i * w + j + 1]!) i++
    else j++
  }
  between(fromI, old.length, fromJ, now.length)
  return became
}

/** What a block becomes: a block, or a list whose items become others, or go (null). */
type Becomes = ProseMirrorNode | Array<ProseMirrorNode | null>

/**
 * `blocks` cut as `old` is, so that they can be compared one by one: lists next to each other are one in the Markdown that
 * `blocks` were read from (items that were accepted one after the other). An item of a list may go, and new ones may
 * come at its end: `added`, by the block they come after. An item that stays keeps its number. With `numbersStay` a new
 * criterion in the middle of a numbered list, or a new rule between rules with an ID, comes at the list's end too: tests
 * and tasks name the ones after it by theirs. The steps of a sequence have an order, so such a list is replaced whole.
 */
function cutAlike(old: readonly ProseMirrorNode[], blocks: readonly ProseMirrorNode[], numbersStay: boolean): { blocks: Becomes[]; added: Map<number, ProseMirrorNode> } | null {
  const out: Becomes[] = []
  const added = new Map<number, ProseMirrorNode>()
  for (const block of blocks) {
    const first = old[out.length]
    if (!first) return null
    if (!isList(block) || !isList(first) || !follows(first, block)) {
      out.push(block)
      continue
    }
    const lists = [first]
    while (follows(first, old[out.length + lists.length])) lists.push(old[out.length + lists.length]!)
    const items = lists.flatMap((list) => list.children)
    // what a line of a task list is, is not in its words alone
    const became = block.type.name === N.specTaskList ? items.map((_, i) => (i < block.childCount ? i : -1)) : itemsAlike(items.map((item) => item.textContent), block.children.map((item) => item.textContent))
    if (!became || (became.includes(-1) && block.type.name === N.specTaskList)) {
      out.push(block)
      continue
    }
    if (lists.length === 1 && block.childCount === items.length && became.every((to, i) => to === i)) {
      out.push(block.copy(Fragment.fromArray(block.children.map((item, i) => numberedAs(first, i, item)))))
      continue
    }
    const come = block.children.filter((_, i) => !became.includes(i))
    const middle = come.length > 0 && !block.children.slice(-come.length).every((item) => come.includes(item))
    if (middle && !(numbersStay && items.every((item) => isNamedItem(item.textContent, block.type.name === N.orderedList)))) return null
    // the first number of a list is the list's own: without its first item, the next one would take it
    if (became[0] === -1 && block.type.name === N.orderedList) return null
    const moved = middle || became.includes(-1)
    let at = 0
    let last = 0
    for (const list of lists) {
      const numbers = list.type.name === N.orderedList ? numbersOf(list) : []
      last = Math.max(last, ...numbers)
      out.push(
        list.children.map((item, i) => {
          const to = became[at + i]!
          if (to < 0) return null
          const now = block.child(to)
          return moved && numbers.length > 0 ? now.type.create({ ...now.attrs, number: item.attrs.number }, now.content) : numberedAs(list, i, now)
        }),
      )
      at += list.childCount
    }
    if (come.length === 0) continue
    const start = typeof block.attrs.start !== 'number' ? undefined : moved ? last + 1 : block.attrs.start + at
    const renumbered = moved ? come.map((item) => item.type.create({ ...item.attrs, ...('number' in item.attrs ? { number: null } : {}) }, item.content)) : come
    // the lines of a task list keep what stood between them
    const goesOn = block.type.name !== N.specTaskList || !/\n[^\S\n]*\r?\n/.test(String(block.child(at - 1).attrs.gap ?? ''))
    added.set(out.length - 1, listOf(block, renumbered, start, goesOn ? GOES_ON : null))
  }
  return out.length === old.length ? { blocks: out, added } : null
}

/** A row's words as the Markdown has them while its suggestions wait. */
const rowText = (row: ProseMirrorNode): string => row.children.map((cell) => textOf(cell.copy(whileWaiting(cell) ?? cell.content))).join(' | ')

/** The changes between two tables with the same columns, row by row; null when a row that goes has a suggestion that waits. */
function rowChanges(a: ProseMirrorNode, b: ProseMirrorNode, at: number, formatted = false): Change[] | null {
  if (a.type.name !== N.specTable || b.type.name !== N.specTable || a.child(0).childCount !== b.child(0).childCount) return null
  const old: Array<{ row: ProseMirrorNode; from: number; end: number }> = []
  a.forEach((row, offset) => {
    const from = at + 1 + offset
    // rows that another suggestion adds are not in the Markdown: what comes below the row before them comes below them
    if (blockSuggestionOf(row)?.kind === 'insert') old.at(-1)!.end = from + row.nodeSize
    else old.push({ row, from, end: from + row.nodeSize })
  })
  const now = b.children
  const became = itemsAlike(old.slice(1).map((o) => rowText(o.row)), now.slice(1).map(rowText))
  if (!became) return null
  const out: Change[] = []
  let next = 0
  // new rows stand below the row before them, also below one that goes: as a new word stands behind the one it replaces
  const come = (until: number, below: number) => {
    if (until > next) out.push({ kind: 'rows_come', from: old[below]!.end, rows: now.slice(next, until) })
    next = until + 1
  }
  for (const [i, { row, from }] of old.entries()) {
    // the first row names the columns and is the first row again
    const to = i === 0 ? 0 : became[i - 1]! < 0 ? -1 : became[i - 1]! + 1
    if (to < 0) {
      if (blockSuggestionOf(row) || row.children.some(whileWaiting)) return null
      out.push({ kind: 'row_goes', from })
      continue
    }
    come(to, i - 1)
    const words = wordChanges(row, now[to]!, from, formatted)
    if (!words) return null
    out.push(...words)
  }
  come(now.length, old.length - 1)
  return out
}

/** The changes that make `node` at `pos` what it becomes; null when more than words or rows change, or items go. */
function changesOf(node: ProseMirrorNode, becomes: Becomes, pos: number, id: string): Change[] | null {
  if (!Array.isArray(becomes)) {
    const found = rowChanges(node, becomes, pos) ?? wordChanges(node, becomes, pos)
    if (found && comesTo(node, found, pos, becomes, id)) return found
    // words after a code are no code: rather these with their formatting than the table whole, in which others have changes that wait
    const exact = rowChanges(node, becomes, pos, true)
    return exact && comesTo(node, exact, pos, becomes, id) ? exact : null
  }
  const changes: WordChange[] = []
  const stay: ProseMirrorNode[] = []
  let refused = false
  node.forEach((item, offset, i) => {
    const now = becomes[i]!
    const at = pos + 1 + offset
    if (now) stay.push(now)
    const found = refused ? null : now ? wordChanges(item, now, at) : allWords(item, at)
    if (found) changes.push(...found)
    else refused = true
  })
  // without its first criterion the list starts at the number of the next one that stays
  const first = becomes.findIndex((item) => item !== null)
  const start = first > 0 && node.type.name === N.orderedList ? numbersOf(node)[first] : node.attrs.start
  return !refused && stay.length > 0 && comesTo(node, changes, pos, listOf(node, stay, start), id) ? changes : null
}

/** That every line of an item goes, and the item with them; null when one of them cannot be marked, or waits already. */
function allWords(item: ProseMirrorNode, at: number): WordChange[] | null {
  const out: WordChange[] = []
  let refused = false
  item.descendants((node, pos) => {
    if (!node.isTextblock) {
      refused ||= node.isLeaf && node.isBlock
      return true
    }
    if (node.content.size === 0 || whileWaiting(node)) refused = true
    else out.push({ kind: 'delete', from: at + 1 + pos + 1, to: at + 1 + pos + 1 + node.content.size, text: '' })
    return false
  })
  return refused || out.length === 0 ? null : out
}

/**
 * Suggests under `id` that the top-level blocks between `from` and `to` become `blocks`. `numbersStay`: a number in a
 * list is the name of its item, as in the acceptance criteria of a requirements document (`kindNamesItems`). Throws
 * `SuggestionTargetError` as `proposeBlockSuggestion` does; `tr` may have some of the change then.
 */
export function proposeBlocksChange(tr: Transaction, { id, from, to, blocks, numbersStay = false }: ProposedBlockSuggestion & { numbersStay?: boolean }): void {
  const old: Array<{ node: ProseMirrorNode; pos: number }> = []
  if (from < to) tr.doc.nodesBetween(from, to, (node, pos) => (old.push({ node, pos }), false))
  const cut = cutAlike(old.map((o) => o.node), blocks, numbersStay)
  const changes = cut ? old.map(({ node, pos }, i) => (blockSuggestionOf(node) ? null : changesOf(node, cut.blocks[i]!, pos, id))) : [null]
  if (!cut || changes.some((c) => c === null)) return proposeBlockSuggestion(tr, { id, from, to, blocks })
  // from the end, so that the earlier positions stay right
  for (let i = old.length - 1; i >= 0; i--) {
    const { node, pos } = old[i]!
    const more = cut.added.get(i)
    if (more) proposeBlockSuggestion(tr, { id, from: pos + node.nodeSize, to: pos + node.nodeSize, blocks: [more] })
    for (const change of changes[i]!.reverse()) propose(tr, id, change)
  }
}
