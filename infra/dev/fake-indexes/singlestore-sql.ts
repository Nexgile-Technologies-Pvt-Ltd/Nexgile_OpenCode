/**
 * The part of the dialect of SingleStore that an index needs: https://docs.singlestore.com/db/v10/reference/sql-reference/. A text is read by the
 * grammar of the language and not by its look, so a name or a value that got into it does here what it does there. What it refuses, and the number
 * that it gives to it, was seen at the programs 9.0.23 and 10.10.0 on 30 December 2026.
 */
import { piecesOf, Reader } from './shelf.ts'
import { asked, CALLS, Exactly, isTrue, Json, matches, near, order, Refused, turned } from './singlestore-values.ts'

export interface Column { name: string; type: string; args: string[]; isNeeded: boolean }
export interface Index { called: string; columns: string[]; type: 'SHARD' | 'FULLTEXT' | 'VECTOR' | 'COLUMNSTORE HASH'; isKey: boolean; options: string; /** Of an index over words. */ version: number }
export type Row = Record<string, unknown>
export interface Table { text: string; columns: Column[]; indexes: Index[]; rows: Map<string, Row> }
export type Databases = Map<string, Map<string, Table>>
/** What an answer says. Null: only that it was done. */
export type Answer = { names: string[]; rows: unknown[][] } | null
type Value = (row: Row, table: Table | null) => unknown

