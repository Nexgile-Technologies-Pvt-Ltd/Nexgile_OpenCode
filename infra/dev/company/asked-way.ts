/**
 * The way of a written question (`asked.ts`) through the product: it is checked against the right map, planned, and its parts are asked in the systems of Lumina Lamps. They lie in one PostgreSQL
 * here, and those with an address of their own (`openWay`) in a database of their own kind. So what a plan makes of a question can be held against what it means, and against the known answer.
 */
import type pg from 'pg'
import { type OpenedDatabase, openDatabase } from '../../../packages/adk/src/map/database.ts'
import { postgresReader, type TableDescription } from '../../../packages/agent-ontology/src/from-sql/index.ts'
import type { AcrossQuestion } from '../../../packages/agent-ontology/src/numbers/index.ts'
import { type KeyEngine, QUESTION_SQL, type QuestionTable, writeQuestion, type WrittenQuestion } from '../../../packages/agent-ontology/src/questions/index.ts'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf } from '../../../packages/agent-spec/src/asked/index.ts'
import { type PackageModel, readPackage } from '../../../packages/agent-spec/src/files/index.ts'
import type { Row } from '../../../packages/data-across/src/join/index.ts'
import { answerNumbers, isAcross } from '../../../packages/data-across/src/numbers/index.ts'
import { type Plan, planQuestion } from '../../../packages/data-across/src/plan/index.ts'
import { ANY_CAPITALS, runPlan, type Source } from '../../../packages/data-across/src/run/index.ts'
import { SUPPORT_DATABASE } from './containers.ts'
import { SCHEMAS, type SystemName } from './install.ts'
import { filesOfRightMap } from './right-map.ts'
import { LAST_DAY } from './numbers.ts'

export const ASKER = { id: 'u-owner', email: 'owner@acme.test' }
/** As many keys as SQL Server takes in one question, and a few less. */
const MOST_KEYS = 2_000

/** `isAsMapped`: with the currency of each amount, as the numbers over several sources need it. */
export function rightAskable(isAsMapped = false): Askable {
  const read = readPackage(filesOfRightMap())
  if (!read.ok) throw new Error(read.problems.map(({ message }) => message).join('\n'))
  const map = structuredClone(read.package.model) as PackageModel
  // these queries write down the rate of each month themselves. Of amounts that name their currency the language does not take that from anybody: for them there are the numbers of the map
  if (!isAsMapped) for (const { fields } of Object.values(map.objects)) for (const field of Object.values(fields)) if (field.type === 'string') delete field.currency_field
  // and a count that is the one of a number of the map becomes that number, which has no plan of its own (numbers-asked.integration.ts holds those)
  if (!isAsMapped) map.numbers = {}
  // nobody compares two lists here, and the one database in which the same questions are answered knows no pairs
  map.matches = {}
  return askableOf(map, Object.keys(map.objects), () => true, ['staff'], { things: Object.keys(map.things), connections: Object.keys(SCHEMAS) })
}

const textOf = ({ parts }: WrittenQuestion, sql: (typeof QUESTION_SQL)['postgresql']): string => parts.map((one) => (typeof one === 'string' ? one : sql.place(one + 1))).join('')

/** Where a table of the map lies in the PostgreSQL that holds all systems. */
const placeOf = (system: SystemName, place: string): { schema: string; name: string } => ({ schema: SCHEMAS[system], name: place.split('.').at(-1)! })

export interface Way {
  askable: Askable
  /**
   * A problem: it cannot be planned, or not be asked, with the reason. `across`: the product takes a number of the company in the place of its count, which more than one source is asked for. Its plan is
   * then the one of the count as it is written, and both have to give the same.
   */
  planned(text: string): { question: CheckedQuestion; plan: Plan; across?: AcrossQuestion } | { problem: string }
  /** Plans it and asks the systems. It fails with the sentence for whoever asked. */
  run(question: CheckedQuestion, tables?: Askable['tables']): Promise<{ rows: readonly Row[]; more: boolean }>
  /** For `runPlan`. Keeps each statement that went to a system. */
  source: Source
  statements: Array<{ part: string; connection: string; engine: string; text: string; values: string[] }>
  /** All rows of all tables of the map, in the order of their fields and with times of UTC, as `inOneDatabase` takes them. */
  rows(): Promise<Record<string, Row[]>>
  /** Closes the databases that it has opened. The client is of whoever brought it. */
  close(): Promise<void>
}

/** The ERP is a SQL Server at Lumina Lamps, and Support works with a MySQL. */
export type OwnKinds = Partial<Record<Extract<SystemName, 'erp' | 'support'>, string>>
const OWN_SCHEMAS = { erp: SCHEMAS.erp, support: SUPPORT_DATABASE } as const

