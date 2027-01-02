/**
 * A text with its form in a mail, or in an answer that a system sends on as one. Mail programs know few tags and read no list of styles, so each part says
 * beside itself how it looks (https://developers.google.com/workspace/gmail/design/css). Beside it goes the same text as words alone, for whoever reads no HTML.
 */
import { elsewhere, joined, partText } from '@nexgile/agent-spec/text-tree'
import { asText } from '../../calls/html.ts'
import type { JsonObject } from '../../json.ts'
import { asHtml, squeezed } from '../common.ts'
import { asHtmlText } from './html.ts'
import { type Block, type Inline, LETTERS_ONLY, type ListItem, meantTree } from './there.ts'

export interface Letter { html: string; words: string }

export function letterOf(markdown: string): Letter {
  // nothing stands above the line there, and "x2" would be another number
  return { html: blocksHtml(meantTree(markdown)), words: linesOf(meantTree(markdown, LETTERS_ONLY)).join('\n') }
}

/** What an action has as its input. `marked`: the text is Markdown. Without it, every sign stays as it is. */
const isMarked = ({ marked }: JsonObject): boolean => marked === true
const typedIn = ({ text }: JsonObject): string => String(text ?? '')
export const htmlIn = (input: JsonObject): string => (isMarked(input) ? letterOf(typedIn(input)).html : asHtml(typedIn(input)))
/** For a place that has no form: without the signs of Markdown, if the text has them. */
export const wordsIn = (input: JsonObject): string => (isMarked(input) ? letterOf(typedIn(input)).words : typedIn(input))

/**
 * Whether a text that stands there is the one of this input. Each system writes a page with a form in its own way, with or without the numbers of a list, so of
 * such a text only the letters and digits count. `isStart`: something of theirs may stand behind it. `isCut`: a long one may be there only with its beginning.
 */
export function isOurs(input: JsonObject, there: string, isStart = false, isCut = false): boolean {
  const is = (ours: string, theirs: string): boolean => (isStart ? theirs.startsWith(ours) : theirs === ours) || (isCut && theirs.length >= 100 && ours.startsWith(theirs))
  // signs without a width are not read again
  if (!isMarked(input)) return [typedIn(input), asText(asHtml(typedIn(input)))].some((ours) => is(squeezed(ours), squeezed(there)))
  const { html, words } = letterOf(typedIn(input))
  const all = [words, asText(html), html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot);/g, (_, name: string) => SIGNS[name]!)]
  const theirs = lettersIn(there)
  return theirs === '' ? all.some((ours) => squeezed(ours) === squeezed(there)) : all.some((ours) => lettersIn(ours) !== '' && is(lettersIn(ours), theirs))
}
const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"' }
const lettersIn = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, '')

/** The whole page of a mail. */
export const pageOf = (html: string): string => `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>${html}</body></html>`

const LOOKS = [['strong', 'strong'], ['em', 'em'], ['underlined', 'u'], ['struck', 's'], ['sub', 'sub'], ['sup', 'sup'], ['code', 'code']] as const
const SIZES = ['1.5em', '1.3em', '1.15em', '1em', '1em', '1em'] as const
const CODE = 'font-family:Consolas,Menlo,monospace'
const CELL = 'border:1px solid #bbb;padding:4px 8px;vertical-align:top'

