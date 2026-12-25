/**
 * Changes the text of a YAML file so that it says another value, and touches nothing else. The text is cut at the places where the
 * library has found the fields and items, and only the pieces that differ are written again. So comments, blank lines, quotes and the
 * order of the fields stay as a person has written them.
 *
 * To whom a comment belongs:
 *
 * - One on the line of a field, and the lines of comments directly above it: to this field or item. They move and go with it.
 * - One with a blank line below it: to nobody. It stays when the item below it goes.
 */
import { isAlias, isMap, isScalar, isSeq, type Document, type Node, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from 'yaml'
import { freshField, freshItem, inFlow, type Style } from './fresh.ts'
import { hasFreeNames, namesInOrder, schemaInside, type Schema } from './order.ts'
import { fitsInLines, inFoldedLines, inLines, inQuotes, onOneLine } from './scalar.ts'
import { readYaml } from './yaml.ts'

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Equal as data: the order of fields does not count, and a field that is undefined is one that is missing. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => same(item, b[index]))
  if (!isGroup(a) || !isGroup(b)) return false
  const names = Object.keys(a).filter((name) => a[name] !== undefined)
  return names.length === Object.keys(b).filter((name) => b[name] !== undefined).length && names.every((name) => Object.hasOwn(b, name) && b[name] !== undefined && same(a[name], b[name]))
}

/** One field of a group or one item of a list that is written below each other. */
interface Entry {
  /** The first character of the name, or the "-". */
  from: number
  /** The end of its last line, without the line end. */
  to: number
  node: Node | null
  name?: string
  /** The end of its name. */
  nameTo?: number
}

/** An entry in the new text, with the lines around it. */
interface Piece {
  /** Lines without an owner above it: blank ones and comments with a blank line below them. */
  gap: string[]
  /** Its own comments above and below it, as whole lines. */
  head: string[]
  tail: string[]
  body: string
}

/** Two values of a list that are the same thing, although something in it changed. */
function likeness(a: unknown, b: unknown): number {
  if (!isGroup(a) || !isGroup(b)) return 0
  const names = new Set([...Object.keys(a), ...Object.keys(b)])
  return names.size === 0 ? 0 : [...names].filter((name) => same(a[name], b[name])).length / names.size
}

/** `  # why` of a line such as `|-  # why`. */
const headerComment = (line: string) => /\s+#.*$/.exec(line)?.[0] ?? ''

/** How often each id stands in an item of a list. */
function idsIn(value: unknown, ids = new Map<string, number>()): Map<string, number> {
  if (Array.isArray(value)) for (const item of value) if (isGroup(item) && typeof item.id === 'string') ids.set(item.id, (ids.get(item.id) ?? 0) + 1)
  if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) idsIn(item, ids)
  return ids
}

class Editor {
  private readonly values = new Map<Node, unknown>()
  /** Every item whose id is there once before and after, so that a step that moves into a branch takes its comments along. */
  private readonly byId = new Map<string, { entry: Entry; column: number; head: string[]; tail: string[] }>()

  private readonly style: Style

  private readonly text: string
  private readonly document: Document.Parsed
  private readonly schema: Schema | undefined

  constructor(text: string, document: Document.Parsed, schema: Schema | undefined, lines: boolean) {
    this.text = text
    this.document = document
    this.schema = schema
    this.style = { moved: (value, schema, column) => this.moved(value, schema, column), lines }
  }

  write(next: unknown): string {
    const root = this.document.contents!
    if (this.isBlock(root) && this.canStay(root, next)) {
      this.collectIds(root)
      const [before, after] = [idsIn(this.valueOf(root)), idsIn(next)]
      for (const id of [...this.byId.keys()]) if (before.get(id) !== 1 || after.get(id) !== 1) this.byId.delete(id)
      const start = this.start(root, 0)
      const at = this.columnOf(this.entries(root)[0]!.from)
      return this.text.slice(0, start) + this.block(root, next, this.schema, at, start) + this.text.slice(this.entries(root).at(-1)!.to)
    }
    const text = isMap(root) || isSeq(root) ? this.flow(root, next, this.schema) : null
    if (text === null) throw new Error('The value of a whole file does not change its kind.')
    return this.text.slice(0, root.range![0]) + text + this.text.slice(root.range![1])
  }

  // --- What stands where ------------------------------------------------------------------------------------------------------------------

