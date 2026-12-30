/** Beside a run: whether a test for Studio was made out of it, and whether this caller may make one (QUA-3). */
import { canBeTest } from '@nexgile/agent-runtime/case-tests'
import { CASE_TEST_STATES, listCaseTests, type RunSummary } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Id } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf } from './may-see.ts'
import type { wordsFor } from './others-data.ts'

export const OfCaseTest = {
  /** Null: there is none, or the caller may not read what stands in the run. */
  caseTest: z.object({ id: Id, state: z.enum(CASE_TEST_STATES) }).nullable(),
  mayMakeTest: z.boolean(),
}

/** Whoever makes a test, looks at it or agrees to it is an operator of the area, and a person. */
export const mayGiveOut = (caller: Caller, area: string): boolean => caller.kind === 'person' && rolesOf(caller, area).has('operator')

export async function caseTestsOf(runtime: Runtime, area: string, runs: readonly RunSummary[], caller: Caller) {
  const byId = new Map(runs.map((run) => [run.id, run]))
  const all = runs.length === 0 ? [] : await runtime.store.inArea(area, (tx) => listCaseTests(tx, { runIds: [...byId.keys()], limit: 200 }), 'case_tests.of_runs')
  // another copy of the Runtime may have switched it a moment ago
  await runtime.areaSettings.look()
  const maySend = mayGiveOut(caller, area) && runtime.caseTests.isOn(area)
  return (runId: string, words: Awaited<ReturnType<typeof wordsFor>>): { caseTest: { id: string; state: (typeof CASE_TEST_STATES)[number] } | null; mayMakeTest: boolean } => {
    const [run, its] = [byId.get(runId), all.filter((one) => one.runId === runId)]
    // the newest one comes first, and of several at most one is not in Studio yet
    const open = its.find(({ state }) => state !== 'sent')
    const shown = words === 'shown' ? (open ?? its[0]) : undefined
    return { caseTest: shown ? { id: shown.id, state: shown.state } : null, mayMakeTest: maySend && words === 'shown' && !open && run !== undefined && !run.isTest && canBeTest(run) === null }
  }
}
