/**
 * `test`: runs the tests of a package (EVL-1) in this program, with settings and a database that are for nothing else. `nexgile-agents test`
 * starts it and says to a person what comes out: here, each line of the standard output is one JSON object for a program. The log goes to the
 * error output. docs/agents/tests.md is the guide.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { isGood, JUDGE_ROLE, judgingCost, type ReleaseBench, type ReleaseRun, runTests, testRelease, type TestResult } from '@nexgile/agent-runtime/evals'
import { modelsInOrder, sum } from '@nexgile/agent-runtime/models'
import { type GivenModelKeys, sentModelKeys } from '@nexgile/agent-runtime/secrets'
import { readPackage } from '@nexgile/agent-spec/files'
import { countRuns } from '@nexgile/agent-spec/fairness'
import { type ExpectedJudge, type JudgedRun, judgingRoles } from '@nexgile/agent-spec/judges'
import { oneAgentOf, teamsOf } from '@nexgile/agent-spec/one-agent'
import { digestPackage, unpackPackage } from '@nexgile/agent-spec/release'
import { type AgentPackage, MomentSchema, type PackageTest, TestSchema } from '@nexgile/agent-spec/schema'
import { JUDGED_RUNS } from '@nexgile/agent-spec/studio-link'
import { rolesAtWork, START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { z } from 'zod'
import { jsonLog } from './log.ts'
import type { Output } from './main.ts'
import { type AreaForTests, readAreaForTests, withAreaNow } from './area-for-tests.ts'
import { type Lent, lentBy } from './connections-for-tests.ts'
import { assertNoStoredKeys } from './models-for-tests.ts'
import type { Environment } from './models-part.ts'
import { areaIn, ProgramBench } from './package-tests/bench.ts'
import { type BesideWork, besideWork } from './package-tests/beside-work.ts'
import { NoTestsHere } from './package-tests/new-database.ts'
import { TestWorkers } from './package-tests/workers.ts'
import { type Settings, SettingsError } from './settings.ts'
import { VERSION } from './version.ts'

export const TEST_USAGE = `Usage: test --package <archive> [--only <test>]… [--runs <number>] [--at <time>] [--against one-agent] [--with <archive>]…
       test --package <archive> --release [--first-models] [--judged] [--before <archive>] [--locked <file>] [--runs <number>] [--by <who>]
Each takes --at-once <number>, --minutes <number> for one test, and --settings <file>, which has "development" and a database of its own.
Or, beside a Runtime with real work: its --settings, and --area <id>, one for tests. The tests get a new database at "studio.testDatabase".
  --package <archive>  The package, as "nexgile-agents build" packs it. The path begins in the folder of the settings
  --with <archive>     Another package whose flows and agents this one uses. It runs too, wherever a test has no answer in its place
  --at <time>          Every test that does not say itself what time it is begins then, such as 2028-02-29T12:00:00Z
  --against one-agent  One agent alone runs the same tests too, in the place of all that work on a case
  --release            The runs before a release, and the report from them: each test three times without --runs, and with each model that may step in
  --first-models       With --release: only the first model of each role, without those that may step in and without one agent alone
  --judged             With --release: also what judges could look at in the first run of each test, a line for each
  --before <archive>   The version that is active now, which runs the same tests
  --locked <file>      More cases, as a JSON list. The report names each by a number alone
  --area <id>          The business systems for tests and the models of this area. It ends when its standard input does
  --pages-on-input    With --area: what administrators have saved for it on pages is the first line of the standard input, with the keys`

const text = { type: 'string' } as const
const OPTIONS = {
  package: text, settings: text, area: text, before: text, locked: text, by: text, against: text, runs: text, 'at-once': text, minutes: text, at: text,
  only: { type: 'string', multiple: true }, with: { type: 'string', multiple: true }, release: { type: 'boolean' }, 'first-models': { type: 'boolean' }, judged: { type: 'boolean' }, 'pages-on-input': { type: 'boolean' },
} as const
/** How the folder of a run with `--area` begins, among the temporary ones. */
export const TESTS_FOLDER = 'nexgile-tests-'
const MOST_RUNS = 100
const MOST_AT_ONCE = 100
const MOST_MINUTES = 24 * 60

