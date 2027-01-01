/**
 * A spec document as a neutral tree (SGN-3): what a Word file or a PDF is made from, with nothing of the editor, of
 * Markdown or of either file format in it. `documentTree` reads the editor's JSON (`parseSpecMarkdown`'s, or a shared
 * document's with its suggestion marks); every kind of node has its entry in `NODE_USE`, so a new kind of node that this
 * file does not read fails the type check, and `document-tree.test.ts` fails beside it.
 *
 * Every block that holds text, and every block that stands for some (a prototype, a rule), has a `place`: its number, from
 * 0, among the text blocks of the document in reading order, as `textBlocks` numbers them. A file carries the place and
 * a fingerprint of the block's text (`placeFingerprint`), so a comment that comes back in a Word file finds its paragraph
 * again, also in a text that changed since. Front matter is settings, not text: it is left out, and keeps its number.
 *
 * A suggestion's marks become `change` on the texts, and on the blocks of a whole-block suggestion. `acceptedTree` gives
 * the document as it is without them: an insertion is left out, and a deletion stays.
 *
 * Pure and browser-safe.
 */
import type { JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { designBlockKindOf, parseDesignBlock, type DesignBlockParse } from '@nexgile/spec-model/design-blocks'
import { plainTextOf } from './fingerprint.ts'
import { specHash } from './hash.ts'
import { indentOf } from './lines.ts'
import { N, type NodeName } from './nodes.ts'
import { isCriteriaHeading } from './requirement-place.ts'
import { isTableAlign, type TableAlign } from './tables.ts'

/** What the tree does with each kind of node and mark. */
export const NODE_USE: Record<NodeName, 'root' | 'block' | 'part' | 'inline' | 'mark' | 'left_out'> = {
  [N.doc]: 'root',
  [N.paragraph]: 'block',
  [N.heading]: 'block',
  [N.blockquote]: 'block',
  [N.bulletList]: 'block',
  [N.orderedList]: 'block',
  [N.listItem]: 'part',
  [N.horizontalRule]: 'block',
  [N.hardBreak]: 'inline',
  [N.text]: 'inline',
  [N.image]: 'inline',
  [N.specTaskList]: 'block',
  [N.specTaskItem]: 'part',
  [N.specMetaLine]: 'part',
  [N.specListLine]: 'part',
  [N.specCodeBlock]: 'block',
  [N.specEmbed]: 'block',
  [N.specTable]: 'block',
  [N.specTableRow]: 'part',
  [N.specTableHeader]: 'part',
  [N.specTableCell]: 'part',
  [N.rawBlock]: 'block',
  [N.specSource]: 'block',
  [N.frontMatter]: 'left_out',
  [N.link]: 'mark',
  [N.bold]: 'mark',
  [N.italic]: 'mark',
  [N.strike]: 'mark',
  [N.highlight]: 'mark',
  [N.code]: 'mark',
  [N.suggestionInsert]: 'mark',
  [N.suggestionDelete]: 'mark',
}

/** Text or a block that suggestion `id` adds or takes out. */
export interface TreeChange {
  kind: 'insert' | 'delete'
  id: string
}

export interface TreeText {
  type: 'text'
  text: string
  bold?: true
  italic?: true
  strike?: true
  highlight?: true
  code?: true
  href?: string
  change?: TreeChange
}
export interface TreeBreak {
  type: 'break'
  change?: TreeChange
}
export interface TreePicture {
  type: 'picture'
  src: string
  alt: string
  title: string | null
  href?: string
  change?: TreeChange
}
export type TreeInline = TreeText | TreeBreak | TreePicture

export type TaskState = 'open' | 'queued' | 'doing' | 'done'

interface Placed {
  place: number
  change?: TreeChange
}
interface Whole {
  change?: TreeChange
}

export interface TreeCell {
  place: number
  align: TableAlign | null
  inline: TreeInline[]
}

/** A line of a task list; `depth` is how many lines it is indented under. */
export type TreeTaskLine =
  /** `id` is its number as it is written, with its dot (`1.`, `1.2`). */
  | { type: 'task'; place: number; depth: number; state: TaskState; optional: boolean; id: string | null; inline: TreeInline[] }
  /** `bullet`: it has a bullet of its own (`- _Requirements: 1.1_`), and otherwise it goes on with the line above it. */
  | { type: 'meta'; place: number; depth: number; key: string; value: string; bullet: boolean }
  /** `mark` is what stands before it: a bullet, its number as it is written (`3.`), or nothing. */
  | { type: 'line'; place: number; depth: number; mark: string | null; inline: TreeInline[] }
  | { type: 'code'; depth: number; block: TreeBlock }

export type TreeBlock =
  | ({ type: 'heading'; level: number; inline: TreeInline[] } & Placed)
  | ({ type: 'paragraph'; inline: TreeInline[] } & Placed)
  | ({ type: 'quote'; blocks: TreeBlock[] } & Whole)
  | ({ type: 'list'; ordered: boolean; start: number; delimiter: '.' | ')'; items: TreeBlock[][] } & Whole)
  | ({ type: 'tasks'; lines: TreeTaskLine[] } & Whole)
  | ({ type: 'rule' } & Placed)
  | ({ type: 'code'; language: string | null; text: string } & Placed)
  /** A Mermaid diagram, as its source. */
  | ({ type: 'diagram'; text: string } & Placed)
  /** A component or model block (`design-blocks.ts`), read, with its source beside it. */
  | ({ type: 'design'; text: string; parsed: DesignBlockParse } & Placed)
  | ({ type: 'table'; rows: ({ header: boolean; cells: TreeCell[] } & Whole)[] } & Whole)
  /** A prototype or a video of the document's attachments. */
  | ({ type: 'embed'; href: string; label: string } & Placed)
  /** Text the editor keeps as it is written (HTML, footnote definitions, indented code). */
  | ({ type: 'raw'; text: string } & Placed)

export type TreeBlockType = TreeBlock['type']

/** What stands before a line of a list whose lines are kept one by one. */
const lineMark = (marker: string): string | null => (marker === '' ? null : /^\d/.test(marker) ? marker : '•')

const STATES: Record<string, TaskState> = { ' ': 'open', '~': 'queued', '-': 'doing', x: 'done', X: 'done' }

const attr = (node: JSONContent, name: string): unknown => node.attrs?.[name]
const textAttr = (node: JSONContent, name: string): string => {
  const value = attr(node, name)
  return typeof value === 'string' ? value : ''
}

/** HTML comments and nothing else. */
const ONLY_COMMENTS = /^\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)+$/

