/**
 * JSY-2.2 (#1091): a text of Nexgile, which is Markdown, as Jira takes it: Atlassian's document format for Cloud
 * (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/), wiki notation for Data Center
 * (https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa). `adf.ts` is the way back.
 *
 * - The text is read by the parser of the editor, so a list is a list here when it is one on the item's page.
 * - A task becomes a point with a box before it (☐, ☑): Atlassian does not list tasks among the nodes a text may have.
 * - Only addresses of the web and of mail become links. A picture is its description with a link to it, a diagram its code.
 * - What Jira has no form for (a highlight, HTML, the settings at a text's start) is there as its words.
 * - In wiki notation each sign that would start a form is escaped: a text never becomes something its writer did not say.
 */
import { parseSpecMarkdown } from '@nexgile/spec-editor/codec'
import { isObject, listOf, type Json } from './fields.ts'

interface Words {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  href?: string
}
/** `null` is a line's end that its writer wanted. */
type Inline = Words | null

type Block =
  | { is: 'paragraph'; words: Inline[] }
  | { is: 'heading'; level: number; words: Inline[] }
  | { is: 'quote'; blocks: Block[] }
  | { is: 'list'; start: number | null; items: Block[][] }
  | { is: 'code'; language: string; text: string }
  | { is: 'rule' }
  | { is: 'table'; rows: Array<Array<{ header: boolean; words: Inline[] }>> }

// ── what the parser says, in fewer kinds ─────────────────────────────────────

const attrsOf = (node: Json): Json => (isObject(node.attrs) ? node.attrs : {})
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const rawText = (node: Json): string => textOf(node.text) + listOf(node.content).map(rawText).join('')

function addressOf(value: unknown): string | undefined {
  const url = typeof value === 'string' && value.length <= 2000 ? URL.parse(value) : null
  return url && ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined
}

/** A line of the Markdown that ends without a mark goes on in the same line. */
const flowing = (text: string) => text.replace(/[^\S\n]*\n[^\S\n]*/g, ' ')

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

const readMarkdown = (markdown: string): Block[] => {
  // PostgreSQL and Jira both have no use for control characters
  const text = markdown.replace(/[^\P{Cc}\t\n\r]+/gu, '').toWellFormed()
  return text.trim() ? blocksOf(parseSpecMarkdown(text, 'feature').doc as unknown as Json) : []
}

// ── Atlassian's document format ──────────────────────────────────────────────

const adfWords = (words: readonly Inline[]): Json[] =>
  words.map((w): Json => {
    if (w === null) return { type: 'hardBreak' }
    const link = w.href ? [{ type: 'link', attrs: { href: w.href } }] : []
    // code may be a link and nothing else
    const marks = w.code ? [{ type: 'code' }, ...link] : [...link, ...(w.bold ? [{ type: 'strong' }] : []), ...(w.italic ? [{ type: 'em' }] : []), ...(w.strike ? [{ type: 'strike' }] : [])]
    return { type: 'text', text: w.text, ...(marks.length > 0 ? { marks } : {}) }
  })

const strong = (words: readonly Inline[]): Inline[] => words.map((w) => (w === null ? null : { ...w, bold: true }))
/** Of a table's rows, each cell as a line: for a place that may hold no table. */
const rowsAsText = (block: Extract<Block, { is: 'table' }>): Block[] => block.rows.map((row) => ({ is: 'paragraph', words: row.flatMap((cell, i): Inline[] => [...(i > 0 ? [{ text: ' | ' }] : []), ...cell.words]) }))

/** `within`: a list and a quotation may hold paragraphs, lists and code only. */
function adfBlock(block: Block, within: boolean): Json[] {
  switch (block.is) {
    case 'paragraph':
      return [{ type: 'paragraph', content: adfWords(block.words) }]
    case 'heading':
      return within ? [{ type: 'paragraph', content: adfWords(strong(block.words)) }] : [{ type: 'heading', attrs: { level: block.level }, content: adfWords(block.words) }]
    case 'quote': {
      const inner = block.blocks.flatMap((b) => adfBlock(b, true))
      return within || inner.length === 0 ? inner : [{ type: 'blockquote', content: inner }]
    }
    case 'list': {
      const items = block.items.map((item) => {
        const inner = item.flatMap((b) => adfBlock(b, true))
        // a point starts with a paragraph or code
        return { type: 'listItem', content: inner[0]?.type === 'paragraph' || inner[0]?.type === 'codeBlock' ? inner : [{ type: 'paragraph', content: [] }, ...inner] }
      })
      if (items.length === 0) return []
      return [block.start === null ? { type: 'bulletList', content: items } : { type: 'orderedList', attrs: { order: block.start }, content: items }]
    }
    case 'code':
      return [{ type: 'codeBlock', ...(block.language ? { attrs: { language: block.language } } : {}), content: block.text ? [{ type: 'text', text: block.text }] : [] }]
    case 'rule':
      return within ? [] : [{ type: 'rule' }]
    case 'table':
      return within
        ? rowsAsText(block).flatMap((b) => adfBlock(b, true))
        : [{ type: 'table', content: block.rows.map((row) => ({ type: 'tableRow', content: row.map((cell) => ({ type: cell.header ? 'tableHeader' : 'tableCell', content: [{ type: 'paragraph', content: adfWords(cell.words) }] })) })) }]
  }
}

