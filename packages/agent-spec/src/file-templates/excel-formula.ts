/** Reads a formula of Excel as it stands in a file: with the names of the English functions and a comma between their values, whatever language Excel speaks. */
import { numberOf } from './excel-rows.ts'

/** What stands in a cell. Null: nothing. */
export type Held = number | string | boolean | null

/** A formula with something that is not known here has no result: nothing is better than a number that Excel would not show. */
export class NotKnown extends Error {}
export const notKnown = (): never => { throw new NotKnown() }
/** Excel shows an error in this cell. `isMissing`: it is `#N/A`, which says that something was looked for and not found. */
export class IsError extends NotKnown {
  readonly isMissing: boolean
  constructor(isMissing = false) {
    super()
    this.isMissing = isMissing
  }
}

type Spot = readonly [row: number, column: number]
export type Node =
  | { is: 'value'; value: Held }
  | { is: 'error'; isMissing: boolean }
  /** To `Infinity`: whole columns or rows. */
  | { is: 'range'; sheet: string | null; from: Spot; to: Spot }
  /** A name that somebody has given to cells or to a value, or a table as a whole. */
  | { is: 'name'; sheet: string | null; name: string }
  /** `items`: `#data`, `#this row` and the like. Without `first`, all columns. */
  | { is: 'table'; table: string; items: string[]; first: string | null; last: string | null }
  | { is: 'call'; name: string; with: Node[] }
  | { is: 'pair'; sign: string; left: Node; right: Node }
  | { is: 'minus' | 'percent'; of: Node }

const WORD = String.raw`[\p{L}_\\][\p{L}\p{N}_.\\]*`
const TOKEN = new RegExp([
  String.raw`\s*(?:(?<text>"(?:[^"]|"")*")`,
  // a function that came after 2007 has this before its name in the file
  String.raw`(?:_xlfn\.)?(?<name>[A-Z][A-Z0-9.]*)(?=\()`,
  String.raw`(?<word>TRUE|FALSE)(?![\p{L}\p{N}_.(\[!])`,
  String.raw`(?<error>#(?:N\/A|REF!|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!))`,
  String.raw`(?<range>(?:(?:'(?<quoted>(?:[^']|'')+)'|(?<plain>${WORD}))!)?(?:\$?(?<fromColumn>[A-Z]{1,3})\$?(?<fromRow>\d{1,7})(?::\$?(?<toColumn>[A-Z]{1,3})\$?(?<toRow>\d{1,7}))?|\$?(?<firstColumn>[A-Z]{1,3}):\$?(?<lastColumn>[A-Z]{1,3})|\$?(?<firstRow>\d{1,7}):\$?(?<lastRow>\d{1,7}))(?![\p{L}\p{N}_.(!:\[]))`,
  String.raw`(?<number>\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)`,
  String.raw`(?:(?:'(?<inQuotes>(?:[^']|'')+)'|(?<inWords>${WORD}))!)?(?<called>${WORD})(?<table>\[)?`,
  String.raw`(?<sign><>|<=|>=|[-+*\/^&=<>%(),]))`,
].join('|'), 'uiy')
type Token = Record<string, string | undefined>

function tokensOf(text: string): Token[] {
  const tokens: Token[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    if (/^\s*$/.test(text.slice(TOKEN.lastIndex))) break
    const found = TOKEN.exec(text)
    if (!found) return notKnown()
    const token: Token = { ...found.groups }
    if (token.table !== undefined) {
      const begin = TOKEN.lastIndex
      const end = endOfBracket(text, begin)
      token.table = text.slice(begin, end)
      TOKEN.lastIndex = end + 1
    }
    tokens.push(token)
  }
  return tokens
}
/** In the name of a column, a single quote stands before a sign that belongs to it. */
function endOfBracket(text: string, from: number): number {
  let depth = 1
  for (let at = from; at < text.length; at++) {
    if (text[at] === "'") at++
    else if (text[at] === '[') depth++
    else if (text[at] === ']' && --depth === 0) return at
  }
  return notKnown()
}

