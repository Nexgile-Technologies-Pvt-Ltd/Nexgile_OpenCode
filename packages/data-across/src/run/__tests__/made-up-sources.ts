/** The sources of the made-up company as databases of this program, so that a plan can be run without a server. Each of them is asked with the query that a database would get. */
import { everyTableOf } from '@nexgile/agent-spec/asked'
import { type DuckDBConnection, DuckDBInstance } from '@duckdb/node-api'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { type Portion, type QuestionTable, writeQuestion, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { QUOTIENT } from '../../join/quotient.ts'
import { duckdbSql, LETTERS } from '../../join/sql.ts'
import type { Row } from '../../join/index.ts'
import type { PlanPart, PlanTable } from '../../plan/index.ts'
import { type AmongKeys, inPortions, type Source } from '../index.ts'

const typeOf = (fields: Columns, name: string): { kind: 'text' | 'decimal' | 'boolean' | 'date' | 'moment'; type: string } => {
  const field = fields[name]!
  if (field.type === 'integer') return { kind: 'decimal', type: 'decimal(19, 0)' }
  if (field.type === 'boolean') return { kind: 'boolean', type: 'boolean' }
  const format = field.type === 'string' ? field.format : undefined
  return format === 'decimal' ? { kind: 'decimal', type: 'decimal(38, 4)' } : format === 'date' ? { kind: 'date', type: 'date' } : format === 'date-time' ? { kind: 'moment', type: 'timestamp' } : { kind: 'text', type: 'varchar' }
}

export interface Asked { part: string; connection: string; sql: string; values: string[]; rows: number; keys: number | null }
export class MadeUpSources {
  readonly asked: Asked[] = []
  private constructor(private readonly connection: DuckDBConnection) {}

  /** `tables`: the fields of each one, with its rows in this order. */
  static async with(tables: ReadonlyArray<{ id: string; fields: Columns; rows: readonly Row[] }>): Promise<MadeUpSources> {
    const connection = await (await DuckDBInstance.create(':memory:', { threads: '2' })).connect()
    await connection.run(QUOTIENT)
    for (const { id, fields, rows } of tables) {
      const names = Object.keys(fields)
      await connection.run(`create table "${id}" (${names.map((name) => `"${name}" ${typeOf(fields, name).type}`).join(', ')})`)
      const insert = await connection.prepare(`insert into "${id}" select ${names.map((name, at) => `cast(v[${at + 1}] as ${typeOf(fields, name).type})`).join(', ')} from (select unnest(from_json($1::varchar, '[["VARCHAR"]]')) as v)`)
      insert.bindVarchar(1, JSON.stringify(rows))
      await insert.run()
    }
    return new MadeUpSources(connection)
  }

  /** What somebody does in the source meanwhile. */
  async run(sql: string): Promise<void> {
    await this.connection.run(sql)
  }
  tableOf({ id, fields, zone, seen }: PlanTable, alias: string): QuestionTable {
    return {
      alias, seen: seen.where, clocks: { from: 'UTC', to: zone ?? 'UTC' }, fields,
      table: { kind: 'table', schema: 'main', name: id, columns: Object.keys(fields).map((name) => ({ name, ...typeOf(fields, name), nullable: true })), primaryKey: null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: true },
    }
  }
  async ask(part: PlanPart, among: AmongKeys | null): Promise<Row[]> {
    const { written, cells } = await this.cellsOf(part, among)
    return cells.map((row) => written.read(row))
  }
  async cellsOf(part: PlanPart, among: AmongKeys | null, portion?: Portion): Promise<{ written: WrittenQuestion; cells: Array<Array<string | null>> }> {
    const tables = new Map(everyTableOf(part.asks).map(({ as, id }) => [as, this.tableOf(part.tables.find((one) => one.id === id)!, as)]))
    const written = writeQuestion(duckdbSql(LETTERS), part.asks, tables, { today: part.asks.today, person: { id: 'u-1', email: 'mia@acme.test' }, ...(among && { among: { ...among, engine: 'duckdb' } }), ...(portion && { portion }) })
    const values: string[] = []
    const sql = written.parts.map((one) => (typeof one === 'string' ? one : `$${values.push(written.values[one]!)}`)).join('')
    const statement = await this.connection.prepare(sql)
    for (const [at, value] of values.entries()) statement.bindVarchar(at + 1, value)
    const cells = (await statement.runAndReadAll()).getRows().map((row) => row.map((value) => (value === null ? null : String(value))))
    this.asked.push({ part: part.id, connection: part.connection, sql, values, rows: cells.length, keys: among?.keys.length ?? null })
    return { written, cells }
  }
  /** A source that gives at most `lines` rows for one question. */
  inPortions(lines: number, mostKeys = 7): Source {
    const portionOf = async (part: PlanPart, asks: PlanPart['asks'], among: AmongKeys | null, portion: Portion | null) => {
      const { written, cells } = await this.cellsOf({ ...part, asks }, among, portion ?? undefined)
      return portion === null ? { written, cells, isCut: false } : { written, cells: cells.slice(0, lines), isCut: cells.length > lines }
    }
    return { mostKeys: () => mostKeys, ask: (part, among) => inPortions(part, lines, (asks, portion) => portionOf(part, asks, among, portion)) }
  }
  /** `mostKeys`: so few that they go in several portions. */
  source(mostKeys = 7): Source {
    const rowsOf = (part: PlanPart, among: AmongKeys | null): Promise<Row[]> => this.ask(part, among)
    return {
      mostKeys: () => mostKeys,
      async *ask(part, among) {
        const rows = await rowsOf(part, among)
        for (let at = 0; at < rows.length; at += 50) yield rows.slice(at, at + 50)
      },
    }
  }
}
