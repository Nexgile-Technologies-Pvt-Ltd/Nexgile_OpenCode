/**
 * What somebody writes freely, a model above all, comes as Markdown. Here it becomes headings, paragraphs, lists and tables, which each kind of file
 * writes in its own way. Nothing of it is followed: the address of a link stands behind its words, and of a picture only its description is left. Simple
 * HTML becomes what it means, and the rest of it is a text like every other one.
 */
import type { Token, Tokens } from 'marked'
import { markdownTokens } from '../text-tree/careful-lexer.ts'
import { Footnotes } from './footnotes.ts'
import { asMeant } from './as-meant.ts'
import { freeTokens, type OwnToken } from './free-text.ts'
import { attributeOfTag, markdownOfHtml, pairsOfTags, saysTag, withoutEntities } from './html-words.ts'
import { littleSigns } from './little-signs.ts'
import { clean } from './xml-map.ts'

export interface Letters {
  bold?: true
  italic?: true
  struck?: true
  underlined?: true
  code?: true
  /** Little signs above or below the line. */
  up?: true
  down?: true
}
/** `\n` in the text is a new line. `href`: it belongs to a link. `picture`: its text stands for a picture with this address. Both only when somebody asks for them. */
export type Words = Letters & { text: string; href?: string; picture?: string }

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; words: Words[] }
  /** `quoted`: how deep in quotes it stands. `depth`: it belongs to an entry of a list, so many lists deep. */
  | { kind: 'paragraph'; words: Words[]; quoted: number; depth: number }
  /** `list`: which list of the text, so that each one counts for itself. `number`: null for a list with points. `from`: where the count begins. */
  | { kind: 'entry'; words: Words[]; depth: number; list: number; isNumbered: boolean; from: number }
  | { kind: 'code'; text: string; depth: number }
  | { kind: 'table'; depth: number; sides: Array<'left' | 'center' | 'right'>; head: Words[][]; rows: Words[][][] }
  | { kind: 'line' }

/** In code they stay as they were written, but for those that a model writes instead of the sign itself. */
const meantInCode = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, withoutEntities)

export interface ReadHow {
  /** A link stays a link, and a picture a picture. Only for a text of the package: nobody follows what a model has written. */
  rich?: boolean
  /** Somebody has written it without looking at the rules of Markdown: a model, or a person in a field. */
  isFree?: boolean
}

