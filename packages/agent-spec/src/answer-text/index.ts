/**
 * The text of an agent, taken apart: paragraphs, headings, lists, tables and code, with words in bold and the signs of the sources. It is text from outside, so
 * whatever it says it is, only words come out of it: a link stands there with the whole address to which it leads and is none, a picture is its description, and of
 * HTML only the words are left. The page for employees and the chat of Studio draw from these parts and from nothing else.
 *
 * A model does not keep to the rules of Markdown, and people read what it has meant: a formula, a footnote, a list in a quote, a new line in a table.
 */
import { asMeant, cellsOf as partsOf, outsideOfCode } from '../file-templates/as-meant.ts'
import { Footnotes } from '../file-templates/footnotes.ts'
import { markdownOfHtml } from '../file-templates/html-words.ts'
import { littleSigns } from '../file-templates/little-signs.ts'
import { type About, type Inline, inlineOf } from './inline.ts'

export { type Inline, inlineOf, TAGS } from './inline.ts'
export { soFar } from './so-far.ts'

export interface Item {
  /** Of a list with numbers. */
  number: number | null
  /** It begins with a box, ☐ or ☑, and needs no point before it. */
  hasBox?: true
  blocks: Block[]
}
export type Block =
  | { kind: 'text'; inside: Inline[] }
  | { kind: 'quote'; blocks: Block[] }
  /** `level`: 1 is the largest, and 6 the smallest. */
  | { kind: 'heading'; level: number; inside: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'list'; items: Item[] }
  /** `atEnd`: the columns that stand at the right, as `---:` says, by their places. Left out when there is none. */
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][]; atEnd?: number[] }
  | { kind: 'line' }

/** So deep a list in a list is one. */
const DEEP = 6

const FENCE = /^ {0,3}(`{3,}|~{3,})[^`]*$/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/
const LINE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const ITEM = /^([ \t]*)(?:[-*+•]|(\d{1,9})[.)])[ \t]+(.*)$/
const QUOTE = /^ {0,3}>[ \t]?(.*)$/
const UNDER_HEAD = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/

const UNDERLINED = /^ {0,3}={3,}[ \t]*$/
const BOX = /^\[([ xX])\][ \t]+(?=\S)/
/** `[!NOTE]` at the beginning of a quote. */
const NOTICE = /^\[!([A-Za-z]{1,20})\][-+]?[ \t]*(.*)$/

const widthOf = (space: string): number => space.replaceAll('\t', '    ').length
const cellsOf = (line: string): string[] => partsOf(line).map((cell) => cell.replaceAll('\\|', '|'))

export function blocksOf(text: string): Block[] {
  const notes = new Footnotes(withoutTags(asMeant(text.replace(/\r\n?/g, '\n'))))
  const { rest, addresses } = addressesIn(notes.text)
  // without any words of a note, the number is all that is there
  const isNamed = notes.all.length > 0
  const about: About = {
    noteOf: (name) => (isNamed ? notes.numberOf(name) : /^\d{1,3}$/.test(name) ? Number(name) : null),
    addressOf: (name) => addresses.get(name.toLowerCase()),
  }
  const blocks = blocksIn(rest.split('\n'), 0, about)
  const said = notes.all
  if (said.length > 0) blocks.push({ kind: 'line' })
  for (const { number, text: words } of said) {
    const [first, ...others] = blocksIn(words.split('\n'), 0, about)
    const sign: Inline = { kind: 'text', text: `${littleSigns(String(number), 'up')} ` }
    blocks.push(...(first?.kind === 'text' ? [{ ...first, inside: [sign, ...first.inside] }] : [{ kind: 'text' as const, inside: [sign] }, ...(first ? [first] : [])]), ...others)
  }
  return blocks
}

const HTML = /^ {0,3}<(?:!--|\/?(?:address|article|aside|blockquote|center|details|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|legend|li|main|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?=[\s/>]))/i
/** A part that is written in HTML, up to the next empty line, as Markdown. */
function withoutTags(text: string): string {
  if (!/^ {0,3}<[a-z/!]/im.test(text)) return text
  const lines = text.split('\n')
  let behind = 0
  return outsideOfCode(lines, (line, at) => {
    if (at < behind) return null
    if (!HTML.test(line)) return line
    behind = at + 1
    while (behind < lines.length && lines[behind]!.trim() !== '' && !FENCE.test(lines[behind]!)) behind++
    const words = markdownOfHtml(lines.slice(at, behind).join('\n'))
    if (words !== null) return `\n${words}\n`
    behind = at
    return line
  }).join('\n')
}

