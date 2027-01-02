/** The words, names, values and signs of a query. What is none of them, such as a comment or a second kind of quotes, is refused here. */
import type { Spot } from '../expr/tree.ts'
import { QueryError } from './problem.ts'

export type Token = Spot &
  (
    /** `text` in small letters. `isQuoted`: it stood in quotes, so it is a name and never a word of the language. */
    | { kind: 'word'; text: string; written: string; isQuoted: boolean }
    | { kind: 'text'; value: string }
    | { kind: 'number'; value: string }
    | { kind: 'sign'; text: string }
    | { kind: 'end' }
  )

/** The longest query of a model. One that asks for twenty columns has less than 2,000 characters. */
export const MAX_QUERY = 6_000
const MAX_DIGITS = 25
const SIGNS = ['<>', '!=', '<=', '>=', '==', '::', '||', '->', '<', '>', '=', '(', ')', ',', '.', '+', '-', '*', '/', '%', ';', '[', ']', '{', '}', '?', ':', '@', '#', '$', '&', '|', '^', '~', '!', '\\'] as const
const WORD = /[\p{L}_][\p{L}\p{M}\p{N}_$]*/uy
const NUMBER = /\d+(?:\.\d+)?/y

const AS_IN_A_PAGE = /&lt;(?:=|&gt;)?|&gt;=?/y
export function tokensOf(text: string): Token[] {
  if (text.length > MAX_QUERY) throw new QueryError('too_long', `A query has at most ${MAX_QUERY.toLocaleString('en-US')} characters. Ask for less at once.`, 0, 0)
  const tokens: Token[] = []
  for (let at = 0; ; ) {
    while (/\s/.test(text[at] ?? '')) at++
    if (at >= text.length) return [...tokens, { kind: 'end', from: at, to: at }]
    const from = at
    const sign = text[at]!
    if (text.startsWith('...', at) || sign === '…') throw new QueryError('unexpected', '"..." leaves a part of the query out. Write all of it.', from, from + 1)
    if (text.startsWith('--', at) || text.startsWith('/*', at) || sign === '#') throw new QueryError('not_allowed', 'A query has no comments. Take it out.', from, from + 2)
    if (sign === "'") {
      const { value, to } = quoted(text, at, "'")
      tokens.push({ kind: 'text', value, from, to })
      at = to
      continue
    }
    if (sign === '"' || sign === '`') {
      const { value, to } = quoted(text, at, sign)
      tokens.push({ kind: 'word', text: value.toLowerCase(), written: value, isQuoted: true, from, to })
      at = to
      continue
    }
    WORD.lastIndex = at
    const word = WORD.exec(text)?.[0]
    if (word !== undefined) {
      at += word.length
      // e'…', n'…', x'…', u&'…': another way to read what stands in the quotes
      if (text[at] === "'" && !['date', 'timestamp', 'interval', 'like', 'ilike', 'in', 'and', 'or', 'not', 'then', 'else', 'when', 'between', 'as', 'by', 'select', 'where', 'having', 'on'].includes(word.toLowerCase())) throw new QueryError('not_allowed', `Write a text in single quotes, without "${word}" in front of it.`, from, at)
      tokens.push({ kind: 'word', text: word.toLowerCase(), written: word, isQuoted: false, from, to: at })
      continue
    }
    NUMBER.lastIndex = at
    const number = NUMBER.exec(text)?.[0]
    if (number !== undefined) {
      at += number.length
      if (/[\p{L}_.]/u.test(text[at] ?? '')) throw new QueryError('bad_number', 'A number has only digits and at most one point: 1250.50.', from, at + 1)
      if (number.length > MAX_DIGITS) throw new QueryError('bad_number', `A number has at most ${MAX_DIGITS} digits.`, from, at)
      tokens.push({ kind: 'number', value: number, from, to: at })
      continue
    }
    // `&lt;=` is `<=`, as a page writes it, and a model sometimes does too
    AS_IN_A_PAGE.lastIndex = at
    const page = AS_IN_A_PAGE.exec(text)?.[0]
    if (page !== undefined) {
      at += page.length
      tokens.push({ kind: 'sign', text: page.replaceAll('&lt;', '<').replaceAll('&gt;', '>'), from, to: at })
      continue
    }
    const known = SIGNS.find((one) => text.startsWith(one, at))
    if (known === undefined) throw new QueryError('unexpected', `The sign ${JSON.stringify(String.fromCodePoint(text.codePointAt(at)!))} has no meaning in a query.`, from, from + 1)
    at += known.length
    tokens.push({ kind: 'sign', text: known, from, to: at })
  }
}

/** Two quotes in a row are one of the text. A backslash is a backslash: in some databases it is not, so a text with one before a quote is refused. */
function quoted(text: string, begin: number, quote: string): { value: string; to: number } {
  let value = ''
  for (let at = begin + 1; at < text.length; at++) {
    const sign = text[at]!
    if (sign === '\0') throw new QueryError('bad_text', 'A text holds a character that no database keeps.', at, at + 1)
    if (sign !== quote) { value += sign; continue }
    if (text[at + 1] !== quote) return { value, to: at + 1 }
    value += quote
    at++
  }
  throw new QueryError('unfinished', quote === "'" ? 'A text begins here and has no end. Close it with a single quote, and write a quote inside of it twice.' : 'A name begins here and has no end.', begin, text.length)
}