export function blocksOf(markdown: string, { rich = false, isFree = false }: ReadHow = {}): Block[] {
  const typed = clean(markdown).replace(/\r\n?/g, '\n')
  const notes = new Footnotes(isFree ? asMeant(typed) : typed)
  const read = isFree ? freeTokens : markdownTokens
  const wordsOf = (tokens: readonly Token[]): Words[] => trimmed(wordsIn(tokens, {}, rich, notes), '[ \\t\\n]')
  const blocks: Block[] = []
  let lists = 0
  let isInHtml = false

  const walk = (tokens: readonly Token[], quoted: number, depth: number): void => {
    for (const token of tokens) {
      switch (token.type) {
        case 'space':
        case 'def':
          break
        case 'heading': {
          const words = wordsOf(token.tokens!)
          // one without words is only room, and on slides a slide with nothing on it
          if (plainWords(words).trim() !== '') blocks.push({ kind: 'heading', level: (token as Tokens.Heading).depth as 1, words })
          break
        }
        case 'code':
          blocks.push({ kind: 'code', text: (token as Tokens.Code).text, depth })
          break
        case 'blockquote': {
          const from = blocks.length
          walk((token as Tokens.Blockquote).tokens, quoted + 1, depth)
          withSign(blocks, from)
          break
        }
        case 'hr':
          blocks.push({ kind: 'line' })
          break
        case 'table': {
          const { header, rows, align } = token as Tokens.Table
          if ([header, ...rows].every((cells) => cells.every(({ text }) => text.trim() === ''))) break
          blocks.push({ kind: 'table', depth, sides: align.map((side) => side ?? 'left'), head: header.map(({ tokens: some }) => wordsOf(some)), rows: rows.map((cells) => cells.map(({ tokens: some }) => wordsOf(some))) })
          break
        }
        case 'list': {
          const { items, ordered, start } = token as Tokens.List
          const list = ++lists
          for (const item of items) entry(item, { depth, list, isNumbered: ordered, from: ordered ? Number(start) : 1, quoted })
          break
        }
        case 'html':
          html((token as Tokens.HTML).text, quoted, depth)
          break
        default:
          paragraph(wordsOf('tokens' in token && token.tokens ? token.tokens : [token]), quoted, depth)
      }
    }
  }
  const paragraph = (words: Words[], quoted: number, depth: number): void => {
    // where only a comment or `&nbsp;` stood, nothing is left
    if (words.some(({ text, picture }) => text.trim() !== '' || picture !== undefined)) blocks.push({ kind: 'paragraph', words, quoted, depth })
  }
  const html = (text: string, quoted: number, depth: number): void => {
    const [, code] = /^\s*<pre\b[^<>]*>([\s\S]*?)<\/pre>\s*$/i.exec(text) ?? []
    if (code !== undefined) return void blocks.push({ kind: 'code', text: withoutEntities(code.replace(/<\/?[a-z][^<>]*>/gi, '')).replace(/^\n|\s+$/g, ''), depth })
    const meant = isInHtml ? null : markdownOfHtml(text)
    if (meant === null) return paragraph(wordsOf([{ type: 'html', raw: text.trimEnd(), text }]), quoted, depth)
    isInHtml = true
    walk(read(meant), quoted, depth)
    isInHtml = false
  }

  const entry = ({ tokens, task, checked }: Tokens.ListItem, { depth, list, isNumbered, from, quoted }: { depth: number; list: number; isNumbered: boolean; from: number; quoted: number }): void => {
    const [first, ...others] = tokens.filter(({ type, raw }) => type !== 'space' && type !== 'checkbox' && !(task && /^\[[ xX]\]\s*$/.test(raw)))
    const isText = first !== undefined && (first.type === 'text' || first.type === 'paragraph')
    const words = isText ? wordsOf((('tokens' in first && first.tokens) || [first]).filter(({ type }) => type !== 'checkbox')) : []
    blocks.push({ kind: 'entry', words: task ? [{ text: checked ? '☑ ' : '☐ ' }, ...words] : words, depth, list, isNumbered, from })
    const until = blocks.length
    walk(isText ? others : first ? [first, ...others] : [], quoted, depth + 1)
    // a point without anything behind it is what is left of an answer that was cut
    if (words.length === 0 && !task && blocks.length === until) blocks.pop()
  }

  walk(read(notes.text), 0, 0)
  const said = notes.all
  if (said.length > 0) blocks.push({ kind: 'line' })
  for (const { number, text } of said) {
    const from = blocks.length
    walk(read(text), 0, 0)
    const words = blocks.splice(from).flatMap((block, at): Words[] => [...(at > 0 ? [{ text: ' ' }] : []), ...('words' in block ? block.words : [{ text: plainLines([block]) }])])
    blocks.push({ kind: 'paragraph', words: [{ text: String(number), up: true }, { text: ' ' }, ...words], quoted: 0, depth: 0 })
  }
  return blocks
}

/** `> [!WARNING]` begins a quote that somebody shall not overlook. The sign says it in every language. */
const SIGNS: Readonly<Record<string, string>> = { tip: '💡', important: '❗', warning: '⚠', caution: '⛔', danger: '⛔', error: '⛔' }
function withSign(blocks: Block[], from: number): void {
  const first = blocks[from]
  const [word] = first?.kind === 'paragraph' ? first.words : []
  const [begin, name] = /^\[!([a-z]{2,12})\][+-]?\s*/i.exec(word?.text ?? '') ?? []
  if (begin === undefined || first?.kind !== 'paragraph') return
  const words = [{ ...word!, text: word!.text.slice(begin.length) }, ...first.words.slice(1)]
  while (words[0] && words[0].text.trimStart() === '') words.shift()
  const sign = { text: `${SIGNS[name!.toLowerCase()] ?? 'ℹ'} ` }
  const next = blocks[from + 1]
  if (words.length > 0) blocks[from] = { ...first, words: [sign, ...words] }
  else if (next?.kind === 'paragraph') blocks.splice(from, 2, { ...next, words: [sign, ...next.words] })
}

