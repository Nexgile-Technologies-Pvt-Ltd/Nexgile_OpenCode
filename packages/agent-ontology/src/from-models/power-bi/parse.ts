/** Reads a formula in DAX, the language of Power BI: https://learn.microsoft.com/en-us/dax/dax-syntax-reference. Nothing is run, and no name is looked up here. */
import { Untold } from '../why.ts'

export type Dax =
  | { is: 'number'; text: string }
  | { is: 'text'; text: string }
  | { is: 'day'; text: string }
  | { is: 'yes'; value: boolean }
  | { is: 'blank' }
  /** `Sales[Amount]`, or `[Amount]`, which is a measure or a column of the table in whose row it stands. */
  | { is: 'column'; table?: string; name: string }
  /** A table or a variable. */
  | { is: 'name'; name: string }
  | { is: 'call'; name: string; args: Dax[] }
  | { is: 'math'; op: '+' | '-' | '*' | '/'; left: Dax; right: Dax }
  | { is: 'minus'; of: Dax }
  | { is: 'join'; left: Dax; right: Dax }
  /** `strict`: `==` tells a missing value from 0, and `=` does not. `exact`: big and small letters count too, as in a query. */
  | { is: 'compare'; op: Compare; like?: Like; left: Dax; right: Dax }
  | { is: 'logic'; op: 'and' | 'or'; left: Dax; right: Dax }
  | { is: 'not'; of: Dax }
  | { is: 'in'; like?: Like; of: Dax[]; list: Dax }
  | { is: 'set'; rows: Dax[][] }
  | { is: 'vars'; vars: { name: string; value: Dax }[]; result: Dax }
export type Like = 'strict' | 'exact'
export type Compare = '==' | '!=' | '<' | '<=' | '>' | '>='

type Token = { at: number } & ({ is: 'number' | 'text' | 'day' | 'sign' | 'word' | 'table' | 'column'; text: string } | { is: 'end'; text: '' })

const SPACE = /(?:\s+|(?:\/\/|--)[^\n]*(?:\n|$))+/y
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy
const WORD = /[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*/uy
const TABLE = /'((?:[^']|'')+)'/y
const COLUMN = /\[((?:[^\]]|\]\])*)\]/y
const TEXT = /"((?:[^"]|"")*)"/y
const DAY = /dt(?:"([^"]*)"|'([^']*)')/iy
const SIGN = /&&|\|\||==|<>|<=|>=|[-+*/^&=<>(){},;@:]/y

const MOST_CHARACTERS = 20_000
const DEEPEST = 60

function tokensOf(text: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  const take = (pattern: RegExp): RegExpExecArray | null => { pattern.lastIndex = at; const found = pattern.exec(text); if (found) at += found[0].length; return found }
  while (at < text.length) {
    if (take(SPACE)) continue
    const from = at
    // one that never ends is looked for once, and not again at each of the signs inside of it
    if (text.startsWith('/*', at)) { const end = text.indexOf('*/', at + 2); if (end < 0) throw new Untold('not_readable', `/* at character ${at + 1}`); at = end + 2; continue }
    const day = take(DAY)
    if (day) { tokens.push({ is: 'day', text: day[1] ?? day[2] ?? '', at: from }); continue }
    const quoted = take(TEXT)
    if (quoted) { tokens.push({ is: 'text', text: quoted[1]!.replaceAll('""', '"'), at: from }); continue }
    const table = take(TABLE)
    if (table) { tokens.push({ is: 'table', text: table[1]!.replaceAll("''", "'"), at: from }); continue }
    const column = take(COLUMN)
    if (column) { tokens.push({ is: 'column', text: column[1]!.replaceAll(']]', ']'), at: from }); continue }
    const number = take(NUMBER)
    if (number) { tokens.push({ is: 'number', text: number[0], at: from }); continue }
    const word = take(WORD)
    if (word) { tokens.push({ is: 'word', text: word[0], at: from }); continue }
    const sign = take(SIGN)
    if (!sign) throw new Untold('not_readable', `${[...text.slice(at)][0]} at character ${at + 1}`)
    tokens.push({ is: 'sign', text: sign[0], at: from })
  }
  return [...tokens, { is: 'end', text: '', at: text.length }]
}

