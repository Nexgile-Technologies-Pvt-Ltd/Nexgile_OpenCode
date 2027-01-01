/**
 * JSY-2.2 (#1091): a text of Nexgile, which is Markdown, as Jira takes it: Atlassian's document format for Cloud
 * (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/), wiki notation for Data Center
 * (https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa). `adf.ts` is the way back; `../markdown.ts` reads the text.
 *
 * In wiki notation each sign that would start a form is escaped: a text never becomes something its writer did not say.
 */
import { readMarkdown, type Block, type Inline } from '../markdown.ts'
import type { Json } from './fields.ts'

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
    const [, before, text, after] = /^(\s*)([\s\S]*\S|)(\s*)$/.exec(w.text)!
    if (!text) {
      line += w.text
      return
    }
    let out = w.code ? `{{${inBraces(text)}}}` : escaped(text)
    const next = words[i + 1]
    // beside a letter the signs count only in braces
    const tight = (!before && /[\p{L}\p{N}]$/u.test(line.slice(-2))) || (!after && next !== undefined && next !== null && /^[\p{L}\p{N}]/u.test(next.text))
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
