/**
 * "How many customers have a running service contract?" with `ends_on IS NULL OR ends_on >= today()`: whoever asks so looks at the end alone, and a contract that begins next year counts as one that runs
 * (#2481). Two of 211 queries over contracts forgot the first day, both gave a wrong number, and nothing said so. A table that keeps from when to when something holds has a column for each.
 */
import { type Askable, type AskedExpr, type AskedQuery, parseQuery } from '@nexgile/agent-spec/asked'
import { emptyIn } from './none-of-it.ts'

type Table = Askable['tables'][number]
const word = (...all: string[]): RegExp => new RegExp(`(?:^|[^\\p{L}])(?:${all.join('|')})(?:$|[^\\p{L}])`, 'iu')
/** The day from which something holds. "Sent from" is a place, so a column has to be a day too. */
const BEGIN = word('begins?', 'beginning', 'began', 'begun', 'starts?', 'started', 'starting', 'from', 'since', 'effective', 'commence(?:s|ment)?', 'first day', 'beginn(?:t|datum)?', 'vertragsbeginn', 'laufzeitbeginn', 'anfang', 'ab', 'von', 'seit', 'erster tag', 'd(?:é|e)but', 'd(?:è|e)s',
  'depuis', 'premier jour', 'inicio', 'desde', 'primer d(?:í|i)a', 'inizio', 'dal', 'decorrenza', 'primo giorno', 'in(?:í|i)cio', 'primeiro dia', 'datab', 'begda', 'guebg', 'vbegdat', 'abdat')
const apart = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
const isDay = ({ type, format }: { type: string; format?: string | undefined }): boolean => type === 'string' && (format === 'date' || format === 'date-time')
const isNow = (expr: AskedExpr, today: string): boolean => (expr.kind === 'call' && /^(?:today|now|current_date|current_timestamp)$/i.test(expr.name)) || ((expr.kind === 'day' || expr.kind === 'text') && /^\d{4}-\d\d-\d\d/.test(expr.value) && expr.value.slice(0, 10) <= today)

/** `table`: what the query looks at, `ends` and `begins`: its two columns. Each with the name for a query and the title for people. */
export interface NotYetBegun { table: { name: string; title: string }; ends: string; begins: { name: string; title: string } }

/**
 * A table of the query whose end is looked at, as of today or a day that is over, and whose beginning nobody looks at. `ofNumbers`: what the map says of the numbers
 * of the company in it, and one of them can look at the first day by itself. Null: there is none, or the query names its first day.
 */
export function notYetBegun(text: string, { tables }: Askable, today: string, ofNumbers: readonly string[] = []): NotYetBegun | null {
  const parsed = parseQuery(text, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok) return null
  const bare = [text.replace(/'(?:[^']|'')*'/g, "''"), ...ofNumbers].join('\n')
  const names = (name: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_])${RegExp.escape(name)}(?![\\p{L}\\p{N}_])`, 'iu').test(bare)
  const inQuery = (query: AskedQuery): NotYetBegun | null => {
    const own = [query.from, ...query.joins].flatMap((one) => { const table = one && tables.find(({ name }) => name.toLowerCase() === one.name.toLowerCase()); return table ? [{ as: (one.as ?? one.name).toLowerCase(), table }] : [] })
    const tableOf = ({ table, name }: Extract<AskedExpr, { kind: 'name' }>): Table | undefined => own.find((one) => (table === null || one.as === table.toLowerCase()) && Object.hasOwn(one.table.fields, name))?.table
    const runs = (empty: AskedExpr, later: AskedExpr): NotYetBegun | null => {
      const end = emptyIn(empty)
      if (end?.kind !== 'name' || later.kind !== 'compare') return null
      const { name } = end
      const isIt = (expr: AskedExpr): boolean => expr.kind === 'name' && expr.name === name
      if (!(isIt(later.left) && /^>=?$/.test(later.op) && isNow(later.right, today)) && !(isIt(later.right) && /^<=?$/.test(later.op) && isNow(later.left, today))) return null
      const table = tableOf(end)
      const begins = Object.entries(table?.fields ?? {}).filter(([other, field]) => other !== name && isDay(field) && (BEGIN.test(apart(other).replaceAll('_', ' ')) || BEGIN.test(field.title ?? '')))
      if (table === undefined || begins.length === 0 || begins.some(([other]) => names(other))) return null
      const [[first, { title }]] = begins as [(typeof begins)[number]]
      return { table: { name: table.name, title: table.title }, ends: name, begins: { name: first, title: title ?? first } }
    }
    const look = (expr: AskedExpr | null | undefined): NotYetBegun | null => {
      switch (expr?.kind) {
        case 'logic': return (expr.op === 'or' ? (runs(expr.left, expr.right) ?? runs(expr.right, expr.left)) : null) ?? look(expr.left) ?? look(expr.right)
        case 'not': return look(expr.of)
        case 'rows': return inQuery(expr.query)
        case 'math': return look(expr.left) ?? look(expr.right)
        case 'call': return look(expr.only) ?? firstOf(expr.args)
        default: return null
      }
    }
    const firstOf = (all: ReadonlyArray<AskedExpr | null | undefined>): NotYetBegun | null => { for (const one of all) { const found = look(one); if (found !== null) return found } return null }
    return firstOf([query.where, ...query.joins.map(({ on }) => on), query.having, ...query.items.map(({ expr }) => expr)])
  }
  return inQuery(parsed.query)
}
