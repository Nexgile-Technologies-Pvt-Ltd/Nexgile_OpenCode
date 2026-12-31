/**
 * What a test report says about the tests that did not pass, for the assistant that looks for the cause (#1767, docs/agents/assistant.md).
 * Pure: it runs in a process of its own (`run.ts`).
 *
 * Of a locked case only the number of those that did not pass is here. The report has no words about one, and the rules of the release name
 * it by a number; such a sentence stays out too. An open case of a test set (EVA-6, #2412) is no secret: it is here with its test, because no file has it.
 */
import { namedBy } from '@nexgile/agent-spec/changes'
import { type PackageModel, writeFile } from '@nexgile/agent-spec/files'
import { filePath, type PackageTest, type PartName } from '@nexgile/agent-spec/schema'
import { mainPart, type ReportRun, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { type RowOfRelease, sayOfRow } from './rows.ts'

/** What happened in one or more runs of a case, in which the same thing went wrong. */
export interface FailedRuns {
  times: number
  /** Null: the case ran to its end. Otherwise nobody knows what the package would have done. */
  couldNotRun: string | null
  failures: Array<{ check: string; isForbidden: boolean; step: string | null; message: string | null }>
}

export interface FailedCase {
  id: string
  title: string
  must: boolean
  runs: number
  passed: number
  failed: FailedRuns[]
  /** The test of a case of a test set, as a file would have it. */
  test?: string
}

export interface Failures {
  testedAt: string
  /** All cases of the report. */
  cases: number
  /** Those that did not pass in every run, first the ones that have to. */
  notPassed: FailedCase[]
  /** Locked cases that did not pass in every run. Without `knowsRows` also open ones of test sets. */
  locked: number
  /** The report ran the same cases of test sets as the project has now, so each open one has its name. */
  knowsRows: boolean
  /** What the rules of the release say that does not hold, in sentences. */
  broken: string[]
  /** The files of the project that these cases go through, so that they can be read at once: the workflow, and what its steps use. */
  about: string[]
}

const PARTS: ReadonlySet<PartName> = new Set(['workflows', 'agents', 'skills', 'rules', 'actions', 'judges'])

/** What a test starts comes first, then what that names, and so on. */
function filesBehind(model: PackageModel, tests: readonly string[], workflows: readonly string[]): string[] {
  const seen = new Set<string>()
  let next = [...tests.flatMap((id) => namedBy(model, { part: 'tests', id })), ...workflows.filter((id) => Object.hasOwn(model.workflows ?? {}, id)).map((id) => ({ part: 'workflows' as const, id }))]
  while (next.length > 0) {
    next = next.filter(({ part, id }) => PARTS.has(part) && !seen.has(filePath(part, id))).flatMap((one) => {
      seen.add(filePath(one.part, one.id))
      return namedBy(model, one)
    })
  }
  return [...seen]
}

const textOf = (test: PackageTest): string => {
  const written = writeFile('tests', test.id, test)
  return written.ok ? written.text : JSON.stringify(test)
}

const failedRuns = (runs: readonly ReportRun[]): FailedRuns[] => {
  const all: FailedRuns[] = []
  for (const { result, failures = [], problem } of runs) {
    if (result === 'passed') continue
    const one: FailedRuns = {
      times: 1,
      couldNotRun: result === 'could_not_run' ? (problem?.message ?? problem?.code ?? 'Nobody knows why.') : null,
      failures: failures.map(({ check, forbidden = false, step, message }) => ({ check, isForbidden: forbidden, step, message })),
    }
    const same = all.find((other) => Bun.deepEquals({ ...other, times: 1 }, one))
    if (same) same.times++
    else all.push(one)
  }
  return all
}

/** `model` is the package as it is now. `rows`: the open cases of test sets in this report by their numbers, and `outside` has their tests. */
export function failuresOf(report: TestReportFile, model: PackageModel, rows: ReadonlyMap<string, RowOfRelease> = new Map(), outside: readonly unknown[] = []): Failures {
  const { cases, first_run_at: testedAt, decision } = mainPart(report)
  const bad = cases.filter(({ runs }) => runs.length === 0 || runs.some(({ result }) => result !== 'passed'))
  const open = bad.filter(({ id, locked }) => !locked || rows.has(id))
  const tests = new Map((outside as PackageTest[]).map((test) => [test.id, test]))
  return {
    testedAt,
    cases: cases.length,
    notPassed: [...open.filter(({ must }) => must), ...open.filter(({ must }) => !must)].map(({ id, title, must, runs }) => {
      const row = rows.get(id)
      const one = { must, runs: runs.length, passed: runs.filter(({ result }) => result === 'passed').length }
      if (!row) return { id, title: title ?? id, ...one, failed: failedRuns(runs) }
      const says = runs.map((run) => ({ ...run, ...(run.failures && { failures: run.failures.map((failure) => ({ ...failure, message: sayOfRow({ failures: [failure] }) })) }) }))
      return { id: row.test, title: row.title, ...one, failed: failedRuns(says), test: textOf(tests.get(row.test)!) }
    }),
    locked: bad.length - open.length,
    knowsRows: rows.size > 0,
    about: filesBehind(model, open.flatMap(({ id }) => (rows.has(id) ? [] : [id])), open.flatMap(({ id }) => tests.get(rows.get(id)?.test ?? '')?.workflow ?? [])),
    broken: decision.rules.filter(({ outcome, message }) => outcome === 'broken' && !/#\d/.test(message)).map(({ message }) => message),
  }
}
