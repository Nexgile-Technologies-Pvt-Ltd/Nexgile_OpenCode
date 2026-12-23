/**
 * The routines of a database as text that can be compared (DBR-1.2): procedures, functions, triggers and packages, out of
 * an export's object or out of a file of a repository, each with a sign of its text.
 *
 * Two routines have the same sign when they do the same by their text. A database does not give a routine back as it was
 * written: PostgreSQL writes its head anew, MySQL takes the comments out of it, Oracle keeps what stands behind CREATE. So
 * these do not count:
 *
 * - spaces, line ends, and capital or small letters outside of strings;
 * - comments in the head, before the body starts (one in the body does count: someone wrote it there);
 * - how it is made (`create or replace`, `create or alter`, `alter`, `definer = …`), quotes around names, the routine's
 *   own schema in front of names, its name again behind the last `end`, and the last `;`;
 * - in the heads of PostgreSQL, MySQL and Db2, where the database writes them anew: the order of the properties, the ones
 *   that are the default, and two names of one type (`int` and `integer`).
 *
 * It is no parser. A routine it reads wrongly is one line too many in a list for people, and never changes anything.
 * Browser-safe and free of Node imports. The text comes from outside: every loop goes forward over it once.
 */

export type RoutineKind = 'procedure' | 'function' | 'trigger' | 'package' | 'package body'

export interface Routine {
  kind: RoutineKind
  /** As its statement writes it; null where it names none. In small letters, as every name here. */
  schema: string | null
  name: string
  /** The table of a trigger, without its schema. */
  on?: string
  /** 1-based, of the line where the statement starts and the one where it ends. */
  line: number
  endLine: number
  /** Its arguments, to tell routines of one name apart. */
  args: string
  /** The sign when names of `schema` stand without it; `schema` is the routine's own where the statement names none. */
  sign(schema: string | null): string
}

// ── words ───────────────────────────────────────────────────────────────────

interface Word {
  /** `word`: a keyword or name; `name`: a quoted name; `text`: a string; `note`: a comment; `mark`: one character; `end`: a line that ends a unit. */
  type: 'word' | 'name' | 'text' | 'note' | 'mark' | 'end'
  /** What is compared: in small letters outside of strings. */
  value: string
  line: number
  /** The line of its last character. */
  endLine: number
  /** What is inside a string that PostgreSQL can take as a body. */
  inside?: string
}

