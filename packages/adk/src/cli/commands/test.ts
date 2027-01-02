import { resolve } from 'node:path'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { costOfEach, expectedCost, judgingRoles, type JudgeResult, withLast } from '@nexgile/agent-spec/judges'
import { oneAgentOf } from '@nexgile/agent-spec/one-agent'
import { packPackage } from '@nexgile/agent-spec/release'
import { type AgentPackage, dateProblem, momentProblem, type PackageTest, testedBy } from '@nexgile/agent-spec/schema'
import { comparedLevels, type TestReportFile, writeReport } from '@nexgile/agent-spec/test-report'
import type { Call, Command, Result, Surroundings } from '../command.ts'
import { runsCode } from '../dev/boxes.ts'
import { deleteDatabase, useDocker, useServer, type Database } from '../dev/database.ts'
import { inTheirFile, LAUNCH_OPTIONS, launchOf } from '../dev/launch.ts'
import { hold } from '../dev/lock.ts'
import { openPlace, type Place } from '../dev/place.ts'
import { portFor } from '../dev/program.ts'
import { DEV_FILE, modelRoles, ownModel, readDevFile, runtimeSettings, topicRoles, type OwnModel } from '../dev/settings.ts'
import { besideOneAgent, changedIn, connectionsOf, countTests, readLine, sayBeside, sayChanged, sayComparing, sayCounts, sayGroups, sayJudges, sayJudging, sayRules, sayRun, sayTest, type RunOf, type TestRun } from '../dev/test-runs.ts'
import { TestWorkers } from '../dev/test-workers.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import type { Finding } from '../findings.ts'
import { checkFolder, openPackage, shown } from '../folder.ts'
import { readSide } from '../side.ts'
import { count } from '../text.ts'
import { writeWhole } from '../whole-file.ts'
import { assertBeside } from './build.ts'
import { takeFolder } from '../take-away.ts'

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** The role of the model that judges, as the settings of a Runtime name it. */
const JUDGE = 'judge'
/** What the Runtime does without `--runs`. */
const RUNS = { alone: 1, forRelease: 3, against: 3 }
/** The Runtime looks for a port of its own, and nobody calls it. */
const ANY_PORT = 4170
/** As many times the tests look for another port, when somebody else was faster with the one that they had found. */
const MOST_PORTS = 10
const NO_MODEL: OwnModel = { connection: { kind: 'openai-compatible', address: 'http://127.0.0.1:9/v1', key: 'none' }, model: 'none', prices: { input: '0', output: '0' }, says: 'none' }

