/** The signs and words of a text in SQL, as each kind of database reads them. */
import type { SqlDatabase } from './words.ts'

export interface Token {
  /** `word`: in small letters. `name`: one in the quotes of the database. `text`: in single quotes, or in the other forms of the database. */
  kind: 'word' | 'name' | 'text' | 'number' | 'param' | 'sign' | 'end'
  text: string
  at: number
  /** On another line than the one before it. */
  isNewLine: boolean
  /** A `name` without quotes that can be nothing else, such as `if` in `if.active` for MySQL. */
  isBare?: true
}

/** What is wrong with a text, and where. */
export class SqlProblem extends Error {
  readonly at: number

  constructor(at: number, message: string) {
    super(message)
    this.at = at
  }
}

const WORD: Readonly<Record<SqlDatabase, RegExp>> = {
  postgres: /[\p{L}_][\p{L}\p{N}_$]*/uy,
  sqlserver: /(?:##?|\$)?[\p{L}_][\p{L}\p{N}_@$#]*/uy,
  mysql: /[\p{L}_$][\p{L}\p{N}_$]*/uy,
  mariadb: /[\p{L}_$][\p{L}\p{N}_$]*/uy,
  oracle: /\p{L}[\p{L}\p{N}_$#]*/uy,
}
const PARAM: Readonly<Record<SqlDatabase, RegExp>> = {
  postgres: /\$\d+/y,
  sqlserver: /@@?[\p{L}\p{N}_@$#]+/uy,
  mysql: /\?|@@?(?:[\p{L}\p{N}_.$]+|`[^`]*`|'[^']*'|"[^"]*")(?:\.(?:`[^`]*`|[\p{L}\p{N}_$]+))*/uy,
  mariadb: /\?|@@?(?:[\p{L}\p{N}_.$]+|`[^`]*`|'[^']*'|"[^"]*")(?:\.(?:`[^`]*`|[\p{L}\p{N}_$]+))*/uy,
  oracle: /:(?:[\p{L}\p{N}][\p{L}\p{N}_$#]*|"[^"]+")/uy,
}
const NUMBER = /0x[0-9a-f_]+|0b[01_]+|0o[0-7_]+|(?:\d+(?:_\d+)*(?:\.(?!\.)(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:e[+-]?\d+(?:_\d+)*)?/iy
const MONEY = /[$€£]\s?\d[\d,]*(?:\.\d+)?/y
const CHARACTER_SET = /_[a-z0-9]+\s*(?=['"]|0[xb][\da-f]|[xb]')/iy
const SPACE = /\s+/y
/** Looks like a space, or like nothing, and only SQL Server takes it for one. It comes with a text that somebody copied out of a page or a letter. */
const STRANGE_SPACE = /[^\S \t\n\v\f\r]|[\u200b-\u200d\u2060]/
const ESCAPE = /\{\s*(?:date|timestamp|time|d|ts?|fn|oj)\b/iy
const ANY_NAME = /[\p{L}\p{N}_$]+/uy
const NAME_WITH_DIGIT = /(?!0[xb][\da-f]+(?![\p{L}\p{N}_$])|\d+e\d+(?![\p{L}\p{N}_$])|\d+e[+-]\d)\d+[\p{L}_$][\p{L}\p{N}_$]*/iuy
const NAME_BEFORE_POINT = /[\p{L}_$][\p{L}\p{N}_$]*(?=\.[\p{L}_$`])/uy
/** The longest one first. */
const SIGNS: Readonly<Record<Exclude<SqlDatabase, 'postgres'>, RegExp>> = {
  sqlserver: /::|<\s*=|>\s*=|<\s*>|!\s*=|!\s*<|!\s*>|<<|>>|\|\|=?|[+\-*/%&|^]=|[-+*/%<>=&|^~(),;.:]/y,
  mysql: /<=>|->>|->|<<|>>|<=|>=|<>|!=|:=|&&|\|\||[-+*/%<>=&|^~!(),;.:{}]/y,
  mariadb: /<=>|<<|>>|<=|>=|<>|!=|:=|&&|\|\||[-+*/%<>=&|^~!(),;.:{}]/y,
  oracle: /<=>|<->|=>|<=|>=|<>|!=|\^=|~=|:=|\|\||\.\.|[-+*/<>=(),;.:@%|?{}[\]]/y,
}
const OPERATOR = /[-+*/<>=~!@#%^&|`?]+/y
const OTHER_SIGN = /::|:=|\.\.|[(),;.:[\]]/y
/** The quotes in which this database takes no name, and which one it has. */
const FOREIGN: ReadonlyArray<readonly [sign: string, here: readonly SqlDatabase[], say: Readonly<Partial<Record<SqlDatabase, string>>>]> = [
  ['`', ['postgres', 'sqlserver', 'oracle'], { postgres: 'Write a name in double quotes', sqlserver: 'Write a name in [square brackets]', oracle: 'Write a name in double quotes' }],
  ['[', ['mysql', 'mariadb', 'oracle'], { mysql: 'Write a name in `backticks`', mariadb: 'Write a name in `backticks`', oracle: 'Write a name in double quotes' }],
  ['{', ['postgres', 'sqlserver', 'oracle'], { postgres: 'Write a parameter as $1', sqlserver: 'Write a parameter as @name', oracle: 'Write a parameter as :name' }],
  ['?', ['sqlserver', 'oracle'], { sqlserver: 'Write a parameter as @name', oracle: 'Write a parameter as :name' }],
  ['$', ['oracle'], { oracle: 'Write a parameter as :name' }],
  ['@', ['postgres'], { postgres: 'Write a parameter as $1' }],
  ['#', ['oracle', 'postgres'], { oracle: 'A comment begins with two hyphens', postgres: 'A comment begins with two hyphens' }],
]

export function tokensOf(sql: string, database: SqlDatabase): Token[] {
  const tokens: Token[] = []
  const isMy = database === 'mysql' || database === 'mariadb'
  const [word, param, sign] = [WORD[database], PARAM[database], database === 'postgres' ? OTHER_SIGN : SIGNS[database]]
  let at = 0
  let isNewLine = false
  /** How many `{d '…'}` are open. */
  let escapes = 0
  const match = (what: RegExp): string | null => {
    what.lastIndex = at
    return what.exec(sql)?.[0] ?? null
  }
  const add = (kind: Token['kind'], text: string, length: number) => {
    tokens.push({ kind, text, at, isNewLine })
    at += length
    isNewLine = false
  }
  /** Behind the quote that ends what begins at `from`. */
  const behind = (from: number, quote: string, hasBackslash: boolean, what: string): number => {
    for (let i = from; i < sql.length; i++) {
      if (hasBackslash && sql[i] === '\\') i++
      else if (sql[i] === quote) {
        if (sql[i + 1] !== quote) return i + 1
        i++
      }
    }
    throw new SqlProblem(at, `${what} begins here and does not end. Its end is ${quote}, and one inside it is written twice.`)
  }

  while (at < sql.length) {
    const space = match(SPACE)
    if (space !== null) {
      const strange = database === 'sqlserver' && !space.includes('\ufeff') ? -1 : space.search(STRANGE_SPACE)
      if (strange >= 0) throw new SqlProblem(at + strange, 'A space stands here that is no ordinary one. It often comes with a text that was copied: write an ordinary space.')
      isNewLine ||= space.includes('\n')
      at += space.length
      continue
    }
    const [here, next] = [sql[at]!, sql[at + 1]]
    if ((here === '-' && next === '-' && (!isMy || /^(?:\s|$)/.test(sql.slice(at + 2, at + 3)))) || (here === '#' && isMy)) {
      const end = sql.indexOf('\n', at)
      at = end < 0 ? sql.length : end
      continue
    }
    if (here === '/' && next === '*') {
      at = behindComment(sql, at, database === 'postgres' || database === 'sqlserver')
      continue
    }
    if (here === "'") {
      add('text', 'text', behind(at + 1, "'", isMy, 'A text') - at)
      continue
    }
    if (here === '"') {
      add(isMy ? 'text' : 'name', 'name', behind(at + 1, '"', isMy, isMy ? 'A text' : 'A name') - at)
      continue
    }
    if (here === '`' && isMy) {
      add('name', 'name', behind(at + 1, '`', false, 'A name') - at)
      continue
    }
    if (here === '[' && database === 'sqlserver') {
      add('name', 'name', behind(at + 1, ']', false, 'A name') - at)
      continue
    }
    if (database === 'postgres' && /^u&"/i.test(sql.slice(at, at + 3))) {
      add('name', 'name', behind(at + 3, '"', false, 'A name') - at)
      at += /^\s+uescape\s+'[^']'/i.exec(sql.slice(at, at + 200))?.[0].length ?? 0
      continue
    }
    // `_utf8mb4 0xC3A6`: how the text behind it is written
    if (isMy && here === '_') {
      const set = match(CHARACTER_SET)
      if (set !== null) {
        at += set.length
        continue
      }
    }
    // `{d '2026-01-31'}`, `{ts '…'}` and `{fn now()}` of ODBC, which these three read themselves: brackets around a value
    if (here === '{' && (isMy || database === 'sqlserver')) {
      const escape = match(ESCAPE)
      if (escape !== null) {
        escapes++
        add('sign', '(', escape.length)
        continue
      }
    }
    if (here === '}' && escapes > 0) {
      escapes--
      add('sign', ')', 1)
      continue
    }
    if (isMy) {
      // `if.active` and `2fa.id`: what stands before a point, or behind one, is always a name, also `t.1st`. And a name may begin with a digit
      const last = tokens.at(-1)
      const isBehindPoint = last?.kind === 'sign' && last.text === '.' && last.at === at - 1 && ['name', 'word'].includes(tokens.at(-2)?.kind ?? '')
      const own = match(isBehindPoint ? ANY_NAME : NAME_WITH_DIGIT) ?? (/[\p{L}_$]/u.test(here) ? match(NAME_BEFORE_POINT) : null)
      if (own !== null) {
        add('name', own.toLowerCase(), own.length)
        tokens.at(-1)!.isBare = true
        continue
      }
    }
    const special = specialText(sql, at, database)
    if (special) {
      if (special.length === null) throw new SqlProblem(at, 'A text begins here and does not end.')
      // the ones of PostgreSQL and MySQL with a backslash in front of a quote
      const isUnicode = database === 'postgres' && /^u&/i.test(sql.slice(at, at + 2))
      add('text', 'text', special.quoteAt === undefined ? special.length : behind(special.quoteAt + 1, "'", special.hasBackslash, 'A text') - at)
      // `U&'d!0061t' UESCAPE '!'`
      if (isUnicode) at += /^\s+uescape\s+'[^']'/i.exec(sql.slice(at, at + 200))?.[0].length ?? 0
      continue
    }
    if (database === 'sqlserver') {
      const money = match(MONEY)
      if (money !== null) {
        add('number', money, money.length)
        continue
      }
    }
    const value = match(param)
    if (value !== null) {
      add('param', value, value.length)
      continue
    }
    const number = match(NUMBER)
    if (number !== null) {
      const after = sql[at + number.length]
      if (database === 'postgres' && after !== undefined && /[\p{L}_]/u.test(after)) throw new SqlProblem(at, 'Letters stand directly behind a number. A name does not begin with a digit.')
      const suffix = database === 'oracle' && after !== undefined && /^[dfDF](?![\p{L}\p{N}_$#])/u.test(sql.slice(at + number.length, at + number.length + 2)) ? 1 : 0
      add('number', number, number.length + suffix)
      continue
    }
    const name = match(word)
    if (name !== null) {
      add('word', name.toLowerCase(), name.length)
      continue
    }
    const foreign = FOREIGN.find(([one, where]) => one === here && where.includes(database))
    if (foreign && !(database === 'postgres' && (here === '@' || here === '#') && !/[\p{L}]/u.test(next ?? ''))) throw new SqlProblem(at, `The sign ${here} does not belong here. ${foreign[2][database]!}.`)
    if (database === 'postgres') {
      const operator = match(OPERATOR)
      if (operator !== null) {
        const own = ownOperator(operator)
        add('sign', own, own.length)
        continue
      }
    }
    const one = match(sign)
    if (one === null) throw new SqlProblem(at, /[\p{C}\p{Z}]/u.test(here) ? 'A sign stands here that nobody sees. It often comes with a text that was copied: take it out.' : `The sign ${here} has no meaning here.`)
    // SQL Server takes `> =` for `>=`
    add('sign', one.replace(/\s+/g, ''), one.length)
  }
  tokens.push({ kind: 'end', text: '', at: sql.length, isNewLine })
  return tokens
}

/** PostgreSQL ends an operator before a comment, and before a last + or - that belongs to the next value: `a=-1`. */
function ownOperator(all: string): string {
  const comment = all.search(/--|\/\*/)
  let operator = comment > 0 ? all.slice(0, comment) : all
  if (!/[~!@#%^&|`?]/.test(operator)) while (operator.length > 1 && /[+-]$/.test(operator)) operator = operator.slice(0, -1)
  return operator
}

function behindComment(sql: string, from: number, isNested: boolean): number {
  const mark = /\/\*|\*\//g
  mark.lastIndex = from + 2
  let depth = 1
  for (let found = mark.exec(sql); found; found = mark.exec(sql)) {
    if (found[0] === '*/') depth--
    else if (isNested) depth++
    if (depth === 0) return mark.lastIndex
  }
  throw new SqlProblem(from, 'A comment begins here and does not end. Its end is */.')
}

const CLOSING: Readonly<Record<string, string>> = { '[': ']', '(': ')', '{': '}', '<': '>' }

/** A text with letters before its quote, or in the other quotes of a database: `N'…'`, `E'…'`, `$$…$$`, `q'[…]'`. `length` null: it has no end. */
function specialText(sql: string, at: number, database: SqlDatabase): { length: number | null; quoteAt?: undefined } | { length: 0; quoteAt: number; hasBackslash: boolean } | null {
  const rest = sql.slice(at, at + 80)
  if (database === 'postgres') {
    const tag = /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u.exec(rest)?.[0]
    if (tag !== undefined) {
      const end = sql.indexOf(tag, at + tag.length)
      return { length: end < 0 ? null : end + tag.length - at }
    }
  }
  if (database === 'oracle') {
    const quoted = /^n?q'(\S)/i.exec(rest)
    if (quoted) {
      const end = sql.indexOf(`${CLOSING[quoted[1]!] ?? quoted[1]!}'`, at + quoted[0].length)
      return { length: end < 0 ? null : end + 2 - at }
    }
  }
  const before = database === 'postgres' ? /^(?:[enbx]|u&)'/i.exec(rest) : database === 'mysql' || database === 'mariadb' ? /^[nbx]'/i.exec(rest) : /^n'/i.exec(rest)
  if (!before) return null
  const isMy = database === 'mysql' || database === 'mariadb'
  return { length: 0, quoteAt: at + before[0].length - 1, hasBackslash: isMy || /^e/i.test(before[0]) }
}
