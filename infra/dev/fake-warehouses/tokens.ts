/**
 * The words of a statement, as each warehouse reads them. The four differ in what a quote means, in what a backslash does and in how a value
 * beside the text is named, and that is where a client that was written for another database goes wrong. So whatever a warehouse does not know
 * is an error here, and is never passed on.
 */
export type Vendor = 'snowflake' | 'databricks' | 'bigquery' | 'redshift'
/** These read double quotes as those of a name, and two single ones in a text as one of them. */
const isStandard = (vendor: Vendor): boolean => vendor === 'snowflake' || vendor === 'redshift'

export type Token =
  /** Bytes of BigQuery, `b'\\x00'`, in hexadecimal digits. */
  | { kind: 'bytes'; text: string; at: number }
  /** A name or a word of the language. */
  | { kind: 'word'; text: string; at: number }
  /** A name in quotes, without them. BigQuery takes several parts in one pair of quotes: `` `project.dataset.table` ``. */
  | { kind: 'name'; text: string; at: number }
  | { kind: 'text'; text: string; at: number }
  | { kind: 'number'; text: string; at: number }
  /** The place of a value beside the text: its number, counted from 1, or its name. */
  | { kind: 'place'; text: string; at: number }
  | { kind: 'sign'; text: string; at: number }

/** The statement cannot be read. `near`: the sign at which it went wrong. */
export class CannotRead extends Error {
  constructor(message: string, readonly near: string, readonly at: number) {
    super(message)
  }
}

const SIGNS = /^(?:<=>|=>|::|<>|!=|<=|>=|\|\||[-+*/%=<>(),.;[\]{}])/
const PATTERN_SIGNS = /^!?~(?:~\*?)?/
const NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i
const WORD = /^[\p{L}_][\p{L}\p{N}_$]*/u
/** Without quotes only these signs stand in a name. */
const PLAIN_WORD = /^[A-Za-z_][A-Za-z0-9_$]*$/

const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', a: '\x07', v: '\v' }

function unescaped(text: string, vendor: Vendor, at: number): string {
  return text.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|([0-7]{3})|([\s\S])|$)/g, (all, short?: string, long?: string, hex?: string, octal?: string, sign?: string) => {
    if (short ?? long) return String.fromCodePoint(Number.parseInt((short ?? long)!, 16))
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16))
    if (octal) return String.fromCharCode(Number.parseInt(octal, 8))
    if (sign === undefined) throw new CannotRead('Illegal escape sequence', all, at)
    if (sign === '0' && vendor !== 'bigquery') return '\0'
    if (vendor === 'bigquery' && !/[\\'"`?abfnrtv]/.test(sign)) throw new CannotRead(`Illegal escape sequence: \\${sign}`, all, at)
    // for LIKE the backslash stays in front of these two
    if (vendor === 'databricks' && (sign === '%' || sign === '_')) return all
    return ESCAPED[sign] ?? sign
  })
}