export const test: Command = {
  name: 'test',
  summary: 'Run the tests of a package, and look at what is true at the end',
  words: '[folder]',
  options: {
    only: { value: '<test>', many: true, says: 'Only this one, by its id. Or all of one part, such as rule:refund-allowed.' },
    runs: { value: '<number>', says: 'How often each test runs. A model answers differently each time, so 3 and more say something. Without it: 1, and 3 to compare.' },
    'at-once': { value: '<number>', says: 'How many run at the same time. Without it: 20.' },
    minutes: { value: '<number>', says: 'How long one test may take. Without it: 5.' },
    at: { value: '<day>', says: 'Run every test that does not say what day it is as if it were this one, such as 2028-02-29. With a time: 2028-02-29T23:58:00Z.' },
    with: { value: '<package>', many: true, says: 'Another package whose flows or agents this one uses, a folder or an archive. It runs too, where a test has no answer in its place.' },
    before: { value: '<package>', says: 'The version that is in use now, as a folder or an archive. It runs the same tests, and the two are compared.' },
    against: { value: 'one-agent', says: 'Let one agent alone run the same tests too, in the place of all that work on a case, and compare the two.' },
    report: { value: '<file>', says: 'Write the report that a release needs: "nexgile-agents sign --report <file>" takes it.' },
    by: { value: '<person>', says: 'Who let the tests run, for the report, such as person:mia@acme.test.' },
    list: { says: 'Name the tests and end. Nothing runs.' },
    ...LAUNCH_OPTIONS,
  },
  more: `It starts the same Runtime as in production, with a database of its own that is deleted afterwards. Each test gets an area of its own, with
systems of its own and made-up people. What an agent says about its work does not count: the systems are read before and after, and every
change that the test does not name is a failure.

A connection leads to a system only when the settings say that it is there for tests, with the field "test". How such a system is made, and
what a test can say, is explained in docs/agents/tests.md.

Functions of your own run in your own worker. With a command below "testWorkers" in .nexgile-dev.yaml it is started with the tests and ends
with them. Without one, start it yourself: the line that asks for it names the file with the two variables that it needs.

Scripts run in a sealed box, as in production. Docker on this machine is enough: the service that makes the boxes is started with the tests,
or "boxes" in .nexgile-dev.yaml names one that runs already. How, says docs/agents/scripts.md.

A test that could not run has not passed: then nobody knows. The log of the Runtime is in .nexgile/test, by the ids of the runs.`,
  examples: [
    { line: 'ANTHROPIC_API_KEY=... nexgile-agents test', says: 'Runs every test of the package in this folder, with a small model of Anthropic.' },
    { line: 'nexgile-agents test refund --only above-the-limit --runs 5', says: 'One test, five times.' },
    { line: 'nexgile-agents test refund --before refund-1.0.0.release.tar.gz', says: 'Is the new version better than 1.0.0, worse, or can nobody tell?' },
    { line: 'nexgile-agents test refund --at 2028-02-29', says: 'Are the tests still green on another day? So you know it before that day comes.' },
    { line: 'nexgile-agents test new-offer --with ../credit-check', says: 'With the other package that it uses, in place of a double.' },
    { line: 'nexgile-agents test complaints --against one-agent', says: 'Is it worth it that several agents and steps work together?' },
    { line: 'nexgile-agents test refund --report refund.report.json --before refund-1.0.0.release.tar.gz --by person:mia@acme.test', says: 'The runs before a release, and the report for "sign".' },
  ],
  exits: {
    0: 'Every test passed in every run. With --report or --before: the rules allow a release.',
    1: 'A test failed or could not run, the package or the settings have an error, or the database or the Runtime does not start.',
    2: 'Wrong use, or there is no such folder, package or test.',
    130: 'Ctrl+C. Everything is stopped, and no report is written.',
  },
  async run(call, around) {
    const { options, lists, switches } = call
    const read = await openPackage(call.words[0], around)
    const { folder, files, project } = read
    if (!project && !files.has('agent-package.yaml')) throw wrongUse(`There is no package in ${shown(folder, around.cwd)}: it has no agent-package.yaml. "nexgile-agents init" makes one.`)
    const numbers = numbersIn(call)
    const isForRelease = options.report !== undefined || options.before !== undefined
    if (isForRelease && lists.only) throw wrongUse('--only does not go together with --report or --before: a release needs every test.')
    if (options.at !== undefined && isForRelease) throw wrongUse('--at does not go together with --report or --before: a release needs the tests as they stand in the package.')
    const at = options.at === undefined ? [] : ['--at', momentOf(options.at)]
    if (options.by !== undefined && options.report === undefined) throw wrongUse('--by belongs to --report: it stands in the report.')
    const reportPath = options.report === undefined ? null : resolve(around.cwd, options.report)
    if (reportPath !== null && !project) assertBeside(folder, reportPath, around, 'the report')

    if (options.against !== undefined && options.against !== 'one-agent') throw wrongUse('--against takes one word: one-agent.')
    if (options.against !== undefined && isForRelease) throw wrongUse('--against does not go together with --report or --before. A report has this comparison already, wherever several agents work on a case.')

    const { package: pkg, findings, hidden } = checkFolder(read)
    if (!pkg) return { exit: EXIT.problem, json: {}, findings, hidden }
    const chosen = choose(pkg, lists.only)
    if (switches.has('list')) return { exit: EXIT.ok, json: { tests: chosen.map(({ id, title, must = true, ...one }) => ({ test: id, title, must, tests: sayTested(one) })) }, lines: chosen.map(({ id, title, ...one }) => `${id}  ${sayTested(one)}  ${title}`) }
    const before = options.before === undefined ? null : await readSide(options.before, around)
    if (before && !before.open) return { exit: EXIT.problem, json: {}, findings: before.findings }
    const others = await openOthers(lists.with ?? [], pkg, around)
    if ('findings' in others) return { exit: EXIT.problem, json: {}, findings: others.findings }
    if (chosen.length === 0) throw problem('no_tests', 'The package has no test, and without one nobody knows what it does. Write one into tests/, or let "nexgile-agents tests make" write those that follow from its rules.')
    const alone = options.against === undefined ? null : oneAgentOf({ ...pkg, tests: Object.fromEntries(chosen.map((one) => [one.id, one])) })
    if (alone && !alone.ok) throw problem(alone.code, alone.code === 'not_possible' ? `One agent alone cannot do this work. ${alone.message}` : alone.message)

    const stop = around.untilStopped()
    const place = await openPlace(folder, around, 'test')
    const letGo = await hold(place.keys.id, around.windows)
    if (letGo === null) throw problem('runs_already', `The tests of ${shown(folder, around.cwd)} run already, in another window. Wait for their end, or end them there with Ctrl+C.`)
    try {
      const packages = [{ name: 'package.tar.gz', files }, ...(before ? [{ name: 'before.tar.gz', files: before.files }] : []), ...others.map(({ files }, at) => ({ name: `with-${at + 1}.tar.gz`, files }))]
      await writeWhole(packages.map(({ name, files }) => ({ path: place.path(name), bytes: packed(files), secret: true })), 'replace', () => place.show(''))
      const args = [
        '--package', 'package.tar.gz', ...numbers, ...at,
        ...(alone ? ['--against', 'one-agent', ...(options.runs === undefined ? ['--runs', String(RUNS.against)] : [])] : []),
        ...(lists.only ? chosen.flatMap(({ id }) => ['--only', id]) : []),
        ...others.flatMap((_, at) => ['--with', `with-${at + 1}.tar.gz`]),
        ...(isForRelease ? ['--release', ...(before ? ['--before', 'before.tar.gz'] : []), '--by', options.by ?? 'nexgile-agents test'] : []),
      ]
      return await new Tests({ call, pkg, packages: [pkg, ...(before?.open ? [before.open.model] : []), ...others.map(({ model }) => model)], chosen, place, around, stop, args, isForRelease, reportPath, alone: alone && [...alone.notes, ...alone.leftOut.map(({ message }) => `Left out: ${message}`)], runs: Number(options.runs ?? (isForRelease ? RUNS.forRelease : alone ? RUNS.against : RUNS.alone)) }).run()
    } catch (err) {
      if (stop.aborted) throw new CommandError(EXIT.stopped, 'stopped', `Stopped, before every test was over.${reportPath === null ? '' : ' No report is written.'}`)
      throw err
    } finally {
      letGo()
    }
  },
}