type Around = Letters & Pick<Words, 'href'>

function wordsIn(tokens: readonly Token[], letters: Around, rich: boolean, notes: Footnotes): Words[] {
  const wordsOf = (some: readonly Token[], more: Around): Words[] => wordsIn(some, more, rich, notes)
  const tags = tokens.map((token) => (token.type === 'html' ? saysTag(token.raw) : null))
  const pairs = pairsOfTags(tags)
  /** The letters of the tags that are open, from the outside to the inside. `link`: the address of `<a>`, and where its words begin. */
  const open: Array<{ now: Around; link?: { address: string; from: number } }> = [{ now: letters }]
  const words: Words[] = []
  for (const [at, token] of tokens.entries()) {
    const { now } = open.at(-1)!
    const tag = tags[at]
    if (tag?.is === 'nothing') continue
    if (tag?.is === 'break') words.push({ ...now, text: '\n' })
    else if (tag?.is === 'picture') words.push(...picture(attributeOfTag(token.raw, 'alt') ?? '', attributeOfTag(token.raw, 'src') ?? '', now))
    else if (tag?.is === 'begin' && pairs.has(at)) {
      const address = tag.name === 'a' ? withoutEntities(attributeOfTag(token.raw, 'href') ?? '') : ''
      open.push({ now: { ...now, ...tag.letters, ...(rich && address !== '' && { href: address }) }, ...(address !== '' && { link: { address, from: words.length } }) })
    } else if (tag?.is === 'end' && pairs.has(at)) {
      const { link } = open.pop()!
      if (link && !rich) words.push(...behind(link.address, plainWords(words.slice(link.from)), open.at(-1)!.now))
    } else words.push(...wordsOfToken(token, now))
  }
  return words.filter(({ text, picture: address }) => text !== '' || address !== undefined)

  function picture(text: string, address: string, now: Around): Words[] {
    if (rich) return [{ ...now, text: withoutEntities(text), picture: withoutEntities(address) }]
    return [{ ...now, text: text.trim() === '' ? '[Picture]' : `[Picture: ${withoutEntities(text)}]` }]
  }
  /** What stands behind the words of a link. */
  function behind(href: string, text: string, now: Around): Words[] {
    const address = href.replace(/^mailto:/, '')
    return address === '' || sameAddress(text, address) ? [] : [{ ...now, text: ` (${address})` }]
  }
  function wordsOfToken(token: Token, now: Around): Words[] {
    const inside = 'tokens' in token && token.tokens ? token.tokens : null
    switch (token.type) {
      case 'strong': return wordsOf(inside!, { ...now, bold: true })
      case 'em': return wordsOf(inside!, { ...now, italic: true })
      case 'del': return wordsOf(inside!, { ...now, struck: true })
      case 'codespan': return [{ ...now, code: true, text: meantInCode((token as Tokens.Codespan).text) }]
      case 'br': return [{ ...now, text: '\n' }]
      case 'words': return (token as unknown as OwnToken).words.map((one) => ({ ...now, ...one }))
      case 'link': {
        const href = withoutEntities((token as Tokens.Link).href)
        return rich ? wordsOf(inside!, { ...now, href }) : [...wordsOf(inside!, now), ...behind(href, withoutEntities((token as Tokens.Link).text), now)]
      }
      case 'image': return picture((token as Tokens.Image).text, (token as Tokens.Image).href, now)
      case 'html': return [{ ...now, text: token.raw }]
      // a line that a program broke is one sentence
      case 'text': return inside ? wordsOf(inside, now) : withNotes(withoutEntities((token as Tokens.Text).text).replace(/\s*\n\s*/g, ' '), now, notes)
      default: return [{ ...now, text: withoutEntities('text' in token && typeof token.text === 'string' ? token.text : token.raw) }]
    }
  }
}

