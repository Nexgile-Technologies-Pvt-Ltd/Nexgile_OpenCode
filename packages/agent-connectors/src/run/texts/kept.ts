/**
 * A change of a page that leaves alone what it does not change. A page is read as Markdown and comes back as Markdown, and Markdown cannot say the colour of
 * a cell, a remark at some words or how a macro is set. So the new text is laid beside the old one, block by block: what reads the same stays as the
 * system wrote it, letter by letter. What reads otherwise is written anew, and only as much of it as has to be: the entry of a list, the cell of a table,
 * the words between the first and the last one that differ.
 */
import type { Has } from '@nexgile/agent-spec/text-tree'
import { sameIn } from './same.ts'
import { type Block, type Inline, type ListItem, markdownOf, type There, treeOf } from './there.ts'

/** What stands in a node. `put`: the same node with `places[0]` before all of it, and `places[n]` in the place of the n-th. */
export interface Inner<Node> {
  nodes: Node[]
  put(places: readonly Node[][]): Node
}
/** Where a block stands, because not every block may stand everywhere. */
export type Holder = 'page' | 'quote' | 'notice' | 'fold' | 'list' | 'cell'

/** How a system writes a page, node by node. Null: it has nothing like that, and then the whole node is written anew. */
export interface Format<Node> {
  read(nodes: readonly Node[]): { blocks: Block[]; there: There<unknown> }
  /** Every node of a text that stands somewhere else than on the page itself. */
  write(blocks: readonly Block[], holder: Holder): Node[]
  /** Columns: Markdown has what is in them one below the other. */
  columns(node: Node): Inner<Node> | null
  /** What stands in a quote or in a box, when `to` is one of the same kind. The node says from now on what `to` says of itself. */
  boxed(node: Node, to: Extract<Block, { kind: 'quote' }>): Inner<Node> | null
  /** The entries of a list, or the rows of a table. */
  entries(node: Node): Inner<Node> | null
  /** What stands in an entry of a list, or in a cell. */
  held(node: Node): Inner<Node> | null
  cells(row: Node): Inner<Node> | null
  /** The words of a paragraph, a heading, or an entry that holds words alone. */
  words(node: Node): Inner<Node> | null
  readWords(node: Node): { inside: Inline[]; there: There<unknown> }
  writeWords(inside: readonly Inline[]): Node[]
  code(node: Node, to: Extract<Block, { kind: 'code' }>): Node | null
  done(node: Node, isDone: boolean): Node | null
}

/** Something that is a block of its own stands between these words now, so the paragraph is written anew. */
export class NotInLine extends Error {}

type List = Extract<Block, { kind: 'list' }>
type Table = Extract<Block, { kind: 'table' }>
interface Leaf<Node> { node: Node; blocks: Block[]; keys: string[]; before: Node[]; now: Node[] }

/** `lost`: what the new text cannot say and the old one had, where it was written anew. */
export function changedText<Node>(format: Format<Node>, nodes: readonly Node[], blocks: readonly Block[], has: Has): { nodes: Node[]; lost: Set<string> } {
  const change = new Change(format, has)
  return { nodes: change.places(nodes, blocks, 'page').flat(), lost: change.lost }
}

class Change<Node> {
  readonly lost = new Set<string>()
  private readonly format: Format<Node>
  private readonly has: Has
  constructor(format: Format<Node>, has: Has) {
    this.format = format
    this.has = has
  }

  // ── Blocks ───────────────────────────────────────────────────────────

  places(nodes: readonly Node[], blocks: readonly Block[], holder: Holder): Node[][] {
    const leaves: Array<Leaf<Node>> = []
    /** Each node with its leaf, or with the columns in it. */
    type Tree = Array<Leaf<Node> | { inner: Inner<Node>; tree: Tree }>
    const planted = (some: readonly Node[]): Tree => some.map((node) => {
      const inner = this.format.columns(node)
      if (inner) return { inner, tree: planted(inner.nodes) }
      const leaf: Leaf<Node> = { node, blocks: this.format.read([node]).blocks, keys: [], before: [], now: [node] }
      leaves.push(leaf)
      return leaf
    })
    const tree = planted(nodes)
    if (leaves.length === 0) return [this.format.write(blocks, holder), ...nodes.map((node) => [node])]
    this.compare(leaves, blocks, holder)
    const grown = (some: Tree): Node[][] => {
      const all = some.map((one) => ('inner' in one ? { before: [], now: [one.inner.put(grown(one.tree))] } : one))
      return [all[0]?.before ?? [], ...all.map(({ now }, index) => [...now, ...(all[index + 1]?.before ?? [])])]
    }
    return grown(tree)
  }

