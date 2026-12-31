/**
 * What the tests of a project need a package for (EVL-4): reading a file of settled cases, running the cases of a rule, finding what no test
 * touches, and making the tests of the rules. Pure, and in a process of its own (`run.ts`): a package can have 20 MB and a file 10,000 rows.
 *
 * A draft can have files that nobody can read. They count as not there.
 */
import { checkPackage } from '@nexgile/agent-spec/check'
import { idFrom } from '@nexgile/agent-spec/edit'
import { applyEdits, type ChangedFile, type ProposedEdit } from '@nexgile/agent-spec/improve'
import { bytesOfDraft, bytesOfWords, type OpenPackage, type PackageModel, readPackage, valueOfFile, wordsOf as wordsOfFile, writePackage } from '@nexgile/agent-spec/files'
import { costOfEach, type JudgeProposal, newSince, plannedJudges, proposeJudges, seesPeople } from '@nexgile/agent-spec/judges'
import {
  checkReading, dayOfTest, fieldPlaces, guessWriting, isChangedByHand, oldTests, PastReadingSchema, proposeReading, readPastCases, readPastFile, remakeTests, ruleRunner, testedOf, testOfPastCase, untouched, withRemade,
  type CharacterSet, type PastCase, type PastFile, type PastReading, type PersonalFinder, type RuleRun, type Separator, type Unusable,
} from '@nexgile/agent-spec/make-tests'
import { teamsOf } from '@nexgile/agent-spec/one-agent'
import { checkData, filePath, partOfPath, TestSchema, type AgentPackage, type PackageJudge, type PackageTest } from '@nexgile/agent-spec/schema'
import { readReport, START_RULES, type TestReportFile } from '@nexgile/agent-spec/test-report'
import type { StudioCaseTest, StudioPastLooked, StudioPastSample, StudioSetTests, StudioSetWithRelease, StudioTested, StudioTestResults, StudioTests, StudioTestsMade } from '@nexgile/platform-client'
import { STUDIO_CASE_TEST_LIMITS } from '@nexgile/platform-client/schemas/studio-case-tests'
import { STUDIO_TESTS_LIMITS as L } from '@nexgile/platform-client/schemas/studio-tests'
import { findInText } from '@nexgile/shared/personal-data'
import { findingJson } from '../reading/finding.ts'
import { isJudgeTask, type JudgeResultOf, type JudgeTask, runJudgeTask } from '../judges/tasks.ts'
import { isModelTask, type ModelResultOf, type ModelTask, runModelTask } from '../pick-model/tasks.ts'
import { casesWithRelease, type RunsWithRelease, type SetOfRelease } from './release-cases.ts'
import { problemOfDecision } from './runs/merge.ts'
import { isRunsTask, runRunsTask, type RunsResult, type RunsTask, testsOfRuns } from './runs/tasks.ts'

export type Texts = Array<[path: string, content: string]>
type Fields = Record<string, unknown>

/** A case that is ready, as far as a test needs it. */
export interface ReadyCase {
  id: string
  input: Fields
  start: Fields | null
  day: string | null
  right: Fields
  /** Of a real run (EVA-6): its test. */
  test?: Fields
}

export type TestsTask =
  | RunsTask
  | ModelTask
  | JudgeTask
  /** What the page shows of a project's tests. */
  | { task: 'overview'; files: Texts; sets: Array<{ id: string; tests: StudioSetTests; open: ReadyCase[]; locked: ReadyCase[] }>; withLocked: boolean }
  /** What is in a file of settled cases, and with a reading: which cases it gives. `all`: every one of them, to keep them. */
  | { task: 'past'; files: Texts; tests: StudioTested; content: Uint8Array; characters?: CharacterSet; separator?: Separator; reading: Fields | null; last: Fields | null; secret: string; all: boolean }
  /** What the rule of a set decides about these inputs now. `right`: what the test expects. */
  | { task: 'now'; files: Texts; tests: StudioTested; cases: Array<Omit<ReadyCase, 'right'> & { right: Fields | null }> }
  /** Whether a set can expect this decision. */
  | { task: 'decision'; files: Texts; tests: StudioTested; decision: Fields }
  /** The tests of the rules and limits, made again. */
  | { task: 'make'; files: Texts }
  /** The judges of a project, and what they are going to judge when its tests run for a release (QUA-1). `report`: the last one of the project. */
  | { task: 'judging'; files: Texts; locked: Fields[]; report: Uint8Array | null; hasActive: boolean; /** What the agents had in the last release (EVA-2). */ before?: Texts | null }
  /** Whether this is a test that a package can have: one that a Runtime made out of a real case (QUA-3). */
  | { task: 'read_case'; test: string }
  /** The same test as a file of this package, and what the check says about it there. */
  | { task: 'place_case'; files: Texts; test: string }
  /** What a proposed change does with these files (QUA-5): those that it names are enough. */
  | { task: 'change'; files: Texts; edits: ProposedEdit[] }
  /** Cases as tests of the package. */
  | { task: 'tests'; files: Texts; sets: Array<{ id: string; tests: StudioSetTests; cases: ReadyCase[] }> }
  /** Those of them that run with the tests of a release (#2412). */
  | { task: 'release'; files: Texts; sets: SetOfRelease[] }
  /** What of one set runs with a release, and what would if all of it did. `report`: the newest one, which says with how many models the tests run. */
  | { task: 'with_release'; files: Texts; sets: SetOfRelease[]; set: string; report: Uint8Array | null; hasActive: boolean }

export interface Overview {
  package: StudioTests['package']
  tested: StudioTests['tested']
  untouched: NonNullable<StudioTests['untouched']>
  results: Record<string, { open: StudioTestResults; locked: StudioTestResults } | null>
}

export type Past =
  | { ok: false; message: string }
  | { ok: true; looked: Omit<StudioPastLooked, 'read'> & { read: StudioPastLooked['read'] }; cases: KeptCase[]; unusable: Array<Pick<Unusable, 'place' | 'code' | 'column'>> }

/** A case with every different decision about it. */
export interface KeptCase {
  id: string
  places: number[]
  input: Fields
  start: Fields | null
  day: string | null
  said: Array<{ decision: Fields; day: string | null; times: number }>
  because: 'two_decisions' | 'rule_differs' | null
}

export interface Now {
  decision: Fields | null
  row: string | null
  rows?: string[]
  /** What the variant is called that decided, null for the basis. */
  variant?: string | null
  result: RuleRun['result'] | null
  message: string | null
}

export interface MadeFiles {
  files: Texts
  deleted: string[]
  made: Omit<StudioTestsMade, 'version' | 'saved'>
}

export interface PlacedCase {
  file: StudioCaseTest['file']
  problems: NonNullable<StudioCaseTest['problems']>
}

export interface Judging {
  judges: Array<{ name: string; /** Null: nobody can read the file. */ file: PackageJudge | null; /** Tests that name it. */ tests: number }>
  tests: number
  /** How often each test runs, with every model and also in the active version. */
  runs: number
  /** Of each judge that asks a model: the answers of one run of all tests, and what one of them cost in the last report. */
  planned: Array<{ judge: string; answers: number; each: number | null }>
  /** What one answer cost in the last report, also with a judge that has nothing to judge now. */
  last: Record<string, number>
  /** Which judges fit its agents, and those that do so only since `before` (EVA-2). */
  proposal: JudgeProposal[]
  isNew: string[]
  /** The judges that said how bad a finding is in `before`, by the names of their files. */
  said: string[]
  /** The agents by their ids. */
  titles: Record<string, string>
  seesPeople: string | null
}

/** What runs with a release beside the files of the package, each as a test. `from`: which case each of them is. */
export interface ReleaseTests extends Pick<RunsWithRelease, 'noRoom'> {
  tests: PackageTest[]
  from: Array<{ setId: string; caseId: string; isOpen: boolean }>
}

export type TestsResult<T extends TestsTask> = T extends RunsTask
  ? RunsResult<T>
  : T extends ModelTask
  ? ModelResultOf<T>
  : T extends JudgeTask
  ? JudgeResultOf<T>
  : T extends { task: 'overview' }
  ? Overview
  : T extends { task: 'past' }
    ? Past
    : T extends { task: 'now' }
      ? Now[]
      : T extends { task: 'decision' }
        ? { problem: string | null }
        : T extends { task: 'make' }
          ? MadeFiles | { unreadable: string[] }
          : T extends { task: 'judging' }
            ? Judging
            : T extends { task: 'read_case' }
              ? { title: string } | null
              : T extends { task: 'place_case' }
                ? PlacedCase
                : T extends { task: 'change' }
                  ? ChangedFile[] | null
                  : T extends { task: 'release' }
                    ? ReleaseTests
                    : T extends { task: 'with_release' }
                      ? Omit<StudioSetWithRelease, 'last'>
                      : { tests: PackageTest[]; /** Which case each of them is of. */ from: Array<{ setId: string; caseId: string }> }

const find: PersonalFinder = (text) => findInText(text)
const encoder = new TextEncoder()

function open(files: Texts): { read: OpenPackage; pkg: AgentPackage; broken: string[]; isWhole: boolean } {
  const read = readPackage(new Map(files.map(([path, content]) => [path, bytesOfWords(content)])))
  return { read: read.package, pkg: read.package.model as PackageModel as AgentPackage, broken: [...read.package.broken], isWhole: read.ok }
}

export async function runTestsTask<T extends TestsTask>(task: T): Promise<TestsResult<T>>
export async function runTestsTask(task: TestsTask): Promise<unknown> {
  if (isRunsTask(task)) return runRunsTask(task, (files) => open(files).pkg)
  if (isModelTask(task)) return runModelTask(task, (files) => open(files).pkg)
  if (isJudgeTask(task)) return runJudgeTask(task, (files) => open(files).pkg)
  switch (task.task) {
    case 'overview':
      return overview(task)
    case 'past':
      return past(task)
    case 'now':
      return now(task)
    case 'decision':
      return { problem: problemOfDecision(open(task.files).pkg, task.tests, task.decision) }
    case 'make':
      return make(task.files)
    case 'judging':
      return judging(task)
    case 'read_case':
      return readCase(task.test)
    case 'place_case':
      return placeCase(task)
    case 'change': {
      const done = applyEdits(new Map(task.files.map(([path, content]) => [path, bytesOfWords(content)])), task.edits)
      return done.ok ? done.changed : null
    }
    case 'release': {
      const { pkg } = open(task.files)
      const { runs: all, noRoom } = casesWithRelease(task.sets, (tests, one) => testsOf(pkg, tests, [one])[0] ?? null)
      return { tests: withOwnNames(all.map(({ test }) => test)), from: all.map(({ setId, caseId, isOpen }) => ({ setId, caseId, isOpen })), noRoom }
    }
    case 'with_release':
      return withRelease(task)
    case 'tests': {
      const { pkg } = open(task.files)
      const made = task.sets.flatMap(({ id: setId, tests, cases }) => cases.flatMap((one) => testsOf(pkg, tests, [one]).map((test) => ({ test, setId, caseId: one.id }))))
      return { tests: withOwnNames(made.map(({ test }) => test)), from: made.map(({ setId, caseId }) => ({ setId, caseId })) }
    }
  }
}

const testOf = (pkg: AgentPackage, tests: StudioTested, { right, ...past }: ReadyCase): PackageTest | null =>
  testOfPastCase(pkg, tests, past as Pick<PastCase, 'id' | 'input' | 'start' | 'day'>, right as PastCase['decision'])

const testsOf = (pkg: AgentPackage, tests: StudioSetTests, cases: readonly ReadyCase[]): PackageTest[] =>
  tests.kind === 'runs' ? testsOfRuns(pkg, cases.map(({ id, test, right }) => ({ id, test: test!, right }))) : cases.flatMap((one) => testOf(pkg, tests as StudioTested, one) ?? [])

/** A saved set can be taken in twice, as two sets: then two tests have one name, and a report of tests knows each by its name. */
function withOwnNames(tests: readonly PackageTest[]): PackageTest[] {
  const taken = new Set<string>()
  return tests.map((test) => {
    const id = taken.has(test.id) ? idFrom(test.id, 'case', taken) : test.id
    taken.add(id)
    return id === test.id ? test : { ...test, id }
  })
}

/** How often the tests of a release run each case: with all models, in the active version too, and once more with one agent in the place of a team, as `test --release` does. */
const timesOf = (pkg: AgentPackage, report: TestReportFile | null, hasActive: boolean): number =>
  START_RULES.runs * ((report?.parts.length ?? 1) * (hasActive ? 2 : 1) + (teamsOf(pkg).length > 0 ? 1 : 0))
const reportIn = (bytes: Uint8Array | null): TestReportFile | null => {
  const read = bytes && readReport(bytes)
  return read?.ok ? read.report : null
}

function withRelease({ files, sets, set: id, report, hasActive }: Extract<TestsTask, { task: 'with_release' }>): Omit<StudioSetWithRelease, 'last'> {
  const { pkg } = open(files)
  const made = new Map<ReadyCase, PackageTest | null>()
  const asTest = (tests: StudioSetTests, one: ReadyCase): PackageTest | null => {
    if (!made.has(one)) made.set(one, testsOf(pkg, tests, [one])[0] ?? null)
    return made.get(one)!
  }
  const set = sets.find((one) => one.id === id)!
  const now = casesWithRelease(sets, asTest)
  const own = now.runs.filter(({ setId }) => setId === id)
  const all = set.tests.kind === 'runs' ? null : casesWithRelease(sets.map((one) => (one === set ? { ...one, all: true } : one)), asTest)
  return {
    ready: set.cases.length,
    locked: own.filter(({ isOpen }) => !isOpen).length, open: own.filter(({ isOpen }) => isOpen).length, noRoom: now.noRoom[id] ?? 0,
    notThere: set.cases.filter((one) => asTest(set.tests, one) === null).length,
    ifAll: all && { open: all.runs.filter(({ setId, isOpen }) => setId === id && isOpen).length, noRoom: all.noRoom[id] ?? 0 },
    times: timesOf(pkg, reportIn(report), hasActive),
    inAll: now.runs.length,
  }
}

// ── judges ───────────────────────────────────────────────────────────────────

function judging({ files, locked, report: bytes, hasActive, before = null }: Extract<TestsTask, { task: 'judging' }>): Judging {
  const { pkg } = open(files)
  const tests = [...Object.values(pkg.tests), ...(locked as unknown as PackageTest[])]
  const planned = plannedJudges(pkg, tests)
  const report = reportIn(bytes)
  const last = costOfEach((report?.parts ?? []).flatMap(({ cases }) => cases.flatMap(({ runs }) => runs.flatMap(({ judges = [] }) => judges.map(({ judge, asked, cost_usd: costUsd }) => ({ judge, asked, costUsd }))))))
  const [proposal, then] = [proposeJudges(pkg), before && open(before).pkg]
  return {
    judges: files.flatMap(([path]) => (path.startsWith('judges/') && path.endsWith('.yaml') ? [path.slice(7, -5)] : [])).map((name) => ({
      name, file: Object.hasOwn(pkg.judges, name) ? pkg.judges[name]! : null, tests: tests.filter(({ expect }) => expect.judges?.some(({ judge }) => judge === name)).length,
    })),
    tests: new Set(planned.flatMap(({ tests: ids }) => ids)).size,
    runs: timesOf(pkg, report, hasActive),
    planned: planned.map(({ judge: { id }, tests: ids }) => ({ judge: id, answers: ids.length, each: Object.hasOwn(last, id) ? last[id]! : null })),
    last, proposal, isNew: then ? [...newSince(proposal, then)] : [], said: Object.values(then?.judges ?? {}).flatMap(({ id, severity }) => (severity ? [id] : [])), seesPeople: seesPeople(pkg),
    titles: Object.fromEntries(Object.values(pkg.agents).map(({ id, title }) => [id, title])),
  }
}

// ── the page ─────────────────────────────────────────────────────────────────

async function overview({ files, sets, withLocked }: Extract<TestsTask, { task: 'overview' }>): Promise<Overview> {
  const { pkg, broken } = open(files)
  const all = Object.values(pkg.tests)
  const made = await Promise.all(all.map(async (test) => test.made_from !== undefined && !(await isChangedByHand(test))))
  const entries = new Set(all.flatMap(({ made_from: from }) => from?.entry ?? []))
  const titleOf = (entry: string): string => {
    const [kind, id] = [entry.slice(0, entry.indexOf(':')), entry.slice(entry.indexOf(':') + 1)]
    const from: Record<string, { title: string }> = kind === 'rule' ? pkg.rules : pkg.actions
    return Object.hasOwn(from, id) ? from[id]!.title : id
  }
  const run = ruleRunner(pkg)
  const results: Overview['results'] = {}
  const tests: PackageTest[] = [...all]
  for (const set of sets) {
    const [opened, locked] = [set.open, set.locked].map((cases) => testsOf(pkg, set.tests, cases)) as [PackageTest[], PackageTest[]]
    tests.push(...opened, ...(withLocked ? locked : []))
    const count = (some: PackageTest[], of: number): StudioTestResults => {
      const each = some.map((test) => run(test).result)
      const passed = each.filter((result) => result === 'passed').length
      const failed = each.filter((result) => result === 'failed').length
      return { passed, failed, couldNotRun: of - passed - failed }
    }
    results[set.id] = set.tests.kind === 'rule' ? { open: count(opened, set.open.length), locked: count(locked, set.locked.length) } : null
  }
  const approved = [...Object.values(pkg.rules).map((one) => ({ entry: `rule:${one.id}`, one })), ...Object.values(pkg.actions).map((one) => ({ entry: `action:${one.id}`, one }))]
  return {
    package: {
      byHand: made.filter((one) => !one).length,
      made: made.filter(Boolean).length,
      old: (await oldTests(pkg)).map(({ entry, tests: old, why }) => ({ entry, title: titleOf(entry), tests: old.length, why })),
      without: approved.filter(({ entry, one }) => one.state === 'approved' && !entries.has(entry)).map(({ entry, one }) => ({ entry, title: one.title })),
      unreadable: broken.length,
    },
    tested: [
      ...Object.values(pkg.rules).map(({ id, title }) => ({ kind: 'rule' as const, id, title })),
      ...Object.values(pkg.workflows).map(({ id, title }) => ({ kind: 'workflow' as const, id, title })),
      ...Object.values(pkg.agents).map(({ id, title }) => ({ kind: 'agent' as const, id, title })),
    ],
    untouched: untouched(pkg, tests),
    results,
  }
}

function now({ files, tests, cases }: Extract<TestsTask, { task: 'now' }>): Now[] {
  const { pkg } = open(files)
  const run = ruleRunner(pkg)
  return cases.map(({ right, ...one }) => {
    const expected = right && testOf(pkg, tests, { ...one, right })
    // an open case expects nothing yet, and a person wants to see what the rule says to it
    const day = dayOfTest(pkg, tests, one.day)
    const decided = run(expected ?? { rule: tests.id, input: one.input as PackageTest['input'], ...(day !== null && { at: `${day}T12:00:00Z` }), expect: { state: 'done' } })
    const variant = decided.variant === undefined ? undefined : (pkg.rules[tests.id]?.table?.variants?.of.find(({ id }) => id === decided.variant)?.title ?? decided.variant)
    return { decision: decided.output, row: decided.row, ...(decided.rows && { rows: decided.rows.slice(0, 20) }), ...(variant !== undefined && { variant }), result: expected ? decided.result : null, message: decided.message }
  })
}

// ── settled cases ────────────────────────────────────────────────────────────

const clip = (text: string, characters: number): string => ([...text].length <= characters ? text : `${[...text].slice(0, characters - 1).join('')}…`)
const shown = (cell: unknown): string => clip(cell === undefined || cell === null ? '' : typeof cell === 'string' ? cell : JSON.stringify(cell), 200).toWellFormed()

async function past({ files, tests, content, characters, separator, reading: sent, last, secret, all }: Extract<TestsTask, { task: 'past' }>): Promise<Past> {
  const found = readPastFile(content, { ...(characters && { characters }), ...(separator && { separator }) })
  if (!found.file) return { ok: false, message: found.message }
  const { file } = found
  const { pkg } = open(files)
  const tested = testedOf(pkg, tests)
  if (!tested) return { ok: false, message: `The package has no ${tests.kind} "${tests.id}" now.` }

  const reading = sent === null ? null : PastReadingSchema.safeParse({ ...sent, tests })
  const problems = reading === null ? [] : reading.success ? checkReading(pkg, file, reading.data) : reading.error.issues.map(({ path, message }) => ({ field: path.join('.'), message }))
  const { proposal, sure } = propose(pkg, file, tests, last)
  const looked = {
    file: { kind: file.kind, characters: file.characters, separator: file.separator, columns: file.columns, rows: file.rows.length + file.unusable.length, first: file.rows.slice(0, L.firstRows).map(({ cells }) => cells.map(shown)), words: wordsOf(file) },
    fields: { input: fieldPlaces(tested.input), decision: fieldPlaces(tested.decision) },
    proposal, sure,
    problems: problems.slice(0, 100),
    read: null,
  }
  if (!reading?.success || problems.length > 0) return { ok: true, looked, cases: [], unusable: [] }

  const { cases, questions, unusable, notes } = await readPastCases(pkg, file, reading.data as PastReading, { find, secret })
  const kept: KeptCase[] = []
  const large: Unusable[] = []
  for (const sides of [...cases.map((one) => [one]), ...questions.map((question) => question.sides.map((side) => side.past))]) {
    const [first] = sides as [PastCase]
    const places = sides.flatMap((side) => [side.place, ...side.also])
    if (encoder.encode(JSON.stringify([first.input, first.start])).length > L.caseBytes) {
      large.push(...places.map((place): Unusable => ({ place, code: 'does_not_fit', message: `This case is larger than ${L.caseBytes / 1024} KB.` })))
      continue
    }
    kept.push({
      id: first.id, places, input: first.input, start: first.start as Fields | null, day: first.day,
      said: sides.map(({ decision, day, also }) => ({ decision, day, times: also.length + 1 })),
      because: sides.length > 1 ? 'two_decisions' : first.now ? 'rule_differs' : null,
    })
  }
  const stays = new Set(kept.map(({ id }) => id))
  const everyone = [...cases, ...questions.flatMap(({ sides }) => sides.map((side) => side.past))].filter(({ id }) => stays.has(id)).sort((a, b) => a.place - b.place)
  const named = everyone.filter(({ perhapsNames, isBlind }) => perhapsNames.length > 0 || isBlind)
  const reasons = [...unusable, ...large].sort((a, b) => a.place - b.place)
  return {
    ok: true,
    looked: {
      ...looked,
      read: {
        seen: await digestOf(kept),
        cases: kept.length,
        questions: kept.filter(({ because }) => because === 'two_decisions').length,
        differ: kept.filter(({ because }) => because === 'rule_differs').length,
        unusable: reasons.length,
        firstUnusable: reasons.slice(0, L.unusable),
        notes,
        sample: [...named, ...everyone.filter((one) => !named.includes(one))].slice(0, L.sample).map(sampleOf),
        withNames: named.length,
        names: [...new Set(named.flatMap(({ perhapsNames }) => perhapsNames))].slice(0, L.names),
      },
    },
    cases: all ? kept : [],
    unusable: reasons.map(({ place, code, column }) => ({ place, code, ...(column !== undefined && { column }) })),
  }
}

