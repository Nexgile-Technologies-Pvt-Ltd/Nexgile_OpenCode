/**
 * `test`: runs the tests of a package (EVL-1) in this program, with settings and a database that are for nothing else. `nexgile-agents test`
 * starts it and says to a person what comes out: here, each line of the standard output is one JSON object for a program. The log goes to the
 * error output. docs/agents/tests.md is the guide.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { isGood, JUDGE_ROLE, type ReleaseBench, type ReleaseRun, runTests, testRelease, type TestResult } from '@nexgile/agent-runtime/evals'
import { sum } from '@nexgile/agent-runtime/models'
import { modelsOf } from '@nexgile/agent-runtime/releases'
import { readPackage } from '@nexgile/agent-spec/files'
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import { digestPackage, unpackPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { jsonLog } from './log.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { areaIn, ProgramBench } from './package-tests/bench.ts'
import { TestWorkers } from './package-tests/workers.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

export const TEST_USAGE = `Usage: test --package <archive> [--only <test>]… [--runs <number>] [--against one-agent]
       test --package <archive> --release [--before <archive>] [--runs <number>] [--by <who>]
Each takes --at-once <number>, --minutes <number> for one test, and --settings <file>, which has "development" and a database of its own.
  --package <archive>  The package, as "nexgile-agents build" packs it. The path begins in the folder of the settings
  --against one-agent  One agent alone runs the same tests too, in the place of all that work on a case
  --release            The runs before a release, and the report from them: each test three times without --runs, and with the reserve too
  --before <archive>   The version that is active now, which runs the same tests`

const text = { type: 'string' } as const
const OPTIONS = {
  package: text, settings: text, before: text, by: text, against: text, runs: text, 'at-once': text, minutes: text,
  only: { type: 'string', multiple: true }, release: { type: 'boolean' },
} as const
const MOST_RUNS = 100
const MOST_AT_ONCE = 100
const MOST_MINUTES = 24 * 60

export interface TestCommand {
  settings?: string
  package: string
  only?: string[]
  runs?: number
  atOnce?: number
  longestMs?: number
  /** One agent alone runs the same tests too. */
  againstOneAgent?: boolean
  /** `by`: who let them run, for the report. */
  release: { before: string | null; by: string } | null
}

/** One line of what this command prints. */
export type TestLine =
  /** The program waits for the workers with the functions of the package. They come to this address with the key of the settings. */
  | { workers: { address: string } }
  /** One run of one test is over. `of`: with `--release`, and for the one agent of `--against`. */
  | { result: TestResult; of?: ReleaseRun }
  /** The last one: every run is over. `costUsd`: of all of them. */
  | { end: { costUsd: string; report: TestReportFile | null } }

/** Null: this is no such command. */
export function readTestCommand(args: string[]): TestCommand | null {
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values']
  try {
    values = parseArgs({ args, options: OPTIONS, allowPositionals: false }).values
  } catch {
    return null
  }
  const { package: archive, settings, only, release = false, before, by, against, runs, 'at-once': atOnce, minutes } = values
  if (!archive || Object.values(values).includes('') || only?.includes('')) return null
  if (release ? only !== undefined || against !== undefined : before !== undefined || by !== undefined) return null
  if (against !== undefined && against !== 'one-agent') return null
  const numbers = [[runs, MOST_RUNS], [atOnce, MOST_AT_ONCE], [minutes, MOST_MINUTES]] as const
  if (numbers.some(([given, most]) => given !== undefined && (!/^[1-9]\d{0,4}$/.test(given) || Number(given) > most))) return null
  return {
    package: archive,
    ...(settings !== undefined && { settings }),
    ...(only && { only }),
    ...(runs !== undefined && { runs: Number(runs) }),
    ...(atOnce !== undefined && { atOnce: Number(atOnce) }),
    ...(minutes !== undefined && { longestMs: Number(minutes) * 60_000 }),
    ...(against !== undefined && { againstOneAgent: true }),
    release: release ? { before: before ?? null, by: by ?? 'agent-runtime test' } : null,
  }
}

interface Opened {
  package: AgentPackage
  digest: string
}

/** Whoever packed it has checked it, and each test installs it, which checks it again. */
async function openArchive(path: string): Promise<Opened | { problem: string }> {
  const bytes = await readFile(path).catch((err: NodeJS.ErrnoException) => err)
  if (bytes instanceof Error) return { problem: `cannot be read (${bytes.code})` }
  const unpacked = unpackPackage(bytes)
  if (!unpacked.ok) return { problem: unpacked.problems[0]!.message }
  const [read, digest] = [readPackage(unpacked.files), await digestPackage(unpacked.files)]
  if (!read.ok) return { problem: `${read.problems[0]!.file}: ${read.problems[0]!.message}` }
  if (!digest.ok) return { problem: digest.problems[0]!.message }
  return { package: read.package.model, digest: digest.digest }
}

