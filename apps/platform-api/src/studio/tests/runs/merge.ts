/**
 * What a saved test set changes in the set that is here (EVA-6, docs/agents/test-sets.md). Pure. A file can bring new cases, and for a case that is
 * here another input, another mark, what is right, a note and a lock. It never changes what came out of a case, and it never wins in silence over
 * somebody who decided after the file was saved.
 */
import { type CaseOfFile, cellsOf, type EndOfRun, EndOfRunSchema, endOfRun, isAsItCame, problemOfEnd, type SavedCase, testedOf, testOfPastCase, testOfSaved } from '@nexgile/agent-spec/make-tests'
import { type AgentPackage, checkData, type PackageTest, TestSchema } from '@nexgile/agent-spec/schema'
import type { StudioSavedLooked, StudioSetTests } from '@nexgile/platform-client'
import { STUDIO_TEST_SETS_LIMITS as L } from '@nexgile/platform-client/schemas/studio-test-sets'
import { STUDIO_TESTS_LIMITS } from '@nexgile/platform-client/schemas/studio-tests'

type Fields = Record<string, unknown>
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '')

/** Why no test can expect this of a rule, an agent or a workflow, or null. */
export function problemOfDecision(pkg: AgentPackage, tests: StudioSetTests, decision: Fields): string | null {
  const past = tests as { kind: 'rule' | 'agent' | 'workflow'; id: string }
  const tested = testedOf(pkg, past)
  if (!tested) return `The package has no ${tests.kind} "${tests.id}" now.`
  const unknown = Object.keys(decision).find((name) => !Object.hasOwn(tested.decision.properties, name))
  if (unknown !== undefined) return `"${unknown}" is nothing that is decided here.`
  // as for a decision in a file: a test that expects "maybe" of a yes or no would fail for ever
  for (const [name, value] of Object.entries(decision)) {
    const [bad] = checkData(tested.decision.properties[name]!, value)
    if (bad) return `"${[name, ...bad.path].join('.')}": ${bad.message}`
  }
  if (!testOfPastCase(pkg, past, { id: '0'.repeat(16), input: {}, start: null, day: null }, decision as never)) return 'Nothing in this decision can be compared.'
  return null
}

/** Why no test of this run can expect this end, or null. */
export function problemOfRight(pkg: AgentPackage, test: PackageTest, right: Fields): string | null {
  const read = EndOfRunSchema.safeParse(right)
  if (!read.success) return `What would be right cannot be read${read.error.issues[0]!.path.length > 0 ? ` (${read.error.issues[0]!.path.join('.')})` : ''}: ${read.error.issues[0]!.message}`
  return isAsItCame(endOfRun(test), read.data) ? null : problemOfEnd(pkg, test, read.data)
}

/** A case that is here, as a file has it. */
export interface CaseHere {
  one: SavedCase
  revision: number
  /** It is a file of the package. */
  path: string | null
}
export interface AddedCase {
  one: SavedCase
  /** What it says is right counts as decided by whoever takes the file in. */
  isMark: boolean
}
export interface ChangedCase extends AddedCase {
  revision: number
}
export interface Merged {
  added: AddedCase[]
  changed: ChangedCase[]
  same: number
  missing: number
  marksLeft: number
  first: StudioSavedLooked['first']
  problems: StudioSavedLooked['problems']
  /** The new cells, for whoever looks at them for personal data. */
  fresh: Array<{ place: number; one: SavedCase; columns: readonly string[] | null }>
}
export interface MergeOptions {
  pkg: AgentPackage
  tests: StudioSetTests
  here: ReadonlyMap<string, CaseHere>
  /** The caller may decide what is right, and read and lock what is locked. */
  mayDecide: boolean
}

const NOT_ITS_RUN = 'What came out of this case is something else in the file. A file cannot change that.'