  private compare(leaves: Array<Leaf<Node>>, blocks: readonly Block[], holder: Holder): void {
    const speaking = leaves.filter((leaf) => leaf.blocks.length > 0)
    if (speaking.length === 0) {
      for (const leaf of leaves) leaf.now = []
      leaves[0]!.now = this.format.write(blocks, holder)
      return
    }
    const known = this.keysOf(speaking.flatMap((leaf) => leaf.blocks))
    let at = 0
    for (const leaf of speaking) leaf.keys = known.slice(at, at += leaf.blocks.length)
    const wanted = blocks.map(keyOf)
    const pairs = new Map(sameIn(known, wanted))
    /** The leaf that stays, by the place of its first block in the new text. */
    const stays = new Map<number, Leaf<Node>>()
    at = 0
    for (const leaf of speaking) {
      const first = pairs.get(at)
      if (first !== undefined && leaf.keys.every((_, index) => pairs.get(at + index) === first + index)) stays.set(first, leaf)
      at += leaf.keys.length
    }

    let last: Leaf<Node> | null = null
    const add = (some: Node[]) => {
      if (last === null) leaves[0]!.before.push(...some)
      else last.now.push(...some)
    }
    let old = 0
    for (let next = 0; next <= blocks.length;) {
      let end = next
      while (end < blocks.length && !stays.has(end)) end++
      const kept = stays.get(end)
      const until = kept ? speaking.indexOf(kept, old) : speaking.length
      // between two that stay: what was there, and what shall be there now
      const [gone, fresh] = [speaking.slice(old, until), blocks.slice(next, end)]
      const partners = paired(gone.map(({ blocks: some, keys }) => ({ kind: some.length === 1 ? some[0]!.kind : 'several', key: keys.join('\n\n') })), fresh.map((block, index) => ({ kind: block.kind, key: wanted[next + index]! })))
      for (const leaf of gone) leaf.now = []
      fresh.forEach((block, index) => {
        const partner = partners.get(index)
        if (partner === undefined) return add(this.format.write([block], holder))
        last = gone[partner]!
        last.now = this.instead(last, block, holder)
      })
      if (!kept) break
      last = kept
      old = until + 1
      next = end + kept.keys.length
    }
  }

  /** One block in the place of another one. */
  private instead({ node, blocks }: Leaf<Node>, to: Block, holder: Holder): Node[] {
    const from = blocks.length === 1 ? this.again(blocks[0]!) : null
    const made = from === null ? null
      : from.kind === 'quote' && to.kind === 'quote' ? this.quote(node, to)
        : from.kind === 'list' && to.kind === 'list' ? this.list(node, from, to)
          : from.kind === 'table' && to.kind === 'table' ? this.table(node, from, to)
            : from.kind === 'code' && to.kind === 'code' ? this.format.code(node, to)
              : (from.kind === 'paragraph' && to.kind === 'paragraph') || (from.kind === 'heading' && to.kind === 'heading' && from.level === to.level) ? this.line(node, to.inside) : null
    if (made !== null) return [made]
    this.lose([node])
    return this.format.write([to], holder)
  }
  private lose(nodes: readonly Node[]): void {
    for (const what of this.format.read(nodes).there.lost) this.lost.add(what)
  }

  private quote(node: Node, to: Extract<Block, { kind: 'quote' }>): Node | null {
    const inner = this.format.boxed(node, to)
    return inner === null ? null : inner.put(this.places(inner.nodes, to.blocks, to.box?.kind ?? 'quote'))
  }

  // ── Lists ────────────────────────────────────────────────────────────

  private list(node: Node, from: List, to: List): Node | null {
    const inner = this.format.entries(node)
    const isOfTasks = ({ items }: List) => items.every(({ done }) => done !== null)
    if (inner === null || inner.nodes.length !== from.items.length || from.isNumbered !== to.isNumbered || from.from !== to.from || isOfTasks(from) !== isOfTasks(to) || to.items.length === 0) return null
    const key = (item: ListItem) => keyOf({ kind: 'list', isNumbered: false, from: 1, items: [item] })
    return inner.put(this.laid(inner.nodes, from.items.map(key), to.items.map(key), {
      change: (entry, index, old) => this.entry(entry, from.items[old]!, to.items[index]!),
      write: (index) => this.format.write([{ ...to, from: 1, items: [to.items[index]!] }], 'list').flatMap((list) => this.format.entries(list)?.nodes ?? []),
    }))
  }
  private entry(node: Node, from: ListItem, to: ListItem): Node | null {
    const inner = this.format.held(node)
    const only = to.blocks.length === 1 && to.blocks[0]!.kind === 'paragraph' ? to.blocks[0] : null
    const made = inner !== null ? inner.put(this.places(inner.nodes, to.blocks, 'list')) : only !== null ? this.line(node, only.inside) : null
    return made === null || from.done === to.done ? made : this.format.done(made, to.done === true)
  }