const blocksHtml = (blocks: readonly Block[]): string => blocks.map(blockHtml).join('')
function blockHtml(block: Block): string {
  switch (block.kind) {
    case 'paragraph': return `<p dir="auto">${lineHtml(block.inside)}</p>`
    case 'heading': return `<h${block.level} dir="auto" style="font-size:${SIZES[block.level - 1]}">${lineHtml(block.inside)}</h${block.level}>`
    case 'code': return `<pre style="${CODE};white-space:pre-wrap">${asHtmlText(block.text)}</pre>`
    case 'quote': return `<blockquote style="margin:0 0 0 4px;border-left:3px solid #bbb;padding-left:10px">${blocksHtml(block.blocks)}</blockquote>`
    case 'list': {
      const name = block.isNumbered ? 'ol' : 'ul'
      return `<${name}${block.isNumbered && block.from !== 1 ? ` start="${block.from}"` : ''}>${block.items.map(itemHtml).join('')}</${name}>`
    }
    case 'table': {
      const width = Math.max(1, block.head?.length ?? 0, ...block.rows.map((row) => row.length))
      const row = (cells: readonly Inline[][], tag: 'th' | 'td') =>
        `<tr>${Array.from({ length: width }, (_, at) => `<${tag} dir="auto" style="${CELL};text-align:${block.sides[at] ?? 'start'}">${lineHtml(cells[at] ?? [])}</${tag}>`).join('')}</tr>`
      return `<table style="border-collapse:collapse;font-size:inherit;color:inherit"><tbody>${block.head ? row(block.head, 'th') : ''}${block.rows.map((cells) => row(cells, 'td')).join('')}</tbody></table>`
    }
    case 'line': return '<hr>'
    case 'part': return `<p>${asHtmlText(partText(block))}</p>`
  }
}
/** The first paragraph stands beside the mark of the list, and what comes after it below. */
function itemHtml({ blocks, done }: ListItem): string {
  const [first, ...rest] = blocks
  const isLine = first?.kind === 'paragraph'
  return `<li dir="auto">${done === null ? '' : done ? '☑ ' : '☐ '}${isLine ? lineHtml(first.inside) : ''}${blocksHtml(isLine ? rest : blocks)}</li>`
}
const lineHtml = (inside: readonly Inline[]): string => joined(inside).map((piece) => {
  if (piece.kind === 'break') return '<br>'
  if (piece.kind !== 'text') return asHtmlText(nameIn(piece))
  const names = LOOKS.filter(([look]) => piece[look]).map(([, name]) => name)
  const text = `${names.map((name) => (name === 'code' ? `<code style="${CODE}">` : `<${name}>`)).join('')}${asHtmlText(piece.text)}${names.toReversed().map((name) => `</${name}>`).join('')}`
  if (piece.link === undefined) return text
  const host = elsewhere(piece.text, piece.link)
  return `<a href="${asHtmlText(piece.link)}">${text}</a>${host === null ? '' : ` (${asHtmlText(host)})`}`
}).join('')

const nameIn = (piece: Exclude<Inline, { kind: 'text' | 'break' }>): string => (piece.kind === 'mention' ? `@${piece.name}` : partText(piece))

// ── words alone ───────────────────────────────────────────────────────────

const lineWords = (inside: readonly Inline[]): string => joined(inside).map((piece) => {
  if (piece.kind === 'break') return '\n'
  if (piece.kind !== 'text') return nameIn(piece)
  // without its strokes, "~~yes~~ no" would say both
  if (piece.struck) return piece.text.replace(/\S(?:[^\n]*\S)?/g, '~~$&~~')
  // whoever reads only the words has no other place to see where it leads
  return piece.link === undefined || piece.link.replace(/^mailto:|\/$/g, '') === piece.text.replace(/\/$/, '') ? piece.text : `${piece.text} (${piece.link.replace(/^mailto:/, '')})`
}).join('')

const linesOf = (blocks: readonly Block[], isItem = false): string[] => blocks.flatMap((block, at) => [...(at > 0 && !(isItem && block.kind === 'list') ? [''] : []), ...blockLines(block)])
function blockLines(block: Block): string[] {
  switch (block.kind) {
    case 'paragraph':
    case 'heading': return lineWords(block.inside).split('\n')
    case 'code': return block.text.split('\n')
    case 'quote': return linesOf(block.blocks).map((line) => `> ${line}`.trimEnd())
    case 'list': return block.items.flatMap(({ blocks, done }, at) => {
      const sign = `${block.isNumbered ? `${block.from + at}.` : '•'}${done === null ? '' : done ? ' ☑' : ' ☐'} `
      const [first = '', ...rest] = linesOf(blocks, true)
      return [`${sign}${first}`, ...rest.map((line) => (line === '' ? '' : `${' '.repeat(sign.length)}${line}`))]
    })
    case 'table': return [...(block.head ? [block.head] : []), ...block.rows].map((row) => row.map((cell) => lineWords(cell).replace(/\s*\n\s*/g, ' · ')).join(' | '))
    case 'line': return ['———']
    case 'part': return [partText(block)]
  }
}
