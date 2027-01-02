/**
 * The text of an agent, taken apart: paragraphs, headings, lists, tables and code, with words in bold and the signs of the sources. It is text from outside, so
 * whatever it says it is, only words come out of it: a link stands there with the whole address to which it leads and is none, a picture is its description, and HTML
 * is the letters of which it is made. The page for employees and the chat of Studio draw from these parts and from nothing else.
 */

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong' | 'emphasis' | 'struck'; inside: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'source'; number: number }
export interface Item {
  /** Of a list with numbers. */
  number: number | null
  blocks: Block[]
}
export type Block =
  | { kind: 'text' | 'quote'; inside: Inline[] }
  /** `level`: 1 is the largest, and 6 the smallest. */
  | { kind: 'heading'; level: number; inside: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'list'; items: Item[] }
  /** `atEnd`: the columns that stand at the right, as `---:` says, by their places. Left out when there is none. */
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][]; atEnd?: number[] }
  | { kind: 'line' }

/** Longer than that, two stars belong to nothing. It also bounds how far a reading looks ahead. */
const FAR = 1500
/** So deep a list in a list is one. */
const DEEP = 6

const PIECE = new RegExp(
  [
    /\\([\\`*_~[\]()#|>-])/, // 1: a sign that means itself
    new RegExp(`(?<!(?<!\\\\)\`)(\`+)(?!\`)([^\\n]{1,${FAR}}?)(?<!\`)\\2(?!\`)`), // 2, 3: code
    /\[source (\d{1,6})\]/, // 4
    new RegExp(`!?\\[([^\\]\\n]{0,${FAR}})\\]\\(\\s*<?([^\\s)>]{1,${FAR}})>?(?:\\s+"[^"\\n]{0,200}")?\\s*\\)`), // 5, 6: a link or a picture
    new RegExp(`(\\*\\*|__)(?=\\S)([^\\n]{1,${FAR}}?)(?<=\\S)\\7`), // 7, 8
    new RegExp(`~~(?=\\S)([^\\n]{1,${FAR}}?)(?<=\\S)~~`), // 9
    new RegExp(`\\*(?=[^\\s*])([^*\\n]{1,${FAR}}?)(?<=[^\\s*])\\*(?!\\*)`), // 10
    new RegExp(`(?<![\\p{L}\\p{N}_])_(?=[^\\s_])([^_\\n]{1,${FAR}}?)(?<=[^\\s_])_(?![\\p{L}\\p{N}_])`), // 11
  ].map(({ source }) => source).join('|'),
  'gu',
)

export function inlineOf(text: string, depth = 0): Inline[] {
  const found: Inline[] = []
  const say = (words: string): void => {
    const last = found.at(-1)
    if (words === '') return
    if (last?.kind === 'text') last.text += words
    else found.push({ kind: 'text', text: words })
  }
  let at = 0
  for (const piece of depth > 4 ? [] : text.matchAll(PIECE)) {
    say(text.slice(at, piece.index))
    at = piece.index + piece[0].length
    const [, itself, , code, source, label, address, , strong, struck, starred, underscored] = piece
    if (itself !== undefined) say(itself)
    else if (code !== undefined) found.push({ kind: 'code', text: code.trim() || code })
    else if (source !== undefined) found.push({ kind: 'source', number: Number(source) })
    else if (address !== undefined) {
      // where it leads stands beside it, so that no word can hide that
      const words = label ?? ''
      for (const one of inlineOf(words, depth + 1)) one.kind === 'text' ? say(one.text) : found.push(one)
      if (words.trim() !== address) say(words.trim() === '' ? address : ` (${address})`)
    } else if (strong !== undefined) found.push({ kind: 'strong', inside: inlineOf(strong, depth + 1) })
    else if (struck !== undefined) found.push({ kind: 'struck', inside: inlineOf(struck, depth + 1) })
    else found.push({ kind: 'emphasis', inside: inlineOf(starred ?? underscored ?? '', depth + 1) })
  }
  say(text.slice(at))
  return found
}

const FENCE = /^ {0,3}(`{3,}|~{3,})[^`]*$/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/
const LINE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const ITEM = /^([ \t]*)(?:[-*+•]|(\d{1,9})[.)])[ \t]+(.*)$/
const QUOTE = /^ {0,3}>[ \t]?(.*)$/
const UNDER_HEAD = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/

const widthOf = (space: string): number => space.replaceAll('\t', '    ').length
/** `| a | b \| c |` */
const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))

