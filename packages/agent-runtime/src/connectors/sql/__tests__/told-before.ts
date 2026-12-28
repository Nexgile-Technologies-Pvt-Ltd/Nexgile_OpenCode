/**
 * What a read can never make of a column is told at the first look at the database, and not by a read that fails. For each type of a column and
 * each form that a field of an output can have, the values are read, and the look has to say "never fits" exactly when none of them came. And a
 * table that a read finds is there for the look too, by whatever name.
 */
import { expect } from 'bun:test'
import { databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../../contracts/index.ts'
import type { SqlConnector } from '../index.ts'
import type { TableOfAType } from './found-again.ts'
import { callOf, rows } from './world.ts'

const FORMS: Record<string, DataSchema> = {
  text: { type: 'string' }, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, moment: { type: 'string', format: 'date-time' }, time: { type: 'string', format: 'time' }, email: { type: 'string', format: 'email' },
  address: { type: 'string', format: 'uri' }, file: { type: 'string', format: 'file' }, 'whole number': { type: 'integer' }, 'yes or no': { type: 'boolean' }, group: { type: 'object', properties: { a: { type: 'integer' } } },
}
const listOf = (items: DataSchema): DataSchema => ({ type: 'array', items, minItems: 1 })
const ALL: Record<string, DataSchema> = { ...FORMS, ...Object.fromEntries(Object.entries(FORMS).map(([name, form]) => [`list of ${name}`, listOf(form)])), 'list of lists of whole number': listOf(listOf(FORMS['whole number']!)) }

/** One value for each form that a text can have. */
export const TEXTS = ['1', '1.5', '2027-01-01', '2027-01-01T10:00:00Z', '14:00', 'ada@example.test', 'https://example.test/a']

/** `make`: a table with the columns `id`, from 0 on, and `v`. `unclear`: types of which the database says too little, so that not everything can be told before. `own`: a query that gives the column. */
export async function expectToldBefore(connector: SqlConnector, types: Record<string, string[]>, unclear: readonly string[], make: (table: string, one: TableOfAType) => Promise<unknown>, own = (table: string): string => `select v from ${table}`): Promise<void> {
  const wrong: string[] = []
  const count = { read: 0, told: 0 }
  for (const [at, [type, values]] of Object.entries(types).entries()) {
    const table = `shop.told_${at}`
    await make(table, { type, values })
    const need = (form: DataSchema): DatabaseNeed => ({ kind: 'database', ref: 'warehouse', tables: [{ table, isRead: true, columns: [{ name: 'v', shape: form }] }], query: null })
    const look = await connector.look('sales', 'warehouse', { needs: [need(FORMS.text!)], queries: [{ name: 'own', operation: { query: own(table), limit: 1 } }] })
    if (!look.ok) throw new Error(`${type}: ${look.message}`)
    for (const [name, form] of Object.entries(ALL)) {
      const output = rows({ v: form as unknown as JsonObject }, ['v'])
      const isRead = async (id: number): Promise<boolean> => (await connector.read(callOf({ table, columns: { v: 'v' }, where: [{ column: 'id', is: 'equals', value: id }], limit: 1 }, {}, { outputSchema: output }))).kind === 'done'
      let isEver = false
      for (let id = 0; id < values.length && !isEver; id++) isEver = await isRead(id)
      const forQuery: DatabaseNeed = { kind: 'database', ref: 'warehouse', tables: [], query: { output: output as unknown as DataSchema } }
      for (const [how, evidence] of [['a table', databaseEvidence(need(form), look.now, 'read/it')], ['a query', databaseEvidence(forQuery, look.now, 'read/it', look.queries.get('own'))]] as const) {
        if (!evidence.ok) throw new Error(`${type}: ${evidence.why}`)
        if (evidence.evidence.missing.length > 0) wrong.push(`${type}, by ${how}: the look does not find the column`)
        const isTold = evidence.evidence.wrong.length > 0
        if (isTold && isEver) wrong.push(`${type} as ${name}, by ${how}: it can be read, and the look says "${evidence.evidence.wrong[0]!.text}"`)
        if (!isTold && !isEver && !unclear.includes(type)) wrong.push(`${type} as ${name}, by ${how}: it can never be read, and nobody says it`)
        count[isTold ? 'told' : 'read']++
      }
    }
  }
  expect(wrong).toEqual([])
  expect(Math.min(count.read, count.told)).toBeGreaterThan(100)
}

/** What a read does with each of these names of a table, and what the look says: the two agree, or the look says that it cannot tell. */
export async function expectSameTables(connector: SqlConnector, names: Record<string, { column: string; is: 'there' | 'gone' | 'not known'; read?: string }>): Promise<void> {
  const said: Record<string, unknown> = {}
  for (const [table, { column }] of Object.entries(names)) {
    const read = await connector.read(callOf({ table, columns: { id: column }, limit: 1 }, {}, { outputSchema: null })).then((outcome) => (outcome.kind === 'done' ? 'done' : outcome.code), () => 'thrown')
    const need: DatabaseNeed = { kind: 'database', ref: 'warehouse', tables: [{ table, isRead: true, columns: [{ name: column }] }], query: null }
    const look = await connector.look('sales', 'warehouse', { needs: [need], queries: [] })
    if (!look.ok) throw new Error(`${table}: ${look.message}`)
    const evidence = databaseEvidence(need, look.now, 'read/it')
    said[table] = { read, look: evidence.ok ? (evidence.evidence.missing.length === 0 ? 'there' : 'gone') : 'not known' }
  }
  expect(said).toEqual(Object.fromEntries(Object.entries(names).map(([table, { is, read = is === 'gone' ? 'no_table' : 'done' }]) => [table, { read, look: is }])))
}