function changeOfBlock(node: JSONContent): { change?: TreeChange } {
  const m = /^(insert|delete):(.+)$/.exec(textAttr(node, 'suggestion'))
  return m ? { change: { kind: m[1] as TreeChange['kind'], id: m[2]! } } : {}
}

/** The marks of an inline node, as the tree names them. */
function marksOf(node: JSONContent): Omit<TreeText, 'type' | 'text'> {
  const out: Omit<TreeText, 'type' | 'text'> = {}
  for (const mark of node.marks ?? []) {
    const id = mark.attrs?.suggestionId
    if (mark.type === N.bold) out.bold = true
    else if (mark.type === N.italic) out.italic = true
    else if (mark.type === N.strike) out.strike = true
    else if (mark.type === N.highlight) out.highlight = true
    else if (mark.type === N.code) out.code = true
    else if (mark.type === N.link && typeof mark.attrs?.href === 'string') out.href = mark.attrs.href
    else if (mark.type === N.suggestionInsert && typeof id === 'string') out.change = { kind: 'insert', id }
    // text that one suggestion inserts and another takes out is an insertion: without the first there is none
    else if (mark.type === N.suggestionDelete && typeof id === 'string') out.change ??= { kind: 'delete', id }
  }
  return out
}

function inlineOf(node: JSONContent): TreeInline[] {
  const out: TreeInline[] = []
  for (const child of node.content ?? []) {
    const { href, change, ...look } = marksOf(child)
    const rest = { ...(href === undefined ? {} : { href }), ...(change ? { change } : {}) }
    if (child.type === N.text && child.text) out.push({ type: 'text', text: child.text, ...look, ...rest })
    else if (child.type === N.hardBreak) out.push({ type: 'break', ...(change ? { change } : {}) })
    else if (child.type === N.image) out.push({ type: 'picture', src: textAttr(child, 'src'), alt: textAttr(child, 'alt'), title: textAttr(child, 'title') || null, ...rest })
  }
  return out
}