export function mergeSaved(cases: readonly CaseOfFile[], { pkg, tests, here, mayDecide }: MergeOptions): Merged {
  const merged: Merged = { added: [], changed: [], same: 0, missing: 0, marksLeft: 0, first: [], problems: [], fresh: [] }
  const no = (place: number, message: string, column: string | null = null) => void merged.problems.push({ place, column, message })
  const found = new Set<string>()
  for (const { place, one } of cases) {
    const there = here.get(one.id)
    if (there) found.add(one.id)
    if (one.tests.kind !== tests.kind || (tests.kind !== 'runs' && one.tests.id !== tests.id)) {
      no(place, `This case is about ${sayTests(one.tests)}, and the set about ${sayTests(tests)}.`)
      continue
    }
    if (!there) {
      if (one.locked && !mayDecide) {
        no(place, 'This case is locked. Only whoever may decide in this project brings it in.')
        continue
      }
      const problem = problemOfNew(pkg, one)
      if (problem !== null) {
        no(place, problem)
        continue
      }
      const isMark = one.who !== null || one.state === 'left_out' || (one.state === 'ready' && one.run !== null)
      if (isMark && !mayDecide) merged.marksLeft++
      merged.added.push(isMark && !mayDecide ? { one: { ...one, state: 'open', because: whyOpen(one), right: null, who: null }, isMark: false } : { one, isMark })
      merged.fresh.push({ place, one, columns: null })
      merged.first.push({ place, id: one.id, isNew: true, cells: [] })
      continue
    }
    if (there.one.locked && !mayDecide) {
      no(place, 'This case is locked. Only whoever may decide in this project changes it.')
      continue
    }
    const was = there.one
    if (!Bun.deepEquals(partsThatStay(was), partsThatStay(one))) {
      no(place, NOT_ITS_RUN)
      continue
    }
    const isSameEnd = was.state === one.state && was.because === one.because && Bun.deepEquals(was.right, one.right)
    if (isSameEnd && was.locked === one.locked && was.note === one.note && Bun.deepEquals(was.input, one.input)) {
      merged.same++
      continue
    }
    const problem = problemOfChange(pkg, there, one, mayDecide)
    if (problem !== null) {
      no(place, problem)
      continue
    }
    const [before, after] = [cellsOf(was), cellsOf(one)]
    const cells = [...new Set([...before.keys(), ...after.keys()])].filter((column) => !/^decided_/.test(column) && (before.get(column) ?? '') !== (after.get(column) ?? ''))
    merged.changed.push({ one, revision: there.revision, isMark: !isSameEnd })
    merged.fresh.push({ place, one, columns: cells })
    merged.first.push({ place, id: one.id, isNew: false, cells: cells.map((column) => ({ column, was: clip(before.get(column) ?? ''), now: clip(after.get(column) ?? '') })) })
  }
  merged.missing = here.size - found.size
  return merged
}

const clip = (text: string): string => (text.length <= L.cell ? text : `${text.slice(0, L.cell - 1).toWellFormed()}…`)
const sayTests = ({ kind, id }: { kind: string; id: string }): string => (kind === 'runs' ? 'whole runs' : `the ${kind} "${id}"`)
/** What a case is, whatever people say about it. The package of a run is not part of it: a project can get another name. */
const partsThatStay = ({ start, day, said, run, tests }: SavedCase) => ({ start, day, said, run, of: tests.kind })
/** A decision that does not count makes a case that waits for one. */
const whyOpen = ({ run, said }: SavedCase): SavedCase['because'] => (run ? 'to_look_at' : said.length > 1 ? 'two_decisions' : 'rule_differs')

function problemOfChange(pkg: AgentPackage, { one: was, path }: CaseHere, one: SavedCase, mayDecide: boolean): string | null {
  if (path !== null) return `This case is a file of the package now (${path}). Change the file.`
  if (!mayDecide) return 'Only whoever may decide in this project changes a case that is here.'
  // the file says when it was decided as it was saved, and no column of a table changes that
  if (was.decided_at !== one.decided_at) return 'Somebody has decided about this case after the file was saved. Save the set again, or change the case on the page.'
  return problemOfWhole(pkg, one, Bun.deepEquals(was.right, one.right))
}

function problemOfNew(pkg: AgentPackage, one: SavedCase): string | null {
  if (one.run) {
    const { success, data: test } = TestSchema.safeParse(testOfSaved(one))
    if (!success || test.workflow === undefined) return 'The run of this case is no test that a package can have.'
    const [said, ...more] = one.said
    if (more.length > 0 || !Bun.deepEquals(said!.decision, endOfRun(test) as Fields)) return 'What the file says about the end of this run is not what its test says.'
  }
  return problemOfWhole(pkg, one, false)
}

function problemOfWhole(pkg: AgentPackage, one: SavedCase, isRightSame: boolean): string | null {
  const isRun = one.run !== null
  if (isRun ? bytesOf(one.run) + bytesOf(one.input) > STUDIO_TESTS_LIMITS.runBytes : bytesOf([one.input, one.start]) > STUDIO_TESTS_LIMITS.caseBytes) return `This case is larger than ${isRun ? `${STUDIO_TESTS_LIMITS.runBytes / 1024 / 1024} MB` : `${STUDIO_TESTS_LIMITS.caseBytes / 1024} KB`}.`
  if (bytesOf(one.said) > 200_000 || bytesOf(one.right) > 200_000) return 'What was decided in this case is too long.'
  if (isRun && !TestSchema.safeParse(testOfSaved(one)).success) return 'With this input the run is no test that a package can have.'
  if (one.right === null || isRightSame) return null
  return isRun ? problemOfRight(pkg, testOfSaved(one), one.right as EndOfRun as Fields) : problemOfDecision(pkg, one.tests, one.right)
}