/** `client`: of somebody who may read all systems. `own`: the addresses of those that are asked in a database of their own kind, with the same rows. */
export async function openWay(client: pg.ClientBase, own: OwnKinds = {}): Promise<Way> {
  const askable = rightAskable()
  const objects = new Map(askable.tables.flatMap((table) => (table.thing ? table.thing.parts.map(({ table: part }) => part) : [table])).map((table) => [table.id, table]))
  // every value as the text that the database writes
  const query = async (text: string, values: readonly unknown[] = []): Promise<Array<Record<string, string | null>>> => (await client.query({ text, values: [...values], types: { getTypeParser: () => (value: string) => value } })).rows as Array<Record<string, string | null>>
  const wanted = [...objects.values()].map(({ id, connection, place }) => ({ id, ...placeOf(connection as SystemName, place) }))
  const { tables, notRead } = await postgresReader({ query }, 'Lumina Lamps').describe(wanted.map(({ schema, name }) => ({ schema, name })))
  if (notRead.length > 0) throw new Error(`Nobody could read ${notRead.map(({ table }) => table.name).join(', ')}.`)
  const described = new Map<string, TableDescription>(wanted.map(({ id, schema, name }) => [id, tables.find((one) => one.schema === schema && one.name === name)!]))
  const opened = new Map<string, OpenedDatabase>()
  for (const [system, url] of Object.entries(own) as Array<[keyof typeof OWN_SCHEMAS, string]>) {
    const database = (await openDatabase(url, system))!
    opened.set(system, database)
    const its = wanted.filter(({ id }) => objects.get(id)!.connection === system)
    const { tables: there } = await database.reader.describe(its.map(({ name }) => ({ schema: OWN_SCHEMAS[system], name })))
    for (const { id, name } of its) described.set(id, there.find((one) => one.name === name)!)
  }
  const sql = QUESTION_SQL.postgresql
  const statements: Way['statements'] = []
  const counts = new Map<string, number>()
  for (const { id, schema, name } of wanted) counts.set(id, Number((await query(`select count(*) as n from "${schema}"."${name}"`))[0]!.n))

  const source: Source = {
    mostKeys: () => MOST_KEYS,
    anyCapitals: (connection) => ANY_CAPITALS.has(opened.get(connection)?.reader.engine ?? 'postgresql'),
    async *ask({ id: part, connection, asks, tables: own }, among) {
      const used = new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
        const { fields, zone, seen } = own.find((one) => one.id === id)!
        return [as, { alias: as, fields, table: described.get(id)!, clocks: { from: 'UTC', to: zone ?? 'UTC' }, seen: seen!.where }]
      }))
      const other = opened.get(connection)
      const engine = other?.reader.engine ?? 'postgresql'
      let written: WrittenQuestion
      const write = (how: typeof sql): WrittenQuestion => {
        written = writeQuestion(how, asks, used, { today: asks.today, person: ASKER, ...(among && { among: { ...among, engine: engine as KeyEngine } }) })
        statements.push({ part, connection, engine, text: textOf(written, how), values: written.values })
        return written
      }
      if (other) {
        const answer = await other.rows.lines!(write)
        if (!answer.ok) throw new Error(`${connection} did not answer: ${answer.why}`)
        yield answer.value.map((line) => written.read(line))
        return
      }
      const { names, values, read } = write(sql)
      yield (await query(textOf(written!, sql), values)).map((line) => read(names.map((name) => line[name] ?? null)))
    },
  }

  const run: Way['run'] = async (question, tables = askable.tables) => {
    if (isAcross(question)) return answerNumbers(question, { ...askable, tables }, run)
    const made = planQuestion({ question, tables, rowsOf: (id) => counts.get(id) ?? null })
    if (!made.ok) throw new Error(made.message)
    if (made.plan.last !== null) {
      const found = await runPlan(made.plan, source, { asker: ASKER })
      if (!found.ok) throw new Error(found.message)
      return found.answer
    }
    const rows: Row[] = []
    for await (const more of source.ask(made.plan.parts[0]!, null, new AbortController().signal)) rows.push(...more)
    return { rows: rows.slice(0, question.limit), more: rows.length > question.limit }
  }

  return {
    askable, statements,
    planned(text) {
      const counted = (map: Askable): { question: CheckedQuestion; plan: Plan } | { problem: string } | { across: AcrossQuestion } => {
        const checked = checkQuestion(text, map, { today: LAST_DAY, limit: 20_000 })
        if (!checked.ok) return { problem: checked.problems.map(({ message }) => message).join(' ') }
        if (isAcross(checked.question)) return { across: checked.question }
        const made = planQuestion({ question: checked.question, tables: map.tables, rowsOf: (id) => counts.get(id) ?? null })
        return made.ok ? { question: checked.question, plan: made.plan } : { problem: made.message }
      }
      const first = counted(askable)
      if (!('across' in first)) return first
      // the same rows, counted without the number of the company
      const { overThings: _, ...withoutNumbers } = askable
      const own = counted(withoutNumbers)
      return 'across' in own ? { problem: 'It asks for a number of the company, and no count of its own says the same.' } : 'problem' in own ? own : { ...own, across: first.across }
    },
    run,
    source,
    async close() { for (const { close } of opened.values()) await close() },
    async rows() {
      const all: Record<string, Row[]> = {}
      for (const { id, schema, name } of wanted) {
        const { columns } = described.get(id)!
        const names = Object.entries(objects.get(id)!.fields).map(([field, { column }]) => column ?? field)
        const read = names.map((column, at) => `${/with time zone|timestamptz/.test(columns.find((one) => one.name === column)!.type) ? `("${column}" at time zone 'UTC')` : `"${column}"`}::text as c${at}`)
        all[id] = (await query(`select ${read.join(', ')} from "${schema}"."${name}"`)).map((line) => names.map((_, at) => line[`c${at}`] ?? null))
      }
      return all
    },
  }
}