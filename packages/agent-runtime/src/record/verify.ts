/**
 * Checks the record (RTM-8): of one run, and of a whole area with its signed lists and their copies. It only reads.
 */

import {
  findBrokenList,
  getAreaRecordEnd,
  getRecordList,
  lastListOfRun,
  lastRecordList,
  listLostLists,
  listLostRuns,
  listRecordLists,
  listRunRecordEnds,
  listRunsOfList,
  type ObjectStore,
  type RecordListRow,
  type RunRecordEnd,
  type Store,
} from '../store/index.ts'
import { BEFORE_THE_FIRST, followArea, followRun, problemOf, type RecordProblem, type RecordProblemCode, worstOf } from './chain.ts'
import { SentActions } from './decided.ts'
import { checkDeletion } from './deletion.ts'
import { listDigest, listFile, listObject, signedText } from './lists.ts'
import type { RecordVerifier } from './signing.ts'

export interface CheckOptions {
  store: Store
  /** With the public keys. Without it, the signatures are not looked at. */
  verifier?: RecordVerifier
  /** The other place with the copies of the lists. */
  copies?: ObjectStore
}

export interface RunCheck {
  events: number
  /** How many of them no signed list covers yet. */
  notListed: number
  /** The record was deleted after its time. Only the event of the area that says so is left to check. */
  isDeleted: boolean
  /**
   * The first wrong event, or a signed list that was changed: then nobody can say whether the run was on it. Or null. `newer`: nothing is wrong,
   * and only a newer version of the Runtime can say that all is right.
   */
  problem: RecordProblem | null
}

/**
 * Checks the record of one run: each event, its end, and the newest signed list that names it. Of the other lists it looks only at whether one
 * is missing or has fewer runs than it was signed with. What they say is read by `verifyArea`.
 */
export async function verifyRecord(options: CheckOptions, run: { areaId: string; runId: string }): Promise<RunCheck> {
  const { store } = options
  const { areaId, runId } = run
  const { end, listed } = await store.inArea(areaId, async (tx) => ({ end: (await listRunRecordEnds(tx, { runId, limit: 1 }))[0], listed: await lastListOfRun(tx, runId) }), 'record.check')
  if (!end) {
    const message = listed ? `Run ${runId}: it is on the signed list ${listed.list} with ${listed.number} events, and it is not in the area any more.` : `Run ${runId}: there is no such run in the area ${areaId}.`
    return { events: 0, notListed: 0, isDeleted: false, problem: { code: 'run_missing', areaId, runId, number: null, message } }
  }
  const { problem, deletedBy } = await checkRun(store, areaId, end, listed)
  const isDeleted = deletedBy !== null
  const count = { events: isDeleted ? 0 : end.number, notListed: Math.max(0, end.number - (listed?.number ?? 0)), isDeleted }
  if (problem && problem.code !== 'newer') return { ...count, problem }
  const deletion = isDeleted ? await checkDeletion(store, areaId, deletedBy) : null
  if (deletion) return { ...count, problem: deletion }
  const list = listed && (await store.inArea(areaId, (tx) => getRecordList(tx, listed.list), 'record.check'))
  return { ...count, problem: (list && (await checkList(options, areaId, list))) ?? (await checkOtherLists(options, areaId)) ?? problem }
}

/** Whoever takes a run from a list can write its events again. So all lists have to be there, with as many runs as they were signed with. */
async function checkOtherLists({ store, copies }: CheckOptions, areaId: string): Promise<RecordProblem | null> {
  const { broken, last, lists } = await store.inArea(areaId, async (tx) => ({ broken: await findBrokenList(tx), last: await lastRecordList(tx), lists: await listLostLists(tx) }), 'record.check')
  if (!broken) return copies ? checkNoLaterCopy(store, copies, areaId, nextNumber(lists.lost, last?.number ?? 0)) : null
  if (broken.how === 'missing') return listProblem(areaId, broken.number, 'list_missing', 'it is missing, and nobody can say whether this run was on it.')
  if (broken.how === 'replaced') return listProblem(areaId, broken.number, 'list_changed', 'it was replaced: the list after it names another one. Nobody can say whether this run was on it.')
  return listProblem(areaId, broken.number, 'list_changed', `it was signed with ${broken.signed === 1 ? '1 run' : `${broken.signed} runs`} and has ${broken.there} now. Nobody can say whether this run was one of them.`)
}

/** The newest lists can be taken away without a gap. The other place still has their copies. `next`: the number after the newest. */
async function checkNoLaterCopy(store: Store, copies: ObjectStore, areaId: string, next: number): Promise<RecordProblem | null> {
  if (!(await copies.get(listObject(areaId, next)))) return null
  // a list that was signed since then has its copy too
  return (await store.inArea(areaId, (tx) => getRecordList(tx, next), 'record.check')) ? null : listProblem(areaId, next, 'list_missing', 'it is missing, and the other place has a copy of it.')
}

