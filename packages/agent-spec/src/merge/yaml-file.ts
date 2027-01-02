/**
 * Joining two changes of one YAML file, piece of text by piece of text, so that every comment and every blank line stays where a person
 * put it.
 *
 * A file is a tree of blocks. The fields of the file are blocks. A list whose items have an `id` (steps, form fields, test cases) and a
 * group of named things (`connections`) have a block for each item, and each item has a block for each of its fields. The table of a rule has
 * one for each of its fields and for each of its rows. Everything below is one value: a limit with its currency and period, an approval with its deadline, an input with its schema. Two people who change
 * different parts of one value have a conflict, because the mixture is something that nobody wrote.
 *
 * The result is read again and compared with the values it should have. A file whose layout defeats this (braces, odd indents) is a
 * conflict, never a wrong file.
 */
import { isAlias, isMap, isScalar, isSeq, Parser, parseDocument, type CST, type Document, type Node, type Pair, type YAMLMap } from 'yaml'
import { joinSequences, type Words } from './sequence.ts'
import { sideAt, type Prefer } from './sides.ts'
import { lines, paragraphs } from './text-files.ts'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** One place that both sides changed. A value that is not there on a side is left out. */
export interface Place {
  /** The fields and ids that lead there: `['steps', 'book', 'title']`. Empty for a whole file. */
  path: string[]
  /** `order`: both put the items of a list into another order. */
  what: 'value' | 'deleted_by_them' | 'deleted_by_me' | 'order' | 'comment' | 'file'
  /** Left out for most. 1: the second place of the file with the same name, for example two paragraphs that begin with the same line. */
  nth?: number
  base?: Json
  theirs?: Json
  mine?: Json
}

interface Block {
  key: string
  /** `list`: items with an id; `group`: named things or the fields of an item. */
  kind: 'list' | 'group' | 'value'
  /** The whole text, from the end of the line before it. */
  text: string
  value: Json
  /** Of a `list` or `group`: the text before the first child, and the children. */
  head: string
  /** The first child stands behind `- ` on its line. Its text is kept with the indent it would have on a line of its own. */
  inline: boolean
  children: Block[]
}

/** Lists whose items are one value each: a row of a decision table with one side's condition and the other's result is nobody's row. */
const WHOLE_ITEMS = new Set(['rows'])
/** Fields whose own fields are blocks, although they are no named things. */
const IN_PARTS = new Set(['table'])

/**
 * How two people change one field of a file at once and are both right. `grows`: each puts something behind the items of a list, and the list
 * gets both. `once`: each says that the same thing is done, and the one who was first has done it. `later`: each says a moment, and the later one
 * counts.
 */
export type Together = Readonly<Record<string, 'grows' | 'once' | 'later'>>

export type JoinedText = { text: string } | { places: Place[] }

/** What two changes do not agree about and nobody has decided, and what to do there. */
interface Clashes {
  places: Place[]
  prefer?: Prefer
  together: Together
}

export function joinYaml(base: string, theirs: string, mine: string, prefer?: Prefer, together: Together = {}): JoinedText {
  const eol = lineEnd(base, theirs, mine)
  const b = readBlocks(base, eol)
  const t = readBlocks(theirs, eol)
  const m = readBlocks(mine, eol)
  if (!b || !t || !m) return wholeFile(base, theirs, mine, prefer)
  const places: Place[] = []
  const joined = join([], b, t, m, { places, prefer, together })
  if (places.length > 0) return { places }
  if (!joined) return wholeFile(base, theirs, mine, prefer)
  const text = write(joined)
  const again = parse(text)
  if (!again || !equal(again.toJS() as Json, joined.value)) return wholeFile(base, theirs, mine, prefer)
  return { text }
}

/** A file that nobody can take apart: one of the two is there whole, when somebody has decided about each place alone. */
function wholeFile(base: string, theirs: string, mine: string, prefer: Prefer | undefined): JoinedText {
  const place: Place = { path: [], what: 'file' }
  const side = typeof prefer === 'function' ? prefer(place) : undefined
  return side === undefined ? { places: [place] } : { text: { base, theirs, mine }[side] }
}