const ADDRESS = /^ {0,3}\[([^\]^\n]{1,60})\]:[ \t]+<?((?:https?:\/\/|mailto:|www\.|\/|#)[^<>"]{0,1500}?)>?(?:[ \t]+"[^"]{0,200}")?[ \t]*$/i
/** `[1]: https://…` says where `[words][1]` leads. The line stays when nothing names it in this way, as in a list of what was read. */
function addressesIn(text: string): { rest: string; addresses: Map<string, string> } {
  const addresses = new Map<string, string>()
  if (!text.includes(']:')) return { rest: text, addresses }
  const named = new Set([...text.matchAll(/(\[[^[\]\n]{0,200})\]\[([^[\]\n]{0,60})\]/g)].map(([, words, name]) => (name || words!.slice(1)).toLowerCase()))
  const rest = outsideOfCode(text.split('\n'), (line) => {
    const [, name, address] = ADDRESS.exec(line) ?? []
    if (name === undefined || !named.has(name.toLowerCase())) return line
    addresses.set(name.toLowerCase(), address!)
    return null
  }).join('\n')
  return { rest, addresses }
}

function blocksIn(lines: readonly string[], depth: number, about: About): Block[] {
  const blocks: Block[] = []
  let words: string[] = []
  const say = (): void => {
    const text = words.join('\n').trimEnd().replace(/^\n+/, '')
    if (text !== '') blocks.push({ kind: 'text', inside: inlineOf(text, 0, about) })
    words = []
  }
  for (let at = 0; at < lines.length; ) {
    const line = lines[at]!
    const fence = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      say()
      // one that is still being written has no end yet
      let end = at + 1
      while (end < lines.length && !new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`).test(lines[end]!)) end++
      blocks.push({ kind: 'code', text: lines.slice(at + 1, end).join('\n') })
      at = end + 1
      continue
    }
    if (line.trim() === '') {
      say()
      at++
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      say()
      blocks.push({ kind: 'heading', level: heading[1]!.length, inside: inlineOf(heading[2]!, 0, about) })
      at++
      continue
    }
    if (LINE.test(line)) {
      say()
      blocks.push({ kind: 'line' })
      at++
      continue
    }
    if (line.includes('|') && UNDER_HEAD.test(lines[at + 1] ?? '') && cellsOf(lines[at + 1]!).length === cellsOf(line).length) {
      say()
      const head = cellsOf(line)
      let end = at + 2
      while (end < lines.length && lines[end]!.includes('|') && lines[end]!.trim() !== '') end++
      const rows = lines.slice(at + 2, end).map((one) => {
        const cells = cellsOf(one)
        // what is too much stands in the last one: nothing of the text is lost
        return head.map((_, index) => inlineOf(index === head.length - 1 ? cells.slice(index).join(' | ') : (cells[index] ?? ''), 0, about))
      })
      const atEnd = cellsOf(lines[at + 1]!).flatMap((cell, index) => (/^-+:$/.test(cell.trim()) ? [index] : []))
      blocks.push({ kind: 'table', head: head.map((cell) => inlineOf(cell, 0, about)), rows, ...(atEnd.length > 0 && { atEnd }) })
      at = end
      continue
    }
    if (QUOTE.test(line) && depth < DEEP) {
      say()
      const said: string[] = []
      while (at < lines.length && QUOTE.test(lines[at]!)) said.push(QUOTE.exec(lines[at++]!)![1]!)
      const [, notice, title] = NOTICE.exec(said[0]!) ?? []
      if (notice !== undefined) said[0] = `**${title || `${notice[0]!.toUpperCase()}${notice.slice(1).toLowerCase()}`}**`
      blocks.push({ kind: 'quote', blocks: blocksIn(said, depth + 1, about) })
      continue
    }
    if (words.length === 1 && UNDERLINED.test(line)) {
      blocks.push({ kind: 'heading', level: 1, inside: inlineOf(words[0]!.trim(), 0, about) })
      words = []
      at++
      continue
    }
    const item = depth < DEEP ? ITEM.exec(line) : null
    if (item) {
      say()
      const [list, end] = listAt(lines, at, depth, about)
      blocks.push(list)
      at = end
      continue
    }
    words.push(line)
    at++
  }
  say()
  return blocks
}

/** The list that begins here, and the line behind it. What stands further in than the sign of an item belongs to it. */
function listAt(lines: readonly string[], from: number, depth: number, about: About): [Block, number] {
  const [, space, number] = ITEM.exec(lines[from]!)!
  const [own, isNumbered] = [widthOf(space!), number !== undefined]
  const items: Item[] = []
  let at = from
  while (at < lines.length) {
    const item = ITEM.exec(lines[at]!)
    if (!item || widthOf(item[1]!) !== own || (item[2] !== undefined) !== isNumbered || LINE.test(lines[at]!)) break
    const inside = [item[3]!]
    const behindSign = lines[at]!.length - item[3]!.length
    at++
    while (at < lines.length) {
      const line = lines[at]!
      const isEmpty = line.trim() === ''
      // after an empty line, only what stands further in goes on
      const next = isEmpty ? lines.slice(at + 1).find((one) => one.trim() !== '') : line
      if (next === undefined) break
      const isFurtherIn = widthOf(/^[ \t]*/.exec(next)![0]) > own
      if (isEmpty ? !isFurtherIn : !isFurtherIn && (ITEM.test(line) || HEADING.test(line) || FENCE.test(line) || QUOTE.test(line) || LINE.test(line))) break
      inside.push(line.slice(Math.min(/^[ \t]*/.exec(line)![0].length, behindSign)))
      at++
    }
    const box = BOX.exec(inside[0]!)?.[1]
    if (box !== undefined) inside[0] = inside[0]!.replace(BOX, box === ' ' ? '☐ ' : '☑ ')
    items.push({ number: isNumbered ? Number(item[2]) : null, ...(box !== undefined && { hasBox: true }), blocks: blocksIn(inside, depth + 1, about) })
    // an empty line between two items does not end the list
    let next = at
    while (next < lines.length && lines[next]!.trim() === '') next++
    const goesOn = ITEM.exec(lines[next] ?? '')
    if (goesOn && widthOf(goesOn[1]!) === own && (goesOn[2] !== undefined) === isNumbered && !LINE.test(lines[next]!)) at = next
  }
  return [{ kind: 'list', items }, at]
}

const NO_SIGN = (): string => ''
const wordsIn = (parts: readonly Inline[], source: (number: number) => string): string =>
  parts.map((part) => {
    if (part.kind === 'text' || part.kind === 'code') return part.text
    if (part.kind === 'source') return source(part.number)
    const words = wordsIn(part.inside, source)
    // 10^(max) is not 10max
    return part.kind === 'raised' ? littleSigns(words, 'up') : part.kind === 'lowered' ? littleSigns(words, 'down') : words
  }).join('')

/** `Product, Price`: the heads of a table, which say of which table it is to somebody who does not see it. */
export const headsOf = (table: Extract<Block, { kind: 'table' }>): string => table.head.map((cell) => wordsIn(cell, NO_SIGN).trim()).filter((words) => words !== '').join(', ')

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/
/**
 * The way of the letters of a list, a quote or a table: its first letter says on which side its points and its first column stand, also when a part of it holds
 * only numbers. Undefined: no letter is in it.
 */
export function wayOf(block: Block): 'ltr' | 'rtl' | undefined {
  const letter = /\p{L}/u.exec(blockWords(block, NO_SIGN))?.[0]
  return letter === undefined ? undefined : RIGHT_TO_LEFT.test(letter) ? 'rtl' : 'ltr'
}

/** The words alone, as they are read out or taken along. `source`: what stands in the place of the sign of a source. */
export const wordsOf = (text: string, source: (number: number) => string = NO_SIGN): string =>
  blocksOf(text).map((block) => blockWords(block, source)).filter((words) => words !== '').join('\n\n')

function blockWords(one: Block, source: (number: number) => string): string {
  const inline = (parts: readonly Inline[]): string => wordsIn(parts, source)
  const all = (blocks: readonly Block[], between: string): string => blocks.map((block) => blockWords(block, source)).join(between)
  switch (one.kind) {
    case 'line': return ''
    case 'code': return one.text
    // a line that ends in a cell would end its row
    case 'table': return [one.head, ...one.rows].map((row) => row.map((cell) => inline(cell).replaceAll('\n', ' ')).join('\t')).join('\n')
    case 'list': return one.items.map(({ number, blocks }) => `${number === null ? '-' : `${number}.`} ${all(blocks, '\n').replaceAll('\n', '\n  ')}`).join('\n')
    case 'quote': return all(one.blocks, '\n\n')
    default: return inline(one.inside)
  }
}

/** The answer as somebody reads it out: the marks and the signs of its sources are no words of it. */
export const readOut = (text: string): string => wordsOf(text).replace(/ {2,}/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim()

/** A line break or two spaces are the same to a reader, and so are large and small letters. */
export const plainWords = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const SIGN = / ?\[source \d+\]/g
/** Whether these words stand in an answer, as somebody reads it or with its marks. The tests of a package and the page that makes them both ask this. */
export const holdsWords = (text: string, words: string): boolean => [readOut(text), text.replace(SIGN, '')].some((one) => plainWords(one).includes(plainWords(words)))
