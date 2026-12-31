/**
 * The comments of ClickUp: pieces of text, each with how it looks. How a whole line looks stands at the line break that ends it. There are lists and code,
 * but no headings, quotes or tables, so those are written with what there is.
 * https://developer.clickup.com/docs/comment-formatting
 */
import { inlineOf, joined, type Look } from '@nexgile/agent-spec/text-tree'
import { BadInput } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { type Block, inBold, type Inline, type ListItem } from './there.ts'
import { textOrNull } from '../common.ts'

/** `end`: how the line looks. */
interface Line { inside: Inline[]; end: JsonObject }
const NOTHING: JsonObject = {}
const isWebOrMail = (address: string): boolean => /^(?:https?:\/\/|mailto:)/i.test(address)

// ── To ClickUp ────────────────────────────────────────────────────────────────

/** `people`: the number of everybody whom the text names, by what the text calls them. */
export function writeClickup(blocks: readonly Block[], people: ReadonlyMap<string, number>): JsonObject[] {
  const lines: Line[] = []
  let wasRow: boolean | null = null
  for (const block of blocks) {
    const some = linesOf(block)
    if (some.length === 0) continue
    // two paragraphs have an empty line between them, and so have two lists that are not one
    const isRow = block.kind === 'list' || block.kind === 'code'
    if (wasRow === isRow) lines.push({ inside: [], end: NOTHING })
    lines.push(...some)
    wasRow = isRow
  }
  return lines.flatMap(({ inside, end }, index) => [
    ...joined(inside.map(asSaid)).map((piece) => pieceFrom(piece, people)),
    ...(index < lines.length - 1 || end !== NOTHING ? [{ text: '\n', attributes: end }] : []),
  ])
}

/** Only looks that a comment has, and only a link that leads out into the web. */
const asSaid = (piece: Inline): Inline => (piece.kind !== 'text' ? piece : { kind: 'text', text: piece.text, ...(piece.strong && { strong: true }), ...(piece.em && { em: true }), ...(piece.code && { code: true }), ...(piece.link !== undefined && isWebOrMail(piece.link) && { link: piece.link }) })
const inLines = (inside: readonly Inline[]): Inline[][] => {
  const lines: Inline[][] = [[]]
  for (const piece of inside) if (piece.kind === 'break') lines.push([]); else lines.at(-1)!.push(piece)
  return lines.filter((line) => line.length > 0)
}
/** The words of a block that is no list. */
function wordsIn(block: Block): Inline[][] {
  if (block.kind === 'paragraph') return inLines(block.inside)
  if (block.kind === 'heading') return inLines(inBold(block.inside))
  if (block.kind === 'quote') return inLines(inlineOf([block])).map((line) => [{ kind: 'text', text: '> ' }, ...line])
  if (block.kind === 'table') return inLines(inlineOf([{ ...block, head: block.head && block.head.map(inBold) }]))
  return inLines(inlineOf([block]))
}
function linesOf(block: Block): Line[] {
  if (block.kind === 'list') return listLines(block, 0)
  // a line of code can be empty
  if (block.kind === 'code') return block.text.split('\n').map((text) => ({ inside: text === '' ? [] : [{ kind: 'text', text }], end: { 'code-block': { 'code-block': block.language ?? 'plain' } } }))
  return wordsIn(block).map((inside) => ({ inside, end: NOTHING }))
}
function listLines({ isNumbered, items }: Extract<Block, { kind: 'list' }>, depth: number): Line[] {
  const at = (list: string, indent: number): JsonObject => ({ list: { list }, ...(indent > 0 && { indent }) })
  return items.flatMap(({ blocks, done }) => {
    const lines: Line[] = []
    const mark = at(done === null ? (isNumbered ? 'ordered' : 'bullet') : done ? 'checked' : 'unchecked', depth)
    for (const block of blocks) {
      if (block.kind === 'list') {
        if (lines.length === 0) lines.push({ inside: [], end: mark })
        lines.push(...listLines(block, depth + 1))
      } else for (const inside of wordsIn(block)) lines.push({ inside, end: lines.length === 0 ? mark : at('none', depth + 1) })
    }
    return lines.length === 0 ? [{ inside: [], end: mark }] : lines
  })
}
function pieceFrom(piece: Inline, people: ReadonlyMap<string, number>): JsonObject {
  switch (piece.kind) {
    case 'break': return { text: '\n', attributes: NOTHING }
    case 'mention': {
      const id = people.get(piece.id)
      if (id === undefined) throw new BadInput(`Nobody "${piece.id}" is known.`)
      return { type: 'tag', user: { id } }
    }
    case 'part': throw new BadInput(`The text names "${piece.what}", which only stays in the text that it was read from.`)
    case 'text': return { text: piece.text, attributes: { ...(piece.strong && { bold: true }), ...(piece.em && { italic: true }), ...(piece.code && { code: true }), ...(piece.link !== undefined && { link: piece.link }) } }
  }
}
/** Whom a text names, each once. */
export function namedIn(blocks: readonly Block[]): string[] {
  const inside = (pieces: readonly Inline[]): string[] => pieces.flatMap((piece) => (piece.kind === 'mention' ? [piece.id] : []))
  const all = blocks.flatMap((block): string[] => {
    switch (block.kind) {
      case 'paragraph':
      case 'heading': return inside(block.inside)
      case 'quote': return namedIn(block.blocks)
      case 'list': return block.items.flatMap((item) => namedIn(item.blocks))
      case 'table': return [...(block.head ?? []), ...block.rows.flat()].flatMap(inside)
      default: return []
    }
  })
  return [...new Set(all)]
}