export function tokensOf(statement: string, vendor: Vendor): Token[] {
  const tokens: Token[] = []
  let at = 0
  let places = 0
  const rest = () => statement.slice(at)
  const push = (kind: Token['kind'], text: string, length: number) => {
    tokens.push({ kind, text, at })
    at += length
  }
  /** What stands between two quotes, with a backslash before a quote that is part of it. */
  const quoted = (quote: string, isRaw: boolean, begin: number, canDouble: boolean): { inside: string; length: number } => {
    let end = begin + quote.length
    for (; end < statement.length; end++) {
      if (statement[end] === '\\') end++
      else if (statement.startsWith(quote, end)) {
        if (canDouble && statement[end + 1] === quote) end++
        else {
          const inside = statement.slice(begin + quote.length, end)
          if (vendor === 'bigquery' && quote.length === 1 && inside.includes('\n')) break
          const single = canDouble ? inside.replaceAll(quote + quote, quote) : inside
          return { inside: isRaw ? inside : unescaped(single, vendor, begin), length: end + quote.length - begin }
        }
      }
    }
    throw new CannotRead('Unclosed string literal', statement.slice(begin, begin + 20), begin)
  }

  while (at < statement.length) {
    const sign = statement[at]!
    if (/\s/.test(sign) || sign === '\u200b') {
      at++
      continue
    }
    const text = rest()
    if (text.startsWith('--') || (vendor === 'bigquery' && sign === '#') || (vendor === 'snowflake' && text.startsWith('//'))) {
      const end = statement.indexOf('\n', at)
      at = end === -1 ? statement.length : end
      continue
    }
    if (text.startsWith('/*')) {
      // Databricks and Redshift count comments in comments, the others end at the first sign that ends one
      let [depth, end] = [1, at + 2]
      for (; end < statement.length && depth > 0; end++) {
        if (statement.startsWith('*/', end)) (depth--, end++)
        else if ((vendor === 'databricks' || vendor === 'redshift') && statement.startsWith('/*', end)) (depth++, end++)
      }
      if (depth > 0) throw new CannotRead('Unclosed comment', '/*', at)
      at = end
      continue
    }
    if (vendor === 'snowflake' && text.startsWith('$$')) {
      const end = statement.indexOf('$$', at + 2)
      if (end === -1) throw new CannotRead('Unclosed string literal', '$$', at)
      push('text', statement.slice(at + 2, end), end + 2 - at)
      continue
    }
    const [tag] = (vendor === 'redshift' ? /^\$(?:[A-Za-z_]\w*)?\$/ : /^$/).exec(text) ?? []
    if (tag) {
      const end = statement.indexOf(tag, at + tag.length)
      if (end === -1) throw new CannotRead('unterminated dollar-quoted string', tag, at)
      push('text', statement.slice(at + tag.length, end), end + tag.length - at)
      continue
    }
    const [prefix = ''] = isStandard(vendor) ? [] : (/^(?:r|b|rb|br)(?=['"])/i.exec(text) ?? [])
    const mark = text[prefix.length]!
    if (mark === "'" || (mark === '"' && !isStandard(vendor))) {
      const triple = vendor === 'bigquery' && text.startsWith(mark.repeat(3), prefix.length)
      const { inside, length } = quoted(triple ? mark.repeat(3) : mark, /r/i.test(prefix), at + prefix.length, isStandard(vendor))
      if (vendor === 'bigquery' && /b/i.test(prefix)) {
        push('bytes', Buffer.from(inside, 'latin1').toString('hex'), prefix.length + length)
        continue
      }
      const before = tokens.at(-1)
      push('text', inside, prefix.length + length)
      if (before?.kind === 'text') {
        // 'it''s' is two texts here
        if (vendor !== 'databricks') throw new CannotRead('Expected end of input but got string literal', `'${inside}'`, at)
        tokens.pop()
        before.text += inside
      }
      continue
    }
    if ((sign === '"' && isStandard(vendor)) || (sign === '`' && !isStandard(vendor))) {
      const isDoubled = vendor !== 'bigquery'
      let end = at + 1
      for (; end < statement.length; end++) {
        if (statement[end] === sign) {
          if (isDoubled && statement[end + 1] === sign) end++
          else break
        } else if (!isDoubled && statement[end] === '\\') end++
      }
      if (end >= statement.length) throw new CannotRead('Unclosed identifier literal', statement.slice(at, at + 20), at)
      const inside = statement.slice(at + 1, end)
      if (inside === '') throw new CannotRead('Invalid empty identifier', sign + sign, at)
      push('name', isDoubled ? inside.replaceAll(sign + sign, sign) : unescaped(inside, vendor, at), end + 1 - at)
      continue
    }
    if (vendor === 'snowflake' && sign === '?') {
      push('place', String(++places), 1)
      continue
    }
    const [named] = (vendor === 'databricks' ? /^:[A-Za-z_]\w*/ : vendor === 'bigquery' ? /^@[A-Za-z_]\w*/ : vendor === 'redshift' ? /^\$[1-9]\d*/ : /^$/).exec(text) ?? []
    if (named && !(vendor === 'databricks' && statement[at - 1] === ':')) {
      push('place', named.slice(1), named.length)
      continue
    }
    const [number] = NUMBER.exec(text) ?? []
    if (number !== undefined) {
      if (WORD.test(text.slice(number.length))) throw new CannotRead('Missing whitespace between literal and alias', text.slice(0, 20), at)
      push('number', number, number.length)
      continue
    }
    const [word] = WORD.exec(text) ?? []
    if (word !== undefined) {
      if (!PLAIN_WORD.test(word)) throw new CannotRead('Illegal input character', /[^\w$]/u.exec(word)![0], at)
      push('word', word, word.length)
      continue
    }
    // `struct<a: int>`
    const [signs] = (vendor === 'redshift' ? PATTERN_SIGNS.exec(text) : null) ?? SIGNS.exec(text) ?? (vendor === 'databricks' && sign === ':' ? [sign] : [])
    if (signs === undefined) throw new CannotRead('Illegal input character', [...text][0]!, at)
    push('sign', signs, signs.length)
  }
  return tokens
}

/** Several statements that stand in one text with ";" between them, for whoever makes the tables of a test. */
export const statementsOf = (text: string): string[] => {
  const all = ['']
  for (const [part] of text.matchAll(/'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"|`[^`]*`|[\s\S]/g)) {
    if (part === ';') all.push('')
    else all[all.length - 1] += part
  }
  return all.filter((one) => one.trim() !== '')
}
