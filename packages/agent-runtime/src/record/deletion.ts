/**
 * What goes from the record, and what stays (RTM-8).
 *
 * After the time that the area sets, the records of whole runs are deleted. One event of the area says so, and it is on the
 * next signed list: it holds the number of the runs and a digest of their names and last events, so nobody can hide the
 * loss of another run behind it.
 *
 * Before that time, the personal data of one case can be deleted. Its events stay, and the chain holds.
 */

import { MESSAGES_WITHIN_MS } from '@nexgile/agent-spec/content-rules'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { forgetGoneFiles } from '../files/gone.ts'
import { forgottenKeys } from '../ledger/forgotten.ts'
import {
  type AreaActor,
  type AreaEventRow,
  type AreaTx,
  deleteOldAmountsInParts,
  deleteOldLeft,
  deleteOldPlaces,
  deleteOldHours,
  deleteOldLettersIn,
  deleteOldLettersWaiting,
  deleteOldMessagesToOne,
  deleteOldCaseKeys,
  deleteRunRecords,
  type DocumentOfCase,
  endCleanUp,
  followAreaEvents,
  forgetCase,
  forgetRuns,
  getLegalHold,
  getRecordTime,
  holdArea,
  listAreaEvents,
  listCleanUps,
  listDocumentsOfCase,
  listPlainKeys,
  listRunsDeletedBy,
  markRecordsDeleted,
  namesOfHeldFiles,
  type RecordListRun,
  replacePlainKeys,
  type Store,
  takeOldRuns,
  LETTERS_KEPT_MS,
} from '../store/index.ts'
import { addAreaEvent } from './area-record.ts'
import type { RuntimeKeys } from './case-keys.ts'
import { type RecordProblem } from './chain.ts'
import { jsonDigest } from './digest.ts'

/** An attempt stays for good, and what it counts for only as long as a package can add it up (`PACKAGE_LIMITS.addedUpDays`), and a month more. */
const AMOUNTS_KEPT_MS = (PACKAGE_LIMITS.addedUpDays + 31) * 86_400_000
/** The same for where it went (`PACKAGE_LIMITS.knownPlaceDays`). */
const PLACES_KEPT_MS = (PACKAGE_LIMITS.knownPlaceDays + 31) * 86_400_000
/** What an action has left at a record: who changes back after more than a year what a person has changed hears nothing of it any more. */
const LEFT_KEPT_MS = 397 * 86_400_000
/** That somebody got a message counts for a day, and a clock can go back. */
const MESSAGES_KEPT_MS = 2 * MESSAGES_WITHIN_MS
/** Longer than anybody looks for a time that somebody else takes. */
const HOURS_KEPT_MS = 24 * 60 * 60 * 1000

const RECORDS_DELETED = 'records.deleted'
/** The database reads this event too: `record_days` in 0032_record_guard.sql. */
const DAYS_SET = 'records.days_set'

/** What the event of the area holds of the runs whose records went. */
const digestOfRuns = (runs: readonly RecordListRun[]): string =>
  jsonDigest([...runs].sort((a, b) => (a.runId < b.runId ? -1 : 1)).map((run) => [run.runId, run.number, run.digest]))

export interface DeletionOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
}

/** The keys of the actions of these runs stay, and from now on nobody can find out what is in them. */
async function hideKeys(tx: AreaTx, keys: RuntimeKeys, runIds: readonly string[]): Promise<void> {
  const nameOf = forgottenKeys(keys)
  await replacePlainKeys(tx, (await listPlainKeys(tx, runIds)).map(({ id, key }) => ({ id, key: nameOf(key)[0]! })))
}

/** The engine keeps inputs and results of its own. `false`: the run is not over there. */
export interface ForgettingEngine {
  forget(runId: string): Promise<boolean>
}

/**
 * Writes into the record of the area for how many days records stay, when that is something else than what it says. Null: for ever. Only what
 * stands there counts for the deletion: a longer time from now on, a shorter one a week later. False: nothing changed.
 */
export async function setRecordDays({ store, clock }: Pick<DeletionOptions, 'store' | 'clock'>, areaId: string, days: number | null): Promise<boolean> {
  if (days !== null && !(Number.isInteger(days) && days >= 1)) throw new TypeError(`Records stay for whole days, at least one, not ${days}`)
  return store.inArea(
    areaId,
    async (tx) => {
      // several programs start at the same moment, and one of them says it
      await holdArea(tx)
      const [said] = await listAreaEvents(tx, { types: [DAYS_SET], limit: 1 })
      if ((said?.details.days ?? null) === days) return false
      await addAreaEvent(tx, clock, { type: DAYS_SET, v: 1, actor: { kind: 'system' }, details: { days } })
      return true
    },
    'record.days',
  )
}

