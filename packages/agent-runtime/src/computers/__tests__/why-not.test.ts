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