const textIn = (node: JSONContent): string => node.text ?? (node.content ?? []).map(textIn).join('')

/**
 * The acceptance criteria of a requirement, whose numbers as written are their ids, as lists that each count on: after
 * criterion 2 was taken out, `1.` and then a list from `3.`, since a Word file, a PDF and a wiki page count a list's
 * items themselves.
 */
function countingLists(list: JSONContent): JSONContent[] {
  const lists: JSONContent[] = []
  let next = Number(attr(list, 'start') ?? 1)
  for (const [i, item] of (list.content ?? []).entries()) {
    const own = attr(item, 'number')
    const number = i > 0 && typeof own === 'number' ? own : next
    if (i === 0 || number !== next) lists.push({ ...list, attrs: { ...list.attrs, start: number }, content: [] })
    lists.at(-1)!.content!.push(item)
    next = number + 1
  }
  return lists.length > 1 ? lists : [list]
}

class TreeReader {
  private places = 0

  /** Blocks in reading order; numbers every text block on the way, as `textBlocks` does. */
  blocks(nodes: readonly JSONContent[]): TreeBlock[] {
    let criteria = false
    return nodes.flatMap((node) => {
      if (node.type === N.heading) criteria = isCriteriaHeading(textIn(node).trim())
      return criteria && node.type === N.orderedList ? countingLists(node).flatMap((list) => this.block(list) ?? []) : (this.block(node) ?? [])
    })
  }

  private block(node: JSONContent): TreeBlock | null {
    const change = changeOfBlock(node)
    switch (node.type) {
      case N.paragraph:
        return { type: 'paragraph', place: this.places++, inline: inlineOf(node), ...change }
      case N.heading:
        return { type: 'heading', place: this.places++, level: Math.min(6, Math.max(1, Number(attr(node, 'level')) || 1)), inline: inlineOf(node), ...change }
      case N.blockquote:
        return { type: 'quote', blocks: this.blocks(node.content ?? []), ...change }
      case N.bulletList:
      case N.orderedList:
        return {
          type: 'list',
          ordered: node.type === N.orderedList,
          start: Math.max(0, Number(attr(node, 'start') ?? 1) || 0),
          delimiter: attr(node, 'delimiter') === ')' ? ')' : '.',
          items: (node.content ?? []).map((item) => this.blocks(item.content ?? [])),
          ...change,
        }
      case N.specTaskList:
        return { type: 'tasks', lines: this.taskLines(node.content ?? []), ...change }
      case N.horizontalRule:
        return { type: 'rule', place: this.places++, ...change }
      case N.specCodeBlock:
        return { ...this.code(node), ...change }
      case N.specTable:
        return {
          type: 'table',
          rows: (node.content ?? []).map((row) => ({
            header: (row.content ?? []).some((cell) => cell.type === N.specTableHeader),
            cells: (row.content ?? []).map((cell) => {
              const align = attr(cell, 'align')
              return { place: this.places++, align: isTableAlign(align) ? align : null, inline: inlineOf(cell) }
            }),
            ...changeOfBlock(row),
          })),
          ...change,
        }
      case N.specEmbed:
        return { type: 'embed', place: this.places++, href: textAttr(node, 'href'), label: textAttr(node, 'label'), ...change }
      case N.specSource:
        // the whole of an API contract (DSI-1), as one block of code
        return { type: 'code', place: this.places++, language: null, text: plainTextOf(node), ...change }
      case N.rawBlock: {
        const place = this.places++
        const text = plainTextOf(node)
        // a comment of the Markdown, such as a template's guidance: no reader of Markdown shows one
        return ONLY_COMMENTS.test(text) ? null : { type: 'raw', place, text, ...change }
      }
      case N.frontMatter:
        this.places++
        return null
      default:
        return null
    }
  }

  private code(node: JSONContent): TreeBlock {
    const place = this.places++
    const text = plainTextOf(node)
    const info = textAttr(node, 'info')
    const language = info.trim().split(/\s+/)[0]?.toLowerCase() || null
    if (language === 'mermaid') return { type: 'diagram', place, text }
    const design = designBlockKindOf(info)
    if (design) return { type: 'design', place, text, parsed: parseDesignBlock(design, text) }
    return { type: 'code', place, language, text }
  }

