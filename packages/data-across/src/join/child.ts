/**
 * The closed process that holds the rows of one question and works out its last step, and then is gone. It begins DuckDB in its memory, gives up everything else, and only then says that it
 * is ready. Over its standard input come the tables, their rows and the statements (`frames.ts`), and over its standard output go the answers. `process.ts` ends it when it takes too long or
 * too much memory.
 *
 * What DuckDB says about a value can have that value in it. So only the kind of a mistake goes out, and its words alone when they are about the statement.
 */
import { availableParallelism } from 'node:os'
import { type DuckDBConnection, DuckDBInstance, type DuckDBPreparedStatement, type DuckDBType, DuckDBTypeId, type DuckDBValue, JsonDuckDBValueConverter } from '@duckdb/node-api'
import { FRAME, framesOf, type GivenColumn, type SaidAnswer, type SaidAnswers, type SaidFacts, type SaidNo, type StatementFrame, type StatementsFrame, type TableFacts, type TablesFrame } from './frames.ts'
import { CLOSED, giveUp, inZone, lock, WALLS } from './lock.ts'
import { QUOTIENT } from './quotient.ts'
import { MOST_DIGITS, sqlType } from './types.ts'

/** More of them do not make a small question quicker, and a large one leaves something for the others. */
const MOST_THREADS = 4
/** The rest of what the process may have is for its own program. */
const MEMORY = process.env.MOST_MEMORY ?? '512MB'

/** Numbers with so many digits are quick, and two of them can be multiplied without a thought. */
const NARROW = 18
/** With more columns of numbers than these, a table is written once more with all of them, and not changed column by column: for a few thousand rows that takes a fifth of the time. */
const SOME = 3
/** For a moment it is there twice then. With more rows than these, each column changes by itself, which needs less room. */
const MANY = 500_000

