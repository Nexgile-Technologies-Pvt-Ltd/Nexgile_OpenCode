/**
 * The tables that a piece of SQL reads and writes (CIX-10), for the readers of loads, reports, notebooks and programs of
 * SAS. It reads words, not a grammar: a name counts where a statement asks for one (`from`, `join`, `insert into`,
 * `merge` …), so it works for every dialect and for a query that another tool completes. SQL that is put together when it
 * runs names no table here.
 *
 * Browser-safe and free of Node imports.
 */

export interface SqlTable {
  /** As written, without the signs around its parts: `dbo.Payments`. */
  name: string
  /** `routine`: a stored procedure that is run; what it reads is in its own file. */
  use: 'source' | 'target' | 'routine'
  /** Where the name stands in the text. */
  at: number
}

/** `sql` with its comments and texts blanked; everything else stays where it is. */
export const withoutSqlTexts = (sql: string): string =>
  sql.replace(/--[^\n]*|\/\*[^]*?(?:\*\/|$)|'[^']*(?:'|$)/g, part => part.replace(/[^\n]/g, ' '))

const PART = String.raw`(?:\[[^\]\n]{1,128}\]|"[^"\n]{1,128}"|${'`'}[^${'`'}\n]{1,128}${'`'}|[\p{L}_#@&$][\p{L}\p{N}_#@&$]*)`
const TOKEN_RE = new RegExp(String.raw`${PART}(?:\s{0,3}\.{1,2}\s{0,3}${PART})*|[(),;]|\S`, 'gu')

/** Words behind which no name of a table follows, and none is another name for it. */
const WORDS = new Set(
  ('select from where join inner left right full outer cross natural on using group order by having union all except intersect minus limit offset fetch window into insert '
    + 'update delete merge set values when then else end case and or not exists in is as with recursive lateral apply distinct top returning output exec execute call begin commit '
    + 'truncate create alter drop table view if go declare for option qualify pivot unpivot tablesample partition only quit run').split(' '),
)
/** After these the list of tables of a `from` is over. */
const ENDS_LIST = new Set('where on group order having union except intersect minus limit offset fetch window set values when returning output for option qualify select'.split(' '))

const plain = (name: string): string =>
  name.replace(/\s*(\.{1,2})\s*/g, '$1').replace(/\[([^\]]*)\]|"([^"]*)"|`([^`]*)`/g, (_, a: string | undefined, b: string | undefined, c: string | undefined) => a ?? b ?? c ?? '')

interface Token {
  text: string
  at: number
  word: string
}

/** Words between the brackets behind the name of a query: its columns, with their commas. */
const COLUMNS_MAX = 400

/** The names that a `with` gives to queries: `with a as (…), b (x, y) as (…)`. */
function namedQueries(tokens: readonly Token[]): Set<string> {
  const out = new Set<string>()
  tokens.forEach((token, i) => {
    if (token.text !== ',' && token.word !== 'with') return
    let at = i + (tokens[i + 1]?.word === 'recursive' ? 2 : 1)
    const name = tokens[at++]
    if (tokens[at]?.text === '(') {
      const end = at + COLUMNS_MAX
      while (at < end && tokens[at] !== undefined && tokens[at]!.text !== ')') at++
      at++
    }
    if (name && tokens[at]?.word === 'as' && tokens[at + 1]?.text === '(') out.add(plain(name.text).toLowerCase())
  })
  return out
}

interface Level {
  /** A statement stands in it: a `from` in `extract(year from …)` names no table. */
  statement: '' | 'select' | 'delete' | 'update' | 'other'
  /** The next word behind a comma is a table. */
  list: boolean
}