export const blocksOf = (text: string): Block[] => blocksIn(text.replace(/\r\n?/g, '\n').split('\n'), 0)

function blocksIn(lines: readonly string[], depth: number): Block[] {
  const blocks: Block[] = []
  let words: string[] = []
  const say = (): void => {
    const text = words.join('\n').trimEnd().replace(/^\n+/, '')
    if (text !== '') blocks.push({ kind: 'text', inside: inlineOf(text) })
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
      blocks.push({ kind: 'heading', level: heading[1]!.length, inside: inlineOf(heading[2]!) })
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
        return head.map((_, index) => inlineOf(index === head.length - 1 ? cells.slice(index).join(' | ') : (cells[index] ?? '')))
      })
      const atEnd = cellsOf(lines[at + 1]!).flatMap((cell, index) => (/^-+:$/.test(cell.trim()) ? [index] : []))
      blocks.push({ kind: 'table', head: head.map((cell) => inlineOf(cell)), rows, ...(atEnd.length > 0 && { atEnd }) })
      at = end
      continue
    }
    if (QUOTE.test(line)) {
      say()
      const said: string[] = []
      while (at < lines.length && QUOTE.test(lines[at]!)) said.push(QUOTE.exec(lines[at++]!)![1]!)
      blocks.push({ kind: 'quote', inside: inlineOf(said.join('\n').trim()) })
      continue
    }
    const item = depth < DEEP ? ITEM.exec(line) : null
    if (item) {
      say()
      const [list, end] = listAt(lines, at, depth)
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
function listAt(lines: readonly string[], from: number, depth: number): [Block, number] {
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
    items.push({ number: isNumbered ? Number(item[2]) : null, blocks: blocksIn(inside, depth + 1) })
    // an empty line between two items does not end the list
    let next = at
    while (next < lines.length && lines[next]!.trim() === '') next++
    const goesOn = ITEM.exec(lines[next] ?? '')
    if (goesOn && widthOf(goesOn[1]!) === own && (goesOn[2] !== undefined) === isNumbered && !LINE.test(lines[next]!)) at = next
  }
  return [{ kind: 'list', items }, at]
}

const NO_SIGN = (): string => ''
const wordsIn = (parts: readonly Inline[], source: (number: number) => string): string => parts.map((part) => (part.kind === 'text' || part.kind === 'code' ? part.text : part.kind === 'source' ? source(part.number) : wordsIn(part.inside, source))).join('')

/** `Product, Price`: the heads of a table, which say of which table it is to somebody who does not see it. */
export const headsOf = (table: Extract<Block, { kind: 'table' }>): string => table.head.map((cell) => wordsIn(cell, NO_SIGN).trim()).filter((words) => words !== '').join(', ')

/** The words alone, as they are read out or taken along. `source`: what stands in the place of the sign of a source. */
export function wordsOf(text: string, source: (number: number) => string = NO_SIGN): string {
  const inline = (parts: readonly Inline[]): string => wordsIn(parts, source)
  const block = (one: Block): string => {
    if (one.kind === 'line') return ''
    if (one.kind === 'code') return one.text
    if (one.kind === 'table') return [one.head, ...one.rows].map((row) => row.map(inline).join('\t')).join('\n')
    if (one.kind === 'list') return one.items.map(({ number, blocks }) => `${number === null ? '-' : `${number}.`} ${blocks.map(block).join('\n').replaceAll('\n', '\n  ')}`).join('\n')
    return inline(one.inside)
  }
  return blocksOf(text).map(block).filter((words) => words !== '').join('\n\n')
}

/** The answer as somebody reads it out: the marks and the signs of its sources are no words of it. */
export const readOut = (text: string): string => wordsOf(text).replace(/ {2,}/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim()

/** A line break or two spaces are the same to a reader, and so are large and small letters. */
export const plainWords = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const SIGN = / ?\[source \d+\]/g
/** Whether these words stand in an answer, as somebody reads it or with its marks. The tests of a package and the page that makes them both ask this. */
export const holdsWords = (text: string, words: string): boolean => [readOut(text), text.replace(SIGN, '')].some((one) => plainWords(one).includes(plainWords(words)))
