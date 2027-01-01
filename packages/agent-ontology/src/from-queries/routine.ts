/**
 * The queries inside of a procedure or a function of a database (DRF-2, docs/cloud/company-map-drafts.md). Its text is read and never run, because it could change something: what stands in it is
 * cut into single statements here, and each query among them is read like that of a view.
 *
 *   for (const one of queriesIn({ system: 'sqlserver', text, parameters })) …   // the parser of the database reads `one.text`
 *
 * A table that lives only inside of it is the query that fills it, and a value that is given with each call stays open (`Given`).
 */
export type RoutineSystem = 'postgresql' | 'sqlserver'
export interface Routine { system: RoutineSystem; text: string; parameters: readonly { name: string; type: string }[] }

/** What is given with each call, by its name in small letters. A day says which days are shown, as a page with two calendars does. */
export type Given = ReadonlyMap<string, 'day' | 'other'>
export interface RoutineQuery {
  text: string
  /** Who gets its rows: whoever called the procedure, its own variables, a table that lives only inside of it, or one of the database. */
  for: 'caller' | 'variables' | 'inside' | 'table'
  /** The table inside of the procedure that it fills. */
  fills: string | null
  /** What its columns are called where it is used: the columns of that table, or the variables that take its values. Null: as it says itself. */
  names: (string | null)[] | null
}
export interface RoutineQueries { queries: RoutineQuery[]; given: Given; /** Tables inside of it that something else changes, so that nobody can say what is in them. */ changed: Set<string>; /** The tables of the database that it changes, in small letters and without their schema. */ writes: Set<string> }

type Token = { text: string; low: string; from: number; to: number }
const TOKEN = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\[[^\]\n]*\]|[@#]{0,2}[\p{L}_][\p{L}\p{N}_$#@]*|\$\d+|\d[\d.]*|::|:=|<>|[<>!]=|\S/gu
const IS_COMMENT = /^(?:--|\/\*)/
function tokensOf(text: string, system: RoutineSystem): Token[] {
  const all: Token[] = []
  TOKEN.lastIndex = 0
  for (let match = TOKEN.exec(text); match !== null; match = TOKEN.exec(text)) {
    let word = match[0]
    if (IS_COMMENT.test(word)) continue
    // a list of PostgreSQL stands in the same brackets as a name of SQL Server
    if (word.startsWith('[') && system !== 'sqlserver') { word = '['; TOKEN.lastIndex = match.index + 1 }
    all.push({ text: word, low: word.toLowerCase(), from: match.index, to: match.index + word.length })
  }
  return all
}

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '))
/** SQL Server needs nothing between two statements, so the next one begins with its first word. */
const BEGINS = words('select insert update delete merge exec execute declare set if while begin end return create drop truncate print with go else commit rollback raiserror throw fetch open close deallocate waitfor use grant alter')
/** What stands between two halves of one query. */
const JOINS_TWO = words('union all except intersect')
const IS_DAY = /^(?:date|datetime2?|smalldatetime|datetimeoffset|timestamp|timestamptz)$/
const plain = (name: string): string => name.replace(/^["[]|["\]]$/g, '')

/** A longer one is a program, and its queries say nothing by themselves. */
const MOST_QUERIES = 300

