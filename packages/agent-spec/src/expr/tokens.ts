/** Cuts the text of an expression into its smallest parts, and knows the spellings that people bring from other languages. */
import { parseDay, parseMoment } from './dates.ts'
import { MAX_DIGITS_AFTER, MAX_DIGITS_BEFORE, parseExact } from './number.ts'
import { ExprError, shown } from './problem.ts'
import type { Spot } from './tree.ts'

export type Token = Spot &
  (
    | { kind: 'number' | 'date' | 'time' | 'name'; text: string }
    /** `oddEscape` is the place of a backslash before a letter that has no meaning in a text, but may have one in a pattern. */
    | { kind: 'text'; text: string; oddEscape?: number }
    | { kind: 'reference'; text: string }
    | { kind: 'sign'; text: string }
    | { kind: 'end'; text: '' }
  )

const SIGNS = ['==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '(', ')', ',']

/** Signs of other languages, longest first, with what to write here. */
const OTHER_SIGNS: ReadonlyArray<readonly [sign: string, hint: string]> = [
  ['===', 'Write "==".'], ['!==', 'Write "!=".'], ['=>', 'Write ">=".'], ['=<', 'Write "<=".'], ['<>', 'Write "!=".'],
  ['&&', 'Write "and".'], ['||', 'Write "or".'], ['**', 'There is no power.'],
  ['=', 'Write "==" to compare.'], ['!', 'Write "not".'], ['&', 'Write "and".'], ['|', 'Write "or".'],
  ['≥', 'Write ">=".'], ['≤', 'Write "<=".'], ['≠', 'Write "!=".'], ['−', 'Write "-".'], ['–', 'Write "-".'], ['×', 'Write "*".'], ['÷', 'Write "/".'],
  ['%', 'Write 19% as 0.19.'], ['.', 'Write a number with a digit before the point, and a field inside "${ }".'],
  ['“', 'Write straight quotes.'], ['”', 'Write straight quotes.'], ['„', 'Write straight quotes.'], ['‘', 'Write straight quotes.'],
  ['’', 'Write straight quotes.'], ['«', 'Write straight quotes.'], ['»', 'Write straight quotes.'], ['`', 'Write straight quotes.'],
  ['$', 'A reference is written as "${input.amount}".'], ['{', 'A reference is written as "${input.amount}".'],
  ['?', 'There is no "if". Write two rows in a decision table.'], [';', 'One expression has one result.'],
  ['[', 'A list is written as the last values of one_of, for example one_of(${input.country}, "DE", "AT").'],
]

const NUMBER = /\d[\d._]*(?:[A-Za-z_][A-Za-z0-9_]*)?/y
const DAY_OR_MOMENT = /\d{4}-\d{2}-\d{2}(?:T[\d:.]*(?:Z|[+-]\d{2}:\d{2})?)?(?![\w-])/y
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y
/** What stands behind the first name of output.order.id. Only the id of a step has a "-": elsewhere it is a minus. */
const FIELDS = /(?:\.[A-Za-z_][A-Za-z0-9_]*)+/y
const FIELDS_OF_STEP = /\.[a-z][a-z0-9-]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/y
const TABLE_AND_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/
const SPACE = /[ \t\r\n]+/y
const PLAIN_NUMBER = /^(?:0|[1-9]\d*)(?:\.\d+)?$/

/** `inRows`: a name without quotes is a column of a table. `ofTables`: one of several tables, whose name can stand in front of it. */
export function tokensOf(text: string, inRows = false, ofTables = false): Token[] {
  const tokens: Token[] = []
  let at = 0
  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = at
    return pattern.exec(text)?.[0] ?? null
  }
  while (at < text.length) {
    const from = at
    const space = take(SPACE)
    if (space !== null) {
      at += space.length
      continue
    }
    const char = text[at]!
    if (text.startsWith('${', at)) {
      const end = text.indexOf('}', at)
      if (end < 0) throw new ExprError('unfinished', 'A reference begins with "${" and has no "}" at its end.', from, text.length)
      at = end + 1
      tokens.push({ kind: 'reference', text: text.slice(from + 2, end), from, to: at })
      continue
    }
    if (char === '"' || char === "'") {
      const token = quoted(text, at)
      at = token.to
      tokens.push(token)
      continue
    }
    const time = take(DAY_OR_MOMENT)
    if (time !== null) {
      at += time.length
      tokens.push({ kind: time.length === 10 ? 'date' : 'time', text: checkedTime(time, from), from, to: at })
      continue
    }
    const number = take(NUMBER)
    if (number !== null) {
      at += number.length
      if (/^0\d\d/.test(number) && text[from - 1] === ',') {
        throw new ExprError('bad_number', 'A number has no comma. Write 5000.00 for five thousand.', from - 1, at)
      }
      tokens.push({ kind: 'number', text: checkedNumber(number, from), from, to: at })
      continue
    }
    const name = take(NAME)
    if (name !== null) {
      at += name.length
      tokens.push({ kind: 'name', text: name, from, to: at })
      continue
    }
    const before = tokens.at(-1)
    const fields = before?.kind === 'name' && before.to === from ? take(before.text === 'steps' ? FIELDS_OF_STEP : FIELDS) : null
    if (before && fields !== null) {
      if (ofTables && TABLE_AND_COLUMN.test(`${before.text}${fields}`)) {
        at += fields.length
        before.text += fields
        before.to = at
        continue
      }
      if (inRows) throw new ExprError('unexpected', `${shown(`${before.text}${fields}`)} is not known here. All columns are those of one table: write only the name of the column.`, before.from, from + fields.length)
      throw new ExprError('unexpected', `A field stands inside "\${ }": write \${${before.text}${fields}}.`, before.from, from + fields.length)
    }
    const other = OTHER_SIGNS.find(([sign]) => text.startsWith(sign, at))
    const sign = SIGNS.find((known) => text.startsWith(known, at))
    if (sign && !(other && other[0].length > sign.length)) {
      at += sign.length
      tokens.push({ kind: 'sign', text: sign, from, to: at })
      continue
    }
    if (other) throw new ExprError('unexpected', `${shown(other[0])} is not known here. ${other[1]}`, from, from + other[0].length)
    const unknown = String.fromCodePoint(text.codePointAt(at)!)
    const code = unknown.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
    throw new ExprError(
      'unexpected',
      /[\p{L}\p{N}]/u.test(unknown)
        ? `${shown(unknown)} stands outside quotes. Write a text in quotes, for example "München".`
        : `The sign ${/\p{C}|\p{Z}/u.test(unknown) ? `U+${code}` : shown(unknown)} is not known here.`,
      from,
      from + unknown.length,
    )
  }
  tokens.push({ kind: 'end', text: '', from: text.length, to: text.length })
  return tokens
}

