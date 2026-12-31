/**
 * The process of `platform-process.ts` for the walk through a large product (WLK-4, infra/load/specs): its fake runners all
 * answer at the address of `NEXGILE_TEST_RUNNER_URL`, where a program of the walk plays the agent. Run it from apps/platform-api.
 *
 * The fake provider keeps its runners in memory. The walk has two processes, and kills them: a runner that another process
 * made, or this one before it was killed, is there all the same, as it is with a real provider.
 */
import type { RunnerEndpoint, RunnerStatus } from '../../src/modules/runners/provider.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'

const at = process.env.NEXGILE_TEST_RUNNER_URL
if (!at) throw new Error('NEXGILE_TEST_RUNNER_URL is the address of the program that plays the agent')
const endpoint: RunnerEndpoint = { rpcUrl: at, healthUrl: `${at.replace(/^ws/, 'http')}/health` }
const began = new Date().toISOString()

const known = FakeRunnerProvider.prototype.status
FakeRunnerProvider.prototype.status = async function (this: FakeRunnerProvider, providerRef: string): Promise<RunnerStatus> {
  const status = this.runners.has(providerRef) ? await known.call(this, providerRef) : { phase: 'running' as const, startedAt: began }
  return status.phase === 'running' ? { ...status, endpoint } : status
}

await import('./platform-process.ts')