// ── Reading ─────────────────────────────────────────────────────────────────

function parse(text: string): Document | null {
  let doc: Document
  try {
    doc = parseDocument(text, { uniqueKeys: true, strict: true })
  } catch {
    return null
  }
  return doc.errors.length === 0 && doc.warnings.length === 0 && (doc.contents === null || isMap(doc.contents)) ? doc : null
}

/** The line end of the result: a side that turned all of them into the other kind wins, else they stay as they are. */
function lineEnd(...texts: [string, string, string]): '\n' | '\r\n' | null {
  const [base, theirs, mine] = texts.map(text => {
    const all = text.split('\n').length - 1
    const crlf = text.split('\r\n').length - 1
    return all === 0 ? null : crlf === all ? '\r\n' : crlf === 0 ? '\n' : 'mixed'
  })
  const chosen = mine !== base && mine !== null ? mine : (theirs ?? mine)
  return chosen === 'mixed' ? null : (chosen ?? null)
}

function readBlocks(source: string, eol: '\n' | '\r\n' | null): Block | null {
  let text = eol === null ? source : source.replace(/\r?\n/g, eol)
  if (text !== '' && !text.endsWith('\n')) text += eol ?? '\n'
  const doc = parse(text)
  if (!doc || !isMap(doc.contents) || doc.contents.flow || hasAlias(doc.contents)) return null
  const root: Block = { key: '', kind: 'group', text, value: doc.toJS() as Json, head: '', inline: false, children: [] }
  root.children = childrenOf(text, doc.contents, root.value as Record<string, Json>, 0, true)
  // What stands behind the last field (a closing comment) is a piece of its own, so that a new last field does not change it.
  const last = root.children.at(-1)
  const end = last ? textLength(root) : 0
  if (end < text.length) root.children.push({ ...VALUE, key: END, text: text.slice(end), value: null })
  return root
}

const VALUE = { kind: 'value', head: '', inline: false, children: [] } satisfies Partial<Block>
/** The key of the text behind the last field. No field of a file can have it: YAML has no such plain key, and the format refuses it. */
const END = '\u0000end'

const textLength = (block: Block): number => block.head.length + block.children.reduce((sum, child) => sum + child.text.length, 0)

function hasAlias(node: unknown): boolean {
  if (isAlias(node)) return true
  if (node && typeof node === 'object' && 'anchor' in node && node.anchor) return true
  if (isMap(node)) return node.items.some(pair => hasAlias(pair.key) || hasAlias(pair.value))
  return isSeq(node) && node.items.some(hasAlias)
}

/** The blocks of a mapping's fields. The first starts at `from`; each other one at the end of the line where the one before it ends. */
function childrenOf(text: string, map: YAMLMap, value: Record<string, Json>, from: number, fields: boolean): Block[] {
  const blocks: Block[] = []
  let start = from
  for (const pair of map.items) {
    const end = lineAfter(text, contentEnd(pair))
    const key = String(isScalar(pair.key) ? pair.key.value : pair.key)
    blocks.push(fieldBlock(text, pair, key, value[key] ?? null, start, end, fields))
    start = end
  }
  return blocks
}