/** Deletes the records whose time is over, at most `most` runs with each event. Returns how many runs. */
export async function deleteOldRecords({ store, clock, keys }: DeletionOptions, areaId: string, { most = 1000 }: { most?: number } = {}): Promise<number> {
  let count = 0
  for (;;) {
    const deleted = await store.inArea(
      areaId,
      async (tx) => {
        const time = await getRecordTime(tx, clock.now())
        if (time === null) return 0
        const { days, before } = time
        const runs = await takeOldRuns(tx, before, most)
        if (runs.length === 0) return 0
        const ids = runs.map((run) => run.runId)
        await deleteRunRecords(tx, ids)
        await hideKeys(tx, keys, ids)
        const event = await addAreaEvent(tx, clock, {
          type: RECORDS_DELETED,
          v: 1,
          actor: { kind: 'system' },
          details: { days, endedBefore: before.toISOString(), runs: runs.length, events: runs.reduce((sum, run) => sum + run.number, 0), digest: digestOfRuns(runs) },
        })
        await markRecordsDeleted(tx, ids, event.number)
        return runs.length
      },
      'record.delete',
    )
    count += deleted
    if (deleted < most) return count
  }
}

/** Whether the event of the area really names these runs. Null: it does. */
export async function checkDeletion(store: Store, areaId: string, number: number): Promise<RecordProblem | null> {
  const [event, runs] = await store.inArea(areaId, async (tx) => [(await followAreaEvents(tx, { after: number - 1, limit: 1 }))[0], await listRunsDeletedBy(tx, number)] as const, 'record.check')
  if (event?.number === number && namesRuns(event, runs)) return null
  const message = `Area ${areaId}, event ${number}: ${runs.length === 1 ? 'the record of a run is' : `the records of ${runs.length} runs are`} gone and point to it, and it does not say that.`
  return { code: 'missing', areaId, runId: runs[0]?.runId ?? null, number, message }
}

const namesRuns = (event: AreaEventRow, runs: readonly RecordListRun[]): boolean =>
  event.type === RECORDS_DELETED && typeof event.details === 'object' && event.details.runs === runs.length && event.details.digest === digestOfRuns(runs)

/** Why the program itself deletes something for good. After a restore from a backup it does that again by itself, unlike what a person has deleted. */
export const ITS_TIME_IS_OVER = {
  conversation: 'The time is over for which the agent keeps a conversation after its last message.',
  try: 'A try of a draft is kept for 30 days.',
} as const

/** A run of the case is not over, so its personal data is still needed. */
export class CaseIsOpen extends Error {
  override readonly name = 'CaseIsOpen'
}

/** The case has to stay for a legal case (FIL-7): nothing of it is deleted before somebody has ended the hold. It names the files that stay with it. */
export class CaseIsHeld extends Error {
  override readonly name = 'CaseIsHeld'
}

/** The case has put documents into knowledge bases, and nobody has said what becomes of them (KNW-10). Nothing was deleted. */
export class CaseHasDocuments extends Error {
  override readonly name = 'CaseHasDocuments'
  constructor(readonly caseId: string, readonly documents: readonly DocumentOfCase[]) {
    super(`The case ${JSON.stringify(caseId)} has put ${documents.length === 1 ? 'a document' : `${documents.length} documents`} into knowledge bases.`)
  }
}

/**
 * Deletes the personal data of a case: the key that opens it in the events, and the values of its runs. What happened
 * stays: who decided, when, by which rule. It cannot be undone. Returns the runs, or null when there is no such case.
 *
 * Without the engine, large values and what the engine keeps go with the next `cleanUp` of the program.
 *
 * `documents`: what becomes of those that the case has put into knowledge bases. `keep`, or left out: they stay, without a way back to the case, because
 * they are there for others. `erase`: every text of them goes, also out of the versions of before. `ask`: rejects with `CaseHasDocuments` when there are some.
 */
