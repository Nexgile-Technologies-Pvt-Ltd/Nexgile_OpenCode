/**
 * Reads the query that fills a table of Power BI, in the language M, and tells which table of a database it takes and what it does to it.
 * https://learn.microsoft.com/en-us/powerquery-m/m-spec-introduction
 *
 * The query is not run. Steps that only name, sort or leave out are followed. A step that changes rows or values is said with its name, and the numbers
 * over it are listed: a number of the map counts the rows as they are in the database.
 */
import { laterBy } from '../days.ts'
import type { Lies } from '../model.ts'
import { Untold } from '../why.ts'
import type { Compare, Dax } from './parse.ts'

type M =
  | { is: 'text'; text: string }
  | { is: 'number'; text: string }
  | { is: 'name'; text: string }
  | { is: 'yes'; value: boolean }
  | { is: 'null' }
  /** `[Status]` of the row, or of what stands in front. */
  | { is: 'field'; of: M | null; name: string }
  | { is: 'record'; fields: Map<string, M> }
  | { is: 'list'; items: M[] }
  /** `Source{[Schema="dbo", Item="Orders"]}` */
  | { is: 'item'; of: M; by: M }
  | { is: 'call'; of: M; args: M[] }
  | { is: 'each'; of: M }
  | { is: 'steps'; steps: Map<string, M>; result: M }
  | { is: 'two'; op: string; left: M; right: M }
  | { is: 'not'; of: M }
  | { is: 'type'; name: string }
  | { is: 'other' }

