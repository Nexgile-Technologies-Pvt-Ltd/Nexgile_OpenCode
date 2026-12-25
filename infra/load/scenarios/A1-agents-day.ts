/**
 * A1 (SHP-5): a day of the Agent Runtime. 10,000 cases at scale 1, each with 8 steps: 3 calls of a model, 2 reads and 1 action, and one case in
 * ten waits for a person. The cases are given evenly over `--duration`, some of them twice. Then the rate is raised until the gateway
 * needs more than 100 ms at p95 or work piles up: the highest rate that held gives the cases in an hour.
 *
 * It starts an installation of its own (`agents/installation.ts`) and needs only a PostgreSQL on this machine. The model and the business
 * systems are made up and answer after a fixed time, so no speed of a vendor is in the numbers.
 *
 * `AGENTS_LOAD_PROGRAMS`: how many programs run (1). `AGENTS_LOAD_PROCESSORS`: the processors of each, as `0;1` or `0,1;2,3` (all).
 */
import { tryRate, highestRate, type Tried } from '../agents/capacity.ts'
import { compare, wrong } from '../agents/compare.ts'
import { Approver, giveCases, untilQuiet } from '../agents/drive.ts'
import { Installation } from '../agents/installation.ts'
import { databaseBytes, finishedCases, folderBytes, gatewayCalls, gatewayTimes, toldCases, Watch } from '../agents/measure.ts'
import { metric, Samples } from '../driver/stats.ts'
import type { Scenario } from './types.ts'

export const CASES_OF_A_DAY = 10_000
const APPROVER_WAITS_MS = 2_000
const COMPANY = { ledgerMs: 20, archiveMs: 20, modelMs: 1_000, model429: 0 }
const MIB = 2 ** 20

/** How many programs and on which processors, from the environment. */
export function programsOf(env: Record<string, string | undefined>): { programs: number; processors: string[] } {
  const programs = Number(env.AGENTS_LOAD_PROGRAMS || 1)
  if (!Number.isInteger(programs) || programs < 1 || programs > 16) throw new Error('AGENTS_LOAD_PROGRAMS is a number from 1 to 16')
  const processors = (env.AGENTS_LOAD_PROCESSORS || '').split(';').filter(Boolean)
  if (processors.length > 0 && processors.length !== programs) throw new Error('AGENTS_LOAD_PROCESSORS names the processors of each program, as 0;1 for two')
  if (processors.some((one) => !/^\d+([,-]\d+)*$/.test(one))) throw new Error('AGENTS_LOAD_PROCESSORS is a list such as 0;1 or 0,1;2,3')
  return { programs, processors }
}

const p95 = (values: readonly number[]): { p50: number | null; p95: number | null } => {
  const samples = new Samples()
  for (const value of values) samples.add(value)
  const { p50, p95: high } = samples.summary()
  return { p50: metric(p50), p95: metric(high) }
}