function numbersIn({ options }: Call): string[] {
  return ([['runs', 100], ['at-once', 100], ['minutes', 1440]] as const).flatMap(([name, most]) => {
    const given = options[name]
    if (given === undefined) return []
    if (!/^[1-9]\d{0,3}$/.test(given) || Number(given) > most) throw wrongUse(`--${name} is a number from 1 to ${most}.`)
    return [`--${name}`, given]
  })
}

/** A day alone is its noon: then it is the same day nearly everywhere. */
function momentOf(given: string): string {
  const moment = given.includes('T') ? given : `${given}T12:00:00Z`
  const problem = given.includes('T') ? momentProblem(given) : dateProblem(given)
  if (problem) throw wrongUse(`--at is a day, or a day with its time and time zone. ${problem}`)
  return moment
}

const sayTested = (one: Parameters<typeof testedBy>[0]): string => {
  const { kind, id } = testedBy(one)
  return `${kind}:${id}`
}

/** By the ids of tests, or by what they test. */
function choose({ tests }: AgentPackage, only: readonly string[] | undefined): PackageTest[] {
  const all = Object.values(tests)
  if (!only) return all
  const wanted = new Set<string>()
  for (const word of only) {
    const found = all.filter((one) => (word.includes(':') ? sayTested(one) === word : one.id === word))
    if (found.length === 0) throw wrongUse(`There is no test ${word.includes(':') ? 'of ' : ''}${word} in this package. ${all.length === 0 ? 'It has none.' : '"nexgile-agents test --list" names them.'}`)
    for (const { id } of found) wanted.add(id)
  }
  return all.filter(({ id }) => wanted.has(id))
}

