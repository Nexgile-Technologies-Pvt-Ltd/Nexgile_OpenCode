/** What the scenarios A1 to A6 share (SHP-5): an installation that is taken away again, and the numbers that each of them tells. */
import { metric, Samples } from '../driver/stats.ts'
import type { ScenarioContext } from '../scenarios/types.ts'
import type { Behaviour } from './company.ts'
import { compare, wrong, type Comparison } from './compare.ts'
import { Approver, giveCases, untilQuiet } from './drive.ts'
import { Installation, type InstallationOptions } from './installation.ts'
import { finishedCases, gatewayCalls, gatewayTimes, toldCases } from './measure.ts'

export const MIB = 2 ** 20
export const APPROVER_WAITS_MS = 2_000
/** Fixed times, so no speed of a vendor is in the numbers. */
export const COMPANY: Behaviour = { ledgerMs: 20, archiveMs: 20, modelMs: 1_000, model429: 0 }
const FIRST = 'first-'

/** How many programs and on which processors, from the environment. */
export function programsOf(env: Record<string, string | undefined>): { programs: number; processors: string[] } {
  const programs = Number(env.AGENTS_LOAD_PROGRAMS || 1)
  if (!Number.isInteger(programs) || programs < 1 || programs > 16) throw new Error('AGENTS_LOAD_PROGRAMS is a number from 1 to 16')
  const processors = (env.AGENTS_LOAD_PROCESSORS || '').split(';').filter(Boolean)
  if (processors.length > 0 && processors.length !== programs) throw new Error('AGENTS_LOAD_PROCESSORS names the processors of each program, as 0;1 for two')
  if (processors.some((one) => !/^\d+([,-]\d+)*$/.test(one))) throw new Error('AGENTS_LOAD_PROCESSORS is a list such as 0;1 or 0,1;2,3')
  return { programs, processors }
}

export interface Ready {
  installation: Installation
  approver: Approver
  /** For the result file: what ran. */
  about: { limits: Record<string, number | string | null>; environment: Record<string, unknown> }
}

/** Opens an installation, gives it the first cases, which are not measured, and takes it away when `work` is over. */
export async function withInstallation<T>(log: ScenarioContext['log'], work: (ready: Ready) => Promise<T>, options: InstallationOptions = {}): Promise<T> {
  const size = programsOf(process.env)
  const company = { ...COMPANY, ...options.company }
  const installation = await Installation.open({ ...size, ...options, company, log })
  const approver = new Approver(installation, APPROVER_WAITS_MS)
  try {
    const [version] = await installation.owner<Array<{ server_version: string }>>`show server_version`
    await giveCases(installation, { ratePerSecond: 5, count: 20, run: FIRST, twiceEvery: 0 })
    await untilQuiet(installation, 60_000)
    // PostgreSQL does this by itself within the first minute of a new database. Until then its plans for empty tables are poor ones
    await installation.owner.unsafe('analyze')
    return await work({
      installation,
      approver,
      about: {
        limits: { gatewayP95Ms: 100, programs: installation.programs.length, processorsOfEachProgram: size.processors.join('; ') || 'all', databaseConnectionsOfEachProgram: 10 },
        environment: { installation: 'its own, on this machine', postgres: version!.server_version, company, approverWaitsMs: APPROVER_WAITS_MS },
      },
    })
  } finally {
    await approver.stop()
    await installation.close()
  }
}

/** Every case so far, except the first ones, beside the books of the company. `accepted`: null takes each case that the Runtime has. */
export async function compared(installation: Installation, accepted: Iterable<string> | null): Promise<{ result: Comparison; repeated: number }> {
  const mine = (id: string) => !id.startsWith(`inv-${FIRST}`)
  const [told, books] = [(await toldCases(installation.owner)).filter(({ invoiceId }) => mine(invoiceId)), await installation.books()]
  const booked = Object.fromEntries(Object.entries(books.booked).filter(([id]) => mine(id)))
  return { result: compare(accepted ?? told.map(({ invoiceId }) => invoiceId), told, booked), repeated: books.repeated }
}

/** The metrics of nothing lost and nothing doubled: each has a threshold of 0 in every scenario. */
export function safetyMetrics({ result, repeated }: Awaited<ReturnType<typeof compared>>, { given, accepted, open }: { given: number; accepted: number; open: number }): Record<string, number> {
  return {
    'agents.cases': result.cases,
    'agents.right': result.right,
    'agents.wrong': wrong(result),
    'agents.repeated_calls': repeated,
    'agents.not_paid': result.notPaid + result.unknown,
    'agents.open_at_the_end': open,
    'agents.not_taken': given - accepted,
  }
}

/** How many times as long it takes now. Null: one of them was not measured. */
export const ratio = (now: number | null, then: number | null): number | null => (now === null || !then ? null : Math.round((now / then) * 1000) / 1000)

export function percentiles(values: Iterable<number>): { p50: number | null; p95: number | null } {
  const samples = new Samples()
  for (const value of values) samples.add(value)
  const { p50, p95 } = samples.summary()
  return { p50: metric(p50), p95: metric(p95) }
}

export interface Speed {
  reads: ReturnType<typeof percentiles>
  actions: ReturnType<typeof percentiles>
  /** The slower of the two kinds: one number for both would hide the actions behind the many reads. Null: one of them did not happen. */
  gatewayP95: number | null
  caseSeconds: ReturnType<typeof percentiles>
}

/** What the gateway added to a call, and how long a case took, for the refunds that ended between two moments: other cases may go on beside them. */
export async function speedBetween(installation: Installation, from: Date, to: Date): Promise<Speed> {
  const { read, action } = gatewayTimes(await gatewayCalls(installation.owner, 'refund', from, to), (await installation.books()).worked)
  const [reads, actions] = [percentiles(read), percentiles(action)]
  return {
    reads,
    actions,
    gatewayP95: reads.p95 === null || actions.p95 === null ? null : Math.max(reads.p95, actions.p95),
    caseSeconds: percentiles((await finishedCases(installation.owner, 'refund', from, to)).seconds),
  }
}