/** The settings in which the reserve does the work of `main`, or null when there is none for this package. */
function withoutMain(settings: Settings, pkg: AgentPackage): Settings | null {
  const [area] = settings.areas
  const { main, reserve, ...others } = (area && settings.models.areas[area.id]) ?? {}
  if (!main || !reserve || !modelsOf(pkg).needed.includes('main')) return null
  return { ...settings, models: { ...settings.models, areas: { ...settings.models.areas, [area!.id]: { ...others, main: reserve } } } }
}

/** The answer is the exit code: 0 when every test passed, or with `--release` when the report allows one. */
export async function testCommand(command: TestCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal): Promise<number> {
  const { only, runs, atOnce, longestMs, againstOneAgent, release } = command
  const log = jsonLog((line) => output.err(line.trimEnd()))
  // first of all: settings that are not for this alone are refused
  areaIn(settings)
  const packages: Opened[] = []
  for (const name of [command.package, ...(release?.before ? [release.before] : [])]) {
    const opened = await openArchive(resolve(settings.folder, name))
    if ('problem' in opened) {
      output.err(`${name}: ${opened.problem}`)
      return 2
    }
    packages.push(opened)
  }
  const [{ package: pkg, digest }, before = null] = packages as [Opened, Opened?]
  const unknown = only?.find((id) => !Object.hasOwn(pkg.tests, id))
  if (unknown !== undefined) {
    output.err(`The package has no test ${JSON.stringify(unknown)}.`)
    return 2
  }
  let alone: AgentPackage | null = null
  if (againstOneAgent) {
    const one = oneAgentOf(only ? { ...pkg, tests: Object.fromEntries(only.map((id) => [id, pkg.tests[id]!])) } : pkg)
    if (!one.ok) {
      output.err(one.message)
      return 2
    }
    alone = one.package
  }

  const say = (line: TestLine) => output.out(JSON.stringify(line))
  const costs: string[] = []
  const onResult = (result: TestResult, of?: ReleaseRun) => {
    costs.push(result.costUsd)
    say({ result, ...(of && { of }) })
  }
  const workers = TestWorkers.open({ settings, log, signal })
  if (workers) say({ workers: { address: workers.address } })
  const benchWith = (settings: Settings) => new ProgramBench(settings, { log, env, signal, workers })
  const bench = benchWith(settings)
  const benches = [bench]
  const options = { ...(atOnce !== undefined && { atOnce }), ...(longestMs !== undefined && { longestMs }), signal }
  try {
    if (!release) {
      const each = { ...options, judge: bench.judge, ...(runs !== undefined && { runs }) }
      const report = await runTests(bench, pkg, { ...each, ...(only && { only }), onResult: (result) => onResult(result) })
      const of: ReleaseRun = { version: pkg.manifest.version, isBefore: false, isOneAgent: true, reserveFor: null }
      if (alone) await runTests(bench, alone, { ...each, onResult: (result) => onResult(result, of) })
      say({ end: { costUsd: sum(costs), report: null } })
      return isGood(report) ? 0 : 1
    }
    const roles = [...modelsOf(pkg).needed, ...(Object.values(pkg.tests).some(({ expect }) => expect.judge) ? [JUDGE_ROLE] : [])]
    const asBench = (one: ProgramBench): Pick<ReleaseBench, 'bench' | 'judge' | 'models' | 'close'> => ({ bench: one, judge: one.judge, models: () => one.models(roles), close: () => one.close() })
    const others = withoutMain(settings, pkg)
    const reserve = others && benchWith(others)
    if (reserve) benches.push(reserve)
    const report = await testRelease({
      ...options,
      package: pkg, digest, active: before,
      benches: [asBench(bench), ...(reserve ? [{ ...asBench(reserve), reserveFor: 'main' }] : [])],
      rules: { ...START_RULES, ...(runs !== undefined && { runs }) },
      madeBy: release.by, program: { name: 'agent-runtime', version: VERSION }, clock: systemClock,
      onResult,
    })
    say({ end: { costUsd: sum(costs), report } })
    return report.result === 'passed' ? 0 : 1
  } catch (error) {
    // what fails after it was told to stop fails because of that
    if (signal.aborted) return 130
    throw error
  } finally {
    for (const bench of benches) await bench.close()
    await workers?.close()
  }
}