export interface TestCommand {
  settings?: string
  package: string
  only?: string[]
  /** Other packages that the tested one uses. */
  with?: string[]
  runs?: number
  atOnce?: number
  longestMs?: number
  /** What time it is for the tests that do not say it. */
  at?: string
  /** One agent alone runs the same tests too. */
  againstOneAgent?: boolean
  /** Beside a Runtime with real work, whose settings these are: an area of it for tests. */
  area?: string
  /** The Runtime that starts the tests says which models the area has now: some are not in its settings file. */
  pagesOnInput?: boolean
  /** `by`: who let them run, for the report. `locked`: a file with cases that are not in the package. `firstModels`: nothing runs once more with another model or with one agent alone. */
  release: { before: string | null; locked: string | null; by: string; firstModels?: true; /** What judges could look at is told too. */ judged?: true } | null
}

/** One line of what this command prints. */
export type TestLine =
  /** The program waits for the workers with the functions of the package. They come to this address with the key of the settings. */
  | { workers: { address: string } }
  /** Before anything runs, when models judge: how many answers each of them gets, and about what one costs. */
  | { judging: ExpectedJudge[] }
  /** Before anything runs, when tests compare groups of people: how many more runs that takes. A test with such groups is over when all of them are. */
  | { comparing: Array<{ test: string; runs: number }> }
  /** One run of one test is over. `of`: with `--release`, and for the one agent of `--against`. */
  | { result: TestResult; of?: ReleaseRun }
  /** With `--judged`: what judges could look at in the first run of a test, or null when that is too long. */
  | { judged: { test: string; title: string; run: JudgedRun | null } }
  /** The last one: every run is over. `costUsd`: of all of them. */
  | { end: { costUsd: string; report: TestReportFile | null } }
  /** With `--area` alone: why nothing ran, for the person who started it. */
  | { problem: string }

/** Null: this is no such command. */
export function readTestCommand(args: string[]): TestCommand | null {
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values']
  try {
    values = parseArgs({ args, options: OPTIONS, allowPositionals: false }).values
  } catch {
    return null
  }
  const { package: archive, settings, area, only, with: others, release = false, before, locked, by, against, runs, 'at-once': atOnce, minutes, at, 'first-models': firstModels, judged, 'pages-on-input': pagesOnInput } = values
  if (!archive || Object.values(values).includes('') || only?.includes('') || others?.includes('')) return null
  if (release ? only !== undefined || against !== undefined || at !== undefined : before !== undefined || locked !== undefined || by !== undefined || firstModels || judged) return null
  if (against !== undefined && against !== 'one-agent') return null
  if (pagesOnInput && area === undefined) return null
  if (at !== undefined && !MomentSchema.safeParse(at).success) return null
  const numbers = [[runs, MOST_RUNS], [atOnce, MOST_AT_ONCE], [minutes, MOST_MINUTES]] as const
  if (numbers.some(([given, most]) => given !== undefined && (!/^[1-9]\d{0,4}$/.test(given) || Number(given) > most))) return null
  return {
    package: archive,
    ...(settings !== undefined && { settings }),
    ...(area !== undefined && { area }),
    ...(pagesOnInput && { pagesOnInput }),
    ...(only && { only }),
    ...(others && { with: others }),
    ...(runs !== undefined && { runs: Number(runs) }),
    ...(atOnce !== undefined && { atOnce: Number(atOnce) }),
    ...(minutes !== undefined && { longestMs: Number(minutes) * 60_000 }),
    ...(at !== undefined && { at }),
    ...(against !== undefined && { againstOneAgent: true }),
    release: release ? { before: before ?? null, locked: locked ?? null, by: by ?? 'agent-runtime test', ...(firstModels && { firstModels }), ...(judged && { judged }) } : null,
  }
}

/** Cases of a project that are not in its package, each as in a file of `tests/`. Whoever wrote the file has checked them. */
async function openCases(path: string): Promise<PackageTest[]> {
  return z.array(TestSchema).parse(JSON.parse(await readFile(path, 'utf8')))
}

