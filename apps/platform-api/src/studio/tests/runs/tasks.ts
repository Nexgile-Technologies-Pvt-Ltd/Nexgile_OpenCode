/**
 * What sets out of real runs and saved sets need a package for (EVA-6). Pure, and in the process of the other tests (../tasks.ts): a set can have 500
 * runs with whole documents in them, and a file 10,000 cases.
 */
import { checkPackage } from '@nexgile/agent-spec/check'
import { idFrom } from '@nexgile/agent-spec/edit'
import { bytesOfWords, valueOfFile, writeFile } from '@nexgile/agent-spec/files'
import { asTable, choicesOfRun, type EndOfRun, endOfRun, fieldPlaces, inJsonLines, inputToShow, isAsItCame, readSaved, type SavedCase, testedOf, unpacked, withRight } from '@nexgile/agent-spec/make-tests'
import { canJudge } from '@nexgile/agent-spec/places'
import { type AgentPackage, filePath, type PackageTest, partOfPath, TestSchema } from '@nexgile/agent-spec/schema'
import type { StudioRunChoices, StudioSavedLooked, StudioSetTests } from '@nexgile/platform-client'
import { STUDIO_TEST_SETS_LIMITS as L } from '@nexgile/platform-client/schemas/studio-test-sets'
import { findInText } from '@nexgile/shared/personal-data'
import type { Texts } from '../tasks.ts'
import { type AddedCase, type CaseHere, type ChangedCase, type Merged, mergeSaved, problemOfRight } from './merge.ts'
import { SHOWN_BYTES } from './stored.ts'

type Fields = Record<string, unknown>
/** A run as its set has it: the test with everything that went in. */
export interface RunOfSet {
  id: string
  test: Fields
  /** Null: nobody has said what is right. */
  right: Fields | null
}

export type RunsTask =
  /** The tests that a Runtime sent, as files of `tests/`. */
  | { task: 'came'; tests: string[] }
  /** What these runs can end with in the newest version, and why it cannot run some of them. */
  | { task: 'runs'; files: Texts; cases: RunOfSet[] }
  /** Whether a run can be expected to end so. */
  | { task: 'run_right'; files: Texts; test: Fields; right: Fields }
  /** The decided runs as files of the package. */
  | { task: 'run_files'; files: Texts; cases: RunOfSet[] }
  | { task: 'save_set'; files: Texts; tests: StudioSetTests; cases: SavedCase[]; as: 'csv' | 'lines'; separator: ',' | ';' }
  /** `tests` null: a new set, which is about what the first case of the file is about. `content`: packed with gzip. */
  | { task: 'read_set'; files: Texts; content: Uint8Array; tests: StudioSetTests | null; here: CaseHere[]; mayDecide: boolean }

/** A test that came, as its set keeps it. */
export interface CameRun {
  test: Fields
  /** What a page shows of what went in. When it is all of it, `test` has none. */
  input: Fields
  end: Fields
  day: string | null
}
export interface RunFile {
  caseId: string
  path: string
  content: string
}
export type ReadSet =
  | { ok: false; message: string }
  | { ok: true; looked: Omit<StudioSavedLooked, 'seen' | 'takesMarks'>; added: AddedCase[]; changed: ChangedCase[] }

export type RunsResult<T extends RunsTask> = T extends { task: 'came' }
  ? CameRun[] | null
  : T extends { task: 'runs' }
    ? { choices: StudioRunChoices[]; problems: Record<string, string> }
    : T extends { task: 'run_right' }
      ? { problem: string | null }
      : T extends { task: 'run_files' }
        ? { files: RunFile[]; problems: Array<{ caseId: string; message: string }> }
        : T extends { task: 'save_set' }
          ? { ok: true; bytes: Uint8Array } | { ok: false; tooLarge: number }
          : ReadSet

export const isRunsTask = (task: { task: string }): task is RunsTask => ['came', 'runs', 'run_right', 'run_files', 'save_set', 'read_set'].includes(task.task)

export async function runRunsTask(task: RunsTask, open: (files: Texts) => AgentPackage): Promise<unknown> {
  switch (task.task) {
    case 'came':
      return came(task.tests)
    case 'runs':
      return runs(open(task.files), task.cases)
    case 'run_right':
      return { problem: problemOfRight(open(task.files), task.test as unknown as PackageTest, task.right) }
    case 'run_files':
      return runFiles(task.files, open(task.files), task.cases)
    case 'save_set':
      return saveSet(open(task.files), task)
    case 'read_set':
      return readSet(open(task.files), task)
  }
}