/** The different words of each column, as they stand in the file. None for a column with many or long ones. */
function wordsOf({ columns, rows }: PastFile): string[][] {
  return columns.map((_, index) => {
    const words = new Set<string>()
    for (const { cells } of rows) {
      const cell = cells[index]
      const word = typeof cell === 'string' ? cell.trim() : cell === undefined || cell === null || typeof cell === 'object' ? '' : String(cell)
      if (word.length > L.word) return []
      if (word !== '') words.add(word.toWellFormed())
      if (words.size > L.words) return []
    }
    return [...words]
  })
}

const sampleOf = ({ place, input, start, decision, day, replaced, perhapsNames, isBlind, now: differs }: PastCase): StudioPastSample => ({ place, input, start: start as Fields | null, decision, day, replaced, perhapsNames, isBlind, now: differs })

async function digestOf(cases: readonly KeptCase[]): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(cases))))
  return Buffer.from(hash).toString('base64url')
}

/** The columns by their names, and what the last file of this set had, as far as this one has the same columns. */
function propose(pkg: AgentPackage, file: PastFile, tests: StudioTested, last: Fields | null): { proposal: Fields; sure: { decimal: boolean; days: boolean } } {
  const values = file.rows.slice(0, 1_000).flatMap(({ cells }) => cells)
  const { isSure: sure, ...writing } = guessWriting(values)
  if (last !== null) {
    const before = PastReadingSchema.safeParse({ ...last, tests })
    if (before.success && checkReading(pkg, file, before.data).length === 0) {
      const { tests: _, ...same } = before.data
      return { proposal: { ...same, writing: { decimal: sure.decimal ? writing.decimal : same.writing.decimal, days: sure.days ? writing.days : same.writing.days } }, sure: { decimal: true, days: true } }
    }
  }
  return { proposal: { ...proposeReading(pkg, file, tests), writing }, sure }
}

// ── the tests of the rules ───────────────────────────────────────────────────

async function make(files: Texts): Promise<MadeFiles | { unreadable: string[] }> {
  const { read, pkg, broken, isWhole } = open(files)
  if (!isWhole) return { unreadable: broken }
  const remade = await remakeTests(pkg)
  const written = writePackage(withRemade(pkg, remade), read as OpenPackage<AgentPackage>)
  if (!written.ok) return { unreadable: written.problems.map(({ file }) => file) }
  return {
    files: written.changed.map((path) => [path, wordsOfFile(written.files.get(path)!)]),
    deleted: [...written.removed],
    made: {
      added: remade.add.length, changed: remade.change.length, removed: remade.remove.length,
      notes: remade.made.map(({ entry, title, tests, notes }) => ({ entry, title, tests: tests.length, notes })),
    },
  }
}

// ── a test out of a real case ────────────────────────────────────────────────

function readCase(test: string): { title: string } | null {
  const { success, data } = TestSchema.safeParse(valueOfFile(filePath('tests', 'case'), bytesOfWords(test)))
  return success ? { title: data.title } : null
}

/** Under its own name, or under the next one that no file has. */
function placeCase({ files, test }: Extract<TestsTask, { task: 'place_case' }>): PlacedCase {
  const value = valueOfFile(filePath('tests', 'case'), bytesOfWords(test)) as PackageTest
  const taken = new Set(files.flatMap(([path]) => (path.startsWith('tests/') ? [partOfPath(path)?.id ?? ''] : [])))
  const id = taken.has(value.id) ? idFrom(value.id, 'case', taken) : value.id
  const path = filePath('tests', id)
  // the name stands in the file too
  const content = id === value.id ? test : wordsOfFile(bytesOfDraft(path, { ...value, id }, bytesOfWords(test)))
  const { findings } = checkPackage(new Map([...files, [path, content] as const].map(([name, text]) => [name, bytesOfWords(text)])), { most: Infinity })
  const own = findings.filter(({ file }) => file === path)
  return { file: { path, content }, problems: { all: own.length, first: own.slice(0, STUDIO_CASE_TEST_LIMITS.problems).map(findingJson) } }
}