  private valueOf(node: Node | null): unknown {
    if (node === null) return null
    if (this.values.has(node)) return this.values.get(node)
    let value: unknown
    if (isMap(node)) value = Object.fromEntries((node.items as Pair<Scalar<string>, Node | null>[]).map((pair) => [pair.key.value, this.valueOf(pair.value)]))
    else if (isSeq(node)) value = (node.items as (Node | null)[]).map((item) => this.valueOf(item))
    else value = isScalar(node) ? node.value : undefined
    this.values.set(node, value)
    return value
  }

  private isBlock(node: Node | null): node is YAMLMap | YAMLSeq {
    return (isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0
  }

  /** Whether a node can take the new value and keep its form. */
  private canStay(node: YAMLMap | YAMLSeq, next: unknown): boolean {
    return isMap(node) ? isGroup(next) && Object.values(next).some((value) => value !== undefined) : Array.isArray(next) && next.length > 0
  }

  private columnOf(offset: number): number {
    return offset - (this.text.lastIndexOf('\n', offset - 1) + 1)
  }

  private entries(node: YAMLMap | YAMLSeq): Entry[] {
    const token = node.srcToken
    if (!token || !('items' in token)) throw new Error('The place of this part is not known.')
    return node.items.map((item, index) => {
      const mark = token.items[index]!.start.find(({ type }) => type === 'seq-item-ind' || type === 'explicit-key-ind')
      if (isSeq(node)) return { from: mark!.offset, to: this.lineEnd(this.endOf(item as Node | null) ?? mark!.offset + 1), node: item as Node | null }
      if (mark) throw new Error('A name behind "?" cannot be changed here.')
      const { key, value } = item as Pair<Scalar<string>, Node | null>
      return { from: key.range![0], to: this.lineEnd(this.endOf(value) ?? key.range![1]), node: value, name: key.value, nameTo: key.range![1] }
    })
  }

  /** The end of what belongs to a node, before the blank lines and comments below it. */
  private endOf(node: Node | null): number | null {
    if (node === null || node.range![1] === node.range![0]) return null
    if (this.isBlock(node)) return this.entries(node).at(-1)!.to
    if (isScalar(node) && (node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED')) {
      const text = this.text.slice(node.range![0], node.range![1])
      const header = /^[^\n]*/.exec(text)![0]
      // With "+", the blank lines below are a part of the text.
      if (/^[|>]\d?\+/.test(header)) return node.range![0] + (text.endsWith('\n') ? text.length - 1 : text.length)
      const width = Math.min(...text.split('\n').slice(1).filter((line) => line.trim() !== '').map((line) => /^ */.exec(line)![0].length))
      let end = text.length
      for (;;) {
        const line = text.lastIndexOf('\n', end - 1)
        const last = text.slice(line + 1, end)
        if (line < 0 || line < header.length || last.trim() !== '' || last.length > width) break
        end = line
      }
      return node.range![0] + end
    }
    return node.range![1]
  }
  private lineEnd(offset: number): number {
    const end = this.text.indexOf('\n', offset)
    return end < 0 ? this.text.length : end
  }

  /** Where the first entry of a block begins with its own comments: at the beginning of a line, or behind "- " on the line of its item. */
  private start(node: YAMLMap | YAMLSeq, after: number): number {
    const { from } = this.entries(node)[0]!
    let start = this.text.lastIndexOf('\n', from - 1) + 1
    if (this.text.slice(start, from).trim() !== '' || start < after) return from
    while (start > after) {
      const above = this.text.lastIndexOf('\n', start - 2) + 1
      if (above < after || !/^\s*#/.test(this.text.slice(above, start - 1))) break
      start = above
    }
    return start
  }

  // --- Blocks ------------------------------------------------------------------------------------------------------------------------------

  /** The pieces of a block as they are now. `start` is where the first one begins with its comments. */
  private pieces(entries: Entry[], column: number, start: number): Piece[] {
    const pieces: Piece[] = []
    const lines = (from: number, to: number) => (to > from ? this.text.slice(from, to).split('\n') : [])
    const above = this.text.slice(start, entries[0]!.from).split('\n')
    pieces.push({ gap: [], head: above.slice(0, -1), tail: [], body: '' })
    for (let index = 1; index < entries.length; index++) {
      // The first of these lines is the rest of the line above, the last one the spaces before this entry.
      const between = lines(entries[index - 1]!.to, entries[index]!.from).slice(1, -1)
      const isComment = (line: string | undefined) => line !== undefined && line.trim() !== ''
      let tail = 0
      while (isComment(between[tail]) && /^ */.exec(between[tail]!)![0].length > column) tail++
      let head = between.length
      while (head > tail && isComment(between[head - 1])) head--
      pieces[index - 1]!.tail = between.slice(0, tail)
      pieces.push({ gap: between.slice(tail, head), head: between.slice(head), tail: [], body: '' })
    }
    return pieces
  }

  /** The text of a changed block, from `start` to the end of its last entry. */
  private block(node: YAMLMap | YAMLSeq, next: unknown, schema: Schema | undefined, column: number, start: number): string {
    const entries = this.entries(node)
    const pieces = this.pieces(entries, column, start)
    const inline = this.columnOf(start) > 0 && start === entries[0]!.from
    const order = isMap(node) ? this.fields(node, entries, next as Record<string, unknown>, schema, column) : this.items(node, entries, next as unknown[], schema, column)
    if (!this.style.lines) {
      // What stood below a text of several lines is gone, and a comment further down would become a part of this text.
      order.forEach((entry, place) => {
        const { node: text, name } = entry.old === undefined ? { node: null, name: undefined } : entries[entry.old]!
        if (!isScalar(text) || !text.type?.startsWith('BLOCK_') || (entry.old! + 1 < entries.length && order[place + 1]?.old === entry.old! + 1)) return
        const comment = headerComment(/^[^\n]*/.exec(this.text.slice(text.range![0]))![0])
        entry.text = name === undefined ? freshItem(text.value, undefined, column, comment, this.style) : freshField(name, text.value, undefined, column, comment, this.style)
      })
    }
    const blanks = pieces.slice(1).map(({ gap }) => gap.filter((line) => line.trim() === '').length)
    // A new entry stands as far from the others as they do from each other.
    const usual = blanks.length === 0 ? 0 : [...blanks].sort((a, b) => a - b)[Math.floor((blanks.length - 1) / 2)]!

    const kept = new Set(order.map(({ old }) => old))
    const orphans = new Map<number, string[]>()
    let carried: string[] = []
    pieces.forEach(({ gap }, index) => {
      if (kept.has(index)) {
        if (carried.length > 0) orphans.set(index, carried)
        carried = []
      } else if (gap.some((line) => line.trim() !== '')) carried = [...carried, ...gap]
    })
    const lines: string[] = []
    order.forEach(({ old, text, head = [], tail = [] }, place) => {
      const piece = old === undefined ? { gap: Array.from({ length: usual }, () => ''), head, tail } : pieces[old]!
      let gap = [...(orphans.get(old ?? -1) ?? []), ...piece.gap]
      if (place === 0) {
        const first = gap.findIndex((line) => line.trim() !== '')
        gap = first < 0 ? [] : gap.slice(first)
      }
      // The entry that was the first one had no lines above it.
      else if (old === 0 && gap.length === 0) gap = Array.from({ length: usual }, () => '')
      lines.push(...gap, ...piece.head, ' '.repeat(column) + text, ...piece.tail)
    })
    lines.push(...carried)
    const text = lines.join('\n')
    return inline ? text.trimStart() : text
  }

  private fields(node: YAMLMap, entries: Entry[], next: Record<string, unknown>, schema: Schema | undefined, column: number): { old?: number; text: string; head?: string[]; tail?: string[] }[] {
    const value = this.valueOf(node)
    const names = namesInOrder(schema, next)
    const renamed = this.renamed(entries, next, schema)
    const order = entries.flatMap((entry, old) => {
      const name = renamed.get(entry.name!) ?? entry.name!
      if (!names.includes(name)) return []
      const text = this.entry(entry, next[name], schemaInside(schema, next, name) ?? schemaInside(schema, value, name), column)
      return [{ old, name, text: name === entry.name ? text : onOneLine(name, false) + text.slice(entry.nameTo! - entry.from) }]
    }) as { old?: number; name: string; text: string }[]
    names.forEach((name, index) => {
      if (order.some((entry) => entry.name === name)) return
      const before = names.slice(0, index).findLast((other) => order.some((entry) => entry.name === other))
      const place = before === undefined ? 0 : order.findIndex((entry) => entry.name === before) + 1
      order.splice(place, 0, { name, text: freshField(name, next[name], schemaInside(schema, next, name), column, '', this.style) })
    })
    return order
  }

  /**
   * The fields that have only another name now, with their new ones: a model, or a field of an input. They keep their place and their
   * comments. A field that the format names is another field when its name is another one.
   */
  private renamed(old: readonly { name?: string; node: Node | null }[], next: Record<string, unknown>, schema: Schema | undefined): Map<string, string> {
    const renamed = new Map<string, string>()
    const gone = old.filter(({ name }) => next[name!] === undefined)
    if (gone.length === 0 || !hasFreeNames(schema, next)) return renamed
    const known = new Set(old.map(({ name }) => name))
    for (const [name, value] of Object.entries(next)) {
      if (value === undefined || known.has(name)) continue
      const from = gone.findIndex(({ node }) => same(this.valueOf(node), value))
      if (from >= 0) renamed.set(gone.splice(from, 1)[0]!.name!, name)
    }
    return renamed
  }

  private items(node: YAMLSeq, entries: Entry[], next: unknown[], schema: Schema | undefined, column: number): { old?: number; text: string; head?: string[]; tail?: string[] }[] {
    const old = entries.map((entry) => this.valueOf(entry.node))
    const partner = this.partners(old, next)
    return next.map((value, index) => {
      const inner = schemaInside(schema, next, index)
      const from = partner[index]
      if (from !== undefined) return { old: from, text: this.entry(entries[from]!, value, inner, column) }
      const moved = this.moved(value, inner, column)
      return moved ?? { text: freshItem(value, inner, column, '', this.style) }
    })
  }

  /** An item that stood in another list, with its comments: a step that a person has pulled into a branch. */
  private moved(value: unknown, schema: Schema | undefined, column: number): ReturnType<Style['moved']> {
    const from = isGroup(value) && typeof value.id === 'string' ? this.byId.get(value.id) : undefined
    if (!from) return null
    const by = column - from.column
    const shift = (line: string) => (line === '' ? '' : by >= 0 ? ' '.repeat(by) + line : line.replace(new RegExp(`^ {0,${-by}}`), ''))
    const [first, ...rest] = this.entry(from.entry, value, schema, from.column).split('\n')
    const text = [first, ...rest.map(shift)].join('\n')
    return this.says(`${' '.repeat(column)}${text}`, [value]) ? { text, head: from.head.map(shift), tail: from.tail.map(shift) } : null
  }

  /** For each new item the old one that it was: the same value, else the same id, else the one in its place that is much like it. */
  private partners(old: unknown[], next: unknown[]): (number | undefined)[] {
    const partner: (number | undefined)[] = next.map(() => undefined)
    const used = new Set<number>()
    const take = (index: number, from: number) => {
      partner[index] = from
      used.add(from)
    }
    let head = 0
    while (head < old.length && head < next.length && same(old[head], next[head])) take(head, head++)
    for (let tail = 1; tail <= Math.min(old.length, next.length) - head && same(old[old.length - tail], next[next.length - tail]); tail++) take(next.length - tail, old.length - tail)
    const free = (index: number, fits: (from: number) => boolean) => {
      if (partner[index] !== undefined) return
      const from = old.findIndex((_, place) => !used.has(place) && fits(place))
      if (from >= 0) take(index, from)
    }
    next.forEach((value, index) => free(index, (from) => same(old[from], value)))
    next.forEach((value, index) => free(index, (from) => isGroup(value) && isGroup(old[from]) && value.id !== undefined && value.id === (old[from] as { id?: unknown }).id))
    next.forEach((value, index) => free(index, (from) => likeness(old[from], value) >= 0.5))
    // A single value that is another one now, between items that stayed: a comment behind it stays too.
    if (old.length === next.length) next.forEach((value, index) => free(index, (from) => from === index && !isGroup(value) && !Array.isArray(value) && !isGroup(old[from]) && !Array.isArray(old[from])))
    return partner
  }

  private collectIds(node: Node | null): void {
    if (!this.isBlock(node)) return
    const entries = this.entries(node)
    if (isSeq(node) && entries.some(({ node: item }) => isMap(item))) {
      const column = this.columnOf(entries[0]!.from)
      const pieces = this.pieces(entries, column, this.start(node, 0))
      entries.forEach((entry, index) => {
        const { id } = (this.valueOf(entry.node) ?? {}) as { id?: unknown }
        if (typeof id === 'string') this.byId.set(id, { entry, column, head: pieces[index]!.head, tail: pieces[index]!.tail })
      })
    }
    for (const entry of entries) this.collectIds(entry.node)
  }

  // --- One entry --------------------------------------------------------------------------------------------------------------------------

  private entry(entry: Entry, next: unknown, schema: Schema | undefined, column: number): string {
    const before = this.text.slice(entry.from, entry.to)
    if (same(this.valueOf(entry.node), next)) return before
    const fresh = (comment: string) => (entry.name === undefined ? freshItem(next, schema, column, comment, this.style) : freshField(entry.name, next, schema, column, comment, this.style))
    const expected = entry.name === undefined ? [next] : { [entry.name]: next }
    const changed = this.outgrown(entry, next, schema, column) ? null : this.changed(entry, next, schema, column)
    if (changed !== null && this.says(' '.repeat(column) + changed, expected)) return changed
    // The value has another form now. A comment on the line of the name stays there.
    const end = this.endOf(entry.node)
    const comment = end === null || this.isBlock(entry.node) ? /[:-]([ \t]+#[^\n]*)(?:\n|$)/.exec(before.split('\n', 1)[0]!)?.[1] : /^[ \t]+#[^\n]*$/.exec(this.text.slice(end, entry.to))?.[0]
    return fresh(comment ?? '')
  }

  /** Whether this was short enough for one line between brackets and is not any more: a new step that gets its fields one after the other. */
  private outgrown({ name, node }: Entry, next: unknown, schema: Schema | undefined, column: number): boolean {
    if (!(isMap(node) || isSeq(node)) || !node.flow || this.text.slice(node.range![0], node.range![1]).includes('\n')) return false
    const isLong = (value: unknown) => (name === undefined ? freshItem(value, schema, column) : freshField(name, value, schema, column)).includes('\n')
    return isLong(next) && !isLong(this.valueOf(node))
  }

  private changed({ from, to, node }: Entry, next: unknown, schema: Schema | undefined, column: number): string | null {
    if (node === null || isAlias(node) || node.range![1] === node.range![0]) return null
    if (this.isBlock(node)) {
      if (!this.canStay(node, next)) return null
      const start = this.start(node, from)
      const inner = this.columnOf(this.entries(node)[0]!.from)
      return this.text.slice(from, start) + this.block(node, next, schema, inner, start)
    }
    const end = this.endOf(node)!
    const text = isMap(node) || isSeq(node) ? this.flow(node, next, schema) : this.scalar(node as Scalar, next, column)
    return text === null ? null : this.text.slice(from, node.range![0]) + text + this.text.slice(end, to)
  }

  private scalar(node: Scalar, next: unknown, column: number | null): string | null {
    if (typeof next === 'object' && next !== null) return null
    if (typeof next !== 'string') return onOneLine(next, column === null)
    if (node.type === 'QUOTE_DOUBLE') return inQuotes(next)
    if (node.type === 'QUOTE_SINGLE' && /^[\x20-\x7e\u00a1-\u1fff\u3000-\ud7ff]*$/.test(next)) return `'${next.replaceAll("'", "''")}'`
    if (column === null) return onOneLine(next, true)
    if (node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED') {
      const [header, ...lines] = this.text.slice(node.range![0], this.endOf(node)!).split('\n') as [string, ...string[]]
      const width = (/^ */.exec(lines.find((line) => line.trim() !== '') ?? '')![0].length || column + 2) - column
      const rest = headerComment(header)
      if (!/[^\s]/.test(next) || inQuotes(next).includes('\\u') || !this.style.lines) return `${inQuotes(next)}${rest}`
      return (node.type === 'BLOCK_FOLDED' ? inFoldedLines(next, lines.map((line) => line.slice(column + width)), column, width, rest) : null) ?? inLines(next, column, width, rest)
    }
    return fitsInLines(next) && this.style.lines ? null : onOneLine(next, false)
  }

  // --- { } and [ ] -----------------------------------------------------------------------------------------------------------------------

  /** A group or a list between brackets. Its commas, line ends and comments stay in their places. */
  private flow(node: YAMLMap | YAMLSeq, next: unknown, schema: Schema | undefined): string | null {
    if (isMap(node) ? !isGroup(next) : !Array.isArray(next)) return null
    const [from, to] = node.range!
    const places = (node.items as (Node | null | Pair<Scalar<string>, Node | null>)[]).map((item) => {
      if (item === null) return null
      if (!('key' in item)) return { from: item.range![0], to: item.range![1], node: item as Node | null, name: undefined, nameTo: item.range![0] }
      return { nameTo: item.key.range![1], from: item.key.range![0], to: item.value === null || item.value.range![1] === item.value.range![0] ? item.key.range![1] : item.value.range![1], node: item.value, name: item.key.value }
    })
    if (places.some((place) => place === null)) return null
    const items = places as { from: number; to: number; node: Node | null; name: string | undefined; nameTo: number }[]
    const written = (item: (typeof items)[number], value: unknown, inner: Schema | undefined): string => {
      if (same(this.valueOf(item.node), value)) return this.text.slice(item.from, item.to)
      const start = item.node === null || item.node.range![1] === item.node.range![0] ? undefined : item.node.range![0]
      const text = start === undefined ? null : isMap(item.node) || isSeq(item.node) ? this.flow(item.node, value, inner) : this.scalar(item.node as Scalar, value, null)
      const name = start === undefined ? `${this.text.slice(item.from, item.to)}: ` : this.text.slice(item.from, start)
      return (item.name === undefined ? '' : name) + (text ?? inFlow(value, inner))
    }
    let texts: string[]
    if (isMap(node)) {
      const value = next as Record<string, unknown>
      const names = namesInOrder(schema, value)
      const renamed = this.renamed(items, value, schema)
      const order = items.flatMap((item) => {
        const name = renamed.get(item.name!) ?? item.name!
        if (!names.includes(name)) return []
        const text = written(item, value[name], schemaInside(schema, value, name))
        return [{ name, text: name === item.name ? text : onOneLine(name, true) + text.slice(item.nameTo - item.from) }]
      })
      names.forEach((name, index) => {
        if (order.some((entry) => entry.name === name)) return
        const before = names.slice(0, index).findLast((other) => order.some((entry) => entry.name === other))
        const place = before === undefined ? 0 : order.findIndex((entry) => entry.name === before) + 1
        order.splice(place, 0, { name, text: `${onOneLine(name, true)}: ${inFlow(value[name], schemaInside(schema, value, name))}` })
      })
      texts = order.map(({ text }) => text)
    } else {
      const partner = this.partners(items.map((item) => this.valueOf(item.node)), next as unknown[])
      texts = (next as unknown[]).map((value, index) => (partner[index] === undefined ? inFlow(value, schemaInside(schema, next, index)) : written(items[partner[index]]!, value, schemaInside(schema, next, index))))
    }
    if (texts.length === 0) return isMap(node) ? '{}' : '[]'
    if (items.length === 0) return isMap(node) ? `{ ${texts.join(', ')} }` : `[${texts.join(', ')}]`
    const between = items.slice(1).map((item, index) => this.text.slice(items[index]!.to, item.from))
    return texts.reduce((text, item, index) => `${text}${index === 0 ? '' : (between[index - 1] ?? between.at(-1) ?? ', ')}${item}`, this.text.slice(from, items[0]!.from)) + this.text.slice(items.at(-1)!.to, to)
  }

  private says(text: string, value: unknown): boolean {
    const read = readYaml(text)
    return !read.unreadable && read.problems.length === 0 && same(read.value, value)
  }
}

/**
 * The text of a YAML file that says `next`, with everything else as it was. `schema` gives the order of new fields. It throws when it
 * cannot be sure that the new text says exactly this.
 */
export function editYaml(text: string, next: unknown, schema?: Schema): string {
  const { document, unreadable } = readYaml(text)
  if (unreadable) throw new Error('A file that cannot be read is not changed.')
  // A comment far to the right below a new text of several lines would become a part of this text. Then the text stands in quotes.
  for (const lines of [true, false]) {
    const written = new Editor(text, document, schema, lines).write(next)
    const read = readYaml(written)
    if (!read.unreadable && read.problems.length === 0 && same(read.value, next)) return written
  }
  throw new Error('This change cannot be written into the file without changing something else.')
}