export function queriesIn({ system, text, parameters }: Routine): RoutineQueries {
  const tokens = tokensOf(text, system)
  const given = new Map<string, 'day' | 'other'>()
  const gives = (name: string, type: string) => { given.set(plain(name).toLowerCase(), IS_DAY.test(type.toLowerCase().replace(/[\s(].*$/, '')) ? 'day' : 'other') }
  for (const [at, { name, type }] of parameters.entries()) { if (name !== '') gives(name, type); if (system === 'postgresql') gives(`$${at + 1}`, type) }
  const own = new Set<string>()
  const result: RoutineQueries = { queries: [], given, changed: new Set(), writes: new Set() }
  const isOwn = (name: string) => /^[#@]/.test(name) || own.has(name.toLowerCase())
  /** The last part of the name that begins there. */
  const nameAt = (at: number): string => { let last = at; while (tokens[last + 1]?.text === '.') last += 2; return plain(tokens[last]?.text ?? '') }
  const isChanged = (name: string) => void (isOwn(name) ? result.changed : result.writes).add(name.toLowerCase())
  const changes = (from: number) => {
    isChanged(nameAt(from))
    if (isOwn(nameAt(from)) || tokens[from + 1]?.text === '.') return
    // "update o set … from orders o" calls its table by another name
    for (let next = from + 1; next < tokens.length && tokens[next]!.text !== ';' && (tokens[next]!.low === 'set' || !BEGINS.has(tokens[next]!.low)); next++) if (['from', 'join'].includes(tokens[next]!.low) && tokens[next + 1]?.text !== '(') isChanged(nameAt(next + 1))
  }

  for (let at = 0; at < tokens.length && result.queries.length < MOST_QUERIES; at++) {
    const { low } = tokens[at]!
    // create temporary table t (…), declare @t table (…)
    if (low === 'table' && /^temp/.test(tokens[at - 1]?.low ?? '')) { own.add(plain(tokens[at + (tokens[at + 1]?.low === 'if' ? 4 : 1)]?.text ?? '').toLowerCase()); continue }
    if (low === 'declare') { at = declared(tokens, at, system, gives) - 1; continue }
    // "for update" and "on update" change nothing
    if (['for', 'on', 'of'].includes(tokens[at - 1]?.low ?? '')) continue
    if (low === 'update' || low === 'delete' || low === 'truncate' || low === 'merge') { changes(['from', 'table', 'into'].includes(tokens[at + 1]?.low ?? '') ? at + 2 : at + 1); continue }
    const isQuery = low === 'select' || (low === 'with' && tokens[at + 1]?.low !== '(' && ['as', '('].includes(tokens[at + 2]?.low ?? ''))
    if (!isQuery) continue
    const end = endOf(tokens, at, system)
    // "select @name = 'x'" takes nothing from a table
    if (!tokens.slice(at, end).some((one) => one.low === 'from')) { at = end - 1; continue }
    const around = target(tokens, at, isOwn)
    if (around.fills !== null) own.add(around.fills.toLowerCase())
    const { text: written, into } = withoutInto(text, tokens.slice(at, end), system, around.fills !== null)
    const fills = around.fills ?? (into !== null && system === 'sqlserver' ? into[0]! : null)
    if (fills !== null) own.add(fills.toLowerCase())
    // filled twice, it holds what both of them gave
    if (fills !== null && result.queries.some((one) => one.fills?.toLowerCase() === fills.toLowerCase())) result.changed.add(fills.toLowerCase())
    const takes = into !== null && system !== 'sqlserver' ? into : null
    if (around.into !== null) result.writes.add(around.into.toLowerCase())
    result.queries.push({ text: written, for: fills !== null ? 'inside' : takes !== null || /^(?:with\b.*)?select\s+(?:top\s*\(?\d+\)?\s+)?@/is.test(written) ? 'variables' : around.for, fills, names: around.names ?? takes })
    at = end - 1
  }
  return result
}

/** From "declare" to the end of it: each name with its type. Gives the place after it. */
function declared(tokens: readonly Token[], from: number, system: RoutineSystem, gives: (name: string, type: string) => void): number {
  let isFirst = true
  let level = 0
  for (let at = from + 1; at < tokens.length; at++) {
    const { text, low } = tokens[at]!
    if (text === '(') level++
    if (text === ')') level--
    if (level > 0) continue
    if (system === 'sqlserver') {
      if (low.startsWith('@') && isFirst) {
        const type = at + (tokens[at + 1]?.low === 'as' ? 2 : 1)
        gives(text, tokens[type]?.text ?? '')
        isFirst = false
        at = type
      } else if (text === ',') isFirst = true
      else if (text === ';' || BEGINS.has(low)) return at
      continue
    }
    if (low === 'begin' || low === 'select' || low === 'with') return at
    if (isFirst && /^[\p{L}_"]/u.test(text)) { gives(text, tokens[at + (tokens[at + 1]?.low === 'constant' ? 2 : 1)]?.text ?? ''); isFirst = false }
    if (text === ';') isFirst = true
  }
  return tokens.length
}

/** The place behind the query that begins here. */
function endOf(tokens: readonly Token[], from: number, system: RoutineSystem): number {
  let level = 0
  let cases = 0
  // "with a as (…) select …": the first select behind the brackets belongs to it
  let isOpen = tokens[from]!.low === 'with'
  for (let at = from; at < tokens.length; at++) {
    const { text, low } = tokens[at]!
    if (text === '(') level++
    if (text === ')' && --level < 0) return at
    if (level > 0) continue
    if (text === ';') return at
    if (low === 'case') { cases++; continue }
    if (low === 'end' && cases > 0) { cases--; continue }
    if (at === from || cases > 0) continue
    const before = tokens[at - 1]!.low
    if (system === 'sqlserver' ? BEGINS.has(low) && !(low === 'with' && tokens[at + 1]?.text === '(') : low === 'loop') {
      if (low === 'select' && isOpen) { isOpen = false; continue }
      if (low === 'select' && JOINS_TWO.has(before)) continue
      return at
    }
  }
  return tokens.length
}

/** What takes the rows or the values of the query that begins here. */
function target(tokens: readonly Token[], at: number, isInside: (name: string) => boolean): { for: 'caller' | 'variables' | 'table'; fills: string | null; names: string[] | null; /** The table of the database that it fills. */ into: string | null } {
  const before = (back: number): Token | undefined => tokens[at - back]
  // insert into t (a, b) select …
  let back = 1
  let columns: string[] | null = null
  if (before(back)?.text === ')') {
    columns = []
    for (back++; before(back) && before(back)!.text !== '('; back++) if (before(back)!.text !== ',') columns.unshift(plain(before(back)!.text))
    back++
  }
  const end = at - back
  if (columns === null || columns.length > 0) {
    let start = end
    while (tokens[start - 1]?.text === '.') start -= 2
    const isInto = tokens[start - 1]?.low === 'into' && tokens[start - 2]?.low === 'insert'
    if (isInto) { const name = plain(tokens[end]!.text); return start === end && isInside(name) ? { for: 'table', fills: name, names: columns, into: null } : { for: 'table', fills: null, names: columns, into: name } }
  }
  // create temporary table t as select …
  if (before(1)?.low === 'as') {
    let from = at - 2
    while (from > 0 && at - from < 12 && tokens[from]!.low !== 'table') from--
    if (tokens[from]?.low === 'table' && /^temp/.test(tokens[from - 1]?.low ?? '')) return { for: 'table', fills: plain(tokens[from + 1]?.low === 'if' ? tokens[from + 4]!.text : tokens[from + 1]!.text), names: null, into: null }
  }
  // set @total = (select …), v_total := (select …)
  if (before(1)?.text === '(' && (before(2)?.text === '=' || before(2)?.text === ':=') && before(3)) {
    const [name, first] = [before(3)!, before(4)?.low ?? ';']
    if (before(2)!.text === ':=' || (name.text.startsWith('@') && first === 'set')) return { for: 'variables', fills: null, names: [name.text], into: null }
  }
  return { for: 'caller', fills: null, names: null, into: null }
}

/** "select a into t from …" without "into t", and what stood there. */
function withoutInto(text: string, tokens: readonly Token[], system: RoutineSystem, isFilled: boolean): { text: string; into: string[] | null } {
  const [first, last] = [tokens[0]!, tokens.at(-1)!]
  const whole = { text: text.slice(first.from, last.to), into: null }
  if (isFilled) return whole
  let level = 0
  for (const [at, { text: word, low }] of tokens.entries()) {
    if (word === '(') level++
    if (word === ')') level--
    if (level !== 0 || low !== 'into') continue
    const into: string[] = []
    let end = at + 1
    if (tokens[end]?.low === 'strict') end++
    for (; end < tokens.length; end++) {
      const name = tokens[end]!
      if (name.text === ',') continue
      if (!/^[@#\p{L}_"[]/u.test(name.text) || (into.length > 0 && tokens[end - 1]!.text !== ',') || name.low === 'from') break
      into.push(plain(name.text))
    }
    if (into.length === 0 || (system === 'sqlserver' && into.length > 1)) return whole
    const rest = tokens[end]
    return { text: `${text.slice(first.from, tokens[at]!.from)} ${rest ? text.slice(rest.from, last.to) : ''}`.trim(), into }
  }
  return whole
}

/** A day that stands for one which is given with each call. No company counted then, so it is found again wherever it stays. */
export const GIVEN_DAY = '1801-02-03'
/** `@total`, `v_total` and `p_total` are called "total". */
export const calledBy = (variable: string): string => variable.replace(/^@+/, '').replace(/^(?:[vplr]|var|out|res|ret)_(?=.)/i, '')
