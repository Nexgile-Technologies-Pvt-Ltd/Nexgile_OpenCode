/** TOL-4: what is in the way before an agent gets a workbench. The switch of the area comes first: without it, nothing else is looked at. */
import { expect, test } from 'bun:test'
import type { Workbench } from '@nexgile/agent-spec/schema'
import { StoredWorkbenches, type WorkbenchesOptions } from '../desk.ts'

const why = (options: Partial<WorkbenchesOptions>) =>
  new StoredWorkbenches({ store: { inArea: () => Promise.reject(new Error('nobody looks')) }, ...options } as unknown as WorkbenchesOptions).whyNot({ areaId: 'finance', runId: 'run-1' }, { image: 'node', keep: '14d' } as Workbench)

test('an area whose settings do not turn workbenches on gets none, also when the Runtime has them', async () => {
  const asked: string[] = []
  expect(await why({ benches: {} as never, isHere: (areaId) => (asked.push(areaId), false) })).toBe('This area has no workbenches for agents: its settings do not turn them on.')
  expect(asked).toEqual(['finance'])
})

test('a Runtime without the service of the sealed boxes gives none: no command runs anywhere else', async () => {
  expect(await why({ benches: null, isHere: () => true })).toContain('no service that makes sealed boxes with a workbench')
})