export interface Opened {
  package: AgentPackage
  digest: string
}

/** Whoever packed it has checked it, and each test installs it, which checks it again. */
export async function openArchive(path: string): Promise<Opened | { problem: string }> {
  const bytes = await readFile(path).catch((err: NodeJS.ErrnoException) => err)
  if (bytes instanceof Error) return { problem: `cannot be read (${bytes.code})` }
  const unpacked = unpackPackage(bytes)
  if (!unpacked.ok) return { problem: unpacked.problems[0]!.message }
  const [read, digest] = [readPackage(unpacked.files), await digestPackage(unpacked.files)]
  if (!read.ok) return { problem: `${read.problems[0]!.file}: ${read.problems[0]!.message}` }
  if (!digest.ok) return { problem: digest.problems[0]!.message }
  return { package: read.package.model, digest: digest.digest }
}

type AreaModels = Settings['models']['areas'][string]

/** Each role with its first model alone: a test says something about one model, and never about the one that happened to answer. */
const withFirstModels = (models: AreaModels): AreaModels => Object.fromEntries(Object.entries(models).map(([role, { next: _next, slowAfter: _slowAfter, levels: _levels, ...choice }]) => [role, choice]))

/**
 * The settings of the tests: with the first model of each role, once more for each model that may do the work of a role of this package in its place,
 * and once more for each role whose easy requests are to go to a cheaper model, also when that is not switched on yet.
 */
export function settingsForTests(settings: Settings, pkg: AgentPackage): { first: Settings; others: Array<{ reserveFor: string; standIn: string; settings: Settings }>; withLevels: Array<{ role: string; sureFrom: number; settings: Settings }> } {
  const [area] = settings.areas
  const models = (area && settings.models.areas[area.id]) ?? {}
  const first = withFirstModels(models)
  const withModels = (models: AreaModels): Settings => (area ? { ...settings, models: { ...settings.models, areas: { ...settings.models.areas, [area.id]: models } } } : settings)
  const inTheirPlace = rolesAtWork(pkg).flatMap((role): Array<{ role: string; models: AreaModels }> => {
    const [one, ...next] = models[role] ? modelsInOrder(models[role]) : []
    // one model at two places is one model, as in the report: it runs the tests once
    const names = new Set([one?.model])
    if (next.length > 0) return next.filter(({ model }) => !names.has(model) && names.add(model)).map((model) => ({ role, models: { ...first, [role]: model } }))
    if (role !== 'main' || !first.main || !first.reserve) return []
    const { reserve, ...others } = first
    return [{ role, models: { ...others, main: reserve } }]
  })
  const withLevels = rolesAtWork(pkg).flatMap((role) => {
    const levels = models[role]?.levels
    // the tests say something about every agent, also about one that has no levels yet
    return levels ? [{ role, sureFrom: levels.sureFrom, settings: withModels({ ...first, [role]: { ...first[role]!, levels: { ...levels, on: true, notFor: undefined } } }) }] : []
  })
  return { first: withModels(first), others: inTheirPlace.map(({ role, models }) => ({ reserveFor: role, standIn: models[role]!.model, settings: withModels(models) })), withLevels }
}

/** The answer is the exit code: 0 when every test passed, or with `--release` when the report allows one. */
/** `now`: the line of the standard input, with `--pages-on-input`. */
export async function testCommand(command: TestCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, now: Promise<string> | null = null): Promise<number> {
  return await inTestArea(command.area, settings, output, now, (own, beside) => runCommand(command, own, output, env, signal, beside))
}

/** Beside a Runtime with real work: who says why nothing ran, the keys of its models, and what it lends of its connections. */
export interface BesideRuntime {
  refuse?(problem: string): number
  modelKeys?: GivenModelKeys
  lent?: Lent
}

