/**
 * The runs that a release needs: the new version and the active one on the same cases with the same models, and the report from them (EVL-3).
 * Where several agents work on a case, one agent alone runs the same cases too (TMS-2).
 */
import { oneAgentOf, teamsOf } from '@nexgile/agent-spec/one-agent'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { type GateRules, type LevelsInput, makeReport, type PartInput, type ReportInput, START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { runTests, type RunTestsOptions } from './run-tests.ts'
import type { Bench, Judge, LevelCounts, TestResult } from './types.ts'

/** Where the cases run, and with which models. */
export interface ReleaseBench {
  bench: Bench
  judge?: Judge
  /** The role whose model is away here, so that its reserve does the work. Left out: every model is there. */
  reserveFor?: string
  /** The model that does it then, by the name in the settings: a list can have more than one behind the first. */
  standIn?: string
  /** The role whose easy requests another model answers here (MDL-3), and the models of its levels. */
  levels?: { role: string; sureFrom: number; models(): LevelsInput['models'] }
  /** The model that did the work of each role, by its exact name, and the version that the vendor named. Asked when the runs are over. */
  models(): PartInput['models']
  /** When its cases are over, and before those of the next one begin: a program has one engine. */
  close?(): Promise<void>
}

/** Which of the runs a result is from. */
export interface ReleaseRun {
  version: string
  /** With the version that is active now, for the comparison. */
  isBefore: boolean
  /** One agent alone did it, in the place of the team. */
  isOneAgent: boolean
  reserveFor: string | null
  /** The model that did the work in the place of the first one, by the name in the settings. Left out: none, or nobody has said it. */
  standIn?: string
  /** The role whose easy requests went to a cheaper model. Left out: none. */
  levelsFor?: string
}

export interface TestReleaseOptions extends Omit<RunTestsOptions, 'only' | 'runs' | 'judge' | 'locked' | 'clock' | 'onResult'> {
  package: AgentPackage
  /** The digest of the files of the package. */
  digest: string
  /** The version that is active now, or null before the first release. */
  active: { package: AgentPackage; digest: string } | null
  /** One for the models of the package, one more for each reserve model, and one for each role with levels. */
  benches: readonly ReleaseBench[]
  /** Cases that are not in the package. */
  locked?: readonly PackageTest[]
  rules?: GateRules
  /** False: no one agent runs the same tests in the place of a team. */
  againstOneAgent?: boolean
  madeBy: string
  program: { name: string; version: string }
  clock: Clock
  onResult?(result: TestResult, of: ReleaseRun): void
}

export async function testRelease({ package: pkg, digest, active, benches, locked = [], rules = START_RULES, againstOneAgent = true, madeBy, program, clock, onResult, onJudged, ...options }: TestReleaseOptions): Promise<TestReportFile> {
  // the active version runs the cases of the new one, and the same judges look at it: its own set may be older. A case that it cannot run is
  // named and not compared
  const tests = Object.fromEntries([...Object.values(pkg.tests), ...locked].map((test) => [test.id, test]))
  const isLocked = new Set(locked.map(({ id }) => id))
  const parts: PartInput[] = []
  const withLevels: LevelsInput[] = []
  let oneAgent: ReportInput['oneAgent']
  for (const [index, one] of benches.entries()) {
    const { bench, judge, reserveFor, standIn, levels } = one
    const run = async (version: AgentPackage, cases = tests, isOneAgent = false) => {
      const of: ReleaseRun = { version: version.manifest.version, isBefore: version === active?.package, isOneAgent, reserveFor: reserveFor ?? null, ...(standIn !== undefined && { standIn }), ...(levels && { levelsFor: levels.role }) }
      return (await runTests(bench, { ...version, tests: cases, judges: pkg.judges }, { ...options, ...(judge && { judge }), locked: isLocked, clock, runs: rules.runs, ...(onJudged && index === 0 && version === pkg && { onJudged }), onResult: (result) => onResult?.(result, of) })).results
    }
    const firstRunAt = clock.now()
    const results = await run(pkg)
    if (levels) {
      // the same version with its own models is in the report already, and it is what these runs are compared with
      withLevels.push({ role: levels.role, sureFrom: levels.sureFrom, models: levels.models(), requests: countsOf(results), firstRunAt, lastRunAt: clock.now(), results })
      await one.close?.()
      continue
    }
    const before = active && { version: active.package.manifest.version, digest: active.digest, results: await run(active.package) }
    if (againstOneAgent && reserveFor === undefined && teamsOf(pkg).length > 0) oneAgent = await alone({ ...pkg, tests }, (version, cases) => run(version, cases, true))
    parts.push({ ...(reserveFor !== undefined && { reserveFor }), models: one.models(), firstRunAt, lastRunAt: clock.now(), results, before })
    await one.close?.()
  }
  return makeReport({ package: pkg, digest, locked, parts, ...(oneAgent && { oneAgent }), ...(withLevels.length > 0 && { levels: withLevels }), rules, madeAt: clock.now(), madeBy, program })
}

function countsOf(results: readonly TestResult[]): LevelCounts {
  const all: LevelCounts = { easy: 0, normal: 0, hard: 0 }
  for (const { levels } of results) if (levels) for (const level of ['easy', 'normal', 'hard'] as const) all[level] += levels[level]
  return all
}

async function alone(team: AgentPackage, run: (version: AgentPackage, cases: AgentPackage['tests']) => Promise<PartInput['results']>): Promise<ReportInput['oneAgent']> {
  const one = oneAgentOf(team)
  if (!one.ok) return { outcome: one.code === 'not_possible' ? 'not_possible' : 'not_compared', message: one.message }
  const notes = [...one.notes, ...one.leftOut.map(({ message }) => `Left out: ${message}`)]
  return { outcome: 'compared', message: notes.join(' ') || null, results: await run(one.package, one.package.tests) }
}