/** The packages of `--with`, as they are given to the tests. */
async function openOthers(words: readonly string[], pkg: AgentPackage, around: Surroundings): Promise<Array<{ model: PackageModel; files: PackageFiles }> | { findings: Finding[] }> {
  const names = new Set([pkg.manifest.name])
  const others: Array<{ model: PackageModel; files: PackageFiles }> = []
  for (const word of words) {
    const { open, files, findings } = await readSide(word, around)
    // without a manifest it has no name, and a finding says so
    if (!open?.model.manifest) return { findings }
    const { name } = open.model.manifest
    if (names.has(name)) throw wrongUse(name === pkg.manifest.name ? `--with names the other packages that this one uses, and ${word} is ${name} itself.` : `--with names ${name} twice.`)
    names.add(name)
    others.push({ model: open.model, files })
  }
  return others
}

function packed(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const made = packPackage(files)
  // the check finds everything that this refuses
  if (!made.ok) throw new Error('A package without findings could not be packed')
  return made.archive
}

interface Work {
  call: Call
  pkg: AgentPackage
  /** The version of before, if it is compared, and the others that it uses stand behind it. */
  packages: readonly PackageModel[]
  chosen: readonly PackageTest[]
  place: Place
  around: Surroundings
  stop: AbortSignal
  /** For the Runtime. */
  args: readonly string[]
  isForRelease: boolean
  reportPath: string | null
  /** With `--against one-agent`: what else is different there. */
  alone: readonly string[] | null
  runs: number
}

/** From the settings to the result. */
class Tests {
  /** The runs of this version with its own models, by their tests. */
  private readonly own = new Map<string, TestRun[]>()
  /** Those of one agent alone, with `--against`. */
  private readonly byOne = new Map<string, TestRun[]>()
  /** Those of the version that is in use now, with `--before`. */
  private readonly before: { version: string | null; runs: TestRun[] } = { version: null, runs: [] }
  private readonly notes = new Set<string>()
  /** How often a test has run, for each version and each model. */
  private readonly often = new Map<string, number>()
  /** What every judge said in every run, of whichever version. */
  private readonly judged: JudgeResult[] = []
  /** What judging was going to cost, before anything ran. Null: nobody knew. */
  private expected: number | null = null
  private end: { costUsd: string; report: TestReportFile | null } | null = null

  constructor(private readonly work: Work) {
    for (const { id } of work.chosen) this.own.set(id, [])
  }

