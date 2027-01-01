/** Where an answer over several sources comes from, as the record says it. */
import { expect, test } from 'bun:test'
import type { RunEvent } from '../../contracts/index.ts'
import { allTexts, sourcesAsked } from '../sources-asked.ts'

type Asked = Extract<RunEvent, { type: 'database.asked' }>
type Together = Extract<RunEvent, { type: 'database.put_together' }>
const asked = (part: string, connection: string, sql = `select from ${connection}`): Asked => ({ type: 'database.asked', v: 2, part, connection, system: 'postgresql', sql, values: ['7'], tables: ['order'] }) as unknown as Asked
const source = (id: string, connection: string) => ({ id, connection, title: 'Orders', tables: ['order'], rows: 3, bytes: 30, readBytes: null, times: 1, keys: null, ms: 5 })

test('what was asked only to count which rows have no partner, or to compare two lists for a match, is no source of the answer, neither while they work nor after it', () => {
  const all = [asked('x2', 'crm'), asked('m3', 'crm'), asked('p1', 'crm'), asked('p0', 'warehouse'), asked('p1', 'crm', 'select again')]
  const together = { type: 'database.put_together', v: 3, sources: [source('p0', 'warehouse'), source('p1', 'crm'), source('x2', 'crm'), source('m3', 'crm')] } as unknown as Together
  for (const one of [null, together]) {
    const sources = sourcesAsked(null, all, one)
    expect(sources.map(({ part, connection, sql }) => [part, connection.id, sql])).toEqual([['p0', 'warehouse', 'select from warehouse'], ['p1', 'crm', 'select again']])
    expect(allTexts(sources).values).toEqual(['7', '7'])
  }
})
