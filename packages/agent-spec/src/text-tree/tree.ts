/**
 * A text with its form: headings, lists, tables, code and mentions, however a system writes them down. A program writes Markdown, and Jira, Confluence,
 * Asana and Notion each have a form of their own. All of them go through this tree, in both directions (docs/agents/ready-connections.md, "Texts keep
 * their form").
 */
import { littleSigns } from '../file-templates/little-signs.ts'

/** How some letters look. `link`: they lead to this address. */
export interface Look {
  strong?: true
  em?: true
  struck?: true
  underlined?: true
  code?: true
  /** Lower or higher than the line, as in H₂O. */
  sub?: true
  sup?: true
  link?: string
  /** A picture: its address, or the name of a file that lies beside the text. The words say what is on it. Only in a text that `has` pictures. */
  picture?: string
}

export type Inline =
  | ({ kind: 'text'; text: string } & Look)
  /** A new line inside of a paragraph. */
  | { kind: 'break' }
  /** Somebody of that system, by their number there. `name`: as people see it, without the "@". */
  | { kind: 'mention'; id: string; name: string }
  | PartMark
/** Something that only that system can write, such as a macro. The text names it, and it stays where it is. */
export interface PartMark { kind: 'part'; what: string; id: string }

export interface ListItem {
  blocks: Block[]
  /** A thing to do, and whether it is done. Null: an entry like others. */
  done: boolean | null
}
export type Side = 'left' | 'center' | 'right'
/** From "good to know" to "stop": the five of GitHub. */
export const TONES = ['note', 'tip', 'important', 'warning', 'caution'] as const
export type Tone = (typeof TONES)[number]
/** What a system shows around some blocks: a coloured box with a sign, or a part that opens when somebody presses its title. */
export type Box = { kind: 'notice'; tone: Tone; title: string | null } | { kind: 'fold'; title: string }
/** What a text can have beside the usual, for the systems that know it. In every other text the same signs are what somebody typed. */
export interface Has {
  boxes?: boolean
  pictures?: boolean
  /** It has nothing above or below the line, so "x²" and "H₂O" get the letters that look so. */
  littleAsLetters?: boolean
}
export type Block =
  | { kind: 'paragraph'; inside: Inline[] }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inside: Inline[] }
  | { kind: 'code'; text: string; language: string | null }
  /** `box`: only in a text that `has` boxes. */
  | { kind: 'quote'; blocks: Block[]; box?: Box }
  | { kind: 'list'; isNumbered: boolean; from: number; items: ListItem[] }
  /** `head`: null when the first row is one like the others. */
  | { kind: 'table'; sides: Array<Side | null>; head: Inline[][] | null; rows: Inline[][][] }
  | { kind: 'line' }
  | PartMark

export const LOOKS = ['strong', 'em', 'struck', 'underlined', 'code', 'sub', 'sup'] as const

export const lookOf = ({ strong, em, struck, underlined, code, sub, sup, link, picture }: Look): Look => ({
  ...(strong && { strong }), ...(em && { em }), ...(struck && { struck }), ...(underlined && { underlined }), ...(code && { code }), ...(sub && { sub }), ...(sup && { sup }), ...(link !== undefined && { link }), ...(picture !== undefined && { picture }),
})
export const isSameLook = (a: Look, b: Look): boolean => a.link === b.link && a.picture === b.picture && LOOKS.every((name) => a[name] === b[name])

/** Pieces that look the same become one, and a new line at the beginning or the end says nothing. */
export function joined(inside: readonly Inline[]): Inline[] {
  const all: Inline[] = []
  for (const piece of inside) {
    const before = all.at(-1)
    if (piece.kind === 'text') {
      if (piece.text === '' && piece.picture === undefined) continue
      // the same picture twice is two of them
      if (before?.kind === 'text' && isSameLook(before, piece) && piece.picture === undefined) {
        all[all.length - 1] = { ...before, text: before.text + piece.text }
        continue
      }
    }
    if (piece.kind === 'break' && before === undefined) continue
    all.push(piece)
  }
  while (all.at(-1)?.kind === 'break') all.pop()
  return all
}

export const plainOf = (inside: readonly Inline[]): string => inside.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind === 'break' ? '\n' : piece.kind === 'mention' ? `@${piece.name}` : partText(piece))).join('')

