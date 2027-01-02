/**
 * Reads a formula or a condition that is written in SQL, as the files of several programs hold them. It is a small part of the language, the one that
 * a formula of the map can say, and it refuses everything else with the reason. Nothing is run, and no name is looked up here.
 */
import { unitOf } from '../days.ts'
import type { Found } from '../scope.ts'
import { Untold } from '../why.ts'

export interface Name {
  text: string
  /** It stood in quotes, so its capitals count in most databases. */
  isQuoted?: true
}

export type Sql =
  | { is: 'number'; text: string }
  | { is: 'text'; text: string }
  | { is: 'yes'; value: boolean }
  | { is: 'nothing' }
  | { is: 'day'; text: string }
  /** `found`: what it stands for, when somebody has looked it up already. */
  | { is: 'name'; parts: Name[]; found?: Found<Sql> }
  /** What another language has put into the text, `{{ Dimension('order__state') }}`, by its place in the list. */
  | { is: 'hole'; at: number; found?: Found<Sql> }
  /** `of`: `orders.*`. Counted, it leaves out the rows in which any column is empty in some databases. */
  | { is: 'star'; of?: string }
  | { is: 'call'; name: string; args: Sql[]; isDistinct?: true; only?: Sql }
  | { is: 'math'; op: '+' | '-' | '*' | '/'; left: Sql; right: Sql }
  | { is: 'minus'; of: Sql }
  | { is: 'compare'; op: '==' | '!=' | '<' | '<=' | '>' | '>='; left: Sql; right: Sql }
  | { is: 'logic'; op: 'and' | 'or'; left: Sql; right: Sql }
  | { is: 'not'; of: Sql }
  | { is: 'in'; of: Sql; list: Sql[] }
  | { is: 'between'; of: Sql; low: Sql; high: Sql }
  | { is: 'missing'; of: Sql }
  /** `is true`, `is not false`: never "nobody knows". */
  | { is: 'truth'; of: Sql; value: boolean }
  /** `is not distinct from`: two values that are the same, or that are both missing. */
  | { is: 'same'; left: Sql; right: Sql }
  /** `how`: a function that looks for the text as it is, without `%`. */
  | { is: 'like'; of: Sql; pattern: Sql; how?: 'starts' | 'holds' }
  | { is: 'case'; when: { on: Sql; then: Sql }[]; otherwise: Sql }
  | { is: 'cast'; of: Sql; type: string }

type Token = { at: number } & ({ is: 'number' | 'text' | 'sign'; text: string } | { is: 'name'; text: string; isQuoted?: true } | { is: 'hole'; hole: number } | { is: 'end'; text: '' })

export interface SqlOptions {
  /** `"a"` is a name in the standard, and a text in Databricks. */
  doubleQuotes?: 'name' | 'text'
  /** A backslash in a text begins a special sign, as in Databricks and Snowflake. */
  backslash?: boolean
}