function fieldBlock(text: string, pair: Pair, key: string, value: Json, start: number, end: number, descend: boolean): Block {
  const whole: Block = { ...VALUE, key, text: text.slice(start, end), value }
  const node = pair.value
  if (!descend) return whole
  const keyLine = lineAfter(text, (pair.key as Node).range![1])
  if (isSeq(node) && !node.flow && node.range![0] >= keyLine) {
    const isWhole = WHOLE_ITEMS.has(key)
    const ids = node.items.map(item => (isMap(item) && (isWhole || !item.flow) ? item.get('id') : undefined))
    if (ids.length === 0 || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) return whole
    const children: Block[] = []
    let from = keyLine
    node.items.forEach((item, i) => {
      const map = item as YAMLMap
      const until = lineAfter(text, contentEnd(map))
      const [id, said] = [ids[i] as string, (value as Json[])[i]!]
      children.push(isWhole ? { ...VALUE, key: id, text: text.slice(from, until), value: said } : itemBlock(text, map, id, said, from, until))
      from = until
    })
    return { ...whole, kind: 'list', head: text.slice(start, keyLine), children }
  }
  const isInParts = IN_PARTS.has(key)
  if (isMap(node) && !node.flow && node.items.length > 0 && node.range![0] >= keyLine && (isInParts || node.items.every(p => isMap(p.value) && !p.value.flow))) {
    return { ...whole, kind: 'group', head: text.slice(start, keyLine), children: childrenOf(text, node, value as Record<string, Json>, keyLine, isInParts) }
  }
  return whole
}

/** An item of a list: `- ` and its fields. The first field stands on the line of the dash. */
function itemBlock(text: string, map: YAMLMap, id: string, value: Json, start: number, end: number): Block {
  const first = (map.items[0]!.key as Node).range![0]
  const children = childrenOf(text, map, value as Record<string, Json>, first, true)
  const column = first - (text.lastIndexOf('\n', first - 1) + 1)
  const indent = ' '.repeat(column)
  children[0] = { ...children[0]!, text: indent + children[0]!.text, ...(children[0]!.head === '' ? {} : { head: indent + children[0]!.head }) }
  return { key: id, kind: 'group', text: text.slice(start, end), value, head: text.slice(start, first), inline: true, children }
}

/** Where the last character of a value stands, without the comments behind it. */
function contentEnd(node: unknown): number {
  if (node && typeof node === 'object' && 'key' in node && 'value' in node && !isScalar(node)) {
    const pair = node as Pair
    const value = pair.value as Node | null
    // `key:` without a value: the end is the colon.
    if (!value || (isScalar(value) && value.range![0] === value.range![1])) return (pair.key as Node).range![1] + 1
    return contentEnd(value)
  }
  if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0) return contentEnd(node.items.at(-1))
  return (node as Node).range![1]
}

/** The start of the line behind `at`. A block text (`|`) ends at the start of a line already. */
function lineAfter(text: string, at: number): number {
  if (at > 0 && text[at - 1] === '\n') return at
  const next = text.indexOf('\n', at)
  return next === -1 ? text.length : next + 1
}

// ── Joining ─────────────────────────────────────────────────────────────────

function join(path: string[], b: Block | undefined, t: Block | undefined, m: Block | undefined, clashes: Clashes): Block | undefined {
  if (sameText(m, b)) return t
  if (sameText(t, b)) return m
  if (sameText(t, m)) return t
  if (!t || !m) {
    // One side deleted it. When the other changed only the form, it is gone; else a person has to decide.
    const kept = (t ?? m)!
    if (b && equal(kept.value, b.value)) return undefined
    return ask(clashes, { path, what: t ? 'deleted_by_me' : 'deleted_by_them', ...(b && shown('base', b)), ...(t && shown('theirs', t)), ...(m && shown('mine', m)) }, b, t, m)
  }
  const inside = t.kind !== 'value' && t.kind === m.kind && t.inline === m.inline
  if (inside && (b?.kind === t.kind || (t.kind === 'list' && (!b || empty(b.value))))) return joinChildren(path, b, t, m, clashes)
  return (path.length === 1 && joinTogether(clashes.together[path[0]!], b, t, m)) || joinValue(path, b, t, m, clashes)
}