function quoted(text: string, from: number): Token {
  const quote = text[from]!
  let [value, at] = ['', from + 1]
  let oddEscape: number | undefined
  for (;;) {
    const char = text[at]
    if (char === undefined) throw new ExprError('unfinished', `A text begins with ${quote} and has no ${quote} at its end.`, from, text.length)
    if (char === quote) break
    if (char === '\\' && at + 1 < text.length) {
      const next = text[at + 1]!
      const meant = next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next === '\\' || next === '"' || next === "'" ? next : null
      if (meant === null) oddEscape ??= at
      // the backslash before a sign of a pattern has to stay, or "\\." and "\." would mean two things
      value += meant ?? `\\${next}`
      at += 2
      continue
    }
    value += char
    at++
  }
  const inside = value.indexOf('${')
  if (inside >= 0) {
    throw new ExprError('bad_text', 'A reference inside quotes stays as it is written and gets no value. Take it out of the quotes.', from, at + 1)
  }
  const token: Token = { kind: 'text', text: value.normalize('NFC'), from, to: at + 1 }
  return oddEscape === undefined ? token : { ...token, oddEscape }
}

function checkedNumber(text: string, from: number): string {
  const to = from + text.length
  if (!PLAIN_NUMBER.test(text)) {
    const hint = /^\d+\.$/.test(text)
      ? 'Write a digit after the point.'
      : /^\d[\d.]*[eE]\d*$/.test(text)
        ? 'Write all its digits, for example 100000 for 1e5.'
        : /^0\d/.test(text)
          ? 'Write it without the zeros at its start.'
          : 'Write it like 5000 or 5000.00.'
    throw new ExprError('bad_number', `${shown(text)} is not a number. ${hint}`, from, to)
  }
  if (!parseExact(text)) {
    throw new ExprError('bad_number', `A number has at most ${MAX_DIGITS_BEFORE} digits before and ${MAX_DIGITS_AFTER} after the point.`, from, to)
  }
  return text
}

function checkedTime(text: string, from: number): string {
  const to = from + text.length
  if (text.length === 10) {
    if (parseDay(text) === null) throw new ExprError('bad_date', `There is no day ${shown(text)}. A date is written as year, month and day: 2027-03-31.`, from, to)
  } else if (parseMoment(text) === null) {
    throw new ExprError('bad_date', `${shown(text)} is not a time. Write it with its zone: 2027-03-31T09:30:00Z or 2027-03-31T09:30:00+02:00.`, from, to)
  }
  return text
}