/** `work` gets the settings of the file, or with an area those of tests in it, with a new database that goes with them. */
export async function inTestArea(area: string | undefined, settings: Settings, output: Output, now: Promise<string> | null, work: (settings: Settings, beside: BesideRuntime) => Promise<number>): Promise<number> {
  if (area === undefined) return await work(settings, {})
  const refuse = (problem: string): number => {
    output.err(problem)
    output.out(JSON.stringify({ problem } satisfies TestLine))
    return 2
  }
  const folder = await mkdtemp(join(tmpdir(), TESTS_FOLDER))
  let beside: BesideWork | null = null
  try {
    const sent: AreaForTests | null = now && readAreaForTests(await now)
    beside = await besideWork(sent ? withAreaNow(settings, area, sent) : settings, area, folder)
    return await work(beside.settings, { refuse, ...(sent && { modelKeys: sentModelKeys(sent.models.keys, sent.models.named), lent: lentBy(sent.connections) }) })
  } catch (error) {
    // what the area lacks for tests. The rest of the settings was read before
    if (error instanceof NoTestsHere || error instanceof SettingsError) return refuse(error.message)
    throw error
  } finally {
    await beside?.close()
    await rm(folder, { recursive: true, force: true })
  }
}

async function runCommand(command: TestCommand, settings: Settings, output: Output, env: Environment, signal: AbortSignal, { refuse = (problem) => (output.err(problem), 2), modelKeys, lent }: BesideRuntime = {}): Promise<number> {
  const { only, runs, atOnce, longestMs, againstOneAgent, release } = command
  const log = jsonLog((line) => output.err(line.trimEnd()))
  // first of all: settings that are not for this alone are refused
  const { id: area } = areaIn(settings)
  if (!modelKeys) assertNoStoredKeys(settings, area)
  const packages: Opened[] = []
  for (const name of [command.package, ...(release?.before ? [release.before] : [])]) {
    const opened = await openArchive(resolve(settings.folder, name))
    // a person who only sees the draft does not know the file
    if ('problem' in opened) return refuse(command.area === undefined ? `${name}: ${opened.problem}` : opened.problem)
    packages.push(opened)
  }
  const [{ package: written, digest }, before = null] = packages as [Opened, Opened?]
  const { at } = command
  // (never for a release: its report is about the tests as they stand in the package)
  const pkg = at === undefined ? written : { ...written, tests: Object.fromEntries(Object.entries(written.tests).map(([id, one]) => [id, { at, ...one }])) }
  const given = new Map<string, AgentPackage>()
  for (const name of command.with ?? []) {
    const opened = await openArchive(resolve(settings.folder, name))
    if ('problem' in opened) return refuse(`${name}: ${opened.problem}`)
    const { name: id } = opened.package.manifest
    if (id === pkg.manifest.name || given.has(id)) return refuse(id === pkg.manifest.name ? `${name} is the package that is tested, "${id}". Name the others that it uses.` : `The package "${id}" is given twice.`)
    given.set(id, opened.package)
  }
  const unknown = only?.find((id) => !Object.hasOwn(pkg.tests, id))
  if (unknown !== undefined) return refuse(`The package has no test ${JSON.stringify(unknown)}.`)
  let alone: AgentPackage | null = null
  if (againstOneAgent) {
    const one = oneAgentOf(only ? { ...pkg, tests: Object.fromEntries(only.map((id) => [id, pkg.tests[id]!])) } : pkg)
    if (!one.ok) return refuse(one.message)
    alone = one.package
  }
  const locked = release?.locked ? await openCases(resolve(settings.folder, release.locked)) : []
  const twice = locked.find(({ id }) => Object.hasOwn(pkg.tests, id))
  if (twice) return refuse(`A locked case has the name of a test of the package, ${JSON.stringify(twice.id)}. Give one of them another name.`)

  const say = (line: TestLine) => output.out(JSON.stringify(line))
  const sayJudging = async (tests: readonly PackageTest[], times: number) => {
    const judges = await judgingCost(pkg, tests, bench.judgingPrices)
    if (judges.length > 0) say({ judging: judges.map((one) => ({ ...one, answers: one.answers * times })) })
  }
  /** `times`: so many versions and models run the tests. The groups are compared once, however often a test runs. */
  const sayComparing = (tests: readonly PackageTest[], times: number) => {
    const comparing = tests.flatMap((one) => (one.expect.alike ? [{ test: one.id, runs: countRuns(pkg.tests, one) * times }] : []))
    if (comparing.length > 0) say({ comparing })
  }
  const costs: string[] = []
  const onResult = (result: TestResult, of?: ReleaseRun) => {
    costs.push(result.costUsd, ...(result.alike?.costUsd ? [result.alike.costUsd] : []))
    say({ result, ...(of && { of }) })
  }
  const workers = TestWorkers.open({ settings, log, signal })
  if (workers) say({ workers: { address: workers.address } })
  const benchWith = (settings: Settings) => new ProgramBench(settings, { log, env, signal, workers, others: given, ...(modelKeys && { modelKeys }), ...(lent && { lent }) })
  const { first, others, withLevels } = release?.firstModels ? { ...settingsForTests(settings, pkg), others: [], withLevels: [] } : settingsForTests(settings, pkg)
  const bench = benchWith(first)
  const benches = [bench]
  const options = { ...(atOnce !== undefined && { atOnce }), ...(longestMs !== undefined && { longestMs }), signal }
  try {
    if (!release) {
      const chosen = only ? only.map((id) => pkg.tests[id]!) : Object.values(pkg.tests)
      await sayJudging(chosen, (runs ?? 1) * (alone ? 2 : 1))
      sayComparing(chosen, 1)
      const each = { ...options, judge: bench.judge, ...(runs !== undefined && { runs }) }
      const report = await runTests(bench, pkg, { ...each, ...(only && { only }), onResult: (result) => onResult(result) })
      const of: ReleaseRun = { version: pkg.manifest.version, isBefore: false, isOneAgent: true, reserveFor: null }
      if (alone) await runTests(bench, alone, { ...each, onResult: (result) => onResult(result, of) })
      say({ end: { costUsd: sum(costs), report: null } })
      return isGood(report) ? 0 : 1
    }
    const cases = [...Object.values(pkg.tests), ...locked]
    const roles = [...new Set([...rolesAtWork(pkg), ...(cases.some(({ expect }) => expect.judge) ? [JUDGE_ROLE] : []), ...judgingRoles(pkg, cases)])]
    const asBench = (one: ProgramBench): Pick<ReleaseBench, 'bench' | 'judge' | 'models' | 'close'> => ({ bench: one, judge: one.judge, models: () => one.models(roles), close: () => one.close() })
    const inTheirPlace = others.map(({ settings, ...one }) => ({ ...one, bench: benchWith(settings) }))
    const levelled = withLevels.map(({ role, sureFrom, settings }) => {
      const bench = benchWith(settings)
      return { ...asBench(bench), levels: { role, sureFrom, models: () => bench.levelModels(role) }, bench }
    })
    benches.push(...[...inTheirPlace, ...levelled].map(({ bench }) => bench))
    // both versions run all cases with each model, the new one alone with the levels, and one agent alone with the first model
    const versions = (benches.length - levelled.length) * (before ? 2 : 1) + levelled.length
    await sayJudging(cases, (runs ?? START_RULES.runs) * (versions + (!release.firstModels && teamsOf(pkg).length > 0 ? 1 : 0)))
    sayComparing(Object.values(pkg.tests), versions)
    const report = await testRelease({
      ...options,
      package: pkg, digest, active: before, locked,
      benches: [asBench(bench), ...inTheirPlace.map(({ bench, ...one }) => ({ ...asBench(bench), ...one })), ...levelled],
      rules: { ...START_RULES, ...(runs !== undefined && { runs }) }, againstOneAgent: !release.firstModels,
      madeBy: release.by, program: { name: 'agent-runtime', version: VERSION }, clock: systemClock,
      onResult,
      ...(release.judged && { onJudged: ({ id, title }: Pick<PackageTest, 'id' | 'title'>, run: JudgedRun) => say({ judged: { test: id, title, run: Buffer.byteLength(JSON.stringify(run)) > JUDGED_RUNS.bytes ? null : run } }) }),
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
