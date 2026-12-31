/**
 * The process of `platform-process.ts` for the walk through a large product (WLK-4, infra/load/specs): its fake runners all
 * answer at the address of `NEXGILE_TEST_RUNNER_URL`, where a program of the walk plays the agent. Run it from apps/platform-api.
 *
 * The fake provider keeps its runners in memory. The walk has two processes, and kills them: a runner that another process
 * made, or this one before it was killed, is there all the same, as it is with a real provider.
 */
import { existsSync, readFileSync } from 'node:fs'
import type { RunnerEndpoint, RunnerStatus } from '../../src/modules/runners/provider.ts'
import { FakeRunnerProvider } from '../../src/modules/runners/providers/fake.ts'

const at = process.env.NEXGILE_TEST_RUNNER_URL
if (!at) throw new Error('NEXGILE_TEST_RUNNER_URL is the address of the program that plays the agent')
const endpoint: RunnerEndpoint = { rpcUrl: at, healthUrl: `${at.replace(/^ws/, 'http')}/health` }
/** Runners that are programs of their own (LST-4), by what the provider calls them. */
const real = JSON.parse(process.env.NEXGILE_TEST_REAL_RUNNERS ?? '{}') as Record<string, RunnerEndpoint>
const began = new Date().toISOString()

const known = FakeRunnerProvider.prototype.status
FakeRunnerProvider.prototype.status = async function (this: FakeRunnerProvider, providerRef: string): Promise<RunnerStatus> {
  const status = this.runners.has(providerRef) ? await known.call(this, providerRef) : { phase: 'running' as const, startedAt: began }
  return status.phase === 'running' ? { ...status, endpoint: real[providerRef] ?? endpoint } : status
}

// LST-4: the clock of this machine jumps. `SIGUSR2` reads by how many milliseconds; what waits for a time goes on as it was, as in a real jump
const clockFile = process.env.NEXGILE_TEST_CLOCK_FILE
if (clockFile) {
  const RealDate = Date
  let wrongBy = 0
  const read = (): void => {
    wrongBy = existsSync(clockFile) ? Number(readFileSync(clockFile, 'utf8')) || 0 : 0
  }
  read()
  process.on('SIGUSR2', read)
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, as) => Reflect.construct(target, args.length === 0 ? [target.now() + wrongBy] : args, as) as object,
    apply: (target) => new target(target.now() + wrongBy).toString(),
    get: (target, key) => (key === 'now' ? () => target.now() + wrongBy : Reflect.get(target, key)),
  })
}

await import('./platform-process.ts')
