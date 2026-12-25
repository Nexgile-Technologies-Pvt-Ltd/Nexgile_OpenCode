import { expect, test } from 'bun:test'
import type { Pool } from 'pg'
import { EngineTables } from '../tables.ts'

test('what each step asks has a name, so that PostgreSQL plans it once for each connection and not each time', async () => {
  const asked: Array<{ name?: string; text: string }> = []
  const pool = { query: async (query: { name?: string; text: string }) => (asked.push(query), { rows: [] }) } as unknown as Pool
  const tables = new EngineTables(pool, (ask) => ask())
  for (let step = 1; step <= 2; step++) {
    await tables.beginStep('run', `step ${step}`, 'worker', 'holder')
    await tables.endStep('run', `step ${step}`, 1, { error: null, final: true })
  }
  const names = asked.map(({ name }) => name)
  expect(names).toEqual([expect.any(String), expect.any(String), names[0], names[1]])
  // one name for two texts is refused
  expect(names[0]).not.toBe(names[1])
  expect(new Set(asked.map(({ text }) => text)).size).toBe(2)
})