export const A1: Scenario = {
  id: 'A1',
  title: 'Agent Runtime, a day: 10,000 cases of 8 steps, and the cases in an hour',
  startsItsOwn: true,
  defaultDurationSeconds: { local: 120, staging: 600 },
  plan: (scale) => ({ cases: Math.max(20, Math.round(CASES_OF_A_DAY * scale)), stepsOfACase: 8, modelCallsOfACase: 3, readsOfACase: 2, actionsOfACase: 1, waitForAPersonPercent: 10 }),

  async run({ scale, durationMs, log }) {
    const { cases } = this.plan(scale) as { cases: number }
    const size = programsOf(process.env)
    const installation = await Installation.open({ ...size, company: COMPANY, log })
    try {
      const approver = new Approver(installation, APPROVER_WAITS_MS)
      const [version] = await installation.owner<Array<{ server_version: string }>>`show server_version`

      // the first cases fill caches and connections: they are not measured
      await giveCases(installation, { ratePerSecond: 5, count: 20, run: 'first-', twiceEvery: 0 })
      await untilQuiet(installation, 60_000)

      const [bytes, objects] = [await databaseBytes(installation.owner), folderBytes(`${installation.folder}/objects`)]
      const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
      const [began, ratePerSecond] = [new Date(), cases / (durationMs / 1000)]
      log(`${cases} cases at ${ratePerSecond.toFixed(1)} a second`)
      const given = await giveCases(installation, { ratePerSecond, count: cases })
      const stillOpen = await untilQuiet(installation, 5 * 60_000)
      const used = watch.stop()
      const ended = new Date()

      const books = await installation.books()
      const mine = (id: string) => !id.startsWith('inv-first-')
      const result = compare(given.accepted, (await toldCases(installation.owner)).filter(({ invoiceId }) => mine(invoiceId)), Object.fromEntries(Object.entries(books.booked).filter(([id]) => mine(id))))
      const gateway = p95(gatewayTimes(await gatewayCalls(installation.owner, began, ended), books.tookMs))
      const finished = await finishedCases(installation.owner, began, ended)
      const duration = p95(finished.seconds)
      const grown = [(await databaseBytes(installation.owner)) - bytes, folderBytes(`${installation.folder}/objects`) - objects]
      log(`the day: ${JSON.stringify(result)}, gateway p95 ${gateway.p95} ms`)

      const tried: Tried[] = []
      const seconds = Math.max(15, Math.min(60, durationMs / 4000))
      const highest = await highestRate(async (rate) => {
        const one = await tryRate(installation, rate, seconds, `s${tried.length}-`)
        tried.push(one)
        log(`${one.ratePerSecond} a second: gateway p95 ${one.gatewayP95Ms} ms, ${one.open} open at the end, ${one.notTaken} not taken: ${one.holds ? 'holds' : 'too much'}`)
        return one.holds
      }, { from: 5 * size.programs })
      await approver.stop()
      const total = compare(tried.length ? await allGiven(installation) : [], await toldCases(installation.owner), (await installation.books()).booked)

      return {
        load: this.plan(scale),
        limits: { gatewayP95Ms: 100, programs: size.programs, processorsOfEachProgram: size.processors.join('; ') || 'all', databaseConnectionsOfEachProgram: 10 },
        environment: { installation: 'its own, on this machine', postgres: version!.server_version, company: COMPANY, approverWaitsMs: APPROVER_WAITS_MS, ratePerSecond, steps: tried },
        metrics: {
          'agents.cases': result.cases,
          'agents.right': result.right,
          'agents.wrong': wrong(result),
          'agents.wrong_in_the_search': wrong(total),
          'agents.repeated_calls': books.repeated,
          'agents.not_paid': result.notPaid + result.unknown,
          'agents.open_at_the_end': stillOpen,
          'agents.not_taken': cases - given.accepted.size,
          'agents.gateway.p50_ms': gateway.p50,
          'agents.gateway.p95_ms': gateway.p95,
          'agents.start.p95_ms': p95(given.startMs).p95,
          'agents.case.p50_s': duration.p50,
          'agents.case.p95_s': duration.p95,
          'agents.cases_per_hour': highest === null ? null : Math.round(highest * 3600),
          'agents.memory_mib': Math.round(used.memoryBytes / MIB),
          'agents.processors': Math.round(used.processors * 1000) / 1000,
          'agents.postgres_processors': used.postgresProcessors === null ? null : Math.round(used.postgresProcessors * 1000) / 1000,
          'agents.database_mib_per_1000_cases': Math.round((grown[0]! / MIB / cases) * 1000 * 100) / 100,
          'agents.objects_mib_per_1000_cases': Math.round((grown[1]! / MIB / cases) * 1000 * 100) / 100,
        },
        notes: [...given.tally.notes(), ...approver.tally.notes().map((note) => `the person: ${note}`), ...result.examples],
      }
    } finally {
      await installation.close()
    }
  },
}

/** Every case that the API took, with those of the search: a run is there for each. */
async function allGiven(installation: Installation): Promise<string[]> {
  const rows = await installation.owner<Array<{ key: string }>>`select key from cases`
  return rows.map(({ key }) => key)
}