/** The tables of `sql`, each use once, in the order in which they come. */
export function sqlTables(sql: string): SqlTable[] {
  const tokens: Token[] = [...withoutSqlTexts(sql).matchAll(TOKEN_RE)].map(m => ({ text: m[0], at: m.index, word: m[0].toLowerCase() }))
  const found: SqlTable[] = []
  const queries = namedQueries(tokens)
  /** What a statement calls a table for short. */
  const short = new Map<string, string>()
  const levels: Level[] = [{ statement: '', list: false }]
  const isName = (i: number): boolean => {
    const t = tokens[i]
    return t !== undefined && /^[\p{L}_#&$["`]/u.test(t.text) && !WORDS.has(t.word)
  }
  /** Takes the table at `i` in, with the short name behind it; the place of the last token that it used. */
  const take = (i: number, use: SqlTable['use']): number => {
    // `from connection to oracle (…)` of SAS names a connection
    if (!isName(i) || (use === 'source' && (tokens[i + 1]?.text === '(' || tokens[i + 1]?.word === 'to'))) return i - 1
    const name = plain(tokens[i]!.text)
    found.push({ name, use, at: tokens[i]!.at })
    let next = i + 1
    if (use === 'routine') return i
    if (tokens[next]?.word === 'as') next++
    if (!isName(next)) return i
    short.set(plain(tokens[next]!.text).toLowerCase(), name)
    return next
  }
  for (let i = 0; i < tokens.length; i++) {
    const { text, word } = tokens[i]!
    const level = levels[levels.length - 1]!
    const next = tokens[i + 1]?.word
    if (text === '(') levels.push({ statement: '', list: false })
    else if (text === ')') {
      if (levels.length > 1) levels.pop()
      // `from (select …) x, payments`
      const above = levels[levels.length - 1]!
      if (above.list && tokens[i + 1]?.word === 'as') i++
      if (above.list && isName(i + 1)) i++
    } else if (text === ';') Object.assign(level, { statement: '', list: false })
    else if (text === ',') {
      if (level.list) i = take(i + 1, 'source')
    } else if (word === 'select') Object.assign(level, { statement: 'select', list: false })
    else if (word === 'delete') {
      level.statement = 'delete'
      // `delete p from payments p`
      if (next !== 'from' && isName(i + 1)) i = take(i + 1, 'target')
    } else if (word === 'update' && tokens[i - 1]?.word !== 'for' && tokens[i - 1]?.word !== 'then' && tokens[i - 1]?.word !== 'key') {
      level.statement = 'update'
      i = take(i + 1, 'target')
    } else if (word === 'truncate') i = take(next === 'table' ? i + 2 : i + 1, 'target')
    else if (word === 'insert' && next !== 'into' && next !== 'overwrite') i = take(i + 1, 'target')
    else if (word === 'overwrite') i = take(next === 'table' ? i + 2 : i + 1, 'target')
    else if (word === 'merge' && next !== 'into') i = take(i + 1, 'target')
    else if (word === 'into') i = take(next === 'table' ? i + 2 : i + 1, 'target')
    else if ((word === 'table' || word === 'view') && /^(?:create|replace|temporary|temp|global|volatile|external|materialized)$/.test(tokens[i - 1]?.word ?? '')) {
      let at = i + 1
      while (/^(?:if|not|exists)$/.test(tokens[at]?.word ?? '')) at++
      i = take(at, 'target')
    } else if ((word === 'exec' || word === 'execute' || word === 'call') && isName(i + 1)) i = take(i + 1, 'routine')
    else if (word === 'using' && tokens[i + 1]?.text !== '(') i = take(i + 1, 'source')
    else if (word === 'join' || word === 'apply') i = take(next === 'lateral' ? i + 2 : i + 1, 'source')
    else if (word === 'from' && level.statement !== '') {
      const target = level.statement === 'delete' && tokens[i - 1]?.word === 'delete'
      level.list = !target
      i = take(next === 'only' || next === 'lateral' ? i + 2 : i + 1, target ? 'target' : 'source')
    } else if (ENDS_LIST.has(word)) level.list = false
  }
  const seen = new Set<string>()
  return found
    .map(t => (t.use === 'target' && short.has(t.name.toLowerCase()) ? { ...t, name: short.get(t.name.toLowerCase())! } : t))
    .filter(t => {
      const key = `${t.use} ${t.name.toLowerCase()}`
      if (seen.has(key) || (t.use === 'source' && queries.has(t.name.toLowerCase())) || t.name.startsWith('@')) return false
      seen.add(key)
      return true
    })
}
