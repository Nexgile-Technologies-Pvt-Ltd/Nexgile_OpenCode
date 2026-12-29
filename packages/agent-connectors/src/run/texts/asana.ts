/**
 * The HTML of Asana: well-formed, in one `<body>`, with few tags, and with line breaks that are line breaks.
 * https://developers.asana.com/docs/rich-text
 */
import { inlineOf, joined, type Look } from '@nexgile/agent-spec/text-tree'
import { asHtmlText, HtmlReader, type Tag, tagsIn, wordsIn } from './html.ts'
import { type Block, inBold, type Inline, inRuns, type Parts, rawOf, There } from './there.ts'

// ── From Asana ────────────────────────────────────────────────────────────────

export function readAsana(text: string | null | undefined): { blocks: Block[]; there: There<string> } {
  const there = new There<string>()
  const reader = new HtmlReader(there, { hasLines: true, own })
  return { blocks: reader.blocks(tagsIn(text ?? '')).map(withHead), there }
}

/** Asana has no head of a table. One whose first row is as `inBold` writes it was meant so, by us too. */
function withHead(block: Block): Block {
  if (block.kind !== 'table' || block.head || block.rows.length < 2) return block
  const [first, ...rows] = block.rows as [Inline[][], ...Inline[][][]]
  const isBold = first.every((cell) => cell.every((piece) => piece.kind !== 'text' || (piece.strong === true) !== (piece.code === true))) && first.some((cell) => cell.some((piece) => piece.kind === 'text' && piece.strong))
  return isBold ? { ...block, head: first.map((cell) => cell.map((piece) => (piece.kind === 'text' ? { ...piece, strong: undefined } : piece))), rows } : block
}

function own({ name, attrs, inside, raw }: Tag, _look: Look, { there }: HtmlReader<string>): Array<Block | Inline> | null {
  const id = attrs['data-asana-gid']
  if (name === 'a' && attrs['data-asana-type'] === 'user' && id) return [{ kind: 'mention', id, name: wordsIn(inside).replace(/^@/, '') || id }]
  // the address of the picture ends after minutes, and its number is all that Asana wants back
  if (name === 'img') return [there.part(attrs.alt ? `file "${attrs.alt}"` : 'file', id ? `<img data-asana-gid="${asHtmlText(id)}"/>` : raw, true)]
  // so older programs are told of a block of code
  if (name === 'code' && wordsIn(inside).trim().includes('\n')) return [{ kind: 'code', text: wordsIn(inside), language: null }]
  if (name === 'object') return [there.part(attrs.type?.split('.').at(-1)?.replaceAll('_', ' ').toLowerCase() || 'part', raw, false)]
  return null
}

// ── To Asana ────────────────────────────────────────────────────────────────

/**
 * `isTask`: the text of a task may have headings, lines, tables and pictures. Everywhere else they are written with what there is.
 * `parts`: those of the text that this one takes the place of.
 */
export const writeAsana = (blocks: readonly Block[], { isTask, parts }: { isTask: boolean; parts?: Parts<string> }): string => `<body>${new Writer(isTask, parts).blocks(blocks, 'page')}</body>`

type Place = 'page' | 'list' | 'quote'
const LOOKS = [['strong', 'strong'], ['em', 'em'], ['underlined', 'u'], ['struck', 's'], ['code', 'code']] as const

class Writer {
  private readonly isTask: boolean
  private readonly parts: Parts<string> | undefined
  constructor(isTask: boolean, parts: Parts<string> | undefined) {
    this.isTask = isTask
    this.parts = parts
  }

  blocks(blocks: readonly Block[], place: Place): string {
    let text = ''
    let wasLine = false
    for (const block of blocks) {
      const words = this.block(block, place)
      if (words === '') continue
      const isLine = !/^<(?:h[12]|hr|ul|ol|table|blockquote|pre|object)\b/.test(words)
      // two paragraphs have an empty line between them, and a block stands by itself
      text += `${text !== '' && isLine && wasLine ? '\n\n' : ''}${words}`
      wasLine = isLine
    }
    return text
  }

  private block(block: Block, place: Place): string {
    switch (block.kind) {
      case 'paragraph': return this.line(block.inside)
      case 'heading': {
        if (this.isTask && place === 'page' && block.level <= 2) return `<h${block.level}>${this.line(block.inside)}</h${block.level}>`
        return this.line(inBold(block.inside))
      }
      case 'code': {
        const text = asHtmlText(block.text)
        return place === 'page' ? `<pre${block.language === null ? '' : ` data-language="${asHtmlText(block.language)}"`}>${text}</pre>` : `<code>${text}</code>`
      }
      case 'quote': return place === 'page' ? `<blockquote>${this.blocks(block.blocks, 'quote')}</blockquote>` : this.blocks(block.blocks, place)
      case 'list': {
        if (place === 'quote') return this.line(inlineOf([block]))
        return inRuns(block.items).map(({ items }) => {
          const name = block.isNumbered ? 'ol' : 'ul'
          return `<${name}>${items.map(({ blocks, done }) => `<li>${done === null ? '' : done ? '☑ ' : '☐ '}${this.blocks(blocks, 'list')}</li>`).join('')}</${name}>`
        }).join('')
      }
      case 'table': {
        if (!this.isTask || place !== 'page') return this.line(inlineOf([block]))
        const rows = [...(block.head ? [block.head.map(inBold)] : []), ...block.rows]
        const width = Math.max(1, ...rows.map((row) => row.length))
        return `<table>${rows.map((row) => `<tr>${Array.from({ length: width }, (_, at) => `<td>${this.line(row[at] ?? [])}</td>`).join('')}</tr>`).join('')}</table>`
      }
      case 'line': return this.isTask && place === 'page' ? '<hr/>' : ''
      case 'part': {
        const { raw, isLine, what } = rawOf(this.parts, block)
        return this.isTask && (isLine || place === 'page') ? raw : asHtmlText(what)
      }
    }
  }

  private line(inside: readonly Inline[]): string {
    // what is higher or lower than the rest has no tag
    return joined(inside.map((piece): Inline => (piece.kind === 'text' ? { ...piece, sub: undefined, sup: undefined } : piece))).map((piece) => {
      switch (piece.kind) {
        case 'break': return '\n'
        // Asana writes the name itself
        case 'mention': return `<a data-asana-gid="${asHtmlText(piece.id)}"/>`
        case 'part': {
          const { raw, isLine, what } = rawOf(this.parts, piece)
          return this.isTask && isLine ? raw : asHtmlText(what)
        }
        case 'text': {
          const names = LOOKS.filter(([look]) => piece[look]).map(([, name]) => name)
          const text = `${names.map((name) => `<${name}>`).join('')}${asHtmlText(piece.text)}${names.toReversed().map((name) => `</${name}>`).join('')}`
          return piece.link === undefined ? text : `<a href="${asHtmlText(piece.link)}">${text}</a>`
        }
      }
    }).join('')
  }
}
