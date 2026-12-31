/** What people think of a run, and what judges and people have written about it (QUA-2), for whoever may read it. */
import type { Clock } from '../contracts/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { forgetNotRight, getRun, holdEntryStates, isRunDeleted, type JudgedPieceRow, type JudgedRunRow, listJudgedRuns, listMarks, listSaidBeside, type MarkRow, putMark, type ScoreRow, type Store, type WrongAnswer } from '../store/index.ts'
import { askedIn, type Releases, tellNotRight } from './not-right.ts'
import { closeWords, openWords, type Writer, writerOf } from './reasons.ts'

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
 * the first one. `wrong`: what was wrong about an answer out of tables; whoever answers for the meaning of its numbers and tables hears of it.
 * False: there is no such run, or it goes on. Who may see the run is asked before.
 */
export async function markRun({ store, keys, clock, releases }: WordsOptions & { releases: Releases }, areaId: string, { runId, personId, mark }: { runId: string; personId: string; mark: { isGood: boolean; wrong?: WrongAnswer | undefined; why?: string | undefined } | null }): Promise<boolean> {
  const wrong = (mark?.isGood === false && mark.wrong) || null
  const entries = wrong === null ? [] : await askedIn(store, releases, areaId, runId)
  return store.inArea(areaId, async (tx) => {
    const run = await getRun(tx, runId)
    if (!run || run.isTest) return false
    // what is written about a run whose data is deleted, nobody would delete any more
    const why = mark?.why?.trim() && !(await isRunDeleted(tx, runId)) ? await closeWords(store.objects, { areaId, runId }, { person: personId }, await readCaseKey(keys, tx, { areaId, caseId: run.caseId }), mark.why.trim()) : null
    const at = clock.now()
    // two people who say it at the same moment write one email between them
    if (entries.length > 0) await holdEntryStates(tx)
    if (!(await putMark(tx, { runId, personId, mark: mark && { isGood: mark.isGood, wrong, why }, at }))) return false
    if (wrong === null) await forgetNotRight(tx, runId, personId)
    else await tellNotRight(tx, { runId, personId, wrong, entries, at })
    return true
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

/** Why each judge has said so, for each of these rows. */
export const reasonsOf = (options: Pick<WordsOptions, 'store' | 'keys'>, areaId: string, rows: ReadonlyArray<JudgedRunRow | JudgedPieceRow>): Promise<ReadScore[][]> =>
  openReasons(options, areaId, rows, (row, judge) => writerOf('id' in row ? row.id : null, row.agent, judge))

/** The same for whatever else judges have looked at. `writer`: whose words they are. */
export async function openReasons<Row extends { runId: string; caseId: string; scores: ReadonlyArray<{ judge: string; reason: Uint8Array | null }> }>(
  { store, keys }: Pick<WordsOptions, 'store' | 'keys'>, areaId: string, rows: readonly Row[], writer: (row: Row, judge: string) => Writer,
): Promise<Array<Array<Read<Row['scores'][number], 'reason'>>>> {
  const cases = new Set(rows.filter(({ scores }) => scores.some(({ reason }) => reason !== null)).map(({ caseId }) => caseId))
  const keyOf = new Map<string, Uint8Array | null>()
  if (cases.size > 0) await store.inArea(areaId, async (tx) => {
    for (const caseId of cases) keyOf.set(caseId, await readCaseKey(keys, tx, { areaId, caseId }))
  }, 'quality.reasons')
  return Promise.all(rows.map((row) => Promise.all(row.scores.map(async ({ reason, ...one }) => ({
    ...one, reason: await openWords(store.objects, { areaId, runId: row.runId }, writer(row, one.judge), keyOf.get(row.caseId) ?? null, reason),
  }) as Read<Row['scores'][number], 'reason'>))))
}

/** What the judges say who did not find the work of a run good, in the daily sample and beside it. `agent`: only of its work. */
export async function whyNotGood(options: Pick<WordsOptions, 'store' | 'keys'>, areaId: string, { runId, caseId, agent }: { runId: string; caseId: string; agent: string | null }): Promise<Array<{ title: string; reason: string }>> {
  const { rows, beside, key } = await options.store.inArea(areaId, async (tx) => ({ rows: await listJudgedRuns(tx, { runId }), beside: await listSaidBeside(tx, runId), key: await readCaseKey(options.keys, tx, { areaId, caseId }) }), 'quality.not_good')
  const isIts = (row: { agent: string }) => agent === null || row.agent === agent
  const said = await reasonsOf(options, areaId, rows.filter((row) => row.isLow && isIts(row)))
  // of the whole conversation, which counts for the run that ended it, of one call, and in rounds that somebody asked for
  const others = await Promise.all(beside.filter(isIts).map(async ({ reason, ...row }) => {
    const writer = row.round === null ? writerOf(row.piece, row.agent, row.judge) : { round: row.round, agent: row.agent, judge: row.judge }
    return { ...row, reason: await openWords(options.store.objects, { areaId, runId }, writer, key, reason) }
  }))
  const low = [...said.flat(), ...others].flatMap(({ title, result, goodFrom, reason }) => (result !== null && result < goodFrom && reason ? [{ title, reason }] : []))
  // the same judge can have said the same in two of them
  return [...new Map(low.map((one) => [`${one.title}\n${one.reason}`, one])).values()]
}
