/**
 * The real platform-api (`main()`), for test/hosted-code-kills.integration.ts, with two changes: its clock is the fast one of the test
 * (NEXGILE_TEST_CLOCK=<from>:<rate>), so that the claim of a program that was killed ends in seconds, and the machines stand in the test (NEXGILE_TEST_MACHINES=<url>):
 * the fake provider asks there, and so does each call of a runner. NEXGILE_TEST_NAME says who asks, and the test kills the one that does.
 */
import { main } from '../../src/main.ts'
import { RunnerCallError, type RunnerCalls } from '../../src/modules/runners/call-runner.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'
import { fastClock } from '../helpers/fast-clock.ts'

export type Asked = { name: string } & ({ of: 'provider'; method: string; args: unknown[] } | { of: 'machine'; target: { workspaceId: string }; channel: string; args: readonly unknown[] })
export type Said = { value?: unknown } | { error: { message: string; reason?: ConstructorParameters<typeof RunnerCallError>[0]; detail?: string | null } }

const { NEXGILE_TEST_MACHINES: machines, NEXGILE_TEST_CLOCK: clock, NEXGILE_TEST_NAME: name } = process.env
if (!machines || !clock || !name) throw new Error('NEXGILE_TEST_MACHINES, NEXGILE_TEST_CLOCK and NEXGILE_TEST_NAME say what this program works with')

const ask = async (asked: Asked): Promise<unknown> => {
  const said = (await (await fetch(machines, { method: 'POST', body: JSON.stringify(asked) })).json()) as Said
  if (!('error' in said)) return said.value
  if (said.error.reason) throw new RunnerCallError(said.error.reason, said.error.message, said.error.detail ?? null)
  throw new Error(said.error.message)
}

const PROVIDER_METHODS = ['ensureVolume', 'create', 'start', 'wake', 'stop', 'delete', 'deleteVolume', 'status', 'listManaged', 'listWorkspaceResources', 'deleteWorkspaceResources', 'onRunning'] as const
for (const method of PROVIDER_METHODS) Object.assign(FakeRunnerProvider.prototype, { [method]: (...args: unknown[]) => ask({ name, of: 'provider', method, args }) })

const runnerCalls = {
  callRunner: ({ workspaceId }: { workspaceId: string }, channel: string, args: readonly unknown[]) => ask({ name, of: 'machine', target: { workspaceId }, channel, args }),
  subscribeRunner: () => {
    throw new RunnerCallError('workspace_unavailable', 'nobody listens to this machine')
  },
  openConnections: () => 0,
  close: () => {},
} as unknown as RunnerCalls

const [from, rate] = clock.split(':').map(Number)
if (import.meta.main) await main(process.env, { deps: { now: fastClock({ from: from!, rate: rate! }), runnerCalls } })
