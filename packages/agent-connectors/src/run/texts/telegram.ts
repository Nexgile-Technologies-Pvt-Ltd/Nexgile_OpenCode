/**
 * A text with its form for Telegram: the words as they stand there, and beside them which of them look how. Nothing in the words is a sign for Telegram,
 * so no "*", "<" or "_" of a case can break a message. https://core.telegram.org/bots/api#messageentity
 */
import { type Block, type Inline, joined, type Look, partText, meantTree } from '@nexgile/agent-spec/text-tree'
import { LETTERS_ONLY } from './there.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Piece, piecesOf } from './cut.ts'

/** Counted in units of UTF-16, as JavaScript does. */
export interface Entity { type: string; offset: number; length: number; language?: string }
export interface Shown { text: string; entities: Entity[] }

/** "bold, italic, underline, strikethrough … can contain and can be part of any other entities, except pre and code", https://core.telegram.org/bots/api#formatting-options */
const LOOKS = [['strong', 'bold'], ['em', 'italic'], ['underlined', 'underline'], ['struck', 'strikethrough']] as const satisfies ReadonlyArray<readonly [keyof Look, string]>

class Writer {
  text = ''
  readonly entities: Entity[] = []
  /** A quote holds no other one, and no code. */
  private isQuoted = false

  marked(type: string, write: () => void, more: Partial<Entity> = {}): void {
    const offset = this.text.length
    write()
    // spaces at its end are no part of it: Telegram would leave them out itself, and count wrong for whoever reads it
    const length = this.text.slice(offset).trimEnd().length
    if (length > 0) this.entities.push({ type, offset, length, ...more })
  }

  inlines(inside: readonly Inline[], isBold = false): void {
    for (const piece of joined(isBold ? inside.map((one) => (one.kind === 'text' && !one.code ? { ...one, strong: true } : one)) : inside)) {
      if (piece.kind === 'text') this.words(piece)
      else this.text += piece.kind === 'break' ? '\n' : piece.kind === 'mention' ? `@${piece.name}` : partText(piece)
    }
  }

  private words({ text, link, code, ...look }: Look & { text: string }): void {
    // where a link leads always stands there: nobody has to trust the words in front of it
    const shown = link === undefined || sameAddress(text, link) ? text : `${text} (${link})`
    if (code) return this.isQuoted ? this.write(shown) : this.marked('code', () => this.write(shown))
    const looks = LOOKS.filter(([name]) => look[name])
    const next = (index: number): void => (index === looks.length ? this.write(shown) : this.marked(looks[index]![1], () => next(index + 1)))
    next(0)
  }
  private write(text: string): void {
    this.text += text
  }

  blocks(blocks: readonly Block[], between = '\n\n'): void {
    blocks.forEach((block, index) => {
      if (index > 0) this.text += between
      this.block(block)
    })
  }

  private block(block: Block): void {
    switch (block.kind) {
      case 'paragraph': return this.inlines(block.inside)
      case 'heading': return this.inlines(block.inside, true)
      case 'code': return this.pre(block.text, block.language)
      case 'quote': return this.quote(block.blocks)
      case 'list': return this.list(block)
      case 'table': return this.pre(tableText([...(block.head ? [block.head] : []), ...block.rows].map((row) => row.map(plain)), block.head !== null), null)
      case 'line': return this.write('———')
      case 'part': return this.write(partText(block))
    }
  }
  private pre(text: string, language: string | null): void {
    if (this.isQuoted) return this.write(text)
    this.marked('pre', () => this.write(text), language !== null && /^[\w+#-]{1,30}$/.test(language) ? { language } : {})
  }
  private quote(blocks: readonly Block[]): void {
    if (this.isQuoted) return this.blocks(blocks)
    this.isQuoted = true
    this.marked('blockquote', () => this.blocks(blocks))
    this.isQuoted = false
  }
  private depth = 0
  private list({ items, isNumbered, from }: Extract<Block, { kind: 'list' }>): void {
    items.forEach(({ blocks, done }, index) => {
      if (index > 0) this.text += '\n'
      this.write(`${'   '.repeat(this.depth)}${done === null ? (isNumbered ? `${from + index}.` : '•') : done ? '☑' : '☐'} `)
      this.depth++
      this.blocks(blocks, '\n')
      this.depth--
    })
  }
}

const sameAddress = (text: string, link: string): boolean => [link, link.replace(/^mailto:/, ''), link.replace(/^https?:\/\//, ''), link.replace(/^https?:\/\//, '').replace(/\/$/, '')].includes(text)

function plain(inside: readonly Inline[]): string {
  const cell = new Writer()
  cell.inlines(inside)
  return cell.text.replace(/\s+/g, ' ')
}
/** With letters of one width, and columns below each other. */
function tableText(rows: readonly string[][], hasHead: boolean): string {
  const widths = rows.reduce<number[]>((all, row) => row.map((cell, index) => Math.max(all[index] ?? 0, [...cell].length)), [])
  const lines = rows.map((row) => row.map((cell, index) => cell + ' '.repeat(Math.max(0, widths[index]! - [...cell].length))).join('  ').trimEnd())
  return [...lines.slice(0, hasHead ? 1 : 0), ...(hasHead ? [widths.map((width) => '-'.repeat(Math.max(1, width))).join('  ')] : []), ...lines.slice(hasHead ? 1 : 0)].join('\n')
}

/** Markdown as Telegram shows it. */
export function telegramOf(markdown: string): Shown {
  const all = new Writer()
  all.blocks(meantTree(markdown, LETTERS_ONLY))
  const from = all.text.length - all.text.trimStart().length
  return partOf({ text: all.text, entities: all.entities }, { from, to: Math.max(from, all.text.trimEnd().length) })
}

function partOf({ text, entities }: Shown, { from, to }: Piece): Shown {
  const inside = entities.flatMap(({ offset, length, ...more }) => {
    const [begin, end] = [Math.max(offset, from), Math.min(offset + length, to)]
    return end > begin ? [{ ...more, offset: begin - from, length: end - begin }] : []
  })
  return { text: text.slice(from, to), entities: inside.toSorted((a, b) => a.offset - b.offset || b.length - a.length) }
}

/** What looks like something goes on looking so in the next message. */
export const inMessages = (shown: Shown, most: number): Shown[] => piecesOf(shown.text, most).map((piece) => partOf(shown, piece))

/** As the field of a request. Undefined: the text has no look, and the field stays away. */
export const entitiesIn = ({ entities }: Shown): JsonObject => (entities.length === 0 ? {} : { entities: entities as unknown as Json })