/** The words of a link show another address than the one that it opens: this one. So no word can hide where it leads. */
export function elsewhere(words: string, address: string): string | null {
  const shown = /^\s*(?:https?:\/\/)?((?:[\p{L}\d-]+\.)+[\p{L}]{2,})(?:[/?#:].*)?\s*$/iu.exec(words)?.[1]?.toLowerCase()
  const host = URL.canParse(address) ? new URL(address).hostname : ''
  return shown !== undefined && host !== '' && shown !== host && `www.${shown}` !== host && shown !== `www.${host}` ? host : null
}

/** What stands in a cell, or in another place that has room for one line only: the words of all of it, one below the other. */
export function inlineOf(blocks: readonly Block[], depth = 0): Inline[] {
  const lines = blocks.flatMap((block): Inline[][] => {
    switch (block.kind) {
      case 'paragraph': return [block.inside]
      case 'heading': return [block.inside.map((piece) => (piece.kind === 'text' ? { ...piece, strong: true as const } : piece))]
      case 'code': return block.text.split('\n').map((text) => (text === '' ? [] : [{ kind: 'text', text, code: true }]))
      case 'quote': return [...(block.box?.title ? [[{ kind: 'text' as const, text: block.box.title, strong: true as const }]] : []), inlineOf(block.blocks, depth)]
      case 'list': return block.items.map(({ blocks: some, done }, index) => [{ kind: 'text', text: `${'\u00a0\u00a0'.repeat(depth)}${markOf(block, index, done)} ` }, ...inlineOf(some, depth + 1)])
      case 'table': return [...(block.head ? [block.head] : []), ...block.rows].map((cells) => cells.flatMap((cell, index) => (index === 0 ? cell : [{ kind: 'text' as const, text: ' | ' }, ...cell])))
      case 'line': return []
      case 'part': return [[block]]
    }
  })
  return joined(lines.flatMap((line, index) => (index === 0 ? line : [{ kind: 'break' as const }, ...line])))
}
const markOf = ({ isNumbered, from }: { isNumbered: boolean; from: number }, index: number, done: boolean | null): string => (done === null ? (isNumbered ? `${from + index}.` : '•') : done ? '☑' : '☐')

/** `[[macro "toc" #1a2b3c4d]]`: how a text names what only the system can write. */
export const partText = ({ what, id }: Pick<PartMark, 'what' | 'id'>): string => `[[${what} #${id}]]`
export const PART = /\[\[([^[\]#\n]{1,80}) #([0-9a-f]{8})\]\]/g
/** The number of a part comes from what it is. So it is the same each time that somebody reads it, and another one when it was changed. */
export function partOf(what: string, raw: string): PartMark {
  // FNV-1a: it tells the parts of one page apart, and protects nothing
  let sum = 0x811c9dc5
  for (let i = 0; i < raw.length; i++) sum = Math.imul(sum ^ raw.charCodeAt(i), 0x01000193)
  // no sign that means something in Markdown, no address, and no half of a sign at the end
  const name = what.replace(/:\/\/|www\.|&(?=[\w#])|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|[[\]#<>*~`|\\@\p{C}\s]/giu, ' ').replace(/ {2,}/g, ' ').trim()
  return { kind: 'part', what: name.slice(0, 80).replace(/[\ud800-\udbff]$/, '').trim() || 'part', id: (sum >>> 0).toString(16).padStart(8, '0') }
}
/** It says nothing, and nobody sees it. Between two signs of Markdown it keeps them apart: "**a**<!-- -->*b*". */
export const SEPARATOR = '<!-- -->'

/** For a system that `has` no letters above or below the line. */
export const littleAsLetters = (blocks: readonly Block[]): Block[] => blocks.map((block): Block => {
  switch (block.kind) {
    case 'paragraph':
    case 'heading': return { ...block, inside: asLetters(block.inside) }
    case 'quote': return { ...block, blocks: littleAsLetters(block.blocks) }
    case 'list': return { ...block, items: block.items.map((item) => ({ ...item, blocks: littleAsLetters(item.blocks) })) }
    case 'table': return { ...block, head: block.head?.map(asLetters) ?? null, rows: block.rows.map((row) => row.map(asLetters)) }
    default: return block
  }
})
function asLetters(inside: readonly Inline[]): Inline[] {
  const all: Inline[] = []
  for (let at = 0; at < inside.length; at++) {
    const piece = inside[at]!
    if (piece.kind !== 'text' || (!piece.sup && !piece.sub) || piece.code) {
      all.push(piece)
      continue
    }
    const { sup, sub, ...look } = piece
    let { text } = piece
    // in several pieces, it is one thing all the same
    for (let next = inside[at + 1]; next?.kind === 'text' && next.sup === sup && next.sub === sub && !next.code; next = inside[++at + 1]) text += next.text
    all.push({ ...look, text: littleSigns(text, sup ? 'up' : 'down') })
  }
  return joined(all)
}