/** Null for an empty text: Jira then empties the field. */
export function markdownToAdf(markdown: string): Json | null {
  const content = readMarkdown(markdown).flatMap((b) => adfBlock(b, false))
  return content.length === 0 ? null : { type: 'doc', version: 1, content }
}

// ── wiki notation ────────────────────────────────────────────────────────────

/** Signs that start or end a form; a backslash itself would escape what follows, and two of them end a line. */
const escaped = (text: string) =>
  text
    .replaceAll('\\', '&#92;')
    .replace(/[{}[\]*_~^+|!]/g, '\\$&')
    // a dash strikes text through when it stands before a word, and `??` cites
    .replace(/(^|[^\p{L}\p{N}])-(?=\S)/gu, '$1\\-')
    .replaceAll('??', '\\?\\?')
/** At the start of a line: what makes a list, a heading or a quotation. */
const atStart = (line: string) => line.replace(/^(\s*)(#|-|h[1-6]\.|bq\.)/, (_all, space: string, sign: string) => `${space}${sign === '#' || sign === '-' ? `\\${sign}` : sign.replace('.', '\\.')}`)
/** Code is taken as it is; only its own end cannot be in it. */
const inBraces = (text: string) => text.replaceAll('{', '\\{').replaceAll('}', '\\}')

function wikiWords(words: readonly Inline[]): string {
  let line = ''
  words.forEach((w, i) => {
    if (w === null) {
      line += '\n'
      return
    }
    // a form holds only when no space is inside its signs
    const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(w.text)!
    if (!text) {
      line += w.text
      return
    }
    let out = w.code ? `{{${inBraces(text)}}}` : escaped(text)
    const next = words[i + 1]
    // beside a letter the signs count only in braces
    const tight = (!before && /[\p{L}\p{N}]$/u.test(line)) || (!after && next !== undefined && next !== null && /^[\p{L}\p{N}]/u.test(next.text))
    const round = (sign: string) => (tight ? `{${sign}}${out}{${sign}}` : `${sign}${out}${sign}`)
    if (!w.code) {
      if (w.strike) out = round('-')
      if (w.italic) out = round('_')
      if (w.bold) out = round('*')
    }
    if (w.href) out = `[${out}|${w.href.replaceAll('|', '%7C').replaceAll(']', '%5D')}]`
    line += `${before}${out}${after}`
  })
  return line
}
const wikiLines = (words: readonly Inline[]) => wikiWords(words).split('\n').map(atStart).join('\n')

function wikiItem(blocks: readonly Block[], signs: string): string {
  const [first, ...rest] = blocks
  const head = first && first.is !== 'list' ? wikiBlock(first).replaceAll('\n\n', '\n') : ''
  return [`${signs} ${head}`.trimEnd(), ...(first?.is === 'list' ? [first, ...rest] : rest).map((b) => (b.is === 'list' ? wikiList(b, signs) : wikiBlock(b)))].join('\n')
}
const wikiList = (block: Extract<Block, { is: 'list' }>, around = ''): string => block.items.map((item) => wikiItem(item, `${around}${block.start === null ? '*' : '#'}`)).join('\n')

function wikiBlock(block: Block): string {
  switch (block.is) {
    case 'paragraph':
      return wikiLines(block.words)
    case 'heading':
      return `h${block.level}. ${wikiWords(block.words).replaceAll('\n', ' ')}`
    case 'quote':
      return `{quote}\n${block.blocks.map(wikiBlock).join('\n\n')}\n{quote}`
    case 'list':
      return wikiList(block)
    case 'code':
      return `{code${block.language ? `:${block.language}` : ''}}\n${block.text.replaceAll('{code}', '{ code}')}\n{code}`
    case 'rule':
      return '----'
    case 'table':
      return block.rows
        .map((row) => {
          const sign = (header: boolean) => (header ? '||' : '|')
          return row.map((cell) => `${sign(cell.header)}${wikiWords(cell.words).replaceAll('\n', ' ') || ' '}`).join('') + sign(row.at(-1)?.header ?? false)
        })
        .join('\n')
  }
}

export const markdownToWiki = (markdown: string): string => readMarkdown(markdown).map(wikiBlock).join('\n\n')
