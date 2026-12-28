/** What people think of a run, and what judges and people have written about it (QUA-2), for whoever may read it. */
import type { Clock } from '../contracts/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getRun, isRunDeleted, type JudgedRunRow, listMarks, type MarkRow, putMark, type ScoreRow, type Store } from '../store/index.ts'
import { closeWords, openWords } from './reasons.ts'

export interface WordsOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
}
type Read<T extends { reason?: unknown; why?: unknown }, Name extends string> = Omit<T, Name> & Record<Name, string | null>
export type ReadMark = Read<MarkRow & { runId: string }, 'why'>
export type ReadScore = Read<ScoreRow, 'reason'>

/** Longer than this nobody writes beside a thumb. */
export const LONGEST_WHY = 2_000

/**
 * A person says whether a run was good, with one line why, or takes it back (`mark` null). Another mark of the same person takes the place of
 * the first one. False: there is no such run, or it goes on. Who may see the run is asked before.
 */
export async function markRun({ store, keys, clock }: WordsOptions, areaId: string, { runId, personId, mark }: { runId: string; personId: string; mark: { isGood: boolean; why?: string | undefined } | null }): Promise<boolean> {
  return store.inArea(areaId, async (tx) => {
    const run = await getRun(tx, runId)
    if (!run || run.isTest) return false
    // what is written about a run whose data is deleted, nobody would delete any more
    const why = mark?.why?.trim() && !(await isRunDeleted(tx, runId)) ? await closeWords(store.objects, { areaId, runId }, { person: personId }, await readCaseKey(keys, tx, { areaId, caseId: run.caseId }), mark.why.trim()) : null
    return putMark(tx, { runId, personId, mark: mark && { isGood: mark.isGood, why }, at: clock.now() })
  }, 'quality.mark')
}

/** The marks of these runs with their words. `reads`: of which mark the caller may read the words. */
export async function marksWithWords({ store, keys }: Pick<WordsOptions, 'store' | 'keys'>, areaId: string, runs: ReadonlyArray<{ runId: string; caseId: string }>, reads: (mark: MarkRow & { runId: string }) => boolean): Promise<ReadMark[]> {
  if (runs.length === 0) return []
  const cases = new Map(runs.map(({ runId, caseId }) => [runId, caseId]))
  const { marks, keyOf } = await store.inArea(areaId, async (tx) => {
    const marks = await listMarks(tx, [...cases.keys()])
    const keyOf = new Map<string, Uint8Array | null>()
    for (const one of marks) if (one.why && reads(one) && !keyOf.has(one.runId)) keyOf.set(one.runId, await readCaseKey(keys, tx, { areaId, caseId: cases.get(one.runId)! }))
    return { marks, keyOf }
  }, 'quality.marks')
  return Promise.all(marks.map(async ({ why, ...one }) => ({ ...one, why: reads({ ...one, why }) ? await openWords(store.objects, { areaId, runId: one.runId }, { person: one.personId }, keyOf.get(one.runId) ?? null, why) : null })))
}

/** Why each judge has said so. */
export async function reasonsOf({ store, keys }: Pick<WordsOptions, 'store' | 'keys'>, areaId: string, { runId, caseId, agent, scores }: JudgedRunRow): Promise<ReadScore[]> {
  const key = scores.some(({ reason }) => reason !== null) ? await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId }), 'quality.reasons') : null
  return Promise.all(scores.map(async ({ reason, ...one }) => ({ ...one, reason: await openWords(store.objects, { areaId, runId }, { agent, judge: one.judge }, key, reason) })))
}
