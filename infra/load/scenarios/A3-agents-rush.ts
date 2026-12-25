/**
 * A3 (SHP-5): the first corner case of the issue. 5,000 runs start in one minute, and the model answers one call in five with 429. The API takes
 * each start or says "later", the work piles up and is done, and no case fails because the model was busy. While that goes on, the
 * programs still answer whoever looks after them.
 */
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { Watch } from '../agents/measure.ts'
import { compared, MIB, percentiles, safetyMetrics, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

export const CASES_OF_THE_RUSH = 5_000
export const BUSY_MODEL = 0.2
const DRAIN_MS = 30 * 60_000

export const A3: Scenario = {
  id: 'A3',
  title: 'Agent Runtime, a rush: 5,000 runs start in a minute, and the model is busy',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 60, staging: 60 },
  plan: (scale) => ({ cases: Math.max(20, Math.round(CASES_OF_THE_RUSH * scale)), modelBusyPercent: BUSY_MODEL * 100 }),

  run: ({ scale, durationMs, log }) =>
    withInstallation(log, async ({ installation, approver, about }) => {
      const cases = A3.plan(scale).cases!
      await installation.set({ model429: BUSY_MODEL })
      const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
      const healthMs: number[] = []
      let isOver = false
      const health = (async () => {
        while (!isOver) {
          for (const { address } of installation.programs) {
            const from = performance.now()
            const ok = await fetch(`${address}/health/live`, { signal: AbortSignal.timeout(30_000) }).then((answer) => answer.ok, () => false)
            healthMs.push(ok ? performance.now() - from : 30_000)
          }
          await Bun.sleep(500)
        }
      })()
      log(`${cases} cases in ${durationMs / 1000} s`)
      const given = await giveCases(installation, { ratePerSecond: cases / (durationMs / 1000), count: cases, maxInFlight: cases })
      const last = performance.now()
      log(`all given: ${given.tally.notes().join('; ')}`)
      const open = await untilQuiet(installation, DRAIN_MS)
      const drainSeconds = (performance.now() - last) / 1000
      isOver = true
      await health
      const all = await compared(installation, given.accepted)
      const { calls } = await installation.books()
      const used = watch.stop()
      const start = percentiles(given.startMs)
      return {
        load: A3.plan(scale),
        limits: about.limits,
        environment: about.environment,
        metrics: {
          ...safetyMetrics(all, { given: cases, accepted: given.accepted.size, open }),
          'agents.drain_s': Math.round(drainSeconds),
          'agents.start.p50_ms': start.p50,
          'agents.start.p95_ms': start.p95,
          'agents.health.p95_ms': percentiles(healthMs).p95,
          'agents.model_busy_answers': calls.model429,
          'agents.memory_mib': Math.round(used.memoryBytes / MIB),
        },
        notes: [...given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...all.result.examples],
      }
    }),
}