  // ── Tables ───────────────────────────────────────────────────────────

  private table(node: Node, from: Table, to: Table): Node | null {
    const inner = this.format.entries(node)
    const [before, after] = [rowsOf(from), rowsOf(to)]
    const width = Math.max(...before.map((row) => row.length))
    if (inner === null || inner.nodes.length !== before.length || (from.head === null) !== (to.head === null) || after.length === 0 || Math.max(...after.map((row) => row.length)) !== width) return null
    const key = (row: Inline[][]) => JSON.stringify(Array.from({ length: width }, (_, index) => cellKey(row[index])))
    return inner.put(this.laid(inner.nodes, before.map(key), after.map(key), {
      change: (row, index, old) => this.row(row, before[old]!, after[index]!),
      write: (index) => this.format.write([{ kind: 'table', sides: [], ...(to.head !== null && index === 0 ? { head: after[0]!, rows: [] } : { head: null, rows: [Array.from({ length: width }, (_, cell) => after[index]![cell] ?? [])] }) }], 'page').flatMap((table) => this.format.entries(table)?.nodes ?? []),
    }))
  }
  private row(node: Node, from: Inline[][], to: Inline[][]): Node | null {
    const inner = this.format.cells(node)
    // a cell that goes over several has no place for what stands behind it
    if (inner === null || to.slice(inner.nodes.length).some((cell) => cell.length > 0)) return null
    const cells = inner.nodes.map((cell, index) => (cellKey(from[index]) === cellKey(to[index]) ? cell : this.cell(cell, to[index] ?? [])))
    return cells.some((cell) => cell === null) ? null : inner.put([[], ...cells.map((cell) => [cell!])])
  }
  private cell(node: Node, to: Inline[]): Node | null {
    const inner = this.format.held(node)
    if (inner === null) return null
    const { blocks } = this.format.read(inner.nodes)
    const paragraph: Block[] = to.length === 0 ? [] : [{ kind: 'paragraph', inside: to }]
    if (blocks.length === 1 && blocks[0]!.kind === 'paragraph') return inner.put(this.places(inner.nodes, paragraph, 'cell'))
    this.lose(inner.nodes)
    if (blocks.some(({ kind }) => kind !== 'paragraph' && kind !== 'part')) this.lost.add('lists and boxes in cells')
    return inner.put([this.format.write(paragraph, 'cell'), ...inner.nodes.map(() => [])])
  }

  /** The entries of a list or the rows of a table: those that are the same stay, and the others are changed, written or left out. */
  private laid(nodes: readonly Node[], known: readonly string[], wanted: readonly string[], { change, write }: { change(node: Node, index: number, old: number): Node | null; write(index: number): Node[] }): Node[][] {
    const places: Node[][] = [[], ...nodes.map((): Node[] => [])]
    const pairs = [...sameIn(known, wanted), [known.length, wanted.length] as const]
    let [old, next] = [0, 0]
    let last = 0
    for (const [stays, at] of pairs) {
      const partners = paired(known.slice(old, stays).map((key) => ({ kind: '', key })), wanted.slice(next, at).map((key) => ({ kind: '', key })))
      for (let index = next; index < at; index++) {
        const partner = partners.get(index - next)
        if (partner === undefined) {
          places[last]!.push(...write(index))
          continue
        }
        last = old + partner + 1
        const made = change(nodes[old + partner]!, index, old + partner)
        if (made === null) this.lose([nodes[old + partner]!])
        places[last]!.push(...(made === null ? write(index) : [made]))
      }
      if (stays < known.length) places[last = stays + 1]!.push(nodes[stays]!)
      ;[old, next] = [stays + 1, at + 1]
    }
    return places
  }

  // ── Words ────────────────────────────────────────────────────────────