  async run(): Promise<Result> {
    const { call, pkg, packages, chosen, place, around, stop, args } = this.work
    const tell = around.tell ?? (() => {})
    const file = readDevFile(place.folder, call.options.settings, around)
    if (file.findings.length > 0) return { exit: EXIT.problem, json: {}, findings: file.findings }
    // a test that holds the answers of the systems asks none of them
    const { withoutTest, functions, programs } = connectionsOf(chosen.every(({ recorded }) => recorded) ? [] : packages, file.value.connections)
    const named = (names: readonly string[]) => names.map((name) => `"${name}"`).join(', ')
    if (programs.length > 0) throw problem('not_for_tests', `Only "nexgile-agents dev" starts an MCP server that is a program of this machine, and in ${file.name} ${named(programs)} ${programs.length === 1 ? 'is one' : 'are such'}. Tests need a server with an address: name another file with --settings.`)
    if (withoutTest.length > 0) throw problem('not_for_tests', `Tests never touch a system that is not marked as one for tests. ${file.name} has to say this about ${named(withoutTest)}, below "connections": "test: { worlds: <address>, system: <name> }" for systems that are made for each test, or "test: true" for one that all tests share, and for functions that only calculate. docs/agents/tests.md explains both.`)
    const launch = launchOf(call, place, around)
    const { program, server } = launch
    const model = this.model()
    const workers = functions.length === 0 ? null : new TestWorkers(functions, file, place, around, tell)
    // nobody but them comes from outside, and one that the person has started looks for the port of the last time
    let port = ANY_PORT
    const takePort = async (before?: number) => {
      port = await portFor(undefined, before)
      place.keep({ ...place.state, port })
    }
    if (workers) await takePort(place.state.port)
    const settingsWith = (database: Pick<Database, 'ownerUrl' | 'programUrl'>) => runtimeSettings(place, file, { port, database, model, roles: this.roles(), judges: this.judges(), around, workerKey: workers?.key ?? null, boxes: launch.boxes?.link ?? null, seen: program.seen })
    const { withoutModel } = settingsWith(NOWHERE)
    if (withoutModel.length > 0) throw problem('no_model', `There is no model for ${withoutModel.map((role) => `"${role}"`).join(', ')}. Set ANTHROPIC_API_KEY or OPENAI_API_KEY, name a service with --model-service and --model, or write the models into ${DEV_FILE}.`)

    const needsBoxes = file.value.boxes === undefined && packages.some((one) => runsCode(one, { workflows: this.work.chosen.flatMap(({ workflow }) => workflow ?? []), agents: this.work.chosen.flatMap(({ agent }) => agent ?? []) }))
    await launch.findDocker(tell, stop, needsBoxes)
    const { docker, boxes } = launch
    const deleteAll = async () => {
      await deleteDatabase(place, server, docker)
      await takeFolder(place.path('objects'))
    }
    // what a killed one has left: the Runtime would go on with its runs
    await deleteAll()
    const begin = performance.now()
    const looked = settingsWith(NOWHERE)
    const [started, wrong, boxed] = await Promise.allSettled([server === null ? useDocker(docker!, place, around.env, pause, stop) : useServer(server, place), program.check(looked.text, looked.env), boxes?.start(stop)])
    try {
      if (wrong.status === 'rejected') throw wrong.reason
      if (wrong.value.length > 0) return { exit: EXIT.problem, json: {}, findings: inTheirFile(wrong.value, file) }
      if (started.status === 'rejected') throw started.reason
      if (boxed.status === 'rejected') throw boxed.reason
      stop.throwIfAborted()
      if (boxes) tell(`Sealed boxes for scripts: ${boxes.says}`)
      if (model && model !== NO_MODEL) tell(`Model: ${model.says}`)
      tell(`Running ${count(chosen.length, 'test')} of ${pkg.manifest.name} ${pkg.manifest.version}${this.work.runs === 1 ? '' : `, each ${this.work.runs} times`}. The log of the Runtime is ${place.show('runtime.log')}`)
      const failure = new AbortController()
      void workers?.failed.then((error) => failure.abort(error))
      void boxes?.gone.then((why) => failure.abort(problem('ended', why)))
      const begun = () => {
        const { text, env } = settingsWith(started.value)
        return program.test(text, env, args, (line) => this.read(line, tell, workers && { workers, port }), AbortSignal.any([stop, failure.signal]))
      }
      let ended = await begun()
      // the tests of another folder began at the same moment, and were faster with this port
      for (let tries = 0; workers && tries < MOST_PORTS && ended.wrong.some(({ field }) => field === 'listen'); tries++) {
        await takePort()
        ended = await begun()
      }
      stop.throwIfAborted()
      failure.signal.throwIfAborted()
      if (ended.wrong.length > 0) return { exit: EXIT.problem, json: {}, findings: inTheirFile(ended.wrong, file) }
      if (!this.end) throw problem('runtime_failed', ended.why())
      return await this.result(this.end, performance.now() - begin)
    } finally {
      await workers?.stop()
      await boxes?.stop()
      if (started.status === 'fulfilled') await started.value.stop()
      await deleteAll()
    }
  }

  /** The roles of models that have to be there. */
  private roles(): string[] {
    const { packages, chosen } = this.work
    return [...new Set([...packages.flatMap(modelRoles), ...packages.flatMap(topicRoles), ...(chosen.some(({ expect }) => expect.judge) ? [JUDGE] : []), ...this.judges()])]
  }

  /** Those that judge what an agent wrote. A role that an agent has too is no other model. */
  private judges(): string[] {
    const { pkg, packages, chosen } = this.work
    const working = new Set(packages.flatMap(modelRoles))
    return judgingRoles(pkg, chosen).filter((role) => !working.has(role))
  }

  /** Without a model at all, rules and actions can still be tested: their tests ask none, and the package names one all the same. */
  private model(): OwnModel | null {
    const { call, chosen, around, isForRelease } = this.work
    const own = ownModel(call, around)
    const asksNone = !isForRelease && chosen.every(({ rule, action, expect }) => (rule !== undefined || action !== undefined) && !expect.judge)
    return own ?? (asksNone ? NO_MODEL : null)
  }