const SPACE = /(?:\s+|--[^\n]*(?:\n|$))+/y
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy
const NAME = /[\p{L}_][\p{L}\p{N}_$]*/uy
const SIGN = /<=>|::|<>|!=|==|<=|>=|\|\||[-+*/%<>=(),.[\]:;{}?@&|^~!#]/y
/** What stands in the text where something of another language was. No file can hold it: the reader of each format takes these signs out first. */
export const HOLE = '\u0001'
const HOLES = /\u0001(\d{1,6})\u0001/y

export const MOST_CHARACTERS = 20_000
const DEEPEST = 60
/** So many parts one after the other, as in `a + b + c`. Each one puts the ones before it a step deeper into the tree. */
const LONGEST = 1_000

function tokensOf(text: string, { doubleQuotes = 'name', backslash = false }: SqlOptions): Token[] {
  const tokens: Token[] = []
  let at = 0
  const take = (pattern: RegExp): RegExpExecArray | null => { pattern.lastIndex = at; const found = pattern.exec(text); if (found) at += found[0].length; return found }
  const quoted = (end: string, escapes: boolean): string => {
    const from = at++
    let value = ''
    for (; at < text.length; at++) {
      const sign = text[at]!
      if (escapes && sign === '\\' && at + 1 < text.length) { const next = text[++at]!; value += ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[next] ?? (next === '%' || next === '_' ? `\\${next}` : next); continue }
      // '{{ var("country") }}': what stands there is decided somewhere else
      if (sign === HOLE) { HOLES.lastIndex = at; throw new Untold('macro', HOLES.exec(text)?.[0]) }
      if (sign !== end) { value += sign; continue }
      if (text[at + 1] !== end) { at++; return value }
      value += sign
      at++
    }
    throw new Untold('not_readable', `a quote begins at character ${from + 1} and does not end`)
  }
  while (at < text.length) {
    if (take(SPACE)) continue
    const from = at
    // one that never ends is looked for once, and not again at each of the signs inside of it
    if (text.startsWith('/*', at)) { const end = text.indexOf('*/', at + 2); if (end < 0) throw new Untold('not_readable', `a comment begins at character ${at + 1} and does not end`); at = end + 2; continue }
    const sign = text[at]!
    const hole = take(HOLES)
    if (hole) { tokens.push({ is: 'hole', hole: Number(hole[1]), at: from }); continue }
    if (sign === "'") { tokens.push({ is: 'text', text: quoted("'", backslash), at: from }); continue }
    if (sign === '"') { const value = quoted('"', doubleQuotes === 'text'); tokens.push(doubleQuotes === 'text' ? { is: 'text', text: value, at: from } : { is: 'name', text: value, isQuoted: true, at: from }); continue }
    if (sign === '`') { tokens.push({ is: 'name', text: quoted('`', false), isQuoted: true, at: from }); continue }
    const number = take(NUMBER)
    if (number) { tokens.push({ is: 'number', text: number[0], at: from }); continue }
    const name = take(NAME)
    if (name) { tokens.push({ is: 'name', text: name[0], at: from }); continue }
    const found = take(SIGN)
    if (!found) throw new Untold('not_readable', `"${[...text.slice(at)][0]}" at character ${at + 1}`)
    tokens.push({ is: 'sign', text: found[0], at: from })
  }
  return [...tokens, { is: 'end', text: '', at: text.length }]
}

const COMPARE: Record<string, Extract<Sql, { is: 'compare' }>['op']> = { '=': '==', '==': '==', '<>': '!=', '!=': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
/** Words that end a value, so that they are no name. */
const KEPT: ReadonlySet<string> = new Set('and or not in is like ilike rlike regexp between case when then else end as from where group having order limit union select on join distinct all any exists filter within over escape'.split(' '))

class Reader {
  private at = 0
  private depth = 0
  private readonly tokens: Token[]

  constructor(tokens: Token[]) { this.tokens = tokens }

  private get next(): Token { return this.tokens[this.at]! }
  private isSign(...signs: string[]): boolean { const { next } = this; return next.is === 'sign' && signs.includes(next.text) }
  private isWord(...words: string[]): boolean { const { next } = this; return next.is === 'name' && !next.isQuoted && words.includes(next.text.toLowerCase()) }
  private takeSign(sign: string): boolean { if (!this.isSign(sign)) return false; this.at++; return true }
  private takeWord(word: string): boolean { if (!this.isWord(word)) return false; this.at++; return true }
  private needSign(sign: string): void { if (!this.takeSign(sign)) this.unexpected(`"${sign}" is missing`) }
  private needWord(word: string): void { if (!this.takeWord(word)) this.unexpected(`"${word}" is missing`) }
  private unexpected(why?: string): never {
    const { next } = this
    if (this.isWord('select', 'exists', 'with')) throw new Untold('query_inside')
    const found = next.is === 'end' ? 'it ends too early' : next.is === 'hole' ? 'a macro stands at a place where no value can be' : `"${next.text}" at character ${next.at + 1}`
    throw new Untold('not_readable', why ? `${why}, ${found}` : found)
  }
  private deeper<Of>(read: () => Of): Of {
    if (++this.depth > DEEPEST) throw new Untold('too_large')
    try { return read() } finally { this.depth-- }
  }

  whole(): Sql {
    const value = this.either()
    this.takeSign(';')
    if (this.next.is !== 'end') this.unexpected()
    return value
  }

  /** How many parts stand in a row. */
  private inRow(): () => void {
    let count = 1
    return () => { if (++count > LONGEST) throw new Untold('too_large') }
  }

  private either(): Sql {
    return this.deeper(() => {
      const more = this.inRow()
      let left = this.both()
      for (; this.takeWord('or'); more()) left = { is: 'logic', op: 'or', left, right: this.both() }
      return left
    })
  }
  private both(): Sql {
    const more = this.inRow()
    let left = this.opposite()
    for (; this.takeWord('and'); more()) left = { is: 'logic', op: 'and', left, right: this.opposite() }
    return left
  }
  private opposite(): Sql {
    return this.takeWord('not') ? this.deeper(() => ({ is: 'not', of: this.opposite() })) : this.asked()
  }

  /** A value with what is asked about it: `is null`, `in (…)`, `between … and …`, `like`, or a comparison. */
  private asked(): Sql {
    const more = this.inRow()
    let of = this.sum()
    for (;; more()) {
      const { next } = this
      if (next.is === 'sign' && Object.hasOwn(COMPARE, next.text)) { this.at++; of = { is: 'compare', op: COMPARE[next.text]!, left: of, right: this.sum() }; continue }
      if (this.takeSign('<=>')) { of = { is: 'same', left: of, right: this.sum() }; continue }
      if (this.takeWord('is')) {
        const isNot = this.takeWord('not')
        if (this.takeWord('distinct')) {
          this.needWord('from')
          const same: Sql = { is: 'same', left: of, right: this.sum() }
          of = isNot ? same : { is: 'not', of: same }
          continue
        }
        const asked: Sql = this.takeWord('null') ? { is: 'missing', of } : this.takeWord('true') ? { is: 'truth', of, value: true } : this.takeWord('false') ? { is: 'truth', of, value: false } : this.unexpected()
        of = isNot ? { is: 'not', of: asked } : asked
        continue
      }
      const isNot = this.isWord('not') && this.takeWord('not')
      let asked: Sql | null = null
      if (this.takeWord('in')) {
        this.needSign('(')
        const list: Sql[] = []
        do list.push(this.either()); while (this.takeSign(','))
        this.needSign(')')
        asked = { is: 'in', of, list }
      } else if (this.takeWord('between')) {
        const low = this.sum()
        this.needWord('and')
        asked = { is: 'between', of, low, high: this.sum() }
      } else if (this.takeWord('like')) asked = { is: 'like', of, pattern: this.sum() }
      else if (this.isWord('ilike')) throw new Untold('any_case')
      else if (this.isWord('rlike', 'regexp', 'similar', 'glob')) throw new Untold('function', (this.next as { text: string }).text.toLowerCase())
      if (this.isWord('escape')) this.unexpected()
      if (asked === null) { if (isNot) this.unexpected(); return of }
      of = isNot ? { is: 'not', of: asked } : asked
    }
  }

  private sum(): Sql {
    const more = this.inRow()
    let left = this.product()
    for (;; more()) {
      if (this.isSign('||')) throw new Untold('no_number')
      const op = this.isSign('+') ? '+' : this.isSign('-') ? '-' : null
      if (!op) return left
      this.at++
      left = { is: 'math', op, left, right: this.product() }
    }
  }
  private product(): Sql {
    const more = this.inRow()
    let left = this.signed()
    for (;; more()) {
      if (this.isSign('%')) throw new Untold('function', '%')
      const op = this.isSign('*') ? '*' : this.isSign('/') ? '/' : null
      if (!op) return left
      this.at++
      left = { is: 'math', op, left, right: this.signed() }
    }
  }
  private signed(): Sql {
    if (this.takeSign('-')) return this.deeper(() => ({ is: 'minus', of: this.signed() }))
    if (this.takeSign('+')) return this.deeper(() => this.signed())
    const more = this.inRow()
    let of = this.one()
    for (; this.takeSign('::'); more()) of = { is: 'cast', of, type: this.type() }
    if (this.isSign('[', ':', '.', '->')) throw new Untold('function', 'a part of a value')
    return of
  }

  private type(): string {
    const { next } = this
    if (next.is !== 'name') this.unexpected()
    this.at++
    let type = (next as { text: string }).text.toLowerCase()
    while (this.isWord('precision', 'varying', 'without', 'with', 'time', 'zone', 'local')) type += ` ${(this.tokens[this.at++] as { text: string }).text.toLowerCase()}`
    if (this.takeSign('(')) {
      const sizes: string[] = []
      do { const size = this.next; if (size.is !== 'number') this.unexpected(); sizes.push((size as { text: string }).text); this.at++ } while (this.takeSign(','))
      this.needSign(')')
      type += `(${sizes.join(',')})`
    }
    return type
  }

  private one(): Sql {
    const { next } = this
    switch (next.is) {
      case 'number': this.at++; return { is: 'number', text: next.text }
      case 'text': this.at++; return { is: 'text', text: next.text }
      case 'hole': this.at++; return { is: 'hole', at: next.hole }
      case 'sign':
        if (this.takeSign('(')) { const inside = this.either(); this.needSign(')'); return inside }
        if (this.takeSign('*')) return { is: 'star' }
        return this.unexpected()
      case 'end': return this.unexpected()
      case 'name': break
    }
    if (next.isQuoted) return this.named()
    const word = next.text.toLowerCase()
    const after = this.tokens[this.at + 1]!
    switch (word) {
      case 'true':
      case 'false': this.at++; return { is: 'yes', value: word === 'true' }
      case 'null': this.at++; return { is: 'nothing' }
      case 'case': this.at++; return this.deeper(() => this.case())
      case 'cast':
      case 'try_cast':
      case 'safe_cast':
        if (after.is !== 'sign' || after.text !== '(') break
        this.at += 2
        return this.deeper(() => {
          const of = this.either()
          this.needWord('as')
          const type = this.type()
          this.needSign(')')
          return { is: 'cast', of, type }
        })
      case 'date':
      case 'timestamp':
      case 'timestamp_ntz':
        // DATE '2026-01-31', and never a column that is called "date"
        if (after.is !== 'text') break
        this.at += 2
        return { is: 'day', text: after.text }
      case 'current_date':
      case 'current_timestamp':
        if (after.is === 'sign' && after.text === '(') break
        this.at++
        return { is: 'call', name: word, args: [] }
      case 'interval': if (after.is !== 'text' && after.is !== 'number') break; this.at += 2; return this.interval(after.text)
    }
    if (KEPT.has(word)) this.unexpected()
    return this.named()
  }

  /** `interval '30 days'`, `interval 30 days` and `interval '1' week`, as a number of days. */
  private interval(text: string): Sql {
    const [, size, inside] = /^\s*(\d{1,5})\s*([a-z]*)\s*$/i.exec(text) ?? []
    const word = this.next
    if (inside === '' && word.is === 'name') this.at++
    const unit = unitOf(inside || (word.is === 'name' ? word.text : ''))
    if (size === undefined || (unit !== 'day' && unit !== 'week')) throw new Untold('function', 'interval')
    return { is: 'call', name: 'interval', args: [{ is: 'number', text: String(Number(size) * (unit === 'week' ? 7 : 1)) }] }
  }

  private case(): Sql {
    const of = this.isWord('when') ? null : this.either()
    const when: { on: Sql; then: Sql }[] = []
    while (this.takeWord('when')) {
      const on = this.either()
      this.needWord('then')
      when.push({ on: of === null ? on : { is: 'compare', op: '==', left: of, right: on }, then: this.either() })
    }
    if (when.length === 0) this.unexpected('"when" is missing')
    const otherwise: Sql = this.takeWord('else') ? this.either() : { is: 'nothing' }
    this.needWord('end')
    return { is: 'case', when, otherwise }
  }

  private named(): Sql {
    const parts: Name[] = []
    for (;;) {
      const { next } = this
      if (next.is === 'sign' && next.text === '*' && parts.length > 0) { this.at++; return { is: 'star', of: parts.map(({ text }) => text).join('.') } }
      if (next.is !== 'name') this.unexpected()
      const { text, isQuoted } = next as Extract<Token, { is: 'name' }>
      parts.push(isQuoted ? { text, isQuoted } : { text })
      this.at++
      if (!this.isSign('.')) break
      this.at++
    }
    if (!this.isSign('(') || parts.at(-1)!.isQuoted) return { is: 'name', parts }
    this.at++
    return this.deeper(() => this.called(parts.map(({ text }) => text).join('.').toLowerCase()))
  }

  private called(name: string): Sql {
    const isDistinct = this.takeWord('distinct')
    if (!isDistinct) this.takeWord('all')
    const args: Sql[] = []
    if (!this.isSign(')')) {
      if (this.isWord('select', 'with')) throw new Untold('query_inside')
      // extract(year from ordered_at)
      if (name === 'extract' && this.next.is === 'name') {
        args.push({ is: 'text', text: (this.next as { text: string }).text })
        this.at++
        this.needWord('from')
      }
      do args.push(this.either()); while (this.takeSign(','))
    }
    if (this.isWord('order', 'separator', 'within')) throw new Untold('over_rows')
    this.needSign(')')
    // percentile_cont(0.9) within group (order by total): the value stands behind the share, and the largest first turns it round
    if (this.takeWord('within')) {
      if (args.length !== 1 || args[0]!.is !== 'number') throw new Untold('function', name)
      this.needWord('group')
      this.needSign('(')
      this.needWord('order')
      this.needWord('by')
      args.push(this.either())
      if (this.takeWord('desc')) args.push({ is: 'yes', value: true })
      else this.takeWord('asc')
      this.needSign(')')
    }
    let only: Sql | undefined
    if (this.takeWord('filter')) {
      this.needSign('(')
      this.needWord('where')
      only = this.either()
      this.needSign(')')
    }
    if (this.isWord('over')) throw new Untold('over_rows')
    // sum(a) fixed dimensions (b)
    if (this.isWord('fixed', 'include', 'exclude')) throw new Untold('by_group')
    return { is: 'call', name, args, ...(isDistinct ? { isDistinct } : {}), ...(only ? { only } : {}) }
  }
}

/** The tree of one formula or condition. It throws `Untold` with the reason. */
export function readSql(text: string, options: SqlOptions = {}): Sql {
  if (text.length > MOST_CHARACTERS) throw new Untold('too_large')
  if (text.trim() === '') throw new Untold('not_readable', 'it is empty')
  return new Reader(tokensOf(text, options)).whole()
}

type AnyName = Extract<Sql, { is: 'name' | 'hole' }>
/** The same formula with something else in the place of each name. */
export function withNames(sql: Sql, change: (name: AnyName) => Sql): Sql {
  if (sql.is === 'name' || sql.is === 'hole') return change(sql)
  if (sql.is === 'call') { const unit = unitAt(sql); return { ...sql, args: sql.args.map((arg, at) => (at === unit ? arg : withNames(arg, change))), ...(sql.only ? { only: withNames(sql.only, change) } : {}) } }
  const other = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(other)
    if (typeof value !== 'object' || value === null) return value
    return 'is' in value ? withNames(value as Sql, change) : Object.fromEntries(Object.entries(value).map(([key, one]) => [key, other(one)]))
  }
  return Object.fromEntries(Object.entries(sql).map(([key, value]) => [key, other(value)])) as unknown as Sql
}

const UNIT = /^(?:year|quarter|month|week|day|hour|minute|second|millisecond|microsecond|nanosecond)s?$|^(?:yy|yyyy|qq|q|mm|mon|wk|ww|dd|d|hh|mi|ss|ms|us|ns)$/i
/** Where the unit of `datediff(day, a, b)` stands. It is written as a name, and is none. */
function unitAt({ name, args }: Extract<Sql, { is: 'call' }>): number {
  const isUnit = (at: number): boolean => { const arg = args[at]; return arg?.is === 'name' && arg.parts.length === 1 && !arg.parts[0]!.isQuoted && UNIT.test(arg.parts[0]!.text) }
  if (/^(?:date_?diff|timestamp_?diff|date_?add|date_?sub|timestamp_?add)$/.test(name) && args.length === 3) return isUnit(0) ? 0 : isUnit(2) ? 2 : -1
  if (/^(?:date_part|extract|date_trunc)$/.test(name) && args.length === 2) return isUnit(0) ? 0 : name === 'date_trunc' && isUnit(1) ? 1 : -1
  return -1
}

/** The formula itself and everything that stands in it, from the left to the right. */
export function* partsIn(sql: Sql): Generator<Sql> {
  yield sql
  for (const [key, value] of Object.entries(sql)) {
    if (key === 'found') continue
    for (const part of Array.isArray(value) ? (value as unknown[]) : [value]) {
      if (typeof part !== 'object' || part === null) continue
      if ('is' in part) yield* partsIn(part as Sql)
      else if ('on' in part && 'then' in part) { yield* partsIn(part.on as Sql); yield* partsIn(part.then as Sql) }
    }
  }
}
