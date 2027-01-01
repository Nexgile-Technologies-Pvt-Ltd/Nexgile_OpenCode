/** TOL-4: what is in the way before an agent gets a workbench. The switch of the area comes first: without it, nothing else is looked at. */
import { expect, test } from 'bun:test'
import type { Workbench } from '@nexgile/agent-spec/schema'
import { StoredWorkbenches, type WorkbenchesOptions } from '../desk.ts'
import { type DeskOfGit, GitOnBench, type GitOnBenchOptions } from '../git-desk.ts'
import type { BenchRepository } from '../repositories.ts'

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

test('a case whose class does not name the connection of its network gets no workbench with one (GRD-3)', async () => {
  const asked: unknown[] = []
  const store = { inArea: async () => ({ row: { kind: 'web', forTests: false, settings: { browser: true, sites: ['registry.example.test'] } }, run: { isTry: false } }) }
  const given = (says: string | null): WorkbenchesOptions => ({ benches: {}, isHere: () => true, store, whyNotTo: async (...them: unknown[]) => (asked.push(them), says) }) as unknown as WorkbenchesOptions
  const bench = (network: boolean) => ({ image: 'node', ...(network && { network: { connection: 'registry', sites: ['registry.example.test'] } }) }) as unknown as Workbench
  const whyNot = (says: string | null, network = true) => new StoredWorkbenches(given(says)).whyNot({ areaId: 'finance', runId: 'run-1' }, bench(network))
  expect(await whyNot('Nothing of it may go to "registry".')).toBe('Nothing of it may go to "registry".')
  expect(asked).toEqual([['finance', { runId: 'run-1' }, 'registry']])
  expect(await whyNot('Nothing of it may go to "registry".', false)).toBeNull()
})

test('nothing of a case whose class does not name the server of the code goes there, and nobody asks it for the way (GRD-3)', async () => {
  const [asked, servers]: [unknown[], string[]] = [[], []]
  const store = { inArea: async () => ({ row: { kind: 'git', forTests: false }, run: { isTry: false, package: 'refunds', connections: {} } }) }
  const ways = (says: string | null) => new GitOnBench({
    store, whyNotTo: async (...them: unknown[]) => (asked.push(them), says),
    facts: { accounts: async () => ({ own: new Map([['code', 'code-of-finance']]) }) },
    repositories: { sources: async ({ connection }: { connection: string }) => (servers.push(connection), { of: new Map([['acme/shop', { url: 'https://git.example.test/acme/shop' }]]), authorEmail: 'agent@acme.test' }) },
  } as unknown as GitOnBenchOptions, {} as DeskOfGit).waysTo({ areaId: 'finance', runId: 'run-1' }, [{ number: 1, connection: 'code', repository: 'acme/shop' }] as BenchRepository[], { agentId: 'helper' } as never, new AbortController().signal)

  const no = await ways('Nothing of it may go to "code-of-finance".')
  expect([no.sources, [...no.refused], servers]).toEqual([[], [[1, 'Nothing of it may go to "code-of-finance".']], []])
  expect(asked).toEqual([['finance', { runId: 'run-1' }, 'code-of-finance']])
  expect([(await ways(null)).sources.length, servers]).toEqual([1, ['code-of-finance']])
})