/** Undefined where one of them did something else too, such as another text for an item that was there. */
function joinTogether(how: Together[string] | undefined, b: Block | undefined, t: Block, m: Block): Block | undefined {
  if (how === 'once') return b ? undefined : t
  if (how === 'later') {
    const [theirs, mine] = [t, m].map(({ value }) => (typeof value === 'string' ? Date.parse(value) : Number.NaN)) as [number, number]
    return Number.isNaN(theirs) || Number.isNaN(mine) ? undefined : mine > theirs ? m : t
  }
  if (how !== 'grows' || !Array.isArray(t.value) || !Array.isArray(m.value) || (b && !Array.isArray(b.value))) return undefined
  const was = b ? (b.value as Json[]) : []
  // Without a list before, both begin with the line of its name
  const before = b ? b.text : t.text.slice(0, t.text.indexOf('\n') + 1)
  if (![t, m].every(({ text, value }) => text.startsWith(before) && equal((value as Json[]).slice(0, was.length), was))) return undefined
  return { ...t, ...VALUE, text: t.text + m.text.slice(before.length), value: [...t.value, ...m.value.slice(was.length)] }
}

/** Two changes that do not go together. */
function ask(clashes: Clashes, place: Place, b: Block | undefined, t: Block | undefined, m: Block | undefined): Block | undefined {
  const side = decided(clashes, place)
  return side && { base: b, theirs: t, mine: m }[side]
}

/** Whose words stand there. Undefined: that is for a person, who hears of the place. */
function decided({ places, prefer }: Clashes, place: Place): Words | undefined {
  const side = sideAt(prefer, place)
  if (side === undefined) places.push(place)
  return side
}