  private taskLines(nodes: readonly JSONContent[]): TreeTaskLine[] {
    // the indents of the lines a line can stand under, from the outermost
    const open: number[] = []
    return nodes.map((node): TreeTaskLine => {
      const indent = indentOf(textAttr(node, 'indent'))
      while (open.length > 0 && open[open.length - 1]! >= indent) open.pop()
      const depth = open.length
      open.push(indent)
      if (node.type === N.specCodeBlock) return { type: 'code', depth, block: this.code(node) }
      const place = this.places++
      if (node.type === N.specMetaLine) return { type: 'meta', place, depth, key: textAttr(node, 'key'), value: textAttr(node, 'value'), bullet: textAttr(node, 'bullet') !== '' }
      if (node.type === N.specListLine) return { type: 'line', place, depth, mark: lineMark(textAttr(node, 'marker')), inline: inlineOf(node) }
      return {
        type: 'task',
        place,
        depth,
        state: STATES[textAttr(node, 'state')] ?? 'open',
        optional: attr(node, 'optional') === true,
        id: textAttr(node, 'id') ? textAttr(node, 'id') + (attr(node, 'idDot') === true ? '.' : '') : null,
        inline: inlineOf(node),
      }
    })
  }
}

/** The document's blocks (see the file's comment). */
export function documentTree(doc: JSONContent): TreeBlock[] {
  return new TreeReader().blocks(doc.content ?? [])
}

const stays = (item: { change?: TreeChange }) => item.change?.kind !== 'insert'

function acceptedInline(inline: readonly TreeInline[]): TreeInline[] {
  return inline.filter(stays).map(({ change: _, ...item }) => item as TreeInline)
}

/** The tree without its suggestions: what they insert is left out, and what they take out stays. Places stay as they are. */
export function acceptedTree(blocks: readonly TreeBlock[]): TreeBlock[] {
  return blocks.filter(stays).map((block): TreeBlock => {
    const { change: _, ...plain } = block
    const b = plain as TreeBlock
    switch (b.type) {
      case 'heading':
      case 'paragraph':
        return { ...b, inline: acceptedInline(b.inline) }
      case 'quote':
        return { ...b, blocks: acceptedTree(b.blocks) }
      case 'list':
        return { ...b, items: b.items.map(acceptedTree) }
      case 'tasks':
        return { ...b, lines: b.lines.map((line) => ('inline' in line ? { ...line, inline: acceptedInline(line.inline) } : line)) }
      case 'table':
        return { ...b, rows: b.rows.filter(stays).map(({ header, cells }) => ({ header, cells: cells.map((cell) => ({ ...cell, inline: acceptedInline(cell.inline) })) })) }
      default:
        return b
    }
  })
}

/** The inline content of every text block that has some, by its place. */
export function inlineByPlace(blocks: readonly TreeBlock[], into = new Map<number, readonly TreeInline[]>()): Map<number, readonly TreeInline[]> {
  for (const b of blocks) {
    if (b.type === 'heading' || b.type === 'paragraph') into.set(b.place, b.inline)
    else if (b.type === 'quote') inlineByPlace(b.blocks, into)
    else if (b.type === 'list') for (const item of b.items) inlineByPlace(item, into)
    else if (b.type === 'tasks') for (const line of b.lines) 'inline' in line && into.set(line.place, line.inline)
    else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) into.set(cell.place, cell.inline)
  }
  return into
}

/** How far into a text block `offset` is once what suggestions insert is left out (`acceptedTree`). */
export function acceptedOffset(inline: readonly TreeInline[], offset: number): number {
  let at = 0
  let out = 0
  for (const item of inline) {
    const length = item.type === 'text' ? item.text.length : 1
    if (stays(item)) out += Math.min(length, Math.max(0, offset - at))
    at += length
  }
  return out
}

/** A text's words as a reader sees them: the text, a line break as a space, and a picture as its alternative text. */
export function inlineText(inline: readonly TreeInline[]): string {
  return inline.map((i) => (i.type === 'text' ? i.text : i.type === 'break' ? ' ' : i.alt)).join('')
}

