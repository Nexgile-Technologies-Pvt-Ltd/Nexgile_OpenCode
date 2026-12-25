import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addRuntimeStop, addStop, endStop } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StoredStops } from '../index.ts'

let t: TestStore
let stops: StoredStops
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  stops = new StoredStops(t.store)
})
afterAll(() => t?.drop())
const at = new Date('2026-12-05T09:00:00.000Z')

test('a stop holds from the moment it is there until it is taken away, in its own area; one of the whole Runtime holds everywhere', async () => {
  const question = { areaId: 'finance', toolId: 'book-refund' }
  expect(await stops.covering(question)).toBeNull()
  await t.store.inArea('finance', tx => addStop(tx, { id: 's-1', covers: 'tool', target: 'book-refund', form: 'pause', reason: 'Odd amounts.', by: 'otto', at }))
  expect(await stops.covering(question)).toEqual({ stopId: 's-1', covers: 'tool', id: 'book-refund', form: 'pause', allowsReserve: false, reason: 'Odd amounts.', by: 'otto', at: at.toISOString() })
  expect(await stops.covering({ ...question, areaId: 'sales' })).toBeNull()
  await t.store.asAdministrator(tx => addRuntimeStop(tx, { id: 's-2', form: 'end', reason: 'An attack.', by: 'server', at: new Date(at.getTime() + 1_000) }))
  expect(await stops.covering(question)).toMatchObject({ stopId: 's-2', covers: 'runtime', id: null })
  expect(await stops.covering({ areaId: 'sales' })).toMatchObject({ stopId: 's-2' })
  expect(await stops.open('finance')).toHaveLength(2)
  await t.store.inArea('finance', tx => endStop(tx, 's-1', { by: 'otto', reason: 'Repaired.', at }))
  expect((await stops.open('finance')).map(({ stopId }) => stopId)).toEqual(['s-2'])
})

test('when the database is away, the question is refused, so that nobody takes silence for a yes', async () => {
  const other = await createTestStore({ connections: 2 })
  await other.store.close()
  await expect(new StoredStops(other.store).covering({ areaId: 'finance' })).rejects.toThrow()
  await other.drop()
})