const RULES = [['', /\s+/], ['', /--\s[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//], ['text', /'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"/], ['name', /`(?:[^`]|``)+`/], ['number', /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['value', /\?/], ['word', /@@\w+|[A-Za-z_]\w*/], ['sign', /<\*>|<->|:>|<=|>=|<>|!=|[=<>(),.*/+-]/]] as const
const SIGNS: Readonly<Record<string, (way: number) => boolean>> = { '=': (way) => way === 0, '<=': (way) => way <= 0, '>=': (way) => way >= 0, '<>': (way) => way !== 0, '!=': (way) => way !== 0, '<': (way) => way < 0, '>': (way) => way > 0 }
const ESCAPED: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', 0: '\0', Z: '\u001A' }
const flag = (value: boolean | null): number | null => (value === null ? null : Number(value))

export class Statement {
  private readonly reader: Reader
  private used = 0
  /** Where a question reads from, once this is known. */
  private from: { database: string; name: string; table: Table } | null = null

  /** `session`: the database that it uses, which `use` changes. */
  constructor(private readonly text: string, private readonly given: ReadonlyArray<string | number | Uint8Array | null>, private readonly all: Databases, private readonly session: { database: string | null }, private readonly version: string) {
    const wrong = (what: string): Error => new Refused(1064, `You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near ${what}`)
    this.reader = new Reader(piecesOf(text, RULES, (at) => wrong(`'${text.slice(at, at + 20)}'`)), wrong)
  }

  run(): Answer {
    const { reader } = this
    const answer = this.statement()
    reader.end()
    if (this.used !== this.given.length) throw new Refused(1210, 'Incorrect arguments to EXECUTE')
    return answer
  }

  private statement(): Answer {
    const { reader } = this
    if (reader.take('select')) return this.select()
    if (reader.take('insert')) return this.insert()
    if (reader.take('delete')) return this.remove()
    if (reader.take('create')) return this.create()
    if (reader.take('drop')) {
      reader.need('table')
      const isLoose = this.words('if', 'exists')
      const { database, name } = this.place()
      if (!this.all.get(database)?.delete(name) && !isLoose) throw new Refused(1051, `Unknown table '${name}'`)
      return null
    }
    if (reader.take('use')) {
      this.session.database = this.known(this.name())
      return null
    }
    if (reader.take('optimize')) {
      reader.need('table')
      this.table()
      reader.take('flush')
      return null
    }
    if (reader.take('kill')) {
      reader.need('query')
      reader.kind('number')
      return null
    }
    if (reader.take('show')) {
      for (const one of ['create', 'table']) reader.need(one)
      const { name, table } = this.table()
      return { names: ['Table', 'Create Table'], rows: [[name, table.text]] }
    }
    throw reader.refuse(`'${this.text.slice(0, 20)}'`)
  }

  private words(...all: string[]): boolean {
    if (!this.reader.is(all[0]!)) return false
    for (const one of all) this.reader.need(one)
    return true
  }
  private name(): string {
    return this.reader.next?.kind === 'name' ? this.reader.kind('name').slice(1, -1).replaceAll('``', '`') : this.reader.kind('word')
  }
  private list<T>(one: () => T): T[] {
    this.reader.need('(')
    const all: T[] = []
    while (!this.reader.is(')')) { all.push(one()); if (!this.reader.take(',')) break }
    this.reader.need(')')
    return all
  }
  private known(database: string | null): string {
    if (database === null) throw new Refused(1046, 'No database selected')
    if (database !== 'information_schema' && !this.all.has(database)) throw new Refused(1049, `Unknown database '${database}'`)
    return database
  }
  private place(): { database: string; name: string } {
    const first = this.name()
    return this.reader.take('.') ? { database: this.known(first), name: this.name() } : { database: this.known(this.session.database), name: first }
  }
  private table(): { database: string; name: string; table: Table } {
    const place = this.place()
    const table = place.database === 'information_schema' ? this.schema(place.name) : this.all.get(place.database)!.get(place.name)
    if (!table) throw new Refused(1146, `Table '${place.database}.${place.name}' doesn't exist`)
    return { ...place, table }
  }
  /** What the database says about its tables. */
  private schema(name: string): Table | undefined {
    const each = [...this.all].flatMap(([schema, tables]) => [...tables].map(([own, table]) => ({ common: { table_schema: schema, table_name: own }, table })))
    const whole = ({ type, args }: Column): string => (type === 'bool' ? 'tinyint(1)' : type === 'json' ? 'JSON' : type === 'int' ? 'int(11)' : args.length > 0 ? `${type}(${args.join(', ')})` : type)
    const rows: Row[] | null = name === 'columns'
      ? each.flatMap(({ common, table }) => table.columns.map((one, at) => ({ ...common, column_name: one.name, data_type: one.type === 'bool' ? 'tinyint' : one.type, column_type: whole(one), ordinal_position: at + 1 })))
      : name === 'statistics'
        ? each.flatMap(({ common, table }) => table.indexes.flatMap(({ called, columns, type, isKey, options }) => columns.map((column) => ({ ...common, index_name: called, column_name: column, index_type: type, non_unique: isKey ? 0 : 1, index_options: options }))))
        : null
    return rows ? { text: '', columns: Object.keys(rows[0] ?? {}).map((one) => ({ name: one, type: 'text', args: [], isNeeded: false })), indexes: [], rows: new Map(rows.map((row, at) => [String(at), row])) } : undefined
  }

  private create(): Answer {
    const { reader } = this
    if (reader.take('database')) {
      const isLoose = this.words('if', 'not', 'exists')
      const name = this.name()
      if (this.all.has(name) && !isLoose) throw new Refused(1007, `Can't create database '${name}'; database exists`)
      if (!this.all.has(name)) this.all.set(name, new Map())
      return null
    }
    reader.need('table')
    const isLoose = this.words('if', 'not', 'exists')
    const { database, name } = this.place()
    const table: Table = { text: this.text, columns: [], indexes: [], rows: new Map() }
    this.list(() => this.defined(table))
    if (reader.take('collate')) reader.kind('word')
    const tables = this.all.get(database)!
    if (tables.has(name) && !isLoose) throw new Refused(1050, `Table '${name}' already exists`)
    if (!tables.has(name)) tables.set(name, table)
    return null
  }
  /** A column or an index of a new table. */
  private defined(table: Table): void {
    const { reader } = this
    const index = (type: Index['type'], more: Partial<Index> = {}): void => {
      const called = reader.is('(') ? '' : this.name()
      const columns = this.list(() => this.name())
      if (reader.take('using')) reader.need('hash')
      const options = reader.take('index_options') ? this.plainText() : ''
      for (const one of columns) if (!table.columns.some(({ name }) => name === one)) throw new Refused(1072, `Key column '${one}' doesn't exist in table`)
      if (columns.length > 0) table.indexes.push({ called: called || columns[0]!, columns, type, isKey: false, options, version: 0, ...more })
    }
    const starts = (first: string, second = 'key'): boolean => reader.is(first) && reader.later?.text.toLowerCase() === second && this.words(first, second)
    if (starts('sort') || starts('shard')) return index('SHARD', { called: '__SHARDKEY' })
    if (starts('primary') || starts('unique')) return index('COLUMNSTORE HASH', { isKey: true })
    if (starts('vector', 'index')) return index('VECTOR')
    if (reader.take('fulltext')) return index('FULLTEXT', { version: this.words('using', 'version') ? Number(reader.kind('number')) : 1 })
    if (reader.take('key')) return index('COLUMNSTORE HASH')
    const column = { name: this.name(), ...this.type(), isNeeded: false }
    if (reader.take('collate')) reader.kind('word')
    if (this.words('not', 'null')) column.isNeeded = true
    table.columns.push(column)
  }
  private type(): { type: string; args: string[] } {
    const type = this.reader.kind('word').toLowerCase()
    return { type, args: this.reader.is('(') ? this.list(() => this.reader.next?.kind === 'number' ? this.reader.kind('number') : this.reader.kind('word')) : [] }
  }
  private plainText(): string {
    return this.reader.kind('text').slice(1, -1).replace(/\\([\s\S])|(['"])\2/g, (_, sign: string | undefined, twice: string) => (sign === undefined ? twice : (ESCAPED[sign] ?? sign)))
  }

  private insert(): Answer {
    const { reader } = this
    reader.need('into')
    const { table } = this.table()
    const names = reader.is('(') ? this.list(() => this.name()) : table.columns.map(({ name }) => name)
    const columns = names.map((name) => this.column(table, name))
    reader.need('values')
    const rows: unknown[][] = []
    do rows.push(this.list(() => this.value()({}, null))); while (reader.take(','))
    const changes: string[] = []
    if (this.words('on', 'duplicate', 'key', 'update')) do {
      const name = this.name()
      for (const one of ['=', 'values', '(']) reader.need(one)
      if (this.name() !== name) throw reader.refuse('the made-up service takes only the same column')
      reader.need(')')
      changes.push(name)
    } while (reader.take(','))
    const [key] = table.indexes.find(({ isKey }) => isKey)?.columns ?? []
    const made = rows.map((values) => {
      if (values.length !== columns.length) throw new Refused(1136, "Column count doesn't match value count")
      const row: Row = Object.fromEntries(table.columns.map(({ name }) => [name, null]))
      for (const [at, { name, type, args }] of columns.entries()) row[name] = turned(values[at], type, args)
      for (const { name, isNeeded } of table.columns) if (isNeeded && row[name] === null) throw new Refused(1048, `Column '${name}' cannot be null`)
      return row
    })
    // all of them or none
    for (const row of made) if (key !== undefined && changes.length === 0 && table.rows.has(String(row[key]))) throw new Refused(1062, `Duplicate entry for key '${key}'`)
    for (const row of made) {
      const id = key === undefined ? crypto.randomUUID() : String(row[key])
      const there = table.rows.get(id)
      table.rows.set(id, there ? { ...there, ...Object.fromEntries(changes.map((name) => [name, row[name]])) } : row)
    }
    return null
  }
  private column(table: Table, name: string): Column {
    const column = table.columns.find((one) => one.name.toLowerCase() === name.toLowerCase())
    if (!column) throw new Refused(1054, `Unknown column '${name}' in 'field list'`)
    return column
  }
  private remove(): Answer {
    this.reader.need('from')
    const { table } = this.table()
    const goes: Value = this.reader.take('where') ? this.value() : () => 1
    for (const [id, row] of table.rows) if (isTrue(goes(row, table))) table.rows.delete(id)
    return null
  }

  private select(): Answer {
    const { reader } = this
    const wanted: Array<{ name: string; value: Value | 'all' | 'count' }> = []
    do {
      const from = reader.next?.text ?? ''
      const value: Value | 'all' | 'count' = reader.take('*') ? 'all' : reader.is('count') ? (this.words('count', '(', '*', ')'), 'count') : this.value()
      wanted.push({ name: reader.take('as') ? this.name() : from, value })
    } while (reader.take(','))
    if (reader.take('from')) this.from = this.table()
    const table = this.from?.table ?? null
    let rows = table ? [...table.rows.values()] : [{}]
    const fits: Value | null = reader.take('where') ? this.value() : null
    const only = (some: Row[]): Row[] => (fits ? some.filter((row) => isTrue(fits(row, table))) : some)
    if (this.words('order', 'by')) {
      const own = reader.next?.text
      const alias = wanted.find(({ name, value }) => name === own && typeof value === 'function')
      const by = alias && ![',', '(', '.'].includes(reader.later?.text ?? '') ? (reader.kind('word'), alias.value as Value) : this.value()
      const most = reader.take('search_options') ? Number((JSON.parse(this.plainText()) as { k?: unknown }).k) : null
      if (reader.take('use')) for (const one of ['index', '(', ')']) reader.need(one)
      const way = reader.take('desc') ? -1 : (reader.take('asc'), 1)
      const sorted = (some: Row[]): Row[] => some.map((row) => ({ row, at: by(row, table) })).sort((a, b) => way * (order(a.at, b.at) ?? 0)).map(({ row }) => row)
      // before the version 10, the conditions take away from those that the index has found
      rows = most !== null && Number.parseInt(this.version, 10) < 10 ? only(sorted(rows).slice(0, most)) : sorted(only(rows))
    } else rows = only(rows)
    if (reader.take('limit')) rows = rows.slice(0, Number(reader.kind('number')))
    if (wanted.some(({ value }) => value === 'count')) return { names: wanted.map(({ name }) => name), rows: [[rows.length]] }
    const each = wanted.flatMap(({ name, value }) => (value === 'all' ? table!.columns.map((column) => ({ name: column.name, value: ((row) => row[column.name]) as Value })) : [{ name, value: value as Value }]))
    return { names: each.map(({ name }) => name), rows: rows.map((row) => each.map(({ value }) => value(row, table))) }
  }

  private value(): Value {
    let first = this.both()
    while (this.reader.take('or')) {
      const [a, b] = [first, this.both()]
      first = (...at) => { const [x, y] = [a(...at), b(...at)]; return isTrue(x) || isTrue(y) ? 1 : x === null || y === null ? null : 0 }
    }
    return first
  }
  private both(): Value {
    let first = this.not()
    while (this.reader.take('and')) {
      const [a, b] = [first, this.not()]
      first = (...at) => { const [x, y] = [a(...at), b(...at)]; return (x !== null && !isTrue(x)) || (y !== null && !isTrue(y)) ? 0 : x === null || y === null ? null : 1 }
    }
    return first
  }
  private not(): Value {
    if (!this.reader.take('not')) return this.compared()
    const one = this.not()
    return (...at) => { const value = one(...at); return value === null ? null : flag(!isTrue(value)) }
  }
  private compared(): Value {
    const { reader } = this
    const a = this.apart()
    if (reader.take('is')) {
      const isNot = reader.take('not')
      reader.need('null')
      return (...at) => flag((a(...at) === null) !== isNot)
    }
    if (reader.take('in')) {
      const all = this.list(() => this.value())
      return (...at) => { const ways = all.map((one) => order(a(...at), one(...at))); return ways.includes(0) ? 1 : ways.includes(null) ? null : 0 }
    }
    const sign = Object.keys(SIGNS).find((one) => reader.take(one))
    if (sign === undefined) return a
    const b = this.apart()
    return (...at) => { const way = order(a(...at), b(...at)); return way === null ? null : flag(SIGNS[sign]!(way)) }
  }
  private apart(): Value {
    const a = this.one()
    const sign = ['/', '<*>', '<->'].find((one) => this.reader.take(one))
    if (sign === undefined) return a
    const b = this.one()
    if (sign !== '/') return (...at) => near(a(...at), b(...at), sign === '<->' ? 'euclid' : 'dot')
    return (...at) => { const [x, y] = [a(...at), b(...at)]; return x === null || y === null || Number(y) === 0 ? null : Number(x) / Number(y) }
  }
  private one(): Value {
    const { reader } = this
    if (reader.take('binary')) {
      const inner = this.one()
      return (...at) => { const value = inner(...at); return value === null ? null : new Exactly(value instanceof Json ? value.text : String(value)) }
    }
    const isBeside = reader.next?.kind === 'value'
    let value = this.simple()
    let isBytes = false
    while (reader.take(':>')) {
      const { type, args } = this.type()
      const before = value
      if (type === 'longblob' && isBeside && !isBytes) {
        const given = this.given[this.used - 1]
        isBytes = true
        value = () => (typeof given === 'string' ? new TextEncoder().encode(given) : given)
      } else value = (...at) => turned(before(...at), type, args)
    }
    return value
  }
  private simple(): Value {
    const { reader } = this
    const { next } = reader
    if (next?.kind === 'number') { const number = Number(reader.kind('number')); return () => number }
    if (next?.kind === 'text') { const text = this.plainText(); return () => text }
    if (next?.kind === 'value') {
      reader.kind('value')
      if (this.used >= this.given.length) throw new Refused(1210, 'Incorrect arguments to EXECUTE')
      const value = this.given[this.used++]!
      const plain = value instanceof Uint8Array ? new TextDecoder().decode(value) : value
      return () => plain
    }
    if (reader.take('-')) { const inner = this.simple(); return (...at) => -Number(inner(...at)) }
    if (reader.take('(')) {
      const inner = this.value()
      reader.need(')')
      return inner
    }
    if (reader.take('true')) return () => 1
    if (reader.take('false')) return () => 0
    if (reader.take('null')) return () => null
    if (reader.take('@@memsql_version')) {
      // a MySQL, which speaks in the same way
      if (this.version === '') throw new Refused(1193, "Unknown system variable 'memsql_version'")
      return () => this.version
    }
    if (next?.kind === 'word' && reader.later?.text === '(') return this.call(reader.kind('word').toLowerCase())
    const name = this.name()
    return (row, table) => {
      if (!table) throw new Refused(1054, `Unknown column '${name}' in 'field list'`)
      return Object.hasOwn(row, name) ? row[name] : row[this.column(table, name).name]
    }
  }
  private call(name: string): Value {
    const { reader } = this
    if (name === 'match') return this.match()
    if (name === 'cast') {
      reader.need('(')
      const value = this.value()
      reader.need('as')
      const { type, args } = this.type()
      reader.need(')')
      return (...at) => turned(value(...at), type, args)
    }
    const given = this.list(() => this.value())
    if (name === 'database') return () => this.session.database
    const of = CALLS[name]
    if (!of) throw new Refused(1128, `Function '${this.session.database}.${name}' is not defined`)
    return (...at) => of(...given.map((one) => one(...at)))
  }
  private match(): Value {
    const { reader } = this
    reader.need('(')
    const isWhole = reader.take('table')
    const name = isWhole ? this.place().name : this.name()
    for (const one of [')', 'against', '(']) reader.need(one)
    const question = this.value()
    reader.need(')')
    return (row, table) => {
      const index = table?.indexes.find(({ type, version, columns }) => type === 'FULLTEXT' && (isWhole ? version === 2 : version === 1 && columns.includes(name)))
      if (!index) throw new Refused(1191, "Can't find FULLTEXT index matching the column list")
      const found = asked(String(question(row, table)), isWhole)
      const column = found?.column ?? name
      return found && index.columns.includes(column) ? matches(row[column], found.words) : 0
    }
  }
}