  private read(text: string, tell: (line: string) => void, own: { workers: TestWorkers; port: number } | null): void {
    const line = readLine(text)
    if (!line) return
    if (line.kind === 'workers') {
      own?.workers.start(`http://127.0.0.1:${own.port}`)
      return
    }
    if (line.kind === 'judging') {
      const { judging = {} } = this.work.place.state
      this.expected = expectedCost(withLast(line.judges, judging))
      return tell(sayJudging(line.judges, judging))
    }
    if (line.kind === 'comparing') return tell(sayComparing(line.tests))
    if (line.kind === 'end') {
      this.end = line
      return
    }
    own?.workers.sawResult()
    const { run, of } = line
    this.judged.push(...(run.judges ?? []))
    if (of?.isOneAgent) this.byOne.set(run.test, [...(this.byOne.get(run.test) ?? []), run])
    else if (of?.isBefore) {
      this.before.version = of.version
      this.before.runs.push(run)
    } else if (!of?.reserveFor && !of?.levelsFor) this.own.get(run.test)?.push(run)
    for (const note of run.notes) this.notes.add(note)
    tell(sayRun(run, of, this.numberOf(run, of), this.work.runs))
  }

  private numberOf({ test }: TestRun, of: RunOf | null): number {
    const key = JSON.stringify([test, of])
    const number = (this.often.get(key) ?? 0) + 1
    this.often.set(key, number)
    return number
  }

  private async result({ costUsd, report }: { costUsd: string; report: TestReportFile | null }, ms: number): Promise<Result> {
    const { pkg, around, isForRelease, reportPath, alone, runs } = this.work
    const show = (path: string) => shown(path, around.cwd)
    const counts = countTests(this.own)
    const { place } = this.work
    if (this.judged.length > 0) place.keep({ ...place.state, judging: { ...place.state.judging, ...costOfEach(this.judged) } })
    if (report && reportPath !== null) await writeWhole([{ path: reportPath, bytes: writeReport(report) }], 'replace', show)
    const isGood = isForRelease ? report?.result === 'passed' : counts.passed === this.own.size
    const { name, version } = pkg.manifest
    const all = [...this.own.values()]
    const beside = alone && besideOneAgent(this.own, this.byOne)
    const changed = changedIn(all.flat(), this.before.runs)
    return {
      exit: isGood ? EXIT.ok : EXIT.problem,
      json: {
        name, version, runs, passed: counts.passed, failed: counts.failed, could_not_run: counts.couldNotRun, seconds: Math.round(ms / 100) / 10, cost_usd: costUsd,
        changed,
        ...(this.judged.length > 0 && { judging: { judgements: this.judged.length, expected_usd: this.expected === null ? null : amount(this.expected), cost_usd: sumOfJudging(this.judged) } }),
        results: all.flat().map(({ runId, costUsd: cost, ...run }) => ({ ...run, run: runId, cost_usd: cost })),
        ...(beside && { against: { with: 'one-agent', notes: alone, ...beside } }),
        ...(report && { release: { result: report.result, rules: report.parts.map(({ reserve_for, decision }) => ({ reserve_for, ...decision })), ...(report.levels && { levels: report.levels.map(({ role }) => ({ role, ...comparedLevels(report, role)! })) }) } }),
        ...(reportPath !== null && { report: show(reportPath) }),
      },
      lines: [
        ...all.filter((one) => one.some(({ result }) => result !== 'passed')).flatMap(sayTest),
        ...(report ? sayRules(report) : []),
        ...sayJudges(all.flat()),
        ...sayGroups(all.flat()),
        ...sayChanged(changed, this.before.version),
        sayCounts(counts, runs),
        ...(beside ? sayBeside(beside) : []),
      ],
      notes: [...(alone ?? []), ...this.notes, ...(this.judged.some(({ asked }) => asked > 0) ? [`Judging cost ${sumOfJudging(this.judged)} US dollars${this.expected === null ? '' : `, and ${amount(this.expected)} were expected`}.`] : []), `${(ms / 1000).toFixed(1)} seconds, ${costUsd} US dollars.`, ...(reportPath === null ? [] : [`The report is ${show(reportPath)}. A release takes it with it: nexgile-agents sign --report ${show(reportPath)}`])],
    }
  }
}

/** An amount without the last digits of a sum of fractions. */
const amount = (value: number): string => String(Number(value.toFixed(6)))
const sumOfJudging = (judged: readonly JudgeResult[]): string => amount(judged.reduce((sum, { costUsd }) => sum + Number(costUsd), 0))

const NOWHERE = { ownerUrl: 'postgres://not-yet', programUrl: 'postgres://not-yet' }
