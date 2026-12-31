/** SBX-4: what is in the way before an agent gets a computer. The switch of the area comes first: without it, nothing else is looked at. */
import { expect, test } from 'bun:test'
import { type ComputersOptions, StoredComputers } from '../desk.ts'

const SCOPE = { areaId: 'finance', runId: 'run-1' }
const BROWSER = { connection: 'portal', sites: ['portal.example.test'] }
const why = (options: Partial<ComputersOptions>) =>
  new StoredComputers({ store: { inArea: () => Promise.reject(new Error('nobody looks')) }, ...options } as unknown as ComputersOptions).whyNot(SCOPE, BROWSER as never)

test('an area whose settings do not turn computers on gets none, also when the Runtime has them', async () => {
  const asked: string[] = []
  expect(await why({ computers: {} as never, isHere: (areaId) => (asked.push(areaId), false) })).toBe('This area has no computers for agents: its settings do not turn them on.')
  expect(asked).toEqual(['finance'])
})

test('a Runtime without the service of the sealed boxes says so', async () => {
  expect(await why({ computers: null, isHere: () => true })).toContain('no service that makes sealed boxes')
})

test('a case whose class does not name the connection opens no page over it (GRD-3)', async () => {
  const asked: unknown[] = []
  const store = { inArea: async () => ({ row: { kind: 'web', forTests: false, settings: { browser: true, sites: ['portal.example.test'] } }, run: { isTry: false } }) }
  const given = (says: string | null): Partial<ComputersOptions> => ({ computers: {} as never, isHere: () => true, store: store as never, whyNotTo: async (...them) => (asked.push(them), says) })
  expect(await why(given('Nothing of it may go to "portal".'))).toBe('Nothing of it may go to "portal".')
  expect(asked).toEqual([['finance', { runId: 'run-1' }, 'portal']])
  expect(await why(given(null))).toBeNull()
})

test('a place outside is a system of its own: a class that does not name it leaves only the own service, and without one there is no computer (APP-4)', async () => {
  const store = { inArea: async () => ({ row: { kind: 'web', forTests: false, settings: { browser: true, sites: ['portal.example.test'] } }, run: { isTry: false } }) }
  const given = (computers: object | null): Partial<ComputersOptions> => ({
    computers: computers as never, isHere: () => true, store: store as never, outside: { browserOf: () => ({ name: 'browserbase', uses: 'first', computers: {} }) as never },
    whyNotTo: async (_area, _of, system) => (system === 'browserbase' ? 'Nothing of it may go to "browserbase".' : null),
  })
  expect(await why(given({}))).toBeNull()
  expect(await why(given(null))).toBe('Nothing of it may go to "browserbase".')
})