/** Every heading of the tree in reading order, those in quotes and lists too. */
export function headingsOfTree(blocks: readonly TreeBlock[]): Extract<TreeBlock, { type: 'heading' }>[] {
  return blocks.flatMap((b) => (b.type === 'heading' ? [b] : b.type === 'quote' ? headingsOfTree(b.blocks) : b.type === 'list' ? b.items.flatMap(headingsOfTree) : []))
}

// ─────────────────────────────────────────────────────────────────────────────
// Places

/** A text block of the document the editor holds, with its place and the position of its text. */
export interface PlacedTextBlock {
  place: number
  node: ProseMirrorNode
  /** The position before the node. */
  pos: number
}

/** The document's text blocks in reading order, numbered as the tree numbers them. */
export function textBlocks(doc: ProseMirrorNode): PlacedTextBlock[] {
  const out: PlacedTextBlock[] = []
  doc.descendants((node, pos) => {
    if (!node.isBlock || !(node.isTextblock || node.isLeaf)) return true
    out.push({ place: out.length, node, pos })
    return false
  })
  return out
}

/** The text block a position of the document is in, and how far into its text; null when it is in none. */
export function placeOfPosition(blocks: readonly PlacedTextBlock[], position: number): { place: number; offset: number } | null {
  let low = 0
  let high = blocks.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const { pos, node, place } = blocks[middle]!
    if (position < pos) high = middle - 1
    else if (position >= pos + node.nodeSize) low = middle + 1
    else return { place, offset: Math.min(node.content.size, Math.max(0, position - pos - 1)) }
  }
  return null
}

/** Stands for a picture in `PlacedText.text`. */
export const PICTURE_CHARACTER = '￼'

/** A text block without what open suggestions insert: the text a file made from the document has (`acceptedTree`). */
export interface PlacedText {
  /** A line break is one character, and so is a picture (`PICTURE_CHARACTER`). */
  text: string
  /** The position before each character of `text`, and the one after the last. */
  positions: number[]
  /** `placeFingerprint` of the block, as the file carries it. */
  fingerprint: string
  /** Whether positions name its characters: a prototype or a line of settings is one piece. */
  textual: boolean
  /** Whether a suggestion can stand in its text (in code it cannot). */
  suggestions: boolean
  /** Whether it stands in the document itself, not in a list, a table or a quote. */
  topLevel: boolean
  /** No file shows it: a comment of the Markdown, or the lines of settings before the text. */
  hidden: boolean
}

/** The document's text blocks as a file made from it has them, by their place. */
export function placedTexts(doc: ProseMirrorNode): PlacedText[] {
  const { marks } = doc.type.schema
  return textBlocks(doc).map(({ node, pos }): PlacedText => {
    const topLevel = doc.resolve(pos).depth === 0
    if (!node.isTextblock) {
      const text = node.type.name === N.specMetaLine ? `${node.attrs.key}: ${node.attrs.value}` : node.type.name === N.specEmbed ? String(node.attrs.label ?? '') : ''
      return { text, positions: [pos], fingerprint: placeFingerprint(text), textual: false, suggestions: false, topLevel, hidden: node.type.name === N.frontMatter }
    }
    let text = ''
    let words = ''
    const positions: number[] = []
    node.forEach((child, offset) => {
      if (child.marks.some((mark) => mark.type.name === N.suggestionInsert)) return
      const own = child.isText ? (child.text ?? '') : child.type.name === N.hardBreak ? '\n' : PICTURE_CHARACTER
      text += own
      words += own === PICTURE_CHARACTER && !child.isText ? String(child.attrs.alt ?? '') : own
      for (let i = 0; i < own.length; i++) positions.push(pos + 1 + offset + i)
    })
    positions.push(pos + 1 + node.content.size)
    const suggestions = [N.suggestionInsert, N.suggestionDelete].every((name) => node.type.allowsMarkType(marks[name]!))
    return { text, positions, fingerprint: placeFingerprint(words), textual: true, suggestions, topLevel, hidden: node.type.name === N.frontMatter || (node.type.name === N.rawBlock && ONLY_COMMENTS.test(text)) }
  })
}

/** A few letters and digits that say whether a block's text is still the same (white space aside). */
export function placeFingerprint(text: string): string {
  return specHash(text.normalize('NFC').replace(/\s+/g, ' ').trim()).replace(':', '_')
}
