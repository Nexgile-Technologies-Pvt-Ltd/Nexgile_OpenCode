/**
 * JSY-2.2 (#1091), JSY-4 (#1093): a text of Nexgile, which is Markdown, read into the few kinds of block that the trackers
 * know. `jira/texts.ts` and `azure/texts.ts` write them in the form of each tracker.
 *
 * - The text is read by the parser of the editor, so a list is a list there when it is one on the item's page.
 * - A task becomes a point with a box before it (☐, ☑): no tracker lists tasks among what a text may have.
 * - Only addresses of the web and of mail become links. A picture is its description with a link to it, a diagram its code.
 * - What no tracker has a form for (a highlight, HTML, the settings at a text's start) is there as its words.
 */
import { parseSpecMarkdown } from '@nexgile/spec-editor/codec'
import { isObject, listOf, type Json } from './jira/fields.ts'

export interface Words {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  href?: string
}
/** `null` is a line's end that its writer wanted. */
export type Inline = Words | null

export type Block =
  | { is: 'paragraph'; words: Inline[] }
  | { is: 'heading'; level: number; words: Inline[] }
  | { is: 'quote'; blocks: Block[] }
  | { is: 'list'; start: number | null; items: Block[][] }
  | { is: 'code'; language: string; text: string }
  | { is: 'rule' }
  | { is: 'table'; rows: Array<Array<{ header: boolean; words: Inline[] }>> }

/** A value as text in Markdown: names of a tracker and of people start no form. */
export const wordsOnly = (value: string): string => value.replace(/[\\`*_{}[\]<>()#+!|~=&-]/g, '\\$&')

// ── what the parser says, in fewer kinds ─────────────────────────────────────

const attrsOf = (node: Json): Json => (isObject(node.attrs) ? node.attrs : {})
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const rawText = (node: Json): string => textOf(node.text) + listOf(node.content).map(rawText).join('')

function addressOf(value: unknown): string | undefined {
  const url = typeof value === 'string' && value.length <= 2000 ? URL.parse(value) : null
  return url && ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined
}

/** A line of the Markdown that ends without a mark goes on in the same line. */
const flowing = (text: string) => text.replace(/(?:(?<![^\S\n])[^\S\n]+)?\n[^\S\n]*/g, ' ')

function wordsOf(node: Json): Inline[] {
  return listOf(node.content).flatMap((n): Inline[] => {
    if (n.type === 'hardBreak') return [null]
    if (n.type === 'image') {
      const { src, alt } = attrsOf(n)
      const href = addressOf(src)
      const text = textOf(alt).trim() || href
      return text ? [{ text, ...(href ? { href } : {}) }] : []
    }
    if (typeof n.text !== 'string') return wordsOf(n)
    const marks = new Map(listOf(n.marks).map((m) => [m.type, attrsOf(m)]))
    const href = addressOf(marks.get('link')?.href)
    const text = flowing(n.text)
    if (!text) return []
    return [{ text, ...(href ? { href } : {}), ...(marks.has('bold') ? { bold: true } : {}), ...(marks.has('italic') ? { italic: true } : {}), ...(marks.has('strike') ? { strike: true } : {}), ...(marks.has('code') ? { code: true } : {}) }]
  })
}

/** Text as it was written, line by line. */
const plain = (text: string): Block[] => {
  const words = text.split('\n').flatMap((line, i): Inline[] => [...(i > 0 ? [null] : []), ...(line ? [{ text: line }] : [])])
  return words.some((w) => w !== null) ? [{ is: 'paragraph', words }] : []
}

/** The lines of a list with tasks in it are one after the other; how far each is indented says what it is in. */
function linesOf(list: Json): Block[] {
  const out: Block[] = []
  const open: Array<{ indent: number; list: Extract<Block, { is: 'list' }> }> = []
  for (const line of listOf(list.content)) {
    const { indent, marker, state, id, idDot, key, value } = attrsOf(line)
    const depth = textOf(indent).replaceAll('\t', '    ').length
    const number = /^(\d{1,9})[.)]$/.exec(textOf(marker))?.[1]
    const words = line.type === 'specMetaLine' ? [{ text: `${textOf(key)}: ${textOf(value)}`, italic: true }] : wordsOf(line)
    if (line.type === 'specTaskItem') words.unshift({ text: `${textOf(state).trim() ? '☑' : '☐'} ${typeof id === 'string' ? `${id}${idDot ? '.' : ''} ` : ''}` })
    while (open.length > 0 && open.at(-1)!.indent > depth) open.pop()
    const start = number === undefined ? null : Number(number)
    let here = open.at(-1)
    const other = here?.indent === depth && (here.list.start === null) !== (start === null)
    if (other) open.pop()
    if (!here || here.indent < depth || other) {
      const made = { is: 'list' as const, start, items: [] }
      const around = open.at(-1)?.list.items.at(-1)
      ;(around ?? out).push(made)
      open.push((here = { indent: depth, list: made }))
    }
    here.list.items.push([{ is: 'paragraph', words }])
  }
  return out
}

function blockOf(node: Json): Block[] {
  const attrs = attrsOf(node)
  switch (node.type) {
    case 'paragraph': {
      const words = wordsOf(node)
      return words.some((w) => w !== null) ? [{ is: 'paragraph', words }] : []
    }
    case 'heading':
      return [{ is: 'heading', level: Math.min(6, Math.max(1, Number(attrs.level) || 1)), words: wordsOf(node) }]
    case 'blockquote':
      return [{ is: 'quote', blocks: blocksOf(node) }]
    case 'bulletList':
    case 'orderedList':
      return [{ is: 'list', start: node.type === 'orderedList' ? Number(attrs.start ?? 1) : null, items: listOf(node.content).map(blocksOf) }]
    case 'specTaskList':
      return linesOf(node)
    case 'specCodeBlock':
      return [{ is: 'code', language: /^[\w#+.-]{1,30}/.exec(textOf(attrs.info))?.[0] ?? '', text: rawText(node) }]
    case 'horizontalRule':
      return [{ is: 'rule' }]
    case 'specTable':
      return [{ is: 'table', rows: listOf(node.content).map((row) => listOf(row.content).map((cell) => ({ header: cell.type === 'specTableHeader', words: wordsOf(cell) }))) }]
    default:
      return plain(rawText(node) || textOf(attrs.src))
  }
}
const blocksOf = (node: Json): Block[] => listOf(node.content).flatMap(blockOf)

export const readMarkdown = (markdown: string): Block[] => {
  // PostgreSQL and the trackers both have no use for control characters
  const text = markdown.replace(/[^\P{Cc}\t\n\r]+/gu, '').toWellFormed()
  return text.trim() ? blocksOf(parseSpecMarkdown(text, 'feature').doc as unknown as Json) : []
}