  /** What stands before the first word that differs, and behind the last one, stays. */
  private line(node: Node, to: readonly Inline[]): Node | null {
    const inner = this.format.words(node)
    if (inner === null) return null
    const wanted = signsIn(to)
    const read = inner.nodes.map((one) => signsIn(this.format.readWords(one).inside))
    let [first, from] = [0, 0]
    for (; first < read.length && isAt(wanted, read[first]!, from); first++) from += read[first]!.length
    let [last, until] = [read.length, wanted.length]
    for (; last > first && until - read[last - 1]!.length >= from && isAt(wanted, read[last - 1]!, until - read[last - 1]!.length); last--) until -= read[last - 1]!.length
    for (const one of inner.nodes.slice(first, last)) for (const what of this.format.readWords(one).there.lost) this.lost.add(what)
    const places: Node[][] = [[], ...inner.nodes.map((one, index) => (index < first || index >= last ? [one] : []))]
    try {
      // behind the last one that stays at the front
      places[first]!.push(...this.format.writeWords(inlineFrom(wanted.slice(from, until))))
    } catch (error) {
      if (error instanceof NotInLine) return null
      throw error
    }
    return inner.put(places)
  }

  // ── How two are compared ─────────────────────────────────────────────

  /** As the block comes back when somebody has read it and sends it again. */
  private again(block: Block): Block {
    const all = treeOf(markdownOf([block]), this.has)
    return all.length === 1 && all[0]!.kind === block.kind ? all[0]! : block
  }
  private keysOf(blocks: readonly Block[]): string[] {
    const all = treeOf(markdownOf(blocks), this.has)
    return all.length === blocks.length ? all.map(keyOf) : blocks.map((block) => keyOf(this.again(block)))
  }
}

/** On which side a column stands is nothing that these systems know. */
const keyOf = (block: Block): string => markdownOf([block.kind === 'table' ? { ...block, sides: [] } : block])
const cellKey = (cell: readonly Inline[] | undefined): string => (cell === undefined || cell.length === 0 ? '' : keyOf({ kind: 'paragraph', inside: [...cell] }))
const rowsOf = ({ head, rows }: Table): Inline[][][] => [...(head ? [head] : []), ...rows]

const wordsIn = (key: string): Set<string> => new Set(key.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
const MOST_PAIRED = 250_000
/**
 * Which new one comes in the place of which old one: the new one by its place, and the old one that it was. Both stay in their order. The more words two share, the
 * better they fit, and beside that a block of the same kind.
 */
function paired(before: ReadonlyArray<{ kind: string; key: string }>, after: ReadonlyArray<{ kind: string; key: string }>): Map<number, number> {
  const pairs = new Map<number, number>()
  if (before.length === 0 || after.length === 0) return pairs
  // as many as before, or more than can be compared: one after the other
  if (before.length * after.length > MOST_PAIRED) {
    after.forEach((_, index) => { if (index < before.length) pairs.set(index, index) })
    return pairs
  }
  const [old, fresh] = [before.map(({ key }) => wordsIn(key)), after.map(({ key }) => wordsIn(key))]
  const fits = (i: number, j: number): number => {
    let shared = 0
    for (const word of old[i]!) if (fresh[j]!.has(word)) shared++
    const alike = (2 * shared) / Math.max(1, old[i]!.size + fresh[j]!.size)
    return before[i]!.kind === after[j]!.kind ? 0.1 + alike : alike > 0.3 ? alike : 0
  }
  const width = after.length + 1
  const best = new Float64Array((before.length + 1) * width)
  const own = new Float64Array(before.length * width)
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      const fit = own[i * width + j] = fits(i, j)
      best[i * width + j] = Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!, fit > 0 ? fit + best[(i + 1) * width + j + 1]! : 0)
    }
  }
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    const [fit, now] = [own[i * width + j]!, best[i * width + j]!]
    if (fit > 0 && now === fit + best[(i + 1) * width + j + 1]!) pairs.set(j++, i++)
    else if (now === best[(i + 1) * width + j]) i++
    else j++
  }
  return pairs
}

/** Sign by sign, each with how it looks. */
type Sign = { of: Inline; is: string }
const signsIn = (inside: readonly Inline[]): Sign[] => inside.flatMap((piece): Sign[] => {
  if (piece.kind === 'break') return [{ of: piece, is: '\n' }]
  if (piece.kind === 'mention') return [{ of: piece, is: `@${piece.id}` }]
  if (piece.kind === 'part') return [{ of: piece, is: `#${piece.id}` }]
  const { text, ...look } = piece
  const looks = JSON.stringify(look)
  return piece.picture !== undefined ? [{ of: piece, is: `${text} ${looks}` }] : [...text].map((sign) => ({ of: { ...look, text: sign }, is: `${sign} ${looks}` }))
})
const isAt = (all: readonly Sign[], some: readonly Sign[], from: number): boolean => some.every(({ is }, index) => all[from + index]?.is === is)
/** Pieces that look the same become one again when they are written. */
const inlineFrom = (signs: readonly Sign[]): Inline[] => signs.map(({ of }) => of)