export async function deletePersonalData(options: DeletionOptions & { engine?: ForgettingEngine }, areaId: string, caseId: string, { actor, reason, documents = 'keep' }: { actor: AreaActor; reason: string; documents?: 'keep' | 'erase' | 'ask' }): Promise<string[] | null> {
  const { store, clock, keys, engine } = options
  const answer = await store.inArea(
    areaId,
    async (tx: AreaTx) => {
      const standing = documents === 'ask' ? await listDocumentsOfCase(tx, caseId) : []
      const found = await forgetCase(tx, caseId, { at: clock.now(), ...(documents === 'erase' && { erase: clock.now() }) })
      if (found === 'held') return { hold: await getLegalHold(tx, { kind: 'case', target: caseId }), files: await namesOfHeldFiles(tx, caseId, MOST_NAMED + 1) }
      if (found === null || found === 'open') return found
      // ends the transaction, and with it all of that
      if (standing.length > 0) throw new CaseHasDocuments(caseId, standing)
      await hideKeys(tx, keys, found.runs)
      if (!found.wasForgotten) await addAreaEvent(tx, clock, { type: 'case.forgotten', v: 1, actor, details: { case: caseId, runs: found.runs.length, ...(documents === 'erase' && { documents }), reason } })
      for (const { base, texts } of found.erased) await addAreaEvent(tx, clock, { type: 'base.document_erased', v: 1, actor, details: { base, texts } })
      return found.runs
    },
    'record.forget',
  )
  if (answer === 'open') throw new CaseIsOpen(`A run of the case ${JSON.stringify(caseId)} is not over. End it first.`)
  if (answer && 'hold' in answer) throw new CaseIsHeld(`The case ${JSON.stringify(caseId)} has to stay for a legal case${answer.hold ? `, since ${answer.hold.at.toISOString().slice(0, 10)}: ${JSON.stringify(answer.hold.reason)}` : ''}. ${staysToo(answer.files)}End the hold first, on the page Files of the Console.`)
  if (answer && engine) await cleanUp({ store, clock, engine }, areaId)
  return answer
}

/** Of a case with thousands of files, the first ones are enough to know which case it is. */
const MOST_NAMED = 20
const staysToo = (files: readonly string[]): string =>
  files.length === 0 ? '' : `So ${files.length === 1 ? 'its file stays' : 'its files stay'} too: ${files.slice(0, MOST_NAMED).map((name) => JSON.stringify(name)).join(', ')}${files.length > MOST_NAMED ? ' and others' : ''}. `

/**
 * Deletes the values of runs of a case that goes on, such as the oldest messages of a conversation. Their events stay, and the chain holds. What lies in
 * the object store and in the engine goes with the next `cleanUp`. False: one of them is not over, nobody knows yet what became of an action, or the case has to stay for a legal case.
 */
export async function deleteValuesOfRuns(tx: AreaTx, keys: RuntimeKeys, caseId: string, runIds: readonly string[], at: Date | null = null): Promise<boolean> {
  const runs = await forgetRuns(tx, caseId, runIds, at)
  if (!runs) return false
  await hideKeys(tx, keys, runs)
  return true
}

/**
 * Deletes what deleted runs and cases left in the object store and in the engine. After a stop the next call goes on. A run
 * that the engine has not left yet waits for the next call. Returns how many runs are clean now.
 */
export async function cleanUp({ store, clock, engine }: Pick<DeletionOptions, 'store' | 'clock'> & { engine: ForgettingEngine }, areaId: string): Promise<number> {
  const now = clock.now()
  await store.inArea(areaId, async (tx) => {
    await deleteOldCaseKeys(tx, now)
    await deleteOldAmountsInParts(tx, new Date(now.getTime() - AMOUNTS_KEPT_MS))
    await deleteOldPlaces(tx, new Date(now.getTime() - PLACES_KEPT_MS))
    await deleteOldLeft(tx, new Date(now.getTime() - LEFT_KEPT_MS))
    await deleteOldMessagesToOne(tx, new Date(now.getTime() - MESSAGES_KEPT_MS))
    await deleteOldHours(tx, new Date(now.getTime() - HOURS_KEPT_MS))
    await deleteOldLettersIn(tx, new Date(now.getTime() - LETTERS_KEPT_MS))
    await deleteOldLettersWaiting(tx, new Date(now.getTime() - LETTERS_KEPT_MS))
  }, 'record.clean-up')
  let count = 0
  for (let after = ''; ; ) {
    const due = await store.inArea(areaId, (tx) => listCleanUps(tx, { after }), 'record.clean-up')
    if (due.length === 0) break
    for (const { runId, what } of due) {
      after = runId
      if (!(await engine.forget(runId))) continue
      if (what !== 'engine') await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      if (what === 'record') await store.objects.deleteUnder(`${areaId}/records/${runId}/`)
      if (await store.inArea(areaId, (tx) => endCleanUp(tx, runId, what), 'record.clean-up')) count++
    }
  }
  await forgetGoneFiles(store, areaId)
  return count
}