/** The number of the list after this one, without those that a restore has lost. */
function nextNumber(lost: AreaCheck['lostLists'], number: number): number {
  let next = number + 1
  // the first numbers come first, and a second restore can have lost more after the same list
  for (const { from, to } of lost) if (from <= next && next <= to) next = to + 1
  return next
}

/** `deletedBy`: the record was deleted, and the event of the area with this number has to say so. */
type EndCheck = { problem: RecordProblem | null; deletedBy: number | null }

async function checkRun(store: Store, areaId: string, end: RunRecordEnd, listed: Awaited<ReturnType<typeof lastListOfRun>>): Promise<EndCheck> {
  const run = { areaId, runId: end.runId, caseId: end.caseId }
  const problem = end.deletedBy === null ? await checkEvents(store, run, end, listed) : checkDeletedEnd(run, end, listed)
  if (!problem || end.deletedBy !== null) return { problem, deletedBy: end.deletedBy }
  // events, a list or the deletion can have come since the end was read
  const [now] = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { runId: end.runId, limit: 1 }), 'record.check')
  if (now && (now.deletedBy !== null || (now.number > end.number && listed && listed.number > end.number))) return checkRun(store, areaId, now, listed)
  return { problem, deletedBy: null }
}

async function checkEvents(store: Store, run: { areaId: string; runId: string; caseId: string }, end: RunRecordEnd, listed: Awaited<ReturnType<typeof lastListOfRun>>): Promise<RecordProblem | null> {
  const sent = new SentActions(store, run)
  const problem = await followRun(store, run, BEFORE_THE_FIRST, end, { ...(listed && { listed }), onEvent: sent.see })
  if (problem && problem.code !== 'newer') return problem
  if (listed && listed.number > end.number) return problemOf(run, end.number + 1, 'missing', `it is missing. The signed list ${listed.list} names ${listed.number} events.`)
  if (end.highest > end.number) return problemOf(run, end.number + 1, 'added', 'it was added, and the run does not know it.')
  return worstOf(problem, await sent.firstUndecided())
}

/** What a run still says of its deleted record: the last event, which has to be the one on the newest list. */
function checkDeletedEnd(run: { areaId: string; runId: string }, end: RunRecordEnd, listed: Awaited<ReturnType<typeof lastListOfRun>>): RecordProblem | null {
  if (end.highest > 0) return problemOf(run, end.highest, 'added', 'it was added after the record was deleted.')
  if (listed?.number !== end.number || listed.digest !== end.digest) return problemOf(run, end.number, 'not_as_listed', 'the record was deleted, and the newest signed list names another last event.')
  return null
}

const listProblem = (areaId: string, number: number, code: RecordProblemCode, text: string): RecordProblem => ({ code, areaId, runId: null, number, message: `Area ${areaId}, signed list ${number}: ${text}` })

async function checkList({ store, verifier, copies }: CheckOptions, areaId: string, list: RecordListRow): Promise<RecordProblem | null> {
  const runs = await store.inArea(areaId, (tx) => listRunsOfList(tx, list.number), 'record.check')
  if (runs.length !== list.runCount || listDigest(areaId, list, runs) !== list.digest) return listProblem(areaId, list.number, 'list_changed', 'it was changed after it was signed.')
  if (verifier) {
    const answer = verifier.check({ keyId: list.keyId, text: signedText(list.digest), signature: list.signature })
    if (answer === 'wrong') return listProblem(areaId, list.number, 'list_not_signed', 'its signature is wrong.')
    if (answer === 'unknown_key') return listProblem(areaId, list.number, 'key_unknown', `the public key ${list.keyId} was not given, so its signature cannot be checked.`)
  }
  if (copies) {
    const copy = await copies.get(listObject(areaId, list.number))
    if (!copy) return listProblem(areaId, list.number, 'copy_missing', 'the other place has no copy of it.')
    if (!Buffer.from(copy).equals(listFile(areaId, list, runs))) return listProblem(areaId, list.number, 'copy_differs', 'its copy in the other place says something else.')
  }
  return null
}

/** Every event of the record of the area itself, beside what its newest list says. */
async function checkOwnEvents(store: Store, areaId: string, last: RecordListRow | null): Promise<{ events: number; problems: RecordProblem[] }> {
  const areaEnd = await store.inArea(areaId, getAreaRecordEnd, 'record.check')
  if (!areaEnd) throw new TypeError(`There is no area ${JSON.stringify(areaId)}`)
  const listedEnd = last?.areaEventDigest ? { number: last.areaEventNumber, digest: last.areaEventDigest, list: last.number } : undefined
  const areaProblem = await followArea(store, areaId, BEFORE_THE_FIRST, areaEnd, listedEnd)
  const problems = areaProblem ? [areaProblem] : []
  const isInOrder = areaProblem === null || areaProblem.code === 'newer'
  if (isInOrder && listedEnd && listedEnd.number > areaEnd.number) problems.push(problemOf({ areaId, runId: null }, areaEnd.number + 1, 'missing', `it is missing. The signed list ${listedEnd.list} names ${listedEnd.number} events.`))
  else if (isInOrder && areaEnd.highest > areaEnd.number) problems.push(problemOf({ areaId, runId: null }, areaEnd.number + 1, 'added', 'it was added, and the area does not know it.'))
  return { events: areaEnd.number, problems }
}