const COMPARE: Readonly<Record<string, Compare>> = { '=': '==', '==': '==', '<>': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }

class Reader {
  private at = 0
  private depth = 0
  private readonly tokens: Token[]

  /** Where the bracket that opens at a place closes. */
  private readonly ends = new Map<number, number>()

  constructor(tokens: Token[]) {
    this.tokens = tokens
    const open: number[] = []
    tokens.forEach(({ is, text }, at) => { if (is !== 'sign') return; if (text === '(' || text === '{') open.push(at); else if (text === ')' || text === '}') { const from = open.pop(); if (from !== undefined) this.ends.set(from, at) } })
  }

  private get next(): Token { return this.tokens[this.at]! }
  private isSign(...signs: string[]): boolean { return this.next.is === 'sign' && signs.includes(this.next.text) }
  private takeSign(...signs: string[]): boolean { if (!this.isSign(...signs)) return false; this.at++; return true }
  private isWord(word: string): boolean { return this.next.is === 'word' && this.next.text.toUpperCase() === word }
  private takeWord(word: string): boolean { if (!this.isWord(word)) return false; this.at++; return true }
  private unexpected(): never { const { next } = this; throw new Untold('not_readable', next.is === 'end' ? 'it ends too early' : `"${next.text}" at character ${next.at + 1}`) }
  private need(sign: string): void { if (!this.takeSign(sign)) this.unexpected() }
  private deeper<Of>(read: () => Of): Of {
    if (++this.depth > DEEPEST) throw new Untold('too_large')
    try { return read() } finally { this.depth-- }
  }

  whole(): Dax {
    const value = this.any()
    if (this.next.is !== 'end') this.unexpected()
    return value
  }

  private any(): Dax {
    return this.deeper(() => {
      if (!this.isWord('VAR')) return this.either()
      const vars: { name: string; value: Dax }[] = []
      while (this.takeWord('VAR')) {
        const { next } = this
        if (next.is !== 'word') this.unexpected()
        this.at++
        this.need('=')
        vars.push({ name: next.text, value: this.any() })
      }
      if (!this.takeWord('RETURN')) this.unexpected()
      return { is: 'vars', vars, result: this.any() }
    })
  }
  private either(): Dax {
    let left = this.both()
    while (this.takeSign('||')) left = { is: 'logic', op: 'or', left, right: this.both() }
    return left
  }
  private both(): Dax {
    let left = this.opposite()
    while (this.takeSign('&&')) left = { is: 'logic', op: 'and', left, right: this.opposite() }
    return left
  }
  private opposite(): Dax {
    return this.takeWord('NOT') ? this.deeper(() => ({ is: 'not', of: this.opposite() })) : this.compared()
  }
  private compared(): Dax {
    let left = this.joined()
    for (;;) {
      const { next } = this
      if (this.takeWord('IN')) { left = { is: 'in', of: [left], list: this.joined() }; continue }
      // a > b > c compares the answer of the first one
      if (next.is !== 'sign' || !Object.hasOwn(COMPARE, next.text)) return left
      this.at++
      left = { is: 'compare', op: COMPARE[next.text]!, ...(next.text === '==' ? { like: 'strict' as const } : {}), left, right: this.joined() }
    }
  }
  private joined(): Dax {
    let left = this.sum()
    while (this.takeSign('&')) left = { is: 'join', left, right: this.sum() }
    return left
  }
  private sum(): Dax {
    let left = this.product()
    for (;;) {
      if (this.takeSign('+')) left = { is: 'math', op: '+', left, right: this.product() }
      else if (this.takeSign('-')) left = { is: 'math', op: '-', left, right: this.product() }
      else return left
    }
  }
  private product(): Dax {
    let left = this.signed()
    for (;;) {
      if (this.takeSign('*')) left = { is: 'math', op: '*', left, right: this.signed() }
      else if (this.takeSign('/')) left = { is: 'math', op: '/', left, right: this.signed() }
      else if (this.isSign('^')) throw new Untold('function', '^')
      else return left
    }
  }
  private signed(): Dax {
    if (this.takeSign('-')) return this.deeper(() => ({ is: 'minus', of: this.signed() }))
    if (this.takeSign('+')) return this.signed()
    return this.one()
  }

