/**
 * A value that a read gave is found again when somebody asks for it: "is it still so", "what has changed since", "the next page". For each type
 * of a column and each value, the row is asked for in every way to compare, with exactly what the read said.
 */
import { expect } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import type { SqlConnector } from '../index.ts'
import { callOf } from './world.ts'

export interface TableOfAType {
  type: string
  values: string[]
}

/** `make`: a table with the columns `id`, from 0 on, and `v`. `beside`: what each read says too, such as `whole_table`. */
export async function expectFoundAgain(connector: SqlConnector, connections: string[], types: Record<string, string[]>, make: (table: string, one: TableOfAType) => Promise<unknown>, beside: JsonObject = {}): Promise<void> {
  const wrong: string[] = []
  let asked = 0
  for (const [at, [type, values]] of Object.entries(types).entries()) {
    const table = `shop.again_${at}`
    await make(table, { type, values })
    for (const connection of connections) {
      const read = async (where: JsonObject[]) => await connector.read(callOf({ table, columns: { id: 'id', v: 'v' }, where, order: [{ column: 'id', direction: 'up' }], limit: 100, ...beside }, {}, { outputSchema: null, connection }))
      const all = await read([])
      if (all.kind !== 'done') throw new Error(`${type}: ${all.message}`)
      const rows = all.output as { id: number; v: string }[]
      expect(rows).toHaveLength(values.length)
      for (const { id, v } of rows) {
        const isThere: Record<string, boolean | string> = {}
        for (const is of ['equals', 'one_of', 'not_equals', 'at_most', 'at_least', 'less', 'more']) {
          const outcome = await read([{ column: 'v', is, value: is === 'one_of' ? ['7', v].slice(type.includes('char') || type.includes('text') ? 0 : 1) : v }])
          isThere[is] = outcome.kind === 'done' ? (outcome.output as { id: number }[]).some((row) => row.id === id) : outcome.message
          asked++
        }
        const right = { equals: true, one_of: true, not_equals: false, at_most: true, at_least: true, less: false, more: false }
        if (!Bun.deepEquals(isThere, right)) wrong.push(`${connection} ${type} ${JSON.stringify(v)}: ${JSON.stringify(Object.fromEntries(Object.entries(isThere).filter(([is, said]) => said !== right[is as keyof typeof right])))}`)
      }
      // each row is before, at or after a value, and never at two of these places
      for (const { v } of rows) {
        const counts: number[] = []
        for (const is of ['less', 'equals', 'more']) {
          const outcome = await read([{ column: 'v', is, value: v }])
          counts.push(outcome.kind === 'done' ? (outcome.output as unknown[]).length : -1)
        }
        if (counts.reduce((sum, count) => sum + count, 0) !== rows.length) wrong.push(`${connection} ${type}: ${counts.join(' before, ')} after ${JSON.stringify(v)}, of ${rows.length}`)
      }
    }
  }
  expect(wrong).toEqual([])
  expect(asked).toBeGreaterThan(100)
}
