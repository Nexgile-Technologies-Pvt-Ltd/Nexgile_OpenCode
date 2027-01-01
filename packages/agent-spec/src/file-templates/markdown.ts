/**
 * What somebody writes freely, a model above all, comes as Markdown. Here it becomes headings, paragraphs, lists and tables, which each kind of file
 * writes in its own way. Nothing of it is followed: the address of a link stands behind its words, and of a picture only its description is left. HTML
 * is a text like every other one.
 */
import type { Token, Tokens } from 'marked'
import { markdownTokens } from '../text-tree/careful-lexer.ts'
import { clean } from './xml-map.ts'

export interface Letters {
  bold?: true
  italic?: true
  struck?: true
  code?: true
}
/** `\n` in the text is a new line. `href`: it belongs to a link. `picture`: its text stands for a picture with this address. Both only when somebody asks for them. */
export type Words = Letters & { text: string; href?: string; picture?: string }

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; words: Words[] }
  /** `quoted`: how deep in quotes it stands. `depth`: it belongs to an entry of a list, so many lists deep. */
  | { kind: 'paragraph'; words: Words[]; quoted: number; depth: number }
  /** `list`: which list of the text, so that each one counts for itself. `number`: null for a list with points. `from`: where the count begins. */
  | { kind: 'entry'; words: Words[]; depth: number; list: number; isNumbered: boolean; from: number }
  | { kind: 'code'; text: string }
  | { kind: 'table'; sides: Array<'left' | 'center' | 'right'>; head: Words[][]; rows: Words[][][] }
  | { kind: 'line' }

/** Marked reads HTML entities as text too, and gives some of them back as they were written. */
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" }
const meant = (text: string): string => text.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => NAMED[name]!)

/** `rich`: a link stays a link, and a picture a picture. Only for a text of the package: nobody follows what a model has written. */
export function blocksOf(markdown: string, { rich = false }: { rich?: boolean } = {}): Block[] {
  const wordsOf = (tokens: readonly Token[]): Words[] => wordsIn(tokens, {}, rich)
  const blocks: Block[] = []
  let lists = 0

  const walk = (tokens: readonly Token[], quoted: number, depth: number): void => {
    for (const token of tokens) {
      switch (token.type) {
        case 'space':
        case 'def':
          break
        case 'heading':
          blocks.push({ kind: 'heading', level: (token as Tokens.Heading).depth as 1, words: wordsOf(token.tokens!) })
          break
        case 'code':
          blocks.push({ kind: 'code', text: (token as Tokens.Code).text })
          break
        case 'blockquote':
          walk((token as Tokens.Blockquote).tokens, quoted + 1, depth)
          break
        case 'hr':
          blocks.push({ kind: 'line' })
          break
        case 'table': {
          const { header, rows, align } = token as Tokens.Table
          blocks.push({ kind: 'table', sides: align.map((side) => side ?? 'left'), head: header.map(({ tokens: some }) => wordsOf(some)), rows: rows.map((cells) => cells.map(({ tokens: some }) => wordsOf(some))) })
          break
        }
        case 'list': {
          const { items, ordered, start } = token as Tokens.List
          const list = ++lists
          for (const item of items) entry(item, { depth, list, isNumbered: ordered, from: ordered ? Number(start) : 1, quoted })
          break
        }
        default:
          if (token.type === 'html') blocks.push({ kind: 'paragraph', words: [{ text: (token as Tokens.HTML).text.trimEnd() }], quoted, depth })
          else blocks.push({ kind: 'paragraph', words: wordsOf('tokens' in token && token.tokens ? token.tokens : [token]), quoted, depth })
      }
    }
  }

  const entry = ({ tokens, task, checked }: Tokens.ListItem, { depth, list, isNumbered, from, quoted }: { depth: number; list: number; isNumbered: boolean; from: number; quoted: number }): void => {
    const [first, ...others] = tokens.filter(({ type }) => type !== 'space' && type !== 'checkbox')
    const isText = first !== undefined && (first.type === 'text' || first.type === 'paragraph')
    const words = isText ? wordsOf(('tokens' in first && first.tokens) || [first]) : []
    blocks.push({ kind: 'entry', words: task ? [{ text: checked ? '☑ ' : '☐ ' }, ...words] : words, depth, list, isNumbered, from })
    walk(isText ? others : first ? [first, ...others] : [], quoted, depth + 1)
  }

  walk(markdownTokens(clean(markdown).replace(/\r\n?/g, '\n')), 0, 0)
  return blocks
}