const WORD_RE = /[\p{L}_#@$][\p{L}\p{N}\p{M}_$#@]*/uy
const NUMBER_RE = /\d+(?:\.\d+)?(?:e[+-]?\d+)?\w*/iy
const DOLLAR_RE = /\$(?:[\p{L}_][\p{L}\p{N}_]{0,60})?\$/uy
const PLAIN_NAME_RE = /^[\p{L}_#@][\p{L}\p{N}\p{M}_$#@]*$/u
const Q_CLOSE: Readonly<Record<string, string>> = { '[': ']', '(': ')', '{': '}', '<': '>' }
/** A file with more words than this is no file of routines that a person wrote. */
const MAX_WORDS = 2_000_000

const oneSpace = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The words of a text. `delimiter` lines of MySQL's client are read, and what they name ends a unit. */
function wordsOf(text: string, firstLine = 1): Word[] {
  const out: Word[] = []
  let line = firstLine
  let at = 0
  let delimiter: string | null = null
  /** Ends that are nowhere in the rest of the text: not looked for again. */
  const missing = new Set<string>()
  const find = (end: string, from: number): number => {
    if (missing.has(end)) return -1
    const i = text.indexOf(end, from)
    if (i < 0 && missing.size < 64) missing.add(end)
    return i
  }
  const push = (type: Word['type'], value: string, to: number, inside?: string): void => {
    const start = line
    for (let i = text.indexOf('\n', at); i >= 0 && i < to; i = text.indexOf('\n', i + 1)) line++
    out.push({ type, value, line: start, endLine: line, ...(inside === undefined ? {} : { inside }) })
    at = to
  }
  /** The end of a string that opens at `from`, behind its closing quote; -1 without one. */
  const stringEnd = (from: number, backslash: boolean): number => {
    for (let i = from; ;) {
      const quote = find("'", i)
      if (quote < 0) return -1
      if (text[quote + 1] === "'") i = quote + 2
      else if (backslash && text[quote - 1] === '\\' && text[quote - 2] !== '\\') i = quote + 1
      else return quote + 1
    }
  }
  const lineEnd = (from: number): number => {
    const i = text.indexOf('\n', from)
    return i < 0 ? text.length : i
  }
  const startsLine = (): boolean => {
    let i = at - 1
    while (i >= 0 && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r')) i--
    return i < 0 || text[i] === '\n'
  }

  while (at < text.length && out.length < MAX_WORDS) {
    const c = text[at]!
    if (c === '\n') {
      line++
      at++
      continue
    }
    if (c.trim() === '') {
      at++
      continue
    }
    if (delimiter !== null && text.startsWith(delimiter, at)) {
      push('end', delimiter, at + delimiter.length)
      continue
    }
    const next = text[at + 1]
    if (c === '-' && next === '-') {
      const end = lineEnd(at)
      // Db2's command line processor: `--#SET TERMINATOR @`
      const set = /^--#set\s+terminator\s+(\S{1,4})\s*$/i.exec(text.slice(at, Math.min(end, at + 80)).trimEnd())
      if (set) delimiter = set[1] === ';' ? null : set[1]!
      push('note', oneSpace(text.slice(at + 2, end)), end)
      continue
    }
    if (c === '/' && next === '*') {
      const end = find('*/', at + 2)
      push('note', oneSpace(text.slice(at + 2, end < 0 ? text.length : end)), end < 0 ? text.length : end + 2)
      continue
    }
    if (startsLine()) {
      const end = lineEnd(at)
      const whole = text.slice(at, Math.min(end, at + 80)).trim()
      // SQL*Plus's `/`, sqlcmd's GO, and the `@` that many Db2 scripts end a unit with
      if (whole === '/' || whole === '@' || /^go(?:\s+\d+)?;?$/i.test(whole)) {
        push('end', whole, end)
        continue
      }
      const set = /^delimiter\s+(\S{1,16})$/i.exec(whole)
      if (set) {
        delimiter = set[1] === ';' ? null : set[1]!
        push('end', 'delimiter', end)
        continue
      }
    }
    if (c === "'") {
      const before = out.at(-1)
      const end = stringEnd(at + 1, before?.value === 'e' && text[at - 1]?.toLowerCase() === 'e')
      const to = end < 0 ? lineEnd(at) : end
      push('text', text.slice(at, to), to, text.slice(at + 1, end < 0 ? to : to - 1).replace(/''/g, "'"))
      continue
    }
    if (c === '$') {
      DOLLAR_RE.lastIndex = at
      const open = DOLLAR_RE.exec(text)?.[0]
      // Oracle writes `$$PLSQL_UNIT` where PostgreSQL opens a string with `$$`
      const end = open !== undefined && !(open === '$$' && /^PLSQL_/i.test(text.slice(at + 2, at + 8))) ? find(open, at + open.length) : -1
      if (end >= 0) {
        const inside = text.slice(at + open!.length, end)
        push('text', `'${inside.replace(/'/g, "''")}'`, end + open!.length, inside)
        continue
      }
    }
    if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c
      let end = text.indexOf(close, at + 1)
      // a doubled quote is one of the name's own
      while (end > 0 && end - at <= 260 && text[end + 1] === close) end = text.indexOf(close, end + 2)
      const inside = end > at && end - at <= 260 ? text.slice(at + 1, end) : ''
      if (inside !== '' && !inside.includes('\n') && (c !== '[' || PLAIN_NAME_RE.test(inside) || inside.includes(' '))) {
        const name = inside.toLowerCase()
        push('name', PLAIN_NAME_RE.test(name) ? name : `"${name}"`, end + 1)
        continue
      }
    }
    WORD_RE.lastIndex = at
    let word = WORD_RE.exec(text)?.[0]
    if (word !== undefined) {
      // `end@`: Db2 scripts end a unit so, also without a line that says it (`db2 -td@`)
      const cut = delimiter === null ? -1 : word.indexOf(delimiter)
      if (cut > 0) word = word.slice(0, cut)
      else if (/^end@$/i.test(word) && (text[at + 4] ?? '').trim() === '') {
        push('word', 'end', at + 3)
        push('end', '@', at + 1)
        continue
      }
      const quoteAt = at + word.length
      // Oracle's `q'[…]'`
      if (text[quoteAt] === "'" && /^n?q$/i.test(word)) {
        const open = text[quoteAt + 1] ?? ''
        const end = open.trim() ? find(`${Q_CLOSE[open] ?? open}'`, quoteAt + 2) : -1
        if (end >= 0) {
          const inside = text.slice(quoteAt + 2, end)
          push('text', `'${inside.replace(/'/g, "''")}'`, end + 2, inside)
          continue
        }
      }
      push('word', word.toLowerCase(), quoteAt)
      continue
    }
    NUMBER_RE.lastIndex = at
    const number = NUMBER_RE.exec(text)?.[0]
    push('mark', (number ?? String.fromCodePoint(text.codePointAt(at)!)).toLowerCase(), at + (number ?? String.fromCodePoint(text.codePointAt(at)!)).length)
  }
  return out
}

// ── statements ──────────────────────────────────────────────────────────────

const ROUTINE_WORDS: Readonly<Record<string, RoutineKind>> = { procedure: 'procedure', proc: 'procedure', function: 'function', trigger: 'trigger', package: 'package' }
/** What may stand between CREATE and the kind. */
const BEFORE_KIND: ReadonlySet<string> = new Set(['or', 'replace', 'alter', 'editionable', 'noneditionable', 'constraint', 'temp', 'temporary', 'aggregate'])
/** Words that open what `end` closes. */
const NOT_A_BLOCK: ReadonlySet<string> = new Set(['tran', 'transaction', 'distributed', 'dialog', 'conversation', 'work'])
const LOOPS: ReadonlySet<string> = new Set(['if', 'loop', 'while', 'repeat', 'for'])
/** What the transition table or row of a trigger is named with: `referencing new as n`. */
const REFERENCES: ReadonlySet<string> = new Set(['new', 'old', 'parent', 'new_table', 'old_table', 'table', 'row'])
/** How many words of a head are read. */
const HEAD_WORDS = 4_000

const isName = (w: Word | undefined): boolean => w !== undefined && (w.type === 'word' || w.type === 'name')
const isWord = (w: Word | undefined, value: string): boolean => w !== undefined && w.type === 'word' && w.value === value

interface Statement {
  kind: RoutineKind
  schema: string | null
  name: string
  /** Of the words: where the statement starts, the first behind the name, and the first behind the statement. */
  start: number
  afterName: number
  end: number
}

/** The name at `i` (without comments between its parts) and the word behind it. */
function nameAt(words: readonly Word[], i: number): { parts: string[]; next: number } | null {
  const parts: string[] = []
  for (; parts.length < 4 && isName(words[i]); i++) {
    parts.push(words[i]!.value)
    if (words[i + 1]?.value !== '.' || !isName(words[i + 2])) return { parts, next: i + 1 }
    i++
  }
  return parts.length > 0 ? { parts, next: i } : null
}

/** What the body starts with, at `i`, and how the statement is ended. */
function bodyAt(words: readonly Word[], from: number, kind: RoutineKind): { at: number; until: 'semicolon' | 'block' | 'unit' } {
  let depth = 0
  const stop = Math.min(words.length, from + HEAD_WORDS)
  for (let i = from; i < stop; i++) {
    const w = words[i]!
    if (w.type === 'end') return { at: i, until: 'unit' }
    if (w.value === '(' && w.type === 'mark') depth++
    else if (w.value === ')' && w.type === 'mark') depth--
    if (depth > 0) continue
    if (w.type === 'mark' && w.value === ';') return { at: i, until: 'semicolon' }
    if (w.type !== 'word') continue
    if (w.value === 'as' || w.value === 'is') {
      if (kind === 'trigger' && w.value === 'as' && REFERENCES.has(words[i - 1]?.value ?? '')) continue
      const body = nextReal(words, i + 1)
      // PostgreSQL gives the body as a string
      return words[body]?.type === 'text' ? { at: i, until: 'semicolon' } : { at: i, until: 'unit' }
    }
    if (w.value === 'declare') return { at: i, until: 'unit' }
    if (w.value === 'begin') return { at: i, until: 'block' }
  }
  return { at: stop, until: 'unit' }
}

const nextReal = (words: readonly Word[], i: number): number => {
  while (words[i]?.type === 'note') i++
  return i
}

/** Whether a routine's statement starts at `i`; its kind and the first word behind the kind. */
function routineAt(words: readonly Word[], i: number): { kind: RoutineKind; next: number } | null {
  const first = words[i]
  if (!isWord(first, 'create') && !isWord(first, 'alter')) return null
  if (isWord(words[i - 1], 'grant') || isWord(words[i - 1], 'or') || words[i - 1]?.value === ',') return null
  let at = nextReal(words, i + 1)
  if (first!.value === 'create') {
    // MySQL: `create definer = `x`@`y` procedure p`
    for (let loose = 0, n = 0; n < 24 && at < words.length; n++) {
      const w = words[at]!
      if (w.type === 'word' && w.value in ROUTINE_WORDS) break
      if (w.type === 'word' && w.value === 'definer') loose = 8
      else if (!(w.type === 'word' && BEFORE_KIND.has(w.value)) && loose-- <= 0) return null
      at = nextReal(words, at + 1)
    }
  }
  const word = words[at]
  if (word?.type !== 'word' || !(word.value in ROUTINE_WORDS)) return null
  let kind = ROUTINE_WORDS[word.value]!
  at = nextReal(words, at + 1)
  if (kind === 'package' && isWord(words[at], 'body')) {
    kind = 'package body'
    at = nextReal(words, at + 1)
  }
  if (isWord(words[at], 'if')) at = nextReal(words, at + 3)
  // `alter trigger t disable`, `alter function f owner to x` change no text; T-SQL's `alter procedure p as` does
  if (first!.value === 'alter') {
    const name = nameAt(words, at)
    if (!name || kind === 'package' || kind === 'package body') return null
    const body = bodyAt(words, name.next, kind)
    if (body.until !== 'unit' || !isWord(words[body.at], 'as')) return null
  }
  return { kind, next: at }
}

/** Where the statement ends whose body starts at `at`: the first word behind it. */
function endOf(words: readonly Word[], at: number, until: 'semicolon' | 'block' | 'unit'): number {
  if (until === 'unit') {
    for (let i = at; i < words.length; i++) {
      if (words[i]!.type === 'end') return i
      // a file of units without a line that ends them
      if (i > at && words[i - 1]!.value === ';' && routineAt(words, i)) return i
    }
    return words.length
  }
  let depth = 0
  for (let i = at; i < words.length; i++) {
    const w = words[i]!
    if (w.type === 'end') return i
    if (until === 'semicolon') {
      if (w.type !== 'mark') continue
      if (w.value === '(') depth++
      else if (w.value === ')') depth--
      else if (w.value === ';' && depth <= 0) return i + 1
      continue
    }
    if (w.type !== 'word' || words[i - 1]?.value === '.') continue
    if (w.value === 'case' || (w.value === 'begin' && !NOT_A_BLOCK.has(words[i + 1]?.value ?? ''))) depth++
    else if (w.value === 'end') {
      const what = words[i + 1]
      if (what?.type === 'word' && LOOPS.has(what.value)) {
        i++
        continue
      }
      if (isWord(what, 'case')) i++
      if (--depth > 0) continue
      // `end check_credit;`
      let next = i + 1
      if (isName(words[next]) && words[next]!.line === w.line && words[next + 1]?.value === ';') next++
      return words[next]?.value === ';' ? next + 1 : next
    }
  }
  return words.length
}

function statementsOf(words: readonly Word[]): Statement[] {
  const out: Statement[] = []
  for (let i = 0; i < words.length; i++) {
    const inModule = moduleAt(words, i)
    const found = inModule ?? routineAt(words, i)
    if (!found) continue
    const name = nameAt(words, found.next)
    if (!name) continue
    const body = bodyAt(words, name.next, found.kind)
    const end = Math.max(endOf(words, body.at, body.until), name.next)
    const own = name.parts.at(-1)!
    const named = inModule ? { schema: inModule.schema, name: `${inModule.module}.${own}` } : { schema: name.parts.at(-2) ?? null, name: own }
    out.push({ kind: found.kind, ...named, start: i, afterName: name.next, end })
    i = end - 1
  }
  return out
}

/** Db2's routine of a module: `alter module sales.api publish procedure hello() …`, whose name is `api.hello`. */
function moduleAt(words: readonly Word[], i: number): { kind: RoutineKind; next: number; schema: string | null; module: string } | null {
  if (!isWord(words[i], 'alter') || !isWord(words[i + 1], 'module')) return null
  const module = nameAt(words, i + 2)
  if (!module || !(isWord(words[module.next], 'publish') || isWord(words[module.next], 'add'))) return null
  const kind = words[module.next + 1]
  if (!isWord(kind, 'procedure') && !isWord(kind, 'function')) return null
  return { kind: kind!.value as RoutineKind, next: module.next + 2, schema: module.parts.at(-2) ?? null, module: module.parts.at(-1)! }
}

// ── what is compared ────────────────────────────────────────────────────────

/** Two names of one type, in the heads that a database writes anew. */
const TYPES: ReadonlyArray<readonly [string, string]> = [
  ['timestamp with time zone', 'timestamptz'], ['timestamp without time zone', 'timestamp'], ['time with time zone', 'timetz'], ['time without time zone', 'time'],
  ['double precision', 'double'], ['character varying', 'varchar'], ['national character varying', 'nvarchar'], ['bit varying', 'varbit'],
  ['integer', 'int'], ['int4', 'int'], ['int8', 'bigint'], ['int2', 'smallint'], ['bool', 'boolean'], ['character', 'char'], ['bpchar', 'char'],
  ['decimal', 'numeric'], ['dec', 'numeric'], ['float8', 'double'], ['float4', 'real'], ['tinyint ( 1 )', 'boolean'],
]
const TYPE_RE = new RegExp(` (?:${TYPES.map(([long]) => long.replace(/[()]/g, '\\$&')).join('|')})(?= )`, 'g')
const TYPE_OF = new Map(TYPES.map(([long, short]) => [` ${long}`, ` ${short}`]))

/** Words that start a property of a routine's head in PostgreSQL, MySQL or Db2. */
const PROPERTY: ReadonlySet<string> = new Set([
  'returns', 'language', 'immutable', 'stable', 'volatile', 'leakproof', 'not', 'called', 'strict', 'security', 'external', 'parallel', 'cost', 'rows', 'support', 'set', 'window', 'transform',
  'deterministic', 'contains', 'no', 'reads', 'modifies', 'sql', 'comment', 'specific', 'inherit', 'fenced', 'threadsafe', 'result', 'dynamic', 'old', 'new', 'autonomous', 'commit',
])
/** Words that go on with the property before them. */
const GOES_ON: Readonly<Record<string, ReadonlySet<string>>> = {
  external: new Set(['security']), not: new Set(['leakproof', 'deterministic', 'fenced', 'threadsafe']), no: new Set(['sql', 'external']), contains: new Set(['sql']), sql: new Set(['security']),
  returns: new Set(['set']), language: new Set(['sql']), dynamic: new Set(['result']), old: new Set(['savepoint']), new: new Set(['savepoint']),
}
/** Properties that a routine has when nobody writes them, and MySQL's comment. */
const DEFAULTS_RE = /^(?:volatile|called on null input|(?:external )?security invoker|parallel unsafe|cost 100|rows 1000|not leakproof|not deterministic|contains sql|sql security definer|language sql|comment .*|external action|called on null|old savepoint level|inherit special registers|not fenced|specific .*)$/

/** Joins words with one space, so that no space and no line end of the source counts. */
const join = (words: readonly string[]): string => words.join(' ')

/** The properties of a head, each once, sorted. */
function properties(head: readonly Word[]): string {
  const parts: string[][] = []
  let depth = 0
  for (const w of head) {
    if (w.value === '(') depth++
    const last = parts.at(-1)
    if (depth === 0 && w.type === 'word' && PROPERTY.has(w.value) && !(last !== undefined && GOES_ON[last.at(-1)!]?.has(w.value))) parts.push([w.value])
    else if (last) last.push(w.type === 'text' && last[0] === 'language' ? (w.inside ?? '').toLowerCase() : w.value)
    else parts.push([w.value])
    if (w.value === ')') depth--
  }
  return parts
    .map(part => (part[0] === 'set' ? join(part).replace(/ to /, ' = ').replace(/['"]/g, '') : join(part)).replace(/^returns null on null input$/, 'strict'))
    .filter(part => !DEFAULTS_RE.test(part))
    .sort()
    .join(' | ')
}

/** Arguments and return types with one name for each type, without lengths (a database may leave them out) and casts. */
function typed(text: string): string {
  return ` ${text} `
    .replace(/ : : [\p{L}_]+(?: varying| precision)?(?: \( \d+(?: , \d+)? \))?(?: \[ \])*/gu, '')
    .replace(TYPE_RE, m => TYPE_OF.get(m) ?? m)
    .replace(/ (varchar|char|numeric|int|bigint|smallint|time|timestamp|timestamptz|nvarchar|varbit) \( \d+(?: , \d+)? \)/g, ' $1')
    .replace(/ (?:charset|character set|collate) \S+/g, '')
    .replace(/([(,]) in /g, '$1 ')
    .replace(/ default /g, ' = ')
    .trim()
}

/** The words of a body without the last `;`, and without the routine's name behind its last `end`. */
function bodyWords(words: readonly Word[], name: string): Word[] {
  let end = words.length
  while (end > 0 && (words[end - 1]!.value === ';' || words[end - 1]!.type === 'end')) end--
  if (words[end - 1]?.value === name && isWord(words[end - 2], 'end')) end--
  return words.slice(0, end)
}

/** The head of a trigger as PostgreSQL gives it back: its events in one order, its condition without casts and brackets. */
function triggerHead(words: readonly Word[]): string {
  let text = ` ${join(words.map(w => w.value))} `.replace(/ execute procedure /, ' execute function ')
  text = text.replace(/ (before|after|instead of) (.*?) on /, (_, when: string, events: string) => ` ${when} ${events.split(' or ').sort().join(' or ')} on `)
  text = text.replace(/ when (.*?) execute /, (_, condition: string) => ` when ${condition.replace(/ : : [\p{L}_]+/gu, '').replace(/ ?[()]/g, '')} execute `)
  return (/ for (?:each )?(?:row|statement) /.test(text) ? text.replace(/ for (row|statement) /, ' for each $1 ') : text.replace(/ execute function /, ' for each statement execute function ')).trim()
}

/** FNV-1a in 2 × 32 bits, from two starts: short, the same everywhere, and nothing secret hangs on it. */
function signOf(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01234567
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

/** The words without `schema .` in front of a name. */
function withoutSchema(words: readonly Word[], schema: string | null): Word[] {
  if (schema === null) return [...words]
  const out: Word[] = []
  for (let i = 0; i < words.length; i++) {
    if (isName(words[i]) && words[i]!.value === schema && words[i + 1]?.value === '.' && isName(words[i + 2]) && words[i - 1]?.value !== '.') i++
    else out.push(words[i]!)
  }
  return out
}

/** What of a routine is compared, as one text. Tests show it when two texts that should be one are not. */
function comparedText(words: readonly Word[], s: Statement, schema: string | null): { args: string; text: string } {
  const own = withoutSchema(words.slice(s.afterName, s.end), schema)
  const body = bodyAt(own, 0, s.kind)
  const head = own.slice(0, body.at).filter(w => w.type !== 'note')
  const rest = own.slice(body.at)
  const values = (list: readonly Word[]): string => join(list.map(w => (w.type === 'note' ? `-- ${w.value}` : w.value)))

  if (s.kind === 'trigger') {
    // PostgreSQL's trigger is a head alone
    if (head.some((w, i) => isWord(w, 'execute') && (isWord(head[i + 1], 'function') || isWord(head[i + 1], 'procedure')))) return { args: '', text: triggerHead(head) }
    return { args: '', text: `${join(head.map(w => w.value))} :: ${values(bodyWords(rest, s.name))}` }
  }
  let args: Word[] = []
  let after = head
  if (head[0]?.value === '(') {
    let depth = 0
    const close = head.findIndex(w => (w.value === '(' ? ++depth : w.value === ')' ? --depth : depth) === 0)
    args = close < 0 ? head : head.slice(0, close + 1)
    after = close < 0 ? [] : head.slice(close + 1)
  }
  const list = args.length <= 2 ? '' : typed(join(args.map(w => w.value)))

  const asString = isWord(rest[0], 'as') ? rest[nextReal(rest, 1)] : undefined
  if (asString?.type === 'text' && asString.inside !== undefined) {
    // PostgreSQL: the properties may also stand behind the body
    const behind = rest.slice(nextReal(rest, 1) + 1).filter(w => w.type !== 'note' && w.value !== ';' && w.type !== 'end')
    const inside = withoutSchema(wordsOf(asString.inside), schema)
    return { args: list, text: `${list} ${typed(properties([...after, ...behind]))} :: ${values(bodyWords(inside, s.name))}` }
  }
  if (isWord(rest[0], 'begin') || rest[0] === undefined || rest[0].value === ';') {
    // MySQL and Db2; a body of one statement without BEGIN starts with the first word that is no property
    const start = after.findIndex((w, i) => w.type === 'word' && /^(?:return|select|insert|update|delete|call|if|replace|set|with|truncate|signal)$/.test(w.value) && !(w.value === 'set' && after[i - 1]?.value === 'returns'))
    const first = start < 0 ? after.length : start
    return { args: list, text: `${list} ${typed(properties(after.slice(0, first)))} :: ${values(bodyWords([...after.slice(first), ...rest], s.name))}` }
  }
  // Oracle and T-SQL give the text back as it was written
  const plain = join(after.map(w => w.value)).replace(/(^| )authid definer(?= |$)/, '').trim()
  const start = isWord(rest[0], 'is') || isWord(rest[0], 'as') ? 1 : 0
  return { args: list, text: `${join(args.map(w => w.value))} ${plain} :: ${values(bodyWords(rest.slice(start), s.name))}` }
}

/** The routines that a file defines, in its order. */
export function routinesIn(text: string): Routine[] {
  const words = wordsOf(text.replace(/\r\n?/g, '\n').replace(/^\ufeff/, ''))
  return statementsOf(words).map((s): Routine => {
    const compared = new Map<string | null, { args: string; text: string }>()
    const of = (schema: string | null) => {
      let found = compared.get(schema)
      if (!found) compared.set(schema, (found = comparedText(words, s, schema)))
      return found
    }
    const on = s.kind === 'trigger' ? tableOf(words, s) : undefined
    return {
      kind: s.kind,
      schema: s.schema,
      name: s.name,
      ...(on === undefined ? {} : { on }),
      line: words[s.start]!.line,
      endLine: words[Math.max(s.start, s.end - 1)]!.endLine,
      args: of(s.schema).args,
      sign: schema => signOf(of(s.schema ?? schema?.toLowerCase() ?? null).text),
    }
  })
}

/** What `routinesIn` compares of the first routine of a text, for tests and for reading a wrong result. */
export function comparedTextOf(text: string, schema: string | null = null): string {
  const words = wordsOf(text.replace(/\r\n?/g, '\n'))
  const [s] = statementsOf(words)
  return s ? comparedText(words, s, s.schema ?? schema).text : ''
}

/** The table of a trigger: the last part of the name behind the first ON at the top of its head. */
function tableOf(words: readonly Word[], s: Statement): string | undefined {
  for (let i = s.afterName; i < Math.min(s.end, s.afterName + 400); i++) {
    if (!isWord(words[i], 'on')) continue
    const name = nameAt(words, nextReal(words, i + 1))
    if (!name) return undefined
    const last = name.parts.at(-1)!
    return name.parts.length === 1 && /^(?:database|schema|all|nested)$/.test(last) ? undefined : last
  }
  return undefined
}