// ── From ClickUp ──────────────────────────────────────────────────────────────

const recordIn = (value: Json | undefined): JsonObject => (isObject(value) ? value : NOTHING)
const textIn = (value: Json | undefined): string => (typeof value === 'string' ? value : '')

export function readClickup(pieces: Json | undefined): Block[] {
  const lines: Line[] = [{ inside: [], end: NOTHING }]
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!isObject(piece)) continue
    const looks = recordIn(piece.attributes)
    if (piece.type !== undefined && piece.type !== null && piece.type !== 'text') {
      lines.at(-1)!.inside.push(...otherIn(piece))
      continue
    }
    textIn(piece.text).split(/\r?\n/).forEach((text, index) => {
      if (index > 0) {
        lines.at(-1)!.end = looks
        lines.push({ inside: [], end: NOTHING })
      }
      lines.at(-1)!.inside.push({ kind: 'text', text, ...lookIn(looks) })
    })
  }
  return blocksOf(lines.map(({ inside, end }) => ({ inside: joined(inside), end })))
}
function lookIn(looks: JsonObject): Look {
  const link = isObject(looks.link) ? looks.link.url : looks.link
  return { ...(looks.bold === true && { strong: true }), ...(looks.italic === true && { em: true }), ...(looks.strike === true && { struck: true }), ...(looks.underline === true && { underlined: true }), ...(looks.code === true && { code: true }), ...(typeof link === 'string' && link !== '' && { link }) }
}
/** Somebody named, a sign, a task, a file. Whatever is not known here says its words. */
function otherIn(piece: JsonObject): Inline[] {
  const user = recordIn(piece.user)
  if (piece.type === 'tag' && user.id !== undefined) return [{ kind: 'mention', id: textOrNull(user.id), name: textIn(user.username) || textIn(piece.text).replace(/^@/, '') || String(user.id) }]
  if (piece.type === 'emoticon') {
    const code = textIn(recordIn(piece.emoticon).code)
    return /^[0-9a-f]{2,6}(?:-[0-9a-f]{2,6})*$/i.test(code) ? [{ kind: 'text', text: signs(code) }] : [{ kind: 'text', text: textIn(piece.text) }]
  }
  const task = recordIn(piece.task_mention).task_id
  if (typeof task === 'string') return [{ kind: 'text', text: textIn(piece.text) || task, link: `https://app.clickup.com/t/${task}` }]
  const file = recordIn(piece[String(piece.type)])
  const [name, url] = [textIn(file.title) || textIn(file.name) || textIn(piece.text) || String(piece.type), textIn(file.url)]
  return [{ kind: 'text', text: name, ...(isWebOrMail(url) && { link: url }) }]
}
function signs(code: string): string {
  try {
    return String.fromCodePoint(...code.split('-').map((one) => Number.parseInt(one, 16)))
  } catch {
    return ''
  }
}

