/**
 * The way of a written question (`asked.ts`) through the product: it is checked against the right map, planned, and its parts are asked in the systems of Lumina Lamps, which lie in one PostgreSQL
 * here. So what a plan makes of a question can be held against what it means, and against the known answer.
 */
import type pg from 'pg'
import { postgresReader, type TableDescription } from '../../../packages/agent-ontology/src/from-sql/index.ts'
import { QUESTION_SQL, type QuestionTable, writeQuestion } from '../../../packages/agent-ontology/src/questions/index.ts'
import { type Askable, askableOf, type CheckedQuestion, checkQuestion, everyTableOf } from '../../../packages/agent-spec/src/asked/index.ts'
import { type PackageModel, readPackage } from '../../../packages/agent-spec/src/files/index.ts'
import type { Row } from '../../../packages/data-across/src/join/index.ts'
import { type Plan, planQuestion } from '../../../packages/data-across/src/plan/index.ts'
import { runPlan, type Source } from '../../../packages/data-across/src/run/index.ts'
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
  return askableOf(map, Object.keys(map.objects), () => true, ['staff'], { things: Object.keys(map.things), connections: Object.keys(SCHEMAS) })
}

/** Where a table of the map lies in the PostgreSQL that holds all systems. */
const placeOf = (system: SystemName, place: string): { schema: string; name: string } => ({ schema: SCHEMAS[system], name: place.split('.').at(-1)! })

export interface Way {
  askable: Askable
  /** Null: it cannot be planned, or not be asked, with the reason. */
  planned(text: string): { question: CheckedQuestion; plan: Plan } | { problem: string }
  /** Plans it and asks the systems. It fails with the sentence for whoever asked. */
  run(question: CheckedQuestion, tables?: Askable['tables']): Promise<{ rows: readonly Row[]; more: boolean }>
  /** For `runPlan`. Keeps each statement that went to a system. */
  source: Source
  statements: Array<{ part: string; connection: string; text: string; values: string[] }>
  /** All rows of all tables of the map, in the order of their fields and with times of UTC, as `inOneDatabase` takes them. */
  rows(): Promise<Record<string, Row[]>>
}

/** `client`: of somebody who may read all systems. */
export async function openWay(client: pg.ClientBase): Promise<Way> {
  const askable = rightAskable()
  const objects = new Map(askable.tables.flatMap((table) => (table.thing ? table.thing.parts.map(({ table: part }) => part) : [table])).map((table) => [table.id, table]))
  // every value as the text that the database writes
  const query = async (text: string, values: readonly unknown[] = []): Promise<Array<Record<string, string | null>>> => (await client.query({ text, values: [...values], types: { getTypeParser: () => (value: string) => value } })).rows as Array<Record<string, string | null>>
  const wanted = [...objects.values()].map(({ id, connection, place }) => ({ id, ...placeOf(connection as SystemName, place) }))
  const { tables, notRead } = await postgresReader({ query }, 'Lumina Lamps').describe(wanted.map(({ schema, name }) => ({ schema, name })))
  if (notRead.length > 0) throw new Error(`Nobody could read ${notRead.map(({ table }) => table.name).join(', ')}.`)
  const described = new Map<string, TableDescription>(wanted.map(({ id, schema, name }) => [id, tables.find((one) => one.schema === schema && one.name === name)!]))
  const sql = QUESTION_SQL.postgresql
  const statements: Way['statements'] = []
  const counts = new Map<string, number>()
  for (const { id, schema, name } of wanted) counts.set(id, Number((await query(`select count(*) as n from "${schema}"."${name}"`))[0]!.n))

  const source: Source = {
    mostKeys: () => MOST_KEYS,
    async *ask({ id: part, connection, asks, tables: own }, among) {
      const used = new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
        const { fields, zone, seen } = own.find((one) => one.id === id)!
        return [as, { alias: as, fields, table: described.get(id)!, clocks: { from: 'UTC', to: zone ?? 'UTC' }, seen: seen!.where }]
      }))
      const { parts, values, names, read } = writeQuestion(sql, asks, used, { today: asks.today, person: ASKER, ...(among && { among: { ...among, engine: 'postgresql' } }) })
      const text = parts.map((one) => (typeof one === 'string' ? one : sql.place(one + 1))).join('')
      statements.push({ part, connection, text, values })
      yield (await query(text, values)).map((line) => read(names.map((name) => line[name] ?? null)))
    },
  }

  return {
    askable, statements,
    planned(text) {
      const checked = checkQuestion(text, askable, { today: LAST_DAY, limit: 20_000 })
      if (!checked.ok) return { problem: checked.problems.map(({ message }) => message).join(' ') }
      const made = planQuestion({ question: checked.question, tables: askable.tables, rowsOf: (id) => counts.get(id) ?? null })
      return made.ok ? { question: checked.question, plan: made.plan } : { problem: made.message }
    },
    async run(question, tables = askable.tables) {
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
    },
    source,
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