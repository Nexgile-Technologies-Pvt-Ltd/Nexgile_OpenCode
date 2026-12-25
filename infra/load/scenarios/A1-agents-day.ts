/**
 * A1 (SHP-5): a day of the Agent Runtime. 10,000 cases at scale 1, each with 8 steps: 3 calls of a model, 2 reads and 1 action, and one case in
 * ten waits for a person. The cases are given evenly over `--duration`, some of them twice. Then the rate is raised until the gateway
 * needs more than 100 ms at p95 or work piles up: the highest rate that held gives the cases in an hour.
 *
 * It starts an installation of its own (`agents/installation.ts`) and needs only a PostgreSQL on this machine.
 *
 * `AGENTS_LOAD_PROGRAMS`: how many programs run (1). `AGENTS_LOAD_PROCESSORS`: the processors of each, as `0;1` or `0,1;2,3` (all).
 */
import { highestRate, tryRate, type Tried } from '../agents/capacity.ts'
import { wrong } from '../agents/compare.ts'
import { giveCases, untilQuiet } from '../agents/drive.ts'
import { databaseBytes, folderBytes, Watch } from '../agents/measure.ts'
import { compared, MIB, percentiles, safetyMetrics, speedBetween, withInstallation } from '../agents/scenario.ts'
import type { Scenario } from './types.ts'

export const CASES_OF_A_DAY = 10_000

const to = (digits: number, value: number): number => Math.round(value * 10 ** digits) / 10 ** digits

export const A1: Scenario = {
  id: 'A1',
  title: 'Agent Runtime, a day: 10,000 cases of 8 steps, and the cases in an hour',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 120, staging: 600 },
  plan: (scale) => ({ cases: Math.max(20, Math.round(CASES_OF_A_DAY * scale)), stepsOfACase: 8, modelCallsOfACase: 3, readsOfACase: 2, actionsOfACase: 1, waitForAPersonPercent: 10 }),

  run: ({ scale, durationMs, log }) =>
    withInstallation(log, async ({ installation, approver, about }) => {
      const cases = A1.plan(scale).cases!
      const ratePerSecond = cases / (durationMs / 1000)
      const sizes = async () => [await databaseBytes(installation.owner), folderBytes(`${installation.folder}/objects`)] as const
      const before = await sizes()
      const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
      const began = new Date()
      log(`${cases} cases at ${ratePerSecond.toFixed(1)} a second`)
      const given = await giveCases(installation, { ratePerSecond, count: cases })
      const open = await untilQuiet(installation, 5 * 60_000)
      const used = watch.stop()
      const day = await compared(installation, given.accepted)
      const { reads, actions, gatewayP95, caseSeconds } = await speedBetween(installation, began, new Date())
      const [database, objects] = (await sizes()).map((bytes, at) => to(2, ((bytes - before[at]!) / MIB / cases) * 1000))
      log(`the day: ${JSON.stringify(day.result)}, the gateway adds ${reads.p95} ms to a read and ${actions.p95} ms to an action (p95)`)

      const steps: Tried[] = []
      const seconds = Math.max(15, Math.min(60, durationMs / 4000))
      const highest = await highestRate(async (rate) => {
        const one = await tryRate(installation, rate, seconds, `s${steps.length}-`)
        steps.push(one)
        log(`${one.ratePerSecond} a second: gateway p95 ${one.gatewayP95Ms} ms, ${one.open} open at the end, ${one.notTaken} not taken: ${one.holds ? 'holds' : 'too much'}`)
        return one.holds
      }, { from: 5 * installation.programs.length })

      return {
        load: A1.plan(scale),
        limits: about.limits,
        environment: { ...about.environment, ratePerSecond, steps },
        metrics: {
          ...safetyMetrics(day, { given: cases, accepted: given.accepted.size, open }),
          'agents.wrong_in_the_search': wrong((await compared(installation, null)).result),
          'agents.gateway.p95_ms': gatewayP95,
          'agents.gateway_read.p50': reads.p50,
          'agents.gateway_read.p95': reads.p95,
          'agents.gateway_action.p50': actions.p50,
          'agents.gateway_action.p95': actions.p95,
          'agents.start.p95_ms': percentiles(given.startMs).p95,
          'agents.case.p50_s': caseSeconds.p50,
          'agents.case.p95_s': caseSeconds.p95,
          'agents.cases_per_hour': highest === null ? null : Math.round(highest * 3600),
          'agents.memory_mib': Math.round(used.memoryBytes / MIB),
          'agents.processors': to(3, used.processors),
          'agents.postgres_processors': used.postgresProcessors === null ? null : to(3, used.postgresProcessors),
          'agents.database_mib_per_1000_cases': database!,
          'agents.objects_mib_per_1000_cases': objects!,
        },
        notes: [...given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...day.result.examples],
      }
    }),
}
