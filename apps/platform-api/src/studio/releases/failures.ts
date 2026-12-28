/**
 * What a test report says about the tests that did not pass, for the assistant that looks for the cause (#1767, docs/agents/assistant.md).
 * Pure: it runs in a process of its own (`run.ts`).
 *
 * Of a locked case only the number of those that did not pass is here. The report has no words about one, and the rules of the release name
 * it by a number; such a sentence stays out too.
 */
import { namedBy } from '@nexgile/agent-spec/changes'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { filePath, type PartName } from '@nexgile/agent-spec/schema'
import { mainPart, readReport, type ReportRun } from '@nexgile/agent-spec/test-report'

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
}

export interface Failures {
  testedAt: string
  /** All cases of the report. */
  cases: number
  /** Those that did not pass in every run, first the ones that have to. */
  notPassed: FailedCase[]
  /** Locked cases that did not pass in every run. */
  locked: number
  /** What the rules of the release say that does not hold, in sentences. */
  broken: string[]
  /** The files of the project that these cases go through, so that they can be read at once: the workflow, and what its steps use. */
  about: string[]
}

const PARTS: ReadonlySet<PartName> = new Set(['workflows', 'agents', 'skills', 'rules', 'actions', 'judges'])

/** What a test starts comes first, then what that names, and so on. */
function filesBehind(model: PackageModel, tests: readonly string[]): string[] {
  const seen = new Set<string>()
  let next = tests.flatMap((id) => namedBy(model, { part: 'tests', id }))
  while (next.length > 0) {
    next = next.filter(({ part, id }) => PARTS.has(part) && !seen.has(filePath(part, id))).flatMap((one) => {
      seen.add(filePath(one.part, one.id))
      return namedBy(model, one)
    })
  }
  return [...seen]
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

/** `model` is the package as it is now. Null: nobody can read this report. */
export function failuresOf(bytes: Uint8Array, model: PackageModel): Failures | null {
  const read = readReport(bytes)
  if (!read.ok) return null
  const { cases, first_run_at: testedAt, decision } = mainPart(read.report)
  const bad = cases.filter(({ runs }) => runs.length === 0 || runs.some(({ result }) => result !== 'passed'))
  const open = bad.filter(({ locked }) => !locked)
  return {
    testedAt,
    cases: cases.length,
    notPassed: [...open.filter(({ must }) => must), ...open.filter(({ must }) => !must)].map(({ id, title, must, runs }) => ({
      id, title: title ?? id, must, runs: runs.length, passed: runs.filter(({ result }) => result === 'passed').length, failed: failedRuns(runs),
    })),
    locked: bad.length - open.length,
    about: filesBehind(model, open.map(({ id }) => id)),
    broken: decision.rules.filter(({ outcome, message }) => outcome === 'broken' && !/#\d/.test(message)).map(({ message }) => message),
  }
}