/** A mistake whose kind may go out. */
class No extends Error {
  constructor(readonly said: SaidNo) {
    super(said.no)
  }
}
const say = (line: unknown): Promise<number> => Bun.write(Bun.stdout, `${JSON.stringify(line)}\n`)
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What kind of mistake DuckDB means (https://duckdb.org/docs/2.0/dev/internal_errors, the word in front of its message). */
function kindOf(error: unknown): SaidNo {
  const words = wordsOf(error)
  if (/^Out of Memory Error/i.test(words)) return { no: 'too_much' }
  if (/^(?:Out of Range|Conversion) Error/i.test(words)) return { no: 'numbers' }
  // these look at the statement and at the names and types of the columns, before a row is read
  if (/^(?:Parser|Syntax|Binder|Catalog) Error/i.test(words)) return { no: 'bad_statement', said: words.split('\n')[0]!.slice(0, 500) }
  if (/^(?:Permission|Not implemented|Invalid Input|TransactionContext) Error/i.test(words)) return { no: 'bad_statement', said: `${words.split(':')[0]}.` }
  // more values than the statement has places for: a mistake of the one who wrote it, and no value is in these words
  const places = /Can not bind to parameter number \d+, statement only has \d+ parameter/.exec(words)
  return places ? { no: 'bad_statement', said: places[0] } : { no: 'broken' }
}

/** One table, which takes its rows, several pieces of them at the same time. */
class Table {
  private rows = 0
  private readonly name: string
  /** Where the rows come in. Numbers are texts there until all of them are known. */
  private readonly given: string
  private readonly columns: readonly GivenColumn[]
  private readonly schema: string | null
  private readonly inserts = new Map<DuckDBConnection, Promise<DuckDBPreparedStatement>>()

  constructor(private readonly connection: DuckDBConnection, private readonly at: number, { name, columns }: TablesFrame['tables'][number]) {
    this.name = name.map(quoted).join('.')
    this.given = columns.filter(({ type }) => type === 'number').length > SOME ? [...name.slice(0, -1), `${name.at(-1)!} as given`].map(quoted).join('.') : this.name
    this.schema = name.length > 1 ? quoted(name[0]!) : null
    this.columns = columns
  }

  async begin(): Promise<this> {
    if (this.schema !== null) await this.connection.run(`create schema if not exists ${this.schema}`)
    await this.make(this.connection, this.given, () => 'varchar')
    return this
  }

  get count(): number { return this.rows }

  private async make(over: DuckDBConnection, name: string, numberAt: (column: number) => string): Promise<void> {
    await over.run(`create table ${name} (${this.columns.map(({ name: column, type }, at) => `${quoted(column)} ${type === 'number' ? numberAt(at) : type === 'instant' ? 'timestamp' : sqlType(type)!}`).join(', ')})`)
  }

  /** The lists of a piece are as long as each other, and are taken apart side by side. */
  private insert(over: DuckDBConnection): Promise<DuckDBPreparedStatement> {
    const known = this.inserts.get(over)
    if (known) return known
    const made = over.prepare(`insert into ${this.given} select ${this.columns.map(({ type }, at) => this.cast(`unnest(v[${at + 1}])`, type)).join(', ')} from (select from_json($1::varchar, '[["VARCHAR"]]') as v)`)
    this.inserts.set(over, made)
    return made
  }

  private cast(value: string, type: GivenColumn['type']): string {
    // an order of letters belongs to the column
    if (type === 'number' || type.startsWith('varchar')) return value
    // what comes without a zone is a time of that of the question, which is UTC where nobody says another one
    return type === 'instant' ? `cast(${value} as timestamptz) at time zone 'UTC'` : `cast(${value} as ${sqlType(type)!})`
  }

  /** `piece`: the values of each column, as one text of JSON. */
  async add(piece: Uint8Array, over: DuckDBConnection): Promise<void> {
    const insert = await this.insert(over)
    insert.bindVarchar(1, new TextDecoder().decode(piece))
    try {
      this.rows += (await insert.run()).rowsChanged
    } catch (error) {
      throw /^(?:Conversion|Invalid Input|Out of Range) Error/i.test(wordsOf(error)) ? new No({ no: 'broken_table', table: this.at, column: await this.culprit(piece) }) : error
    }
  }

  /** The column with a value that is not of its type. */
  private async culprit(piece: Uint8Array): Promise<string> {
    for (const [at, { name, type }] of this.columns.entries()) {
      if (type === 'number') continue
      const tried = await this.connection.prepare(`select count(${this.cast('x', type)}) from (select unnest(from_json($1::varchar, '[["VARCHAR"]]')[${at + 1}]) as x)`)
      tried.bindVarchar(1, new TextDecoder().decode(piece))
      try {
        await tried.run()
      } catch {
        return name
      }
    }
    return this.columns[0]!.name
  }

  /** Each number becomes one of the width that the numbers of its column have, so that sums have room and nothing is rounded. */
  async end(over: DuckDBConnection): Promise<TableFacts> {
    const found = await this.widths(over)
    for (const [at, { odd, before, behind }] of found) {
      if (odd > 0) throw new No({ no: 'broken_table', table: this.at, column: this.columns[at]!.name })
      if (before + behind <= NARROW) continue
      // a sign, and zeros that say nothing, are no digits. That takes longer, and for most columns it does not matter
      const x = quoted(this.columns[at]!.name)
      const [row] = (await over.runAndReadAll(`select max(strlen(ltrim(split_part(${x}, '.', 1), '+-0'))), max(strlen(rtrim(split_part(${x}, '.', 2), '0'))) from ${this.given}`)).getRows()
      const [less, rest] = [Number(row![0]), Number(row![1])]
      if (less + rest > MOST_DIGITS) throw new No({ no: 'numbers' })
      found.set(at, { odd, before: less, behind: rest })
    }
    const typeOf = (at: number): string => { const { before, behind } = found.get(at)!; return `decimal(${Math.max(1, before + behind)}, ${behind})` }
    if (this.given === this.name || this.rows > MANY) {
      for (const at of found.keys()) await over.run(`alter table ${this.given} alter ${quoted(this.columns[at]!.name)} type ${typeOf(at)}`)
      if (this.given !== this.name) await over.run(`alter table ${this.given} rename to ${this.name.slice(this.schema === null ? 0 : this.schema.length + 1)}`)
    } else {
      await this.make(over, this.name, typeOf)
      await over.run(`insert into ${this.name} select * from ${this.given}`)
      await over.run(`drop table ${this.given}`)
    }
    return { rows: this.rows, digits: this.columns.map((_, at) => { const own = found.get(at); return own ? [own.before, own.behind] : null }) }
  }

  /** Of each column with numbers: the most digits before and behind the point, and how many values are no numbers. One look at all of them takes a fraction of the time of one for each. */
  private async widths(over: DuckDBConnection): Promise<Map<number, { before: number; behind: number; odd: number }>> {
    const found = new Map(this.columns.flatMap(({ type }, at) => (type === 'number' ? [[at, { before: 0, behind: 0, odd: 0 }]] : [])))
    if (found.size === 0) return found
    const values = [...found.keys()].map((at) => `select ${at} as n, ${quoted(this.columns[at]!.name)} as x from ${this.given}`).join(' union all ')
    const rows = (await over.runAndReadAll(`
      select n, max(if(point = 0, strlen(x), point - 1)), max(if(point = 0, 0, strlen(x) - point)), count(*) filter (where not regexp_full_match(x, '[-+]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)'))
      from (select n, x, strpos(x, '.') as point from (${values}) as one where x is not null) as pointed group by n`)).getRows()
    for (const [at, before, behind, odd] of rows) found.set(Number(at), { before: Number(before), behind: Number(behind), odd: Number(odd) })
    return found
  }
}

/** A value as the text that DuckDB writes. */
function textOf(value: DuckDBValue, type: DuckDBType): string | null {
  if (value === null) return null
  switch (type.typeId) {
    case DuckDBTypeId.LIST: case DuckDBTypeId.ARRAY: case DuckDBTypeId.STRUCT: case DuckDBTypeId.MAP: case DuckDBTypeId.UNION:
      return JSON.stringify(JsonDuckDBValueConverter(value, type, JsonDuckDBValueConverter))
    default: return String(value)
  }
}

async function prepared(connection: DuckDBConnection, { sql, values }: Omit<StatementFrame, 'limit'>): Promise<DuckDBPreparedStatement> {
  const statement = await connection.prepare(sql)
  for (const [at, value] of values.entries()) {
    if (value === null) statement.bindNull(at + 1)
    else statement.bindVarchar(at + 1, value)
  }
  return statement
}

async function answer(connection: DuckDBConnection, question: StatementFrame, room: { bytes: number }): Promise<SaidAnswer> {
  const statement = await prepared(connection, question)
  // one that is not read to its end holds up the next statement, until it is closed
  using result = await statement.stream()
  const types = result.columnTypes()
  const columns = result.columnNames().map((name, at) => ({ name, type: String(types[at]) }))
  const rows: SaidAnswer['rows'] = []
  for (;;) {
    const chunk = await result.fetchChunk()
    if (chunk === null || chunk.rowCount === 0) return { columns, rows, more: false }
    for (const row of chunk.getRows()) {
      const texts = row.map((value, at) => textOf(value, types[at]!))
      if (rows.length === question.limit) return { columns, rows, more: true, next: texts }
      for (const text of texts) room.bytes -= text === null ? 4 : text.length + 3
      if (room.bytes < 0) throw new No({ no: 'too_much_answer' })
      rows.push(texts)
    }
  }
}

const memory = async (connection: DuckDBConnection): Promise<number> => Number((await connection.runAndReadAll('select coalesce(sum(memory_usage_bytes), 0)::double from duckdb_memory()')).getRowsJS()[0]![0])

const instance = await DuckDBInstance.create(':memory:', { ...CLOSED, memory_limit: MEMORY, threads: String(Math.min(MOST_THREADS, availableParallelism())) })
const connection = await instance.connect()
await connection.run(QUOTIENT)
await lock(connection)
/** Ways in, for pieces of rows that are taken apart side by side. One of them alone would be the slowest part of a large question. */
const lanes = [connection, await instance.connect(), await instance.connect()].map((over) => ({ over, free: Promise.resolve() }))
// what the first question would wait for otherwise: a statement of each kind has been through the program once
await connection.runAndReadAll(`select sum(x::decimal(4, 2))::varchar from (select unnest(from_json('["1.5"]', '["VARCHAR"]')) as x)`)
const walls = giveUp()
// with a wall less it gets no rows
if (WALLS[process.platform]?.some((one) => !walls.includes(one))) process.exit(1)
await say({ ready: true, walls })

let tables: Table[] = []
/** What is about one table alone, side by side. With many rows one after the other, so that the memory has to hold what one of them needs. */
async function besideEachOther(all: ReadonlyArray<(over: DuckDBConnection) => Promise<void>>): Promise<void> {
  const left = [...all]
  const isSmall = tables.reduce((sum, { count }) => sum + count, 0) <= MANY
  await Promise.all((isSmall ? lanes : lanes.slice(0, 1)).map(async ({ over }) => {
    try {
      for (let next = left.shift(); next; next = left.shift()) await next(over)
    } catch (error) {
      left.length = 0
      throw error
    }
  }))
}
let mostAnswerBytes = 0
/** The first mistake. What still comes is not looked at. */
let no: SaidNo | null = null
const text = new TextDecoder()
async function work(what: () => Promise<void>): Promise<void> {
  if (no !== null) return
  try {
    await what()
  } catch (error) {
    no ??= error instanceof No ? error.said : kindOf(error)
    // what it holds already is for nothing
    tables = []
  }
}

for await (const { kind, table, body } of framesOf(Bun.stdin.stream() as unknown as AsyncIterable<Uint8Array>)) {
  switch (kind) {
    case FRAME.tables: {
      const given = JSON.parse(text.decode(body)) as TablesFrame
      mostAnswerBytes = given.mostAnswerBytes
      await work(async () => { if (given.zone !== 'UTC') await inZone(connection, given.zone) })
      await work(async () => { for (const [at, one] of given.tables.entries()) tables.push(await new Table(connection, at, one).begin()) })
      break
    }
    case FRAME.rows: {
      // the one that is free first, and the first one as long as it keeps up
      const lane = await Promise.race(lanes.map((one) => one.free.then(() => one)))
      lane.free = work(() => tables[table]!.add(body, lane.over))
      break
    }
    case FRAME.end: {
      await Promise.all(lanes.map(({ free }) => free))
      const facts: TableFacts[] = []
      await work(() => besideEachOther(tables.map((one, at) => async (over) => { facts[at] = await one.end(over) })))
      await say((no ?? { facts }) satisfies SaidFacts)
      break
    }
    case FRAME.statements: {
      const from = performance.now()
      const answers: SaidAnswer[] = []
      const others: Array<SaidAnswer | null> = []
      let memoryBytes = 0
      await work(async () => {
        const { ofEach, first, questions, also } = JSON.parse(text.decode(body)) as StatementsFrame
        const change = async (over: DuckDBConnection, all: StatementsFrame['first']): Promise<void> => { for (const one of all) await (await prepared(over, one)).run() }
        await besideEachOther(ofEach.map((one) => (over) => change(over, one)))
        await change(connection, first)
        // nothing but questions from here on
        await connection.run('begin transaction read only')
        const room = { bytes: mostAnswerBytes }
        for (const question of questions) answers.push(await answer(connection, question, room))
        // a statement that fails ends the transaction, and nothing can be asked any more
        memoryBytes = await memory(connection)
        if (also) {
          const left = Math.min(also.mostMs, also.until - (performance.now() - from))
          let isOver = left <= 0
          const over = setTimeout(() => { isOver = true; connection.interrupt() }, Math.max(0, left))
          for (const question of also.questions) others.push(isOver ? null : await answer(connection, question, { ...room }).catch(() => null))
          clearTimeout(over)
        }
      })
      await say((no ?? { answers, also: others, ms: performance.now() - from, memoryBytes }) satisfies SaidAnswers)
    }
  }
}