const listIn = ({ end }: Line): string | null => (end.list === undefined ? null : textIn(recordIn(end.list).list) || textIn(end.list) || 'bullet')
const indentIn = ({ end }: Line): number => (Number.isInteger(end.indent) ? Math.max(0, Math.min(20, end.indent as number)) : 0)
const codeIn = ({ end }: Line): string | null => (end['code-block'] === undefined ? null : textIn(recordIn(end['code-block'])['code-block']) || 'plain')

function blocksOf(lines: readonly Line[]): Block[] {
  const blocks: Block[] = []
  const paragraph: Inline[][] = []
  const close = () => { if (paragraph.length > 0) blocks.push({ kind: 'paragraph', inside: paragraph.splice(0).flatMap((line, index) => (index === 0 ? line : [{ kind: 'break' as const }, ...line])) }) }
  for (let at = 0; at < lines.length;) {
    const line = lines[at]!
    const [language, level] = [codeIn(line), Number(line.end.header ?? 0)]
    const isSame = (one: Line): boolean => (language !== null ? codeIn(one) === language : listIn(one) !== null)
    if (language !== null || listIn(line) !== null) {
      close()
      let end = at + 1
      while (end < lines.length && isSame(lines[end]!)) end++
      const some = lines.slice(at, end)
      if (language === null) blocks.push(...listsOf(some))
      else blocks.push({ kind: 'code', text: some.map(({ inside }) => inside.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind === 'mention' ? `@${piece.name}` : '')).join('')).join('\n'), language: language === 'plain' ? null : language })
      at = end
      continue
    }
    at++
    if (line.inside.length === 0 || level > 0) close()
    if (line.inside.length === 0) continue
    if (level > 0) blocks.push({ kind: 'heading', level: Math.min(6, Math.trunc(level) || 1) as 1, inside: line.inside })
    else paragraph.push(line.inside)
  }
  close()
  return blocks
}

const DONE: Readonly<Record<string, boolean>> = { checked: true, unchecked: false }
/** The lines of one or more lists. What is further in belongs to the entry before it. */
function listsOf(lines: readonly Line[]): Block[] {
  const blocks: Block[] = []
  const depth = Math.min(...lines.map(indentIn))
  for (let at = 0; at < lines.length;) {
    const line = lines[at]!
    const kind = listIn(line)!
    const last = blocks.at(-1)
    if (kind !== 'none' && indentIn(line) === depth) {
      const isNumbered = kind === 'ordered'
      const item: ListItem = { blocks: line.inside.length > 0 ? [{ kind: 'paragraph', inside: line.inside }] : [], done: DONE[kind] ?? null }
      if (last?.kind === 'list' && last.isNumbered === isNumbered) last.items.push(item)
      else blocks.push({ kind: 'list', isNumbered, from: 1, items: [item] })
      at++
      continue
    }
    const into = last?.kind === 'list' ? last.items.at(-1)!.blocks : blocks
    if (kind === 'none' && indentIn(line) <= depth + 1) {
      if (line.inside.length > 0) into.push({ kind: 'paragraph', inside: line.inside })
      at++
      continue
    }
    let end = at + 1
    while (end < lines.length && indentIn(lines[end]!) > depth + (listIn(lines[end]!) === 'none' ? 1 : 0)) end++
    into.push(...listsOf(lines.slice(at, end)))
    at = end
  }
  return blocks
}

/** What a comment says, without how it looks: whom it names, and its letters and digits. */
export const lettersIn = (pieces: Json | undefined): string =>
  (Array.isArray(pieces) ? pieces : []).map((piece) => (!isObject(piece) ? '' : piece.type === 'tag' ? `@${String(recordIn(piece.user).id)} ` : textIn(piece.text).replaceAll(/[^\p{L}\p{N}]+/gu, ''))).join('')