function wordsIn(tokens: readonly Token[], letters: Letters & Pick<Words, 'href'>, rich: boolean): Words[] {
  const wordsOf = (some: readonly Token[], more: typeof letters): Words[] => wordsIn(some, more, rich)
  return tokens.flatMap((token): Words[] => {
    const inside = 'tokens' in token && token.tokens ? token.tokens : null
    switch (token.type) {
      case 'strong': return wordsOf(inside!, { ...letters, bold: true })
      case 'em': return wordsOf(inside!, { ...letters, italic: true })
      case 'del': return wordsOf(inside!, { ...letters, struck: true })
      case 'codespan': return [{ ...letters, code: true, text: meant((token as Tokens.Codespan).text) }]
      case 'br': return [{ ...letters, text: '\n' }]
      case 'link': {
        const { href, text } = token as Tokens.Link
        if (rich) return wordsOf(inside!, { ...letters, href: meant(href) })
        const words = wordsOf(inside!, letters)
        const address = meant(href).replace(/^mailto:/, '')
        return address === '' || meant(text).trim() === address ? words : [...words, { ...letters, text: ` (${address})` }]
      }
      case 'image': {
        const { text, href } = token as Tokens.Image
        if (rich) return [{ ...letters, text: meant(text), picture: meant(href) }]
        return [{ ...letters, text: text.trim() === '' ? '[Picture]' : `[Picture: ${meant(text)}]` }]
      }
      // a line that a program broke is one sentence
      case 'text': return inside ? wordsOf(inside, letters) : [{ ...letters, text: meant((token as Tokens.Text).text).replace(/\s*\n\s*/g, ' ') }]
      default: return [{ ...letters, text: meant('text' in token && typeof token.text === 'string' ? token.text : token.raw) }]
    }
  }).filter(({ text, picture }) => text !== '' || picture !== undefined)
}

/** The words alone. */
export const plainWords = (words: readonly Words[]): string => words.map(({ text }) => text).join('')
/** As lines without any letters, for a cell and for a file that holds only text. */
export function plainLines(blocks: readonly Block[]): string {
  const counts = new Map<number, number>()
  const lines: string[] = []
  let before: Block['kind'] | null = null
  for (const block of blocks) {
    // the entries of a list stand together, and all else has room around it
    if (before !== null && !(before === 'entry' && block.kind === 'entry')) lines.push('')
    before = block.kind
    if (block.kind === 'entry') {
      const count = counts.get(block.list) ?? block.from
      counts.set(block.list, count + 1)
      lines.push(`${'  '.repeat(block.depth)}${block.isNumbered ? `${count}.` : '•'} ${plainWords(block.words)}`)
    } else if (block.kind === 'table') for (const cells of [block.head, ...block.rows]) lines.push(cells.map(plainWords).join('\t'))
    else if (block.kind === 'line') lines.push('---')
    else lines.push(block.kind === 'code' ? block.text : plainWords(block.words))
  }
  return lines.join('\n')
}
/** Whether a text begins in a script that runs from right to left: Hebrew, Arabic, Syriac, Thaana, N'Ko. */
export const runsLeft = (text: string): boolean => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(text)

/**
 * A text in which nothing is Markdown, for a value that somebody puts between words that are. Only what could mean something gets a mark before it: a
 * person reads such a file too.
 */
export const asPlainMarkdown = (text: string): string =>
  text
    .replace(/(?<!\s)\s*\n\s*/g, ' ')
    .replace(/[\\`*_[\]<~|]|&(?=[#a-z])|:(?=\/\/)|!(?=\[|$)/gi, '\\$&')
    // an address without "https://" is a link too
    .replace(/(?<=www)\./gi, '\\.')
    // what begins a line begins a heading, a list, a quote, or a line under a heading or in a table
    .replace(/^(\s*)(#(?=#*(?:\s|$))|[-+](?=[-+:\s]|$)|:(?=[-:\s]*$)|=(?==*\s*$)|>)/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(?=\s|$)/, '$1\\$2')
    // and at its end, these belong to the heading that they close
    .replace(/(?<=\s)#+(?=\s*$)/, '\\$&')