/** A text that says where its link leads needs no address behind it. */
const sameAddress = (text: string, address: string): boolean => bare(text) === bare(address)
const bare = (address: string): string => address.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase()

/** `[^1]` is the number of a footnote, where the text has one with this name. */
function withNotes(text: string, letters: Around, notes: Footnotes): Words[] {
  const words: Words[] = []
  let at = 0
  for (const { 0: raw, 1: name, index } of text.matchAll(/\[\^([^\]\s]{1,60})\]/g)) {
    const number = notes.numberOf(name!)
    if (number === null) continue
    words.push({ ...letters, text: text.slice(at, index) }, { ...letters, text: String(number), up: true })
    at = index + raw.length
  }
  return [...words, { ...letters, text: text.slice(at) }]
}

/** The words alone. */
export function plainWords(words: readonly Words[]): string {
  if (!words.some(({ up, down }) => up || down)) return words.map(({ text }) => text).join('')
  let [all, little] = ['', '']
  for (const [at, { text, up, down }] of words.entries()) {
    const [where, next] = [up ? 'up' : 'down', words[at + 1]] as const
    if (!up && !down) all += text
    // what stands above the line in several pieces is one thing
    else if (((little += text), next?.up === up && next?.down === down)) continue
    else [all, little] = [all + littleSigns(little, where), '']
  }
  return all
}
/** Without the room at both ends. Nobody sees a new line behind the last word, and where the next word has other letters, it would be lost. */
export function trimmed(words: readonly Words[], room = '\\s'): Words[] {
  const all = [...words]
  const cut = (at: () => number, ends: RegExp) => {
    for (let one = all[at()]; one && one.picture === undefined; one = all[at()]) {
      const text = one.text.replace(ends, '')
      if (text !== '') {
        all[at()] = { ...one, text }
        return
      }
      all.splice(at(), 1)
    }
  }
  cut(() => 0, new RegExp(`^${room}+`))
  cut(() => all.length - 1, new RegExp(`(?<!${room})${room}+$`))
  return all
}
/** So wide a table stands in a file that holds only text, with its columns under each other. A wider one would be torn apart by the edge of the window. */
const WIDEST = 110
function inColumns({ sides, head, rows }: Extract<Block, { kind: 'table' }>): string[] | null {
  const all = [head, ...rows].map((cells) => cells.map(inOneLine))
  const widths = sides.map((_, column) => Math.max(1, ...all.map((cells) => [...(cells[column] ?? '')].length)))
  if (widths.reduce((sum, one) => sum + one + 2, -2) > WIDEST) return null
  const line = (cells: readonly string[]) => widths.map((width, column) => {
    const [text, room] = [cells[column] ?? '', ' '.repeat(width - [...(cells[column] ?? '')].length)]
    return sides[column] === 'right' ? room + text : text + room
  }).join('  ').trimEnd()
  return [line(all[0]!), widths.map((width) => '-'.repeat(width)).join('  '), ...all.slice(1).map(line)]
}
const inOneLine = (words: readonly Words[]): string => plainWords(words).replace(/\s*\n\s*/g, ' / ')

/** As lines without any letters, for a cell and for a file that holds only text. `isEven`: each of its letters is equally wide. */
export function plainLines(blocks: readonly Block[], { isEven = false }: { isEven?: boolean } = {}): string {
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
    } else if (block.kind === 'table') lines.push(...((isEven && inColumns(block)) || [block.head, ...block.rows].map((cells) => cells.map(inOneLine).join('\t'))))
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