export interface OwnCheck {
  events: number
  /** How many of them no signed list covers yet. */
  notListed: number
  /** The newest signed list. Null: there is none yet. */
  signed: { number: number; at: Date } | null
  /** As for a run (`RunCheck.problem`). */
  problem: RecordProblem | null
}

/** Checks the record of the area itself, without those of its runs: what people changed in it, and its signed lists as `verifyRecord` does. */
export async function verifyOwnRecord(options: CheckOptions, areaId: string): Promise<OwnCheck> {
  const { store } = options
  const last = await store.inArea(areaId, lastRecordList, 'record.check')
  const { events, problems } = await checkOwnEvents(store, areaId, last)
  const count = { events, notListed: Math.max(0, events - (last?.areaEventNumber ?? 0)), signed: last && { number: last.number, at: last.at } }
  const wrong = problems.find(({ code }) => code !== 'newer')
  return { ...count, problem: wrong ?? (last && (await checkList(options, areaId, last))) ?? (await checkOtherLists(options, areaId)) ?? problems[0] ?? null }
}

export interface AreaCheck {
  runs: number
  /** Those of them whose records were deleted after their time. */
  deletedRuns: number
  events: number
  areaEvents: number
  lists: number
  /** The lists that went when the database came back from a backup. Their copies in the other place name the runs of that time. */
  lostLists: Array<{ from: number; to: number; at: Date }>
  /** Events of runs that no signed list covers yet. */
  notListed: number
  /** The first of each run and of each list, the lists first. At most `most`. */
  problems: RecordProblem[]
}

/** How many runs are read at once. */
const RUNS_AT_ONCE = 4

/** Checks everything that an area has: its lists, its own record, and the record of every run. */
export async function verifyArea(options: CheckOptions, areaId: string, { most = 100 }: { most?: number } = {}): Promise<AreaCheck> {
  const { store } = options
  const result: AreaCheck = { runs: 0, deletedRuns: 0, events: 0, areaEvents: 0, lists: 0, lostLists: (await store.inArea(areaId, (tx) => listLostLists(tx), 'record.check')).lost, notListed: 0, problems: [] }
  const note = (problem: RecordProblem | null): void => {
    if (problem && result.problems.length < most) result.problems.push(problem)
  }

  // The lists come first: a list never names more than the area and its runs had when it was signed.
  let last: RecordListRow | null = null
  for (;;) {
    const page = await store.inArea(areaId, (tx) => listRecordLists(tx, { after: last?.number ?? 0, limit: 100 }), 'record.check')
    if (page.length === 0) break
    for (const list of page) {
      const number: number = nextNumber(result.lostLists, last?.number ?? 0)
      if (list.number !== number) note(listProblem(areaId, number, 'list_missing', 'it is missing.'))
      else if (list.previousDigest !== (last?.digest ?? null)) note(listProblem(areaId, list.number - 1, 'list_changed', 'it was replaced: the list after it names another one.'))
      note(await checkList(options, areaId, list))
      last = list
      result.lists++
    }
  }
  if (options.copies) note(await checkNoLaterCopy(store, options.copies, areaId, nextNumber(result.lostLists, last?.number ?? 0)))

  const own = await checkOwnEvents(store, areaId, last)
  result.areaEvents = own.events
  for (const problem of own.problems) note(problem)

  for (const lost of await store.inArea(areaId, (tx) => listLostRuns(tx, Math.min(most, 200)), 'record.check')) {
    note({ code: 'run_missing', areaId, runId: lost.runId, number: null, message: `Run ${lost.runId}: it is on a signed list with ${lost.number} events, and it is not in the area any more.` })
  }

  const deletions = new Set<number>()
  let after = ''
  for (;;) {
    const ends = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { after }), 'record.check')
    const last = ends.at(-1)
    if (!last) break
    after = last.runId
    for (let i = 0; i < ends.length; i += RUNS_AT_ONCE) {
      const checks = ends.slice(i, i + RUNS_AT_ONCE).map(async (end) => {
        const listed = await store.inArea(areaId, (tx) => lastListOfRun(tx, end.runId), 'record.check')
        const { problem, deletedBy } = await checkRun(store, areaId, end, listed)
        result.runs++
        if (deletedBy === null) result.events += end.number
        else {
          result.deletedRuns++
          deletions.add(deletedBy)
        }
        result.notListed += Math.max(0, end.number - (listed?.number ?? 0))
        return problem
      })
      for (const problem of await Promise.all(checks)) note(problem)
    }
  }
  for (const number of deletions) note(await checkDeletion(store, areaId, number))
  return result
}
