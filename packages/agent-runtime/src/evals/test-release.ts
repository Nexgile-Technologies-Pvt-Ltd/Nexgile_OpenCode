/** The runs that a release needs: the new version and the active one on the same cases with the same models, and the report from them (EVL-3). */
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { type GateRules, makeReport, type PartInput, START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { runTests, type RunTestsOptions } from './run-tests.ts'
import type { Bench } from './types.ts'

/** Where the cases run, and with which models. */
export interface ReleaseBench {
  bench: Bench
  /** The role whose model is away here, so that its reserve does the work. Left out: every model is there. */
  reserveFor?: string
  /** The model that did the work of each role, by its exact name, and the version that the vendor named. Asked when the runs are over. */
  models(): PartInput['models']
}

export interface TestReleaseOptions extends Omit<RunTestsOptions, 'only' | 'runs'> {
  package: AgentPackage
  /** The digest of the files of the package. */
  digest: string
  /** The version that is active now, or null before the first release. */
  active: { package: AgentPackage; digest: string } | null
  /** One for the models of the package, and one more for each reserve model. */
  benches: readonly ReleaseBench[]
  /** Cases that are not in the package. */
  locked?: readonly PackageTest[]
  rules?: GateRules
  madeBy: string
  program: { name: string; version: string }
  clock: Clock
}

export async function testRelease({ package: pkg, digest, active, benches, locked = [], rules = START_RULES, madeBy, program, clock, ...options }: TestReleaseOptions): Promise<TestReportFile> {
  // the active version runs the cases of the new one: its own set may be older. A case that it cannot run is named and not compared
  const tests = Object.fromEntries([...Object.values(pkg.tests), ...locked].map((test) => [test.id, test]))
  const parts: PartInput[] = []
  for (const { bench, reserveFor, models } of benches) {
    const run = async (version: AgentPackage) => (await runTests(bench, { ...version, tests }, { ...options, runs: rules.runs })).results
    const firstRunAt = clock.now()
    const results = await run(pkg)
    const before = active && { version: active.package.manifest.version, digest: active.digest, results: await run(active.package) }
    parts.push({ ...(reserveFor !== undefined && { reserveFor }), models: models(), firstRunAt, lastRunAt: clock.now(), results, before })
  }
  return makeReport({ package: pkg, digest, locked, parts, rules, madeAt: clock.now(), madeBy, program })
}