type Token = { is: 'text' | 'number' | 'word' | 'quoted' | 'field' | 'sign' | 'end'; text: string }
const TOKEN = /\s+|\/\/[^\n]*|(?<quoted>#"(?:[^"]|"")*")|(?<text>"(?:[^"]|"")*")|(?<number>0x[\da-f]+|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)|(?<field>\[\s*(?:#"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_.]*(?:[ ]+[\p{L}\p{N}_.]+)*)\s*\]\??)|(?<word>#?[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*)|(?<sign>=>|<=|>=|<>|\.\.\.|\.\.|\?\?|[-+*/&=<>(){}[\],;@?])/giuy
const MOST_CHARACTERS = 2_000_000
const cannot = (what: string): never => { throw new Untold('changed_table', what) }
const unquoted = (text: string): string => text.replace(/^#?"|"$/g, '').replaceAll('""', '"')

function tokensOf(text: string): Token[] {
  if (text.length > MOST_CHARACTERS) throw new Untold('too_large')
  const tokens: Token[] = []
  for (let at = 0; at < text.length; at = TOKEN.lastIndex) {
    TOKEN.lastIndex = at
    if (text.startsWith('/*', at)) { const end = text.indexOf('*/', at + 2); if (end < 0) return cannot('a query that cannot be read'); TOKEN.lastIndex = end + 2; continue }
    const groups = TOKEN.exec(text)?.groups
    if (!groups) return cannot('a query that cannot be read')
    const [is, found] = Object.entries(groups).find(([, value]) => value !== undefined) ?? []
    if (is === undefined) continue
    tokens.push({ is: is as Token['is'], text: is === 'text' || is === 'quoted' ? unquoted(found!) : is === 'field' ? found!.slice(1, found!.endsWith('?') ? -2 : -1).trim().replace(/^#"[^]*"$/, unquoted) : found! })
  }
  return [...tokens, { is: 'end', text: '' }]
}

class Reader {
  private at = 0
  private depth = 0
  private readonly tokens: Token[]
  constructor(tokens: Token[]) { this.tokens = tokens }
  private get next(): Token { return this.tokens[this.at]! }
  private sign(...signs: string[]): boolean { if (this.next.is !== 'sign' || !signs.includes(this.next.text)) return false; this.at++; return true }
  private word(...words: string[]): boolean { if (this.next.is !== 'word' || !words.includes(this.next.text)) return false; this.at++; return true }
  private need(isThere: boolean): void { if (!isThere) cannot('a query that cannot be read') }
  whole(): M { const value = this.any(); this.need(this.next.is === 'end'); return value }

  private any(): M {
    if (++this.depth > 200) cannot('a query that is too deep')
    try {
      if (this.word('let')) {
        const steps = new Map<string, M>()
        do {
          const { next } = this
          this.need(next.is === 'word' || next.is === 'quoted')
          this.at++
          this.need(this.sign('='))
          steps.set(next.text, this.any())
        } while (this.sign(','))
        this.need(this.word('in'))
        return { is: 'steps', steps, result: this.any() }
      }
      if (this.word('each')) return { is: 'each', of: this.any() }
      if (this.word('if')) { this.any(); this.need(this.word('then')); this.any(); this.need(this.word('else')); this.any(); return { is: 'other' } }
      if (this.word('try')) { this.any(); if (this.word('otherwise')) this.any(); return { is: 'other' } }
      if (this.word('error')) { this.any(); return { is: 'other' } }
      return this.two(0)
    } finally { this.depth-- }
  }
  private two(level: number): M {
    const ops = [['or'], ['and'], ['is', 'as'], ['=', '<>', '<', '<=', '>', '>='], ['??'], ['+', '-', '&'], ['*', '/'], ['meta']][level]
    if (!ops) return this.one()
    let left = this.two(level + 1)
    for (;;) {
      const op = this.next.text
      if ((this.next.is !== 'sign' && this.next.is !== 'word') || !ops.includes(op)) return left
      this.at++
      if (op === 'is' || op === 'as') { this.type(); left = op === 'as' ? left : { is: 'other' }; continue }
      const right = this.two(level + 1)
      // what stands behind "meta" says only who made it
      left = op === 'meta' ? left : { is: 'two', op, left, right }
    }
  }
  private type(): M {
    this.word('nullable')
    const { next } = this
    if (this.sign('{')) { this.any(); this.need(this.sign('}')); return { is: 'type', name: 'list' } }
    if (next.is === 'field') { this.at++; return { is: 'type', name: 'record' } }
    if (next.is === 'sign' && next.text === '[') { this.skipped(); return { is: 'type', name: 'record' } }
    this.need(next.is === 'word')
    this.at++
    if (next.text === 'table' || next.text === 'function') { if (this.next.is === 'field') this.at++; else if (this.next.is === 'sign' && (this.next.text === '[' || this.next.text === '(')) this.skipped(); if (this.word('as')) this.type() }
    return { is: 'type', name: next.text }
  }
  /** Everything up to the sign that closes. */
  private skipped(): void {
    let open = 0
    do {
      const { next } = this
      this.need(next.is !== 'end')
      if (next.is === 'sign') open += '([{'.includes(next.text) ? 1 : ')]}'.includes(next.text) ? -1 : 0
      this.at++
    } while (open > 0)
  }
  private one(): M {
    if (++this.depth > 200) cannot('a query that is too deep')
    try { return this.signed() } finally { this.depth-- }
  }
  private signed(): M {
    if (this.sign('-')) { const of = this.one(); return of.is === 'number' ? { is: 'number', text: `-${of.text}` } : { is: 'two', op: '-', left: { is: 'number', text: '0' }, right: of } }
    if (this.sign('+')) return this.one()
    if (this.word('not')) return { is: 'not', of: this.one() }
    if (this.word('type')) return this.type()
    this.sign('@')
    let value = this.first()
    for (;;) {
      if (this.next.is === 'field') { value = { is: 'field', of: value, name: this.next.text }; this.at++; continue }
      if (this.sign('(')) { value = { is: 'call', of: value, args: this.list(')') }; continue }
      if (this.sign('{')) { const [by] = this.list('}'); this.need(by !== undefined); this.sign('?'); value = { is: 'item', of: value, by: by! }; continue }
      return value
    }
  }
  private list(close: string): M[] {
    const items: M[] = []
    if (this.sign(close)) return items
    do { items.push(this.any()); if (this.sign('..')) { this.any(); items.push({ is: 'other' }) } } while (this.sign(','))
    this.need(this.sign(close))
    return items
  }
  private first(): M {
    const { next } = this
    switch (next.is) {
      case 'text':
      case 'number': this.at++; return next.is === 'text' ? { is: 'text', text: next.text } : { is: 'number', text: next.text }
      case 'quoted': this.at++; return { is: 'name', text: next.text }
      case 'field': this.at++; return { is: 'field', of: null, name: next.text }
      case 'word': {
        this.at++
        if (next.text === 'true' || next.text === 'false') return { is: 'yes', value: next.text === 'true' }
        return next.text === 'null' ? { is: 'null' } : { is: 'name', text: next.text }
      }
      case 'sign':
        if (this.sign('...')) return { is: 'other' }
        if (this.sign('{')) return { is: 'list', items: this.list('}') }
        if (this.sign('[')) return this.record()
        if (next.text === '(') {
          const from = this.at
          this.skipped()
          // a function: (name as text) as table => …
          if (this.word('as')) this.type()
          if (this.sign('=>')) { this.any(); return { is: 'other' } }
          this.at = from + 1
          const value = this.any()
          this.need(this.sign(')'))
          return value
        }
    }
    return cannot('a query that cannot be read')
  }
  private record(): M {
    const fields = new Map<string, M>()
    if (this.sign(']')) return { is: 'record', fields }
    do {
      const name: string[] = []
      while (this.next.is === 'word' || this.next.is === 'quoted' || this.next.is === 'number') { name.push(this.next.text); this.at++ }
      this.need(name.length > 0 && this.sign('='))
      fields.set(name.join(' '), this.any())
    } while (this.sign(','))
    this.need(this.sign(']'))
    return { is: 'record', fields }
  }
}

/** What a name of the finished table is: a column of the database, a product of some of them, or something that a step has made. */
export type From = { is: 'column'; name: string; /** The day alone, without its time. */ isDay?: true; /** What is behind the point is gone. */ isWhole?: true } | { is: 'made'; formula: Dax } | { is: 'changed'; why: Untold }

/** Where a table comes from. */
export interface Origin {
  /** Null: no table of a database is at its beginning. */
  lies: Lies | null
  /** Why its rows are others than those of the database. */
  problem?: Untold
  /** Conditions that each row fulfils, with the names of the database. */
  when: Dax[]
  from(column: string): From
  /** The model loads only the rows of some time, by settings of its own. */
  loadsPart?: string
}

type Value = { is: 'path'; names: string[] } | { is: 'table'; table: Table } | { is: 'plain'; value: M } | { is: 'unknown' }
interface Table { lies: Lies | null; problem?: Untold; when: Dax[]; columns: ReadonlyMap<string, From>; loadsPart?: string }

/** The functions that open a database, and where the name of the database stands in them. */
const DATABASES: Readonly<Record<string, number | null>> = {
  'Sql.Database': 1, 'Sql.Databases': null, 'PostgreSQL.Database': 1, 'MySQL.Database': 1, 'Oracle.Database': null, 'Snowflake.Databases': null, 'Databricks.Catalogs': null, 'Databricks.Contents': null, 'GoogleBigQuery.Database': null, 'AmazonRedshift.Database': 1, 'AzureDataExplorer.Contents': 1,
  'Sybase.Database': 1, 'Teradata.Database': null, 'DB2.Database': 1, 'Informix.Database': 1, 'SapHana.Database': null, 'Odbc.DataSource': null, 'OleDb.DataSource': null, 'Access.Database': null, 'Lakehouse.Contents': null, 'Fabric.Warehouse': null, 'Trino.Contents': null, 'AmazonAthena.Databases': null, 'DataLake.Contents': null, 'Excel.Workbook': null, 'PowerPlatform.Dataflows': null, 'PowerBI.Dataflows': null,
}
const SAME: ReadonlySet<string> = new Set(['Table.SelectColumns', 'Table.RemoveColumns', 'Table.ReorderColumns', 'Table.Buffer', 'Table.Sort', 'Table.PromoteHeaders', 'Table.StopFolding', 'Table.ReplaceKeys', 'Table.AddKey', 'Value.ReplaceType', 'Value.ReplaceMetadata', 'Table.TransformColumnNames'])
/** The rows stay those of the database, and there are more or fewer of them. */
const ROWS: ReadonlySet<string> = new Set(['Table.Distinct', 'Table.FirstN', 'Table.LastN', 'Table.Skip', 'Table.RemoveFirstN', 'Table.RemoveLastN', 'Table.Range', 'Table.NestedJoin', 'Table.Join', 'Table.ExpandTableColumn', 'Table.ExpandRecordColumn', 'Table.ExpandListColumn', 'Table.RemoveRowsWithErrors', 'Table.AlternateRows', 'Table.Repeat', 'Table.AddIndexColumn', 'Table.AddJoinColumn', 'Table.FuzzyNestedJoin', 'Table.MaxN', 'Table.MinN', 'Table.SplitColumn', 'Table.CombineColumns', 'Table.InsertRows'])

const isText = (value: M | undefined): value is Extract<M, { is: 'text' }> => value?.is === 'text'
const textsIn = (value: M | undefined): string[] => (isText(value) ? [value.text] : value?.is === 'list' ? value.items.filter(isText).map(({ text }) => text) : [])
/** `{{"a", x}, {"b", y}}`, or one pair alone. */
const pairsIn = (value: M | undefined): (readonly [string, M | undefined])[] => {
  if (value?.is !== 'list') return []
  const [first] = value.items
  return isText(first) ? [[first.text, value.items[1]]] : value.items.flatMap((item) => (item.is === 'list' && isText(item.items[0]) ? [[item.items[0].text, item.items[1]] as const] : []))
}
const FLIPPED: Readonly<Record<Compare, Compare>> = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' }
const COMPARE: Readonly<Record<string, Compare>> = { '=': '==', '<>': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }

/** The queries of one model. They name each other, and the values that the model keeps apart. */
export class Queries {
  private readonly texts: ReadonlyMap<string, string>
  private readonly open = new Set<string>()
  constructor(texts: ReadonlyMap<string, string>) { this.texts = texts }

  /** Where the table comes from that this query makes. */
  origin(text: string): Origin {
    try {
      const value = this.value(read(text), new Map(), 'the query')
      if (value.is === 'plain' || value.is === 'unknown') return noOrigin(new Untold('made_table'))
      const { lies, problem, when, columns, loadsPart } = this.tableOf(value, 'the query')
      return { lies, when, ...(problem ? { problem } : {}), ...(loadsPart === undefined ? {} : { loadsPart }), from: (name) => columns.get(name) ?? { is: 'column', name } }
    } catch (error) {
      if (error instanceof Untold) return noOrigin(error)
      throw error
    }
  }

  private named(name: string, steps: ReadonlyMap<string, M>): Value {
    const step = steps.get(name)
    const text = step ? undefined : this.texts.get(name)
    if (!step && text === undefined) return { is: 'unknown' }
    const key = step ? `step ${name}` : name
    if (this.open.has(key)) throw new Untold('circle', name)
    this.open.add(key)
    try { return step ? this.value(step, steps, name) : this.value(read(text!), new Map(), name) } finally { this.open.delete(key) }
  }

  private value(m: M, steps: ReadonlyMap<string, M>, step: string): Value {
    switch (m.is) {
      case 'steps': {
        // the steps of a query inside of another one are its own
        const before = [...this.open].filter((key) => key.startsWith('step '))
        for (const key of before) this.open.delete(key)
        try { return this.value(m.result, m.steps, step) } finally { for (const key of before) this.open.add(key) }
      }
      case 'name': return this.named(m.text, steps)
      case 'text':
      case 'number':
      case 'yes':
      case 'null': return { is: 'plain', value: m }
      case 'field': return m.of && (m.name === 'Data' || m.name === 'Content') ? this.value(m.of, steps, step) : { is: 'unknown' }
      case 'item': {
        const of = this.value(m.of, steps, step)
        if (of.is !== 'path' || m.by.is !== 'record') return { is: 'unknown' }
        const names = (name: string): string[] => { const field = (m.by as Extract<M, { is: 'record' }>).fields.get(name); const plain = field && this.plain(field, steps); return plain?.is === 'text' ? [plain.text] : [] }
        const [own] = [...names('Item'), ...names('Name'), ...names('Id'), ...names('entity')]
        return { is: 'path', names: [...of.names, ...names('Schema'), ...(own === undefined ? [] : [own])] }
      }
      case 'call': return this.called(m, steps, step)
      default: return { is: 'unknown' }
    }
  }
  private plain(m: M, steps: ReadonlyMap<string, M>): M | null { if (m.is !== 'name') return m; const value = this.named(m.text, steps); return value.is === 'plain' ? value.value : null }

  private tableOf(value: Value, step: string): Table {
    if (value.is === 'table') return value.table
    if (value.is !== 'path') return cannot(step)
    const [name, schema, database] = value.names.slice(-3).reverse()
    if (name === undefined) return cannot(step)
    return { lies: { ...(database === undefined ? {} : { database }), ...(schema === undefined ? {} : { schema }), name }, when: [], columns: new Map() }
  }

  private called({ of, args }: Extract<M, { is: 'call' }>, steps: ReadonlyMap<string, M>, step: string): Value {
    const name = of.is === 'name' ? of.text : ''
    const [first, second, third] = args
    if (Object.hasOwn(DATABASES, name)) {
      const options = args.find((arg) => arg.is === 'record')
      const query = options?.is === 'record' ? options.fields.get('Query') : undefined
      if (query) return this.native(query, steps)
      const at = DATABASES[name]
      const database = at == null || !args[at] ? null : this.plain(args[at], steps)
      return { is: 'path', names: database?.is === 'text' ? [database.text] : [] }
    }
    if (name === 'Value.NativeQuery' && second) return this.native(second, steps)
    if (name === 'Csv.Document' && first?.is === 'call' && isText(first.args[0])) return { is: 'path', names: [first.args[0].text.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '')] }
    if (!/^(?:Table|Value)\./.test(name) || !first) return { is: 'unknown' }
    const made = (table: Table): Value => ({ is: 'table', table })
    if (/^Table\.(?:From|Group|Combine|Pivot|Unpivot|Transpose|Profile|Schema|AggregateTableColumn|TransformRows|FromPartitions|Partition|Split|Repeat)/.test(name)) return made({ lies: null, problem: new Untold('made_table'), when: [], columns: new Map() })
    const inside = this.value(first, steps, step)
    if (inside.is === 'unknown' || inside.is === 'plain') return { is: 'unknown' }
    const table = this.tableOf(inside, step)
    const columns = new Map(table.columns)
    const from = (column: string): From => table.columns.get(column) ?? { is: 'column', name: column }
    const problem = new Untold('changed_table', step)
    const changed = (names: readonly string[]) => { for (const column of names) columns.set(column, { is: 'changed', why: problem }) }
    if (name === 'Table.TransformColumnNames') return made({ ...table, problem })
    if (SAME.has(name)) return made(table)
    switch (name) {
      case 'Table.RenameColumns': {
        const pairs = pairsIn(second).flatMap(([old, to]) => (isText(to) ? [[old, to.text] as const] : []))
        if (pairs.length === 0) return made({ ...table, problem })
        for (const [old] of pairs) columns.set(old, { is: 'changed', why: new Untold('not_in_file', old) })
        for (const [old, to] of pairs) columns.set(to, from(old))
        return made({ ...table, columns })
      }
      case 'Table.TransformColumnTypes': {
        for (const [column, type] of pairsIn(second)) {
          const before = from(column)
          const to = type?.is === 'type' || type?.is === 'name' ? (type.is === 'type' ? type.name : type.text) : ''
          if (before.is === 'column') columns.set(column, { ...before, ...(to === 'date' || to === 'Date.Type' ? { isDay: true as const } : {}), ...(/^Int\d+\.Type$/.test(to) ? { isWhole: true as const } : {}) })
        }
        return made({ ...table, columns })
      }
      case 'Table.DuplicateColumn': if (isText(second) && isText(third)) columns.set(third.text, from(second.text)); return made({ ...table, columns })
      case 'Table.ReplaceValue': { const names = textsIn(args[4]); if (names.length === 0) return made({ ...table, problem }); changed(names); return made({ ...table, columns }) }
      case 'Table.FillDown':
      case 'Table.FillUp': { const names = textsIn(second); if (names.length === 0) return made({ ...table, problem }); changed(names); return made({ ...table, columns }) }
      case 'Table.TransformColumns':
      case 'Table.ReplaceErrorValues': {
        const pairs = pairsIn(second)
        // with a function for all columns that are not named
        if (pairs.length === 0 || (third && third.is !== 'null')) return made({ ...table, problem })
        for (const [column, by] of pairs) { const before = from(column); if (by?.is === 'name' && /^(?:DateTime\.Date|Date\.From)$/.test(by.text) && before.is === 'column') columns.set(column, { ...before, isDay: true }); else changed([column]) }
        return made({ ...table, columns })
      }
      case 'Table.AddColumn': {
        if (!isText(second)) return made({ ...table, problem })
        const formula = third?.is === 'each' ? productIn(third.of, from) : null
        columns.set(second.text, formula ? { is: 'made', formula } : { is: 'changed', why: problem })
        return made({ ...table, columns })
      }
      case 'Table.SelectRows': {
        if (second?.is !== 'each') return made({ ...table, problem })
        const parts: Dax[] = []
        let { loadsPart } = table
        try {
          for (const part of partsOf(second.of)) {
            // the two values by which Power BI loads a large table piece by piece
            if (part.is === 'two' && part.right.is === 'name' && /^Range(?:Start|End)$/.test(part.right.text)) { loadsPart ??= part.left.is === 'field' ? part.left.name : 'RangeStart'; continue }
            parts.push(this.condition(part, false, from, steps))
          }
        } catch (error) { if (!(error instanceof Untold)) throw error; return made({ ...table, problem }) }
        return made({ ...table, when: [...table.when, ...parts], ...(loadsPart === undefined ? {} : { loadsPart }) })
      }
    }
    if (ROWS.has(name)) {
      const more = name === 'Table.ExpandTableColumn' || name === 'Table.ExpandRecordColumn' ? textsIn(args[3] ?? third) : name === 'Table.AddIndexColumn' ? textsIn(second) : name === 'Table.NestedJoin' ? textsIn(args[4]) : name === 'Table.CombineColumns' ? textsIn(args[3]) : []
      changed(more)
      // a number for each row changes nothing else
      return made(name === 'Table.AddIndexColumn' ? { ...table, columns } : { ...table, columns, problem })
    }
    return made({ ...table, problem })
  }

  /** `select * from public.orders` is the table itself. Any other query makes rows of its own. */
  private native(query: M, steps: ReadonlyMap<string, M>): Value {
    const text = this.plain(query, steps)
    const lies = text?.is === 'text' ? wholeTable(text.text) : null
    return { is: 'table', table: lies ? { lies, when: [], columns: new Map() } : { lies: null, problem: new Untold('made_table'), when: [], columns: new Map() } }
  }

  /** A condition on a row. In M, nothing compared with a value is neither true nor false, and such a row is left out. */
  private condition(m: M, isNot: boolean, from: (column: string) => From, steps: ReadonlyMap<string, M>): Dax {
    const side = (one: M): Dax => this.side(one, from, steps)
    switch (m.is) {
      case 'not': return this.condition(m.of, !isNot, from, steps)
      case 'yes': return { is: 'yes', value: m.value !== isNot }
      case 'field': return { is: 'compare', op: '==', like: 'exact', left: side(m), right: { is: 'yes', value: !isNot } }
      case 'two': {
        if (m.op === 'and' || m.op === 'or') return { is: 'logic', op: (m.op === 'and') !== isNot ? 'and' : 'or', left: this.condition(m.left, isNot, from, steps), right: this.condition(m.right, isNot, from, steps) }
        const op = COMPARE[m.op]
        if (!op) break
        const isYear = m.left.is === 'call' && m.left.of.is === 'name' && m.left.of.text === 'Date.Year' && m.left.args.length === 1
        const own = isNot ? FLIPPED[op] : op
        // the year of no day is nothing in M, and 1899 in DAX
        if (isYear && own !== '==' && own !== '>' && own !== '>=') break
        return { is: 'compare', op: own, like: 'exact', left: isYear ? { is: 'call', name: 'YEAR', args: [side((m.left as Extract<M, { is: 'call' }>).args[0]!)] } : side(m.left), right: side(m.right) }
      }
      case 'call': {
        if (m.of.is !== 'name' || m.args.length !== 2) break
        const [first, second] = m.args as [M, M]
        if (m.of.text === 'List.Contains' && first.is === 'list') { const found: Dax = { is: 'in', like: 'exact', of: [side(second)], list: { is: 'set', rows: first.items.map((item) => [side(item)]) } }; return isNot ? { is: 'not', of: found } : found }
        if (isNot || !isText(second)) break
        if (m.of.text === 'Text.StartsWith') return { is: 'compare', op: '==', like: 'exact', left: { is: 'call', name: 'LEFT', args: [side(first), { is: 'number', text: String([...second.text].length) }] }, right: side(second) }
        if (m.of.text === 'Text.Contains') return { is: 'call', name: 'CONTAINSSTRINGEXACT', args: [side(first), side(second)] }
      }
    }
    return cannot('a condition')
  }
  private side(m: M, from: (column: string) => From, steps: ReadonlyMap<string, M>): Dax {
    switch (m.is) {
      case 'text': return { is: 'text', text: m.text }
      case 'number': return m.text.startsWith('-') ? { is: 'minus', of: { is: 'number', text: m.text.slice(1) } } : { is: 'number', text: m.text }
      case 'yes': return { is: 'yes', value: m.value }
      case 'null': return { is: 'blank' }
      case 'name': { const plain = this.plain(m, steps); if (plain && plain.is !== 'name') return this.side(plain, from, steps); break }
      case 'field': { const own = m.of === null || (m.of.is === 'name' && m.of.text === '_') ? from(m.name) : null; if (own?.is === 'column') return { is: 'column', name: own.name }; break }
      case 'call': {
        const parts = m.args.map((arg) => (arg.is === 'number' ? Number(arg.text) : Number.NaN))
        const isDay = m.of.is === 'name' && ((m.of.text === '#date' && parts.length === 3) || (m.of.text === '#datetime' && parts.length === 6 && parts.slice(3).every((part) => part === 0)))
        if (isDay && parts.every((part) => Number.isInteger(part))) return { is: 'day', text: laterBy(`${String(parts[0]).padStart(4, '0')}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`, 0) }
      }
    }
    return cannot('a condition')
  }
}

const noOrigin = (why: Untold): Origin => ({ lies: null, problem: why, when: [], from: (name) => ({ is: 'column', name }) })
const read = (text: string): M => new Reader(tokensOf(text)).whole()
const partsOf = (m: M): M[] => (m.is === 'two' && m.op === 'and' ? [...partsOf(m.left), ...partsOf(m.right)] : [m])

/** A product of columns is the same in M and in DAX. A sum is not: one missing part makes all of it missing in M. */
function productIn(m: M, from: (column: string) => From): Dax | null {
  if (m.is === 'number' && !m.text.startsWith('-')) return { is: 'number', text: m.text }
  if (m.is === 'field' && m.of === null) { const own = from(m.name); return own.is === 'column' ? { is: 'column', name: own.name } : own.is === 'made' ? own.formula : null }
  if (m.is !== 'two' || m.op !== '*') return null
  const [left, right] = [productIn(m.left, from), productIn(m.right, from)]
  return left && right ? { is: 'math', op: '*', left, right } : null
}

/** The table of `select * from a.b.c`, with the quotes of any database. */
export function wholeTable(query: string): Lies | null {
  const part = String.raw`(?:"[^"]+"|\[[^\]]+\]|\x60[^\x60]+\x60|[\p{L}_][\p{L}\p{N}_$]*)`
  const whole = query.replace(/#\(lf\)|#\(cr\)|#\(tab\)/g, ' ').trim()
  const found = new RegExp(String.raw`^select\s+\*\s+from\s+(${part}(?:\.${part}){0,2})$`, 'iu').exec(whole.endsWith(';') ? whole.slice(0, -1).trimEnd() : whole)
  if (!found) return null
  const [name, schema, database] = [...found[1]!.matchAll(new RegExp(part, 'giu'))].map(([one]) => one.replace(/^["[\x60]|["\]\x60]$/g, '')).reverse()
  return { ...(database === undefined ? {} : { database }), ...(schema === undefined ? {} : { schema }), name: name! }
}