/** Null: one of them is no test that this program can read. */
function came(tests: readonly string[]): CameRun[] | null {
  const all: CameRun[] = []
  for (const text of tests) {
    const { success, data } = TestSchema.safeParse(valueOfFile(filePath('tests', 'case'), bytesOfWords(text)))
    if (!success || data.workflow === undefined) return null
    const { input, ...rest } = data as PackageTest & { input: Fields }
    const { input: shown, isCut } = inputToShow(input, SHOWN_BYTES)
    all.push({ test: isCut ? { ...rest, input } : rest, input: shown, end: endOfRun(data as PackageTest) as Fields, day: data.at?.slice(0, 10) ?? null })
  }
  return all
}

// ── the runs in the newest version ───────────────────────────────────────────

/** Why the newest version cannot end as this test expects, for a person, or null. */
function problemNow(pkg: AgentPackage, test: PackageTest): string | null {
  const tested = testedOf(pkg, { kind: 'workflow', id: test.workflow! })
  if (!tested) return `The newest version has no workflow "${test.workflow}" any more, so this case does not run.`
  const { result, actions = [] } = test.expect
  const results = (tested.decision.properties.result as { enum?: string[] } | undefined)?.enum
  if (result !== undefined && !results?.includes(result)) return `The workflow has no result "${result}" any more.`
  const gone = actions.find(({ action, times }) => times > 0 && !Object.hasOwn(pkg.actions, action))
  return gone ? `The package has no action "${gone.action}" any more.` : null
}

/** The test of a decided run, which expects what is right. */
export const testOfRun = ({ test, right }: RunOfSet): PackageTest => withRight(test as unknown as PackageTest, (right ?? endOfRun(test as unknown as PackageTest)) as EndOfRun)
/**
 * The same test for the newest version. The Runtime wrote into it where the judges of every test look. A judge that is not there any more, or judges
 * only tests that name it, is asked no longer, and one that finds this place no more looks at the end of the workflow, as in every other test.
 */
function inVersion(pkg: AgentPackage, test: PackageTest): PackageTest {
  const { judges, ...expect } = test.expect
  if (!judges) return test
  const known = judges.filter(({ judge, of }) => judge !== undefined && Object.hasOwn(pkg.judges, judge) && pkg.judges[judge]!.for === 'every_test' && canJudge(of, test, pkg))
  return known.length === judges.length ? test : { ...test, expect: { ...expect, ...(known.length > 0 && { judges: known }) } }
}
/** The decided runs that the newest version can run, each with a name of its own among the tests of a release. */
export const testsOfRuns = (pkg: AgentPackage, cases: readonly RunOfSet[]): PackageTest[] =>
  cases.flatMap((one) => (Object.hasOwn(pkg.workflows, String(one.test.workflow)) ? [{ ...inVersion(pkg, testOfRun(one)), id: `row-${one.id}` }] : []))

function runs(pkg: AgentPackage, cases: readonly RunOfSet[]): { choices: StudioRunChoices[]; problems: Record<string, string> } {
  const workflows = [...new Set(cases.map(({ test }) => String(test.workflow)))]
  return {
    choices: workflows.flatMap((workflow) => {
      const found = choicesOfRun(pkg, workflow)
      return found ? [{ workflow, ...found }] : []
    }),
    problems: Object.fromEntries(cases.flatMap((one) => {
      const problem = problemNow(pkg, testOfRun(one))
      return problem === null ? [] : [[one.id, problem]]
    })),
  }
}

const MADE_UP = '# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.\n'
/** Each under its own name, or under the next one that no file has. One with an error in the newest version is named, and the file is made all the same: its people repair it there. */
function runFiles(files: Texts, pkg: AgentPackage, cases: readonly RunOfSet[]): { files: RunFile[]; problems: Array<{ caseId: string; message: string }> } {
  const taken = new Set(files.flatMap(([path]) => (path.startsWith('tests/') ? [partOfPath(path)?.id ?? ''] : [])))
  const [made, problems]: [RunFile[], Array<{ caseId: string; message: string }>] = [[], []]
  for (const one of cases) {
    const test = inVersion(pkg, testOfRun(one))
    const problem = problemNow(pkg, test)
    if (problem !== null) problems.push({ caseId: one.id, message: problem })
    const id = taken.has(test.id) ? idFrom(test.id, 'case', taken) : test.id
    const written = writeFile('tests', id, { ...test, id })
    if (!written.ok) {
      problems.push({ caseId: one.id, message: written.problems[0]!.message })
      continue
    }
    taken.add(id)
    made.push({ caseId: one.id, path: filePath('tests', id), content: `${MADE_UP}${written.text}` })
  }
  if (made.length > 0) {
    const byPath = new Map(made.map(({ path, caseId }) => [path, caseId]))
    const known = new Set(problems.map(({ caseId }) => caseId))
    const { findings } = checkPackage(new Map([...files, ...made.map(({ path, content }) => [path, content] as [string, string])].map(([path, content]) => [path, bytesOfWords(content)])), { most: Infinity })
    for (const { file, severity, message } of findings) {
      const caseId = byPath.get(file)
      if (caseId === undefined || severity !== 'error' || known.has(caseId)) continue
      known.add(caseId)
      problems.push({ caseId, message })
    }
  }
  return { files: made, problems }
}

