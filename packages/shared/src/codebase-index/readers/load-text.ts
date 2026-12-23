/**
 * What the readers of loads, reports, programs of SAS and notebooks (CIX-10) say in the same way: a query, the tables
 * that something reads and writes, and a list of columns.
 *
 * Browser-safe and free of Node imports.
 */
import { oneLine, type RulesWriter } from './rules-text.ts'
import { sqlTables, withoutSqlTexts } from './sql-tables.ts'

/** A query up to here stands in one line, so that it can be the quote of a rule. */
const QUERY_CHARS = 600
/** Columns that one line names. */
const COLUMNS_MAX = 60
/** Words of a query that decide something: one without any only reads a table. */
const DECIDES_RE = /\b(?:where|having|case|join|distinct|group\s+by|union|except|intersect|sum|avg|min|max|count)\b|[^\s(,]\s*[*/+-]\s*[^\s,)]/i
/** A line of a longer query that does. */
const LINE_DECIDES_RE = /\b(?:where|having|case|when|join)\b/i

/** A name of a table, or the path of a file: what an expression puts together when it runs is neither. */
const isStore = (text: string): boolean => /^[\p{L}\p{N}_$#.&@\s:/\\-]+$/u.test(text)

/** Keeps `name` as a table or a file that the entry reads or writes. */
export function addStore(writer: RulesWriter, name: string, use: 'source' | 'target', line: number): void {
  const store = oneLine(name)
  if (store && isStore(store)) writer.table(store, use, line)
}

/**
 * Writes a query behind `head` and `label`, whole: in one line when it is short, else in its own lines. `from` to `to` are
 * the lines of the file that hold it.
 */
export function addQuery(writer: RulesWriter, head: string, label: string, sql: string, from: number, to: number): void {
  const code = withoutSqlTexts(sql)
  for (const t of sqlTables(sql)) if (t.use !== 'routine') writer.table(t.name, t.use, Math.min(from + (sql.slice(0, t.at).match(/\n/g)?.length ?? 0), to))
  if (sql.trim() === '') return writer.add(`${head}${label}: no text`, from, to)
  const row = oneLine(sql, QUERY_CHARS + 1)
  const comments = /--/.test(sql.replace(/'[^']*'/g, '')) && sql.trim().includes('\n')
  if (row.length <= QUERY_CHARS && !comments) {
    const text = `${head}${label}: ${row}`
    return DECIDES_RE.test(code) ? writer.rule(text, from, to) : writer.add(text, from, to)
  }
  writer.add(`${head}${label}, this query:`, from)
  const indent = ' '.repeat(head.length - head.trimStart().length + 2)
  const bare = code.split('\n')
  sql.split('\n').forEach((text, i) => {
    if (text.trim() === '') return
    const line = Math.min(from + i, to)
    if (LINE_DECIDES_RE.test(bare[i] ?? '')) writer.rule(`${indent}${text.trimEnd()}`, line)
    else writer.add(`${indent}${text.trimEnd()}`, line)
  })
}

/** Names columns, those of a wide table in several lines. */
export function addColumns(writer: RulesWriter, names: readonly string[], from: number, to: number, indent = '  '): void {
  const known = [...new Set(names.filter(Boolean))]
  for (let i = 0; i < known.length; i += COLUMNS_MAX) writer.add(`${indent}Columns: ${known.slice(i, i + COLUMNS_MAX).join(', ')}`, from, to)
}

/**
 * What a connection string says about where the data is: never the string itself, for it can hold a password. `type` is
 * what the tool calls the connection: that of a file is only a path.
 */
export function placeOfData(text: string, type = ''): string {
  const parts = new Map(text.split(';').map(p => [p.slice(0, Math.max(0, p.indexOf('='))).trim().toLowerCase(), p.slice(p.indexOf('=') + 1).trim()] as const).filter(([key, value]) => key && value))
  const first = (...keys: string[]) => oneLine(keys.map(k => parts.get(k) ?? '').find(Boolean) ?? '')
  const server = first('data source', 'server', 'servername', 'address', 'host', 'dsn')
  const database = first('initial catalog', 'database', 'initial file name')
  if (server || database) return [server && `${/[\\/].*\.\w{2,5}$/.test(server) ? 'file' : 'server'} ${server}`, database && `database ${database}`].filter(Boolean).join(', ')
  return /FILE|^(?:EXCEL|MULTI)/i.test(type) && text !== '' && !text.includes('=') ? `file ${oneLine(text)}` : ''
}