const ITEMS = new Set(['#all', '#data', '#headers', '#totals', '#this row'])
/** `Price`, `#Totals`, or `[#This Row],[Price]:[Sum]`. */
function readTable(table: string, inside: string): Node {
  const plain = (text: string) => text.replace(/'(.)/gs, '$1')
  const isItem = (text: string) => ITEMS.has(text.toLowerCase())
  if (!inside.includes('[') || !/^\s*\[/.test(inside)) {
    if (inside === '') return { is: 'table', table, items: [], first: null, last: null }
    return isItem(inside) ? { is: 'table', table, items: [inside.toLowerCase()], first: null, last: null } : { is: 'table', table, items: [], first: plain(inside), last: plain(inside) }
  }
  const items: string[] = []
  const columns: string[] = []
  const signs: string[] = []
  let at = 0
  while (at < inside.length) {
    const [all, begins] = /^\s*(\[)?/.exec(inside.slice(at))!
    if (begins === undefined) return notKnown()
    const from = at + all.length
    const end = endOfBracket(inside, from)
    const one = inside.slice(from, end)
    if (isItem(one)) items.push(one.toLowerCase())
    else columns.push(plain(one))
    const [between, sign] = /^\s*([,:]?)\s*/.exec(inside.slice(end + 1))!
    at = end + 1 + between.length
    if (sign) signs.push(sign)
    else if (at < inside.length) return notKnown()
  }
  const isRange = signs.at(-1) === ':'
  if (columns.length > 2 || (columns.length === 2) !== isRange || signs.slice(0, -1).includes(':') || signs.length !== items.length + columns.length - 1) return notKnown()
  return { is: 'table', table, items, first: columns[0] ?? null, last: columns.at(-1) ?? null }
}

const columnOf = (letters: string): number => numberOf(letters.toUpperCase())
const sheetOf = (quoted: string | undefined, plain: string | undefined): string | null => quoted?.replaceAll("''", "'") ?? plain ?? null
function rangeOf(token: Token): Node {
  const [from, to] = token.fromColumn !== undefined ? [[Number(token.fromRow), columnOf(token.fromColumn)], [Number(token.toRow ?? token.fromRow), columnOf(token.toColumn ?? token.fromColumn)]] as const
    : token.firstColumn !== undefined ? [[1, columnOf(token.firstColumn)], [Number.POSITIVE_INFINITY, columnOf(token.lastColumn!)]] as const
    : [[Number(token.firstRow), 1], [Number(token.lastRow), Number.POSITIVE_INFINITY]] as const
  return { is: 'range', sheet: sheetOf(token.quoted, token.plain), from: [Math.min(from[0], to[0]), Math.min(from[1], to[1])], to: [Math.max(from[0], to[0]), Math.max(from[1], to[1])] }
}

export function readFormula(text: string): Node {
  const tokens = tokensOf(text)
  let at = 0
  const isNext = (...signs: string[]) => signs.includes(tokens[at]?.sign ?? '')
  const take = (sign: string): void => { if (!isNext(sign)) notKnown(); at++ }
  const pairs = (signs: readonly string[], next: () => Node) => (): Node => {
    let left = next()
    while (isNext(...signs)) left = { is: 'pair', sign: tokens[at++]!.sign!, left, right: next() }
    return left
  }
  const one = (): Node => {
    const token = tokens[at++]
    if (!token) return notKnown()
    if (token.number !== undefined) return { is: 'value', value: Number(token.number) }
    if (token.text !== undefined) return { is: 'value', value: token.text.slice(1, -1).replaceAll('""', '"') }
    if (token.word !== undefined) return { is: 'value', value: token.word.toUpperCase() === 'TRUE' }
    if (token.error !== undefined) return { is: 'error', isMissing: token.error.toUpperCase() === '#N/A' }
    if (token.range !== undefined) return rangeOf(token)
    if (token.table !== undefined) return readTable(token.called!, token.table)
    if (token.called !== undefined) return { is: 'name', sheet: sheetOf(token.inQuotes, token.inWords), name: token.called }
    if (token.name !== undefined) {
      take('(')
      const given: Node[] = []
      while (!isNext(')')) {
        given.push(isNext(',') ? { is: 'value', value: null } : compared())
        if (!isNext(')')) take(',')
      }
      take(')')
      return { is: 'call', name: token.name.toUpperCase(), with: given }
    }
    if (token.sign !== '(') return notKnown()
    const inside = compared()
    take(')')
    return inside
  }
  const percent = (): Node => {
    let of = one()
    for (; isNext('%'); at++) of = { is: 'percent', of }
    return of
  }
  // -2^2 is 4 in Excel: the sign belongs to the number
  const signed = (): Node => {
    if (isNext('-')) return at++, { is: 'minus', of: signed() }
    return isNext('+') ? (at++, signed()) : percent()
  }
  const compared: () => Node = pairs(['=', '<>', '<', '>', '<=', '>='], pairs(['&'], pairs(['+', '-'], pairs(['*', '/'], pairs(['^'], signed)))))
  const whole = compared()
  return at === tokens.length ? whole : notKnown()
}