// ── a set as a file ──────────────────────────────────────────────────────────

async function saveSet(pkg: AgentPackage, { tests, cases, as, separator }: Extract<RunsTask, { task: 'save_set' }>): Promise<RunsResult<Extract<RunsTask, { task: 'save_set' }>>> {
  if (as === 'lines') return { ok: true, bytes: bytesOfWords(inJsonLines(cases)) }
  const tested = tests.kind === 'runs' ? null : testedOf(pkg, tests as { kind: 'rule'; id: string })
  const written = await asTable(cases, separator, tested ? fieldPlaces(tested.decision).map(({ id }) => id) : [])
  return written.ok ? { ok: true, bytes: bytesOfWords(written.text) } : written
}

async function readSet(pkg: AgentPackage, { content, tests, here, mayDecide }: Extract<RunsTask, { task: 'read_set' }>): Promise<ReadSet> {
  const bytes = await unpacked(content, L.fileBytes)
  if (!bytes) return { ok: false, message: `The file cannot be unpacked, or it is larger than ${L.fileBytes / 1024 / 1024} MB.` }
  const read = await readSaved(bytes, { pkg, largest: L.fileBytes })
  if (!read.ok) return { ok: false, message: read.message }
  const { kind, characters, separator, cases, problems, onlyShown, otherwise, doubles } = read.file
  const about = tests ?? cases[0]?.one.tests ?? null
  const merged: Merged | null = about && mergeSaved(cases, { pkg, tests: about, here: new Map(here.map((one) => [one.one.id, one])), mayDecide })
  const all = [...problems, ...(merged?.problems ?? [])].toSorted((a, b) => a.place - b.place)
  const personal = merged ? personalIn(merged) : []
  return {
    ok: true,
    looked: {
      file: { kind, characters, separator, cases: cases.length + problems.length + doubles }, tests: about,
      added: merged?.added.length ?? 0, changed: merged?.changed.length ?? 0, same: merged?.same ?? 0, missing: merged?.missing ?? here.length, doubles, otherwise, marksLeft: merged?.marksLeft ?? 0,
      first: (merged?.first ?? []).toSorted((a, b) => Number(a.isNew) - Number(b.isNew) || a.place - b.place).slice(0, L.shown),
      problems: all.slice(0, L.shown), allProblems: all.length, onlyShown: onlyShown.slice(0, L.shown), allOnlyShown: onlyShown.length, personal: personal.slice(0, L.shown), allPersonal: personal.length,
    },
    added: merged?.added ?? [], changed: merged?.changed ?? [],
  }
}

/** What looks like personal data in what is new. The made-up values of a run look like it on purpose, and are none. */
function personalIn({ fresh }: Merged): StudioSavedLooked['personal'] {
  return fresh.flatMap(({ place, one, columns }) => {
    const made = one.run?.made ?? []
    const isMadeUp = (hit: string) => made.some((value) => value.includes(hit) || (value.length > 3 && hit.includes(value)))
    const parts: Array<[string, unknown]> = [...Object.entries(one.input).map(([name, value]): [string, unknown] => [`input.${name}`, value]), ['right', one.right], ['note', one.note]]
    return parts.flatMap(([column, value]) => {
      if (columns && !columns.some((changed) => changed === column || changed.startsWith(`${column}.`))) return []
      const kinds = new Set(textsIn(value).flatMap((text) => findInText(text).filter(({ start, end }) => !isMadeUp(text.slice(start, end))).map(({ kind }) => kind)))
      return [...kinds].map((kind) => ({ place, column, kind }))
    })
  })
}
const textsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])

/** Whether somebody said that a run should have ended in another way. */
export const isCorrected = (end: Fields, right: Fields): boolean => !isAsItCame(end as EndOfRun, right as EndOfRun)
