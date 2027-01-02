/** A database in memory for the tests: descriptions of tables, with rows. It answers as the readers of real databases do. */
import type { WrittenDay } from '@nexgile/agent-spec/schema'
import type { ColumnDescription, ColumnKind, DatabaseReader, KeyAnswer, Matches, NotRead, SearchAnswer, TableDescription, TableName } from '../index.ts'

export interface MadeTable extends TableDescription {
  data: Record<string, unknown>[]
}

/** `id: integer`, `note: text?` (may be empty), `code: text(10)`. */
export function columns(short: Record<string, string>): ColumnDescription[] {
  return Object.entries(short).map(([name, type]) => {
    const match = /^(\w+)(?:\((\d+)\))?(\?)?$/.exec(type)!
    return { name, kind: match[1] as ColumnKind, type: match[1]!, nullable: match[3] === '?', ...(match[2] ? { maxLength: Number(match[2]) } : {}) }
  })
}

/** `comments`: by the name of the column. */
export function table(place: string, short: Record<string, string>, { comments, ...more }: Partial<MadeTable> & { comments?: Record<string, string> } = {}): MadeTable {
  const [schema, ...name] = place.split('.')
  const data = more.data ?? []
  return { schema: schema!, name: name.join('.'), kind: 'table', columns: columns(short).map((column) => (comments?.[column.name] === undefined ? column : { ...column, comment: comments[column.name]! })), primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: data.length, how: 'counted' }, readable: true, ...more, data }
}

export const rows = (count: number, make: (n: number) => Record<string, unknown>): Record<string, unknown>[] => Array.from({ length: count }, (_, index) => make(index + 1))

const same = (a: TableName, b: TableName) => a.schema === b.schema && a.name === b.name
/** As the readers count it in SQL. */
const isTelling = (value: unknown): boolean => { const text = String(value); return (text.length > 3 && /\d/.test(text) && /\p{L}/u.test(text)) || /.@./.test(text) }
/** As the readers count it in SQL. */
function isDay(value: unknown, written: WrittenDay): boolean {
  const [, year, month, day] = (written === 'yyyymmdd' ? /^(\d{4})(\d\d)(\d\d)$/ : /^(\d{4})-(\d\d)-(\d\d)$/).exec(String(value)) ?? []
  const text = `${year}-${month}-${day}`
  return ((text >= '1900' && text < '2101') || text === '9999-12-31') && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
}
const textOf = (values: unknown[]) => JSON.stringify(values.map((value) => (value === null || value === undefined ? null : String(value))))

export interface MemoryDatabase extends DatabaseReader {
  /** What was asked, to see that nothing is asked twice. */
  asked: { method: string; about: string }[]
}