function joinChildren(path: string[], b: Block | undefined, t: Block, m: Block, clashes: Clashes): Block | undefined {
  const { places } = clashes
  const old = b && b.kind === t.kind ? b.children : []
  const of = (blocks: Block[]) => new Map(blocks.map(block => [block.key, block]))
  const [bs, ts, ms] = [of(old), of(t.children), of(m.children)]
  const before = places.length
  const joined = new Map<string, Block>()
  for (const key of new Set([...bs.keys(), ...ts.keys(), ...ms.keys()])) {
    const block = join(key === END ? path : [...path, key], bs.get(key), ts.get(key), ms.get(key), clashes)
    if (block) joined.set(key, block)
  }
  const order = joinOrder(old.map(k => k.key), t.children.map(k => k.key), m.children.map(k => k.key))
  const inOrder = order || t.kind !== 'list' ? 'theirs' : decided(clashes, { path, what: 'order', base: old.map(k => k.key), theirs: t.children.map(k => k.key), mine: m.children.map(k => k.key) })
  const head = sameWords(m.head, b?.head) ? t.head : sameWords(t.head, b?.head) || sameWords(t.head, m.head) ? m.head : null
  const itsHead = head ?? { base: b?.head ?? t.head, theirs: t.head, mine: m.head }[decided(clashes, { path, what: 'comment' }) ?? 'theirs']
  if (places.length > before) return undefined
  const keys = (order ?? (inOrder === 'mine' ? m : t).children.map(k => k.key)).filter(key => joined.has(key))
  for (const key of joined.keys()) if (!keys.includes(key)) keys.push(key)
  const last = keys.indexOf(END)
  if (last !== -1) keys.push(...keys.splice(last, 1))
  const children = keys.map(key => joined.get(key)!)
  // Between them they deleted every item: an empty list, not a field without a value.
  if (t.kind === 'list' && children.length === 0) return { ...t, ...VALUE, value: [], text: itsHead.replace(/:([ \t]*(?:#[^\n]*)?\r?\n)$/, ': []$1') }
  const value: Json = t.kind === 'list' ? children.map(child => child.value) : Object.fromEntries(children.filter(child => child.key !== END).map(child => [child.key, child.value]))
  return { ...t, head: itsHead, children, value, text: '' }
}

/** A value that both sides wrote again. */
function joinValue(path: string[], b: Block | undefined, t: Block, m: Block, clashes: Clashes): Block | undefined {
  const sameAsBase = (side: Block) => b !== undefined && equal(side.value, b.value)
  // Only one side changed the meaning, or both the same way: the form of the other side may go, but not a comment in it.
  if (equal(t.value, m.value) || sameAsBase(m) || sameAsBase(t)) {
    const [kept, other] = sameAsBase(t) && !equal(t.value, m.value) ? [m, t] : [t, m]
    const known = new Set([...commentsOf(kept.text), ...(b ? commentsOf(b.text) : [])])
    if (commentsOf(other.text).every(comment => known.has(comment))) return kept
    const byLine = b && joinSequences(lines(b.text), lines(t.text), lines(m.text))
    if (byLine && 'pieces' in byLine) return { ...kept, ...VALUE, text: byLine.pieces.join('') }
    return ask(clashes, { path, what: 'comment' }, b, t, m)
  }
  // A long text: two people who wrote in different paragraphs.
  if (b && typeof b.value === 'string' && typeof t.value === 'string' && typeof m.value === 'string') {
    const text = joinSequences(paragraphs(b.text), paragraphs(t.text), paragraphs(m.text))
    const value = joinSequences(paragraphs(b.value), paragraphs(t.value), paragraphs(m.value))
    if ('pieces' in text && 'pieces' in value) return { ...t, text: text.pieces.join(''), value: value.pieces.join('') }
  }
  return ask(clashes, { path, what: 'value', ...(b && shown('base', b)), ...shown('theirs', t), ...shown('mine', m) }, b, t, m)
}

const shown = (side: 'base' | 'theirs' | 'mine', block: Block): Partial<Place> => ({ [side]: block.value })

/** One order for all: the order of the side that changed it, with the new things of the other side behind the thing they followed there. */
function joinOrder(base: string[], theirs: string[], mine: string[]): string[] | null {
  const all = new Set(base.filter(key => theirs.includes(key) && mine.includes(key)))
  const common = (keys: string[]) => keys.filter(key => all.has(key)).join('\u0000')
  const theirsMoved = common(theirs) !== common(base)
  if (theirsMoved && common(mine) !== common(base) && common(mine) !== common(theirs)) return null
  const [first, second] = theirsMoved ? [theirs, mine] : [mine, theirs]
  const order = [...first]
  second.forEach((key, i) => {
    if (order.includes(key)) return
    const follows = second.slice(0, i).findLast(before => order.includes(before))
    order.splice(follows === undefined ? 0 : order.indexOf(follows) + 1, 0, key)
  })
  return order
}

// ── Writing ─────────────────────────────────────────────────────────────────

function write(block: Block): string {
  if (block.text !== '' || block.children.length === 0) return block.text
  const texts = block.children.map(write)
  // The first field of an item goes back behind the dash.
  if (block.inline) texts[0] = texts[0]!.replace(/^ +/, '')
  return block.head + texts.join('')
}

// ── Comparing ───────────────────────────────────────────────────────────────

const sameText = (a: Block | undefined, b: Block | undefined): boolean => a === b || (a !== undefined && b !== undefined && a.text === b.text)
/** Two heads with the same words: the key and its comments, whatever the indent. */
const sameWords = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.trim().replace(/\s+/g, ' ') === b.trim().replace(/\s+/g, ' ')
const empty = (value: Json): boolean => value === null || (Array.isArray(value) && value.length === 0)

export function equal(a: Json, b: Json): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b)
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => equal(item, b[i]!))
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key]!, b[key]!))
}

/** The comments of a piece of YAML, in order. */
function commentsOf(text: string): string[] {
  if (!text.includes('#')) return []
  const found: string[] = []
  const visit = (token: unknown): void => {
    if (Array.isArray(token)) return token.forEach(visit)
    if (!token || typeof token !== 'object') return
    const { type, source } = token as CST.SourceToken
    if (type === 'comment') found.push(source.trim())
    for (const [name, child] of Object.entries(token)) if (name !== 'source' && typeof child === 'object') visit(child)
  }
  for (const token of new Parser().parse(text)) visit(token)
  return found
}