  private one(): Dax {
    const { next } = this
    switch (next.is) {
      case 'number': this.at++; return { is: 'number', text: next.text }
      case 'text': this.at++; return { is: 'text', text: next.text }
      case 'day': this.at++; return { is: 'day', text: next.text }
      case 'column': this.at++; return { is: 'column', name: next.text }
      case 'table': {
        this.at++
        const own = this.next
        if (own.is !== 'column') return { is: 'name', name: next.text }
        this.at++
        return { is: 'column', table: next.text, name: own.text }
      }
      case 'sign':
        if (this.takeSign('(')) return this.bracket()
        if (this.takeSign('{')) return this.set()
        return this.unexpected()
      case 'end': return this.unexpected()
      case 'word': break
    }
    const word = next.text
    this.at++
    const after = this.next
    if (after.is === 'column' && !/^(?:VAR|RETURN|IN|NOT)$/i.test(word)) { this.at++; return { is: 'column', table: word, name: after.text } }
    if (!this.takeSign('(')) {
      if (/^(?:true|false)$/i.test(word)) return { is: 'yes', value: word.toLowerCase() === 'true' }
      if (/^(?:VAR|RETURN|IN|NOT)$/i.test(word)) { this.at--; return this.unexpected() }
      return { is: 'name', name: word }
    }
    return this.deeper(() => this.called(word.toUpperCase()))
  }

  /** A value in brackets, or several that are compared together: `(a, b) in {(1, 2)}`. */
  private bracket(): Dax {
    const first = this.any()
    if (this.takeSign(')')) return first
    const of = [first]
    while (this.takeSign(',', ';')) of.push(this.any())
    this.need(')')
    if (!this.takeWord('IN')) this.unexpected()
    return { is: 'in', of, list: this.joined() }
  }

  private set(): Dax {
    const rows: Dax[][] = []
    if (this.takeSign('}')) return { is: 'set', rows }
    do {
      // {(1, 2), (3, 4)} has two columns, {(1)} has one, and {(1) + 2} is a value: what stands behind the bracket says it, before anything is read twice
      const after = this.isSign('(') ? this.tokens[(this.ends.get(this.at) ?? this.tokens.length) + 1] : undefined
      if (after?.is !== 'sign' || ![',', ';', '}'].includes(after.text)) { rows.push([this.any()]); continue }
      this.at++
      const row = [this.any()]
      while (this.takeSign(',', ';')) row.push(this.any())
      this.need(')')
      rows.push(row)
    } while (this.takeSign(',', ';'))
    this.need('}')
    return { is: 'set', rows }
  }

  private called(name: string): Dax {
    const args: Dax[] = []
    if (!this.takeSign(')')) {
      // DIVIDE(a, , 0) leaves one out
      do args.push(this.isSign(',', ';', ')') ? { is: 'blank' } : this.any()); while (this.takeSign(',', ';'))
      this.need(')')
    }
    const [first, second] = args
    if (name === 'BLANK' && !first) return { is: 'blank' }
    if ((name === 'TRUE' || name === 'FALSE') && !first) return { is: 'yes', value: name === 'TRUE' }
    if (name === 'NOT' && first && !second) return { is: 'not', of: first }
    if ((name === 'AND' || name === 'OR') && second && args.length === 2) return { is: 'logic', op: name === 'AND' ? 'and' : 'or', left: first!, right: second }
    if (name === 'CONTAINSROW' && second) return { is: 'in', of: args.slice(1), list: first! }
    return { is: 'call', name, args }
  }
}

/** The tree of one formula. It throws `Untold` with the reason. */
export function readDax(text: string): Dax {
  if (text.length > MOST_CHARACTERS) throw new Untold('too_large')
  if (text.trim() === '') throw new Untold('not_readable', 'it is empty')
  // the reader of a model marks its own names with it
  if (text.includes('\u0000')) throw new Untold('not_readable', 'a sign that no text has')
  // some tools write the formula with its own sign in front
  return new Reader(tokensOf(text.replace(/^\s*=(?!=)/, ''))).whole()
}