export function memoryDatabase(tables: readonly MadeTable[], options: { failAfter?: number; error?: () => Error; noDays?: boolean; noRates?: boolean; noTrees?: boolean } = {}): MemoryDatabase {
  const asked: MemoryDatabase['asked'] = []
  const find = (name: TableName) => tables.find((one) => same(one, name))
  const note = (method: string, about: unknown) => {
    if (options.failAfter !== undefined && asked.length >= options.failAfter) throw options.error!()
    asked.push({ method, about: JSON.stringify(about) })
  }
  const without = ({ data: _, ...description }: MadeTable): TableDescription => description
  return {
    engine: 'postgresql',
    name: 'shop',
    asked,
    account: async () => ({ name: 'reader', tooMuch: [] }),
    async list() { note('list', null); return tables.map((one) => ({ schema: one.schema, name: one.name, kind: one.kind, columns: one.columns.length, rows: one.rows, readable: one.readable })) },
    async find(names) {
      note('find', names)
      return names.map((parts) => { const one = tables.find(({ schema, name }) => name === parts.at(-1) && schema === (parts.at(-2) ?? 'public')); return one ? { schema: one.schema, name: one.name, readable: one.readable } : null })
    },
    async describe(wanted) {
      note('describe', wanted)
      const notRead: NotRead[] = wanted.filter((name) => !find(name)).map((name) => ({ table: name, why: 'gone', message: 'gone' }))
      return { tables: wanted.flatMap((name) => { const one = find(name); return one ? [structuredClone(without(one))] : [] }), notRead }
    },
    async matches({ from, to, when }): Promise<Matches | null> {
      note('matches', { from, to, when })
      const [left, right] = [find(from)!, find(to)!]
      const values = new Set(left.data.filter((row) => (when ? String(row[when.column]) === when.equals : true)).map((row) => from.columns.map((column) => row[column])).filter((one) => one.every((value) => value !== null && value !== undefined)).map(textOf))
      const there = new Set(right.data.map((row) => textOf(to.columns.map((column) => row[column]))))
      return { values: values.size, found: [...values].filter((value) => there.has(value)).length, all: true, telling: [...values].filter((value) => (JSON.parse(value) as string[]).some(isTelling)).length }
    },
    async search({ from, to }): Promise<SearchAnswer | null> {
      note('search', { from, to })
      const values = [...new Set(find(from)!.data.map((row) => row[from.column]).filter((value) => value !== null && value !== undefined).map(String))].slice(0, 20)
      return { values: values.length, telling: values.filter(isTelling).length, found: to.map((target) => { const there = new Set(find(target)!.data.map((row) => String(row[target.column]))); return values.filter((value) => there.has(value)).length }) }
    },
    async isKey({ columns: names, ...name }): Promise<KeyAnswer | null> {
      note('isKey', { name, names })
      const { data } = find(name)!
      return { rows: data.length, different: new Set(data.map((row) => textOf(names.map((column) => row[column])))).size, empty: data.filter((row) => names.some((column) => row[column] === null || row[column] === undefined)).length, all: true }
    },
    async examples(name, column, limit) {
      note('examples', { name, column })
      const values = [...new Set(find(name)!.data.map((row) => row[column]).filter((value) => value !== null && value !== undefined).map(String))]
      return values.length > limit ? null : values.sort()
    },
    async treeShape(name, from, to) {
      note('treeShape', { name: name.name, columns: [from, to] })
      if (options.noTrees) return null
      const { data } = find(name)!
      const above = (row: Record<string, unknown>) => data.find((one) => one !== row && one[to] === row[from] && one[to] !== undefined)
      const lower = data.filter((row) => above(row) !== undefined)
      return { lower: lower.length, uppers: new Set(lower.map((row) => row[from])).size, deeper: lower.filter((row) => above(above(row)!) !== undefined).length }
    },
    async exchangeRates(name, { rate, currency, own, pairs }) {
      note('exchangeRates', { name: name.name, columns: [rate, currency, ...(own ? [own] : []), ...pairs.flat()].map((column) => column.name) })
      if (options.noRates) return null
      const { data } = find(name)!
      const numberIn = (row: Record<string, unknown>, column: string): number => Number(row[column] ?? 0)
      const isOne = (row: Record<string, unknown>): boolean => [0, 1].includes(numberIn(row, rate.name))
      const groups = Map.groupBy(data, (row) => textOf([row[currency.name], own ? row[own.name] : null]))
      const filled = data.filter((row) => !isOne(row))
      return {
        currencies: [...groups.values()].map((rows) => {
          const others = rows.filter((row) => !isOne(row)).map((row) => numberIn(row, rate.name))
          return { currency: String(rows[0]![currency.name]), own: own ? String(rows[0]![own.name]) : null, rows: rows.length, asOne: rows.length - others.length, average: others.length === 0 ? null : others.reduce((sum, one) => sum + one, 0) / others.length }
        }),
        pairs: pairs.map(([one, other]) => {
          const comesOut = (made: (row: Record<string, unknown>) => number): number => filled.filter((row) => Math.abs(made(row) - numberIn(row, other.name)) <= 0.006 * Math.abs(numberIn(row, other.name))).length
          return { filled: filled.length, times: comesOut((row) => numberIn(row, one.name) * numberIn(row, rate.name)), divided: comesOut((row) => numberIn(row, one.name) / numberIn(row, rate.name)) }
        }),
      }
    },
    async writtenDays(name, questions) {
      note('writtenDays', { name: name.name, columns: questions.map(({ column, written }) => `${column.name} ${written}`) })
      if (options.noDays) return null
      return questions.map(({ column, written }) => {
        const filled = find(name)!.data.map((row) => row[column.name]).filter((value) => value !== null && value !== undefined && !/^(?:0|0{8}|9{8}|\s*)$/.test(String(value)))
        const days = filled.filter((value) => isDay(value, written))
        return { filled: filled.length, days: days.length, different: new Set(days.map(String)).size }
      })
    },
  }
}
