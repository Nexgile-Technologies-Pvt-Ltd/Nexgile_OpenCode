/**
 * The signed lists (RTM-8). The chain alone shows a change by somebody who does not know how it is made. Whoever may
 * change every row of the database could write a run again with new digests. So once an hour the last digest of each run
 * that changed goes into a list. The list is signed with a key that is never in the database, and a copy of it goes to a
 * place where the administrator of the database cannot write.
 *
 * What this does not show: an event that somebody with every right adds or changes before the next list is signed.
 */

import type { Clock, Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import {
  addRecordList,
  getAreaRecordEnd,
  lastListsOfRuns,
  lastRecordList,
  listLostLists,
  listRecordLists,
  listRunRecordEnds,
  listRunsOfList,
  type ObjectStore,
  type RecordListRow,
  type RecordListRun,
  type Store,
} from '../store/index.ts'
import { BEFORE_THE_FIRST, type ChainPlace, followArea, followRun, type RecordProblem } from './chain.ts'
import { SentActions } from './decided.ts'
import { digestOf } from './digest.ts'
import type { RecordSigner } from './signing.ts'

/** The most runs on one list. After a long stop several lists are made at once. */
const RUNS_ON_A_LIST = 2000
/**
 * An hour can have a hundred thousand runs, and people wait for what goes on beside the signing, while nobody waits for a list. So after each
 * run it rests for so many times as long as it looked at the run.
 */
const RESTS_TIMES = 3

const byRunId = (a: RecordListRun, b: RecordListRun): number => (a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0)

type Unsigned = Omit<RecordListRow, 'digest' | 'keyId' | 'signature' | 'runCount'>

/** Everything that a list says. The digest is made from this text, and it is never changed. */
export function listContent(areaId: string, list: Unsigned, runs: readonly RecordListRun[]): Json {
  return {
    form: 'nexgile.record-list/1',
    area: areaId,
    number: list.number,
    at: list.at.toISOString(),
    runs: [...runs].sort(byRunId).map((run) => [run.runId, run.number, run.digest]),
    areaEvent: list.areaEventDigest === null ? null : [list.areaEventNumber, list.areaEventDigest],
    previous: list.previousDigest,
  }
}

export const listDigest = (areaId: string, list: Unsigned, runs: readonly RecordListRun[]): string => digestOf(canonicalJson(listContent(areaId, list, runs)))
export const signedText = (digest: string): string => `nexgile.record-list/1 ${digest}`

/** The list as it is copied: whoever has the public key can check it without the Runtime. */
export const listFile = (areaId: string, list: RecordListRow, runs: readonly RecordListRun[]): Uint8Array =>
  new TextEncoder().encode(`${canonicalJson({ list: listContent(areaId, list, runs), digest: list.digest, key: list.keyId, signature: Buffer.from(list.signature).toString('base64') })}\n`)

export const listObject = (areaId: string, number: number): string => `${areaId}/record-lists/${String(number).padStart(8, '0')}.json`

export interface RecordListsOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  signer: RecordSigner
  /** A folder or a bucket that the administrator of the database cannot change. */
  copies?: ObjectStore
}

export interface SignResult {
  /** The numbers of the new lists. None, when nothing changed since the last one. */
  lists: number[]
  /**
   * Records that are wrong, and actions without a decision. The operator has to look at them. A record that is wrong is on no new list, and
   * neither is one that only a newer version can check (`newer`): that version signs it when it runs again.
   */
  problems: RecordProblem[]
}

export class RecordLists {
  constructor(private readonly options: RecordListsOptions) {}

  /**
   * Signs what changed in an area since the last list. Several programs may do it at once: each run is on a list, and no number is there
   * twice. When `ending` is aborted, it signs what it has looked at and ends. The next call goes on with the rest.
   */
  async sign(areaId: string, ending?: AbortSignal): Promise<SignResult> {
    const { store } = this.options
    const lists: number[] = []
    const problems: RecordProblem[] = []
    let after = ''
    for (;;) {
      const { ends, listed } = await store.inArea(areaId, async (tx) => {
        const ends = await listRunRecordEnds(tx, { after, limit: RUNS_ON_A_LIST, onlyUnlisted: true })
        return { ends, listed: await lastListsOfRuns(tx, ends.map((end) => end.runId)) }
      }, 'record.sign')
      const runs: RecordListRun[] = []
      for (const end of ends) {
        if (ending?.aborted) break
        const from = performance.now()
        // Only what was right until now is signed: a signature must not make a wrong event look true.
        const { problem, undecided } = await this.checkNew(areaId, end, listed.get(end.runId))
        await new Promise((resolve) => setTimeout(resolve, RESTS_TIMES * (performance.now() - from)))
        // the record tells what happened, so it is signed
        if (undecided) problems.push(undecided)
        if (problem) {
          // another program can have signed the run and deleted its record since
          const [now] = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { runId: end.runId }), 'record.sign')
          if (!now?.deletedBy) problems.push(problem)
        } else runs.push({ runId: end.runId, number: end.number, digest: end.digest! })
      }
      const number = await this.signRuns(areaId, runs, problems)
      if (number !== null) lists.push(number)
      if (ends.length < RUNS_ON_A_LIST || ending?.aborted) return { lists, problems }
      after = ends.at(-1)!.runId
    }
  }

  private async checkNew(areaId: string, end: { runId: string; caseId: string; number: number; digest: string | null }, listed: RecordListRun | undefined): Promise<{ problem: RecordProblem | null; undecided: RecordProblem | null }> {
    const { store } = this.options
    const sent = new SentActions(store, { areaId, runId: end.runId })
    const problem = await followRun(store, { areaId, runId: end.runId, caseId: end.caseId }, listed ?? BEFORE_THE_FIRST, end, { onEvent: sent.see })
    // a record that is wrong says nothing about who gave their yes, and one that only a newer version can check may still lack it
    if (problem && problem.code !== 'newer') return { problem, undecided: null }
    const undecided = await sent.firstUndecided()
    return { problem, undecided: problem && undecided?.code === 'newer' ? null : undecided }
  }

  /** Makes one list. Null: there was nothing to sign. */
  private async signRuns(areaId: string, runs: RecordListRun[], problems: RecordProblem[]): Promise<number | null> {
    const { store, clock, signer } = this.options
    for (;;) {
      const { last, areaEnd, lists } = await store.inArea(areaId, async (tx) => ({ last: await lastRecordList(tx), areaEnd: await getAreaRecordEnd(tx), lists: await listLostLists(tx) }), 'record.sign')
      // after a restore, the numbers that the other place knows are not used again. Until they are known, the next hour signs
      if (!lists.isKnown) return null
      if (!areaEnd) throw new TypeError(`There is no area ${JSON.stringify(areaId)}`)
      const signedEnd: ChainPlace = last ? { number: last.areaEventNumber, digest: last.areaEventDigest } : BEFORE_THE_FIRST
      let areaPlace: ChainPlace = areaEnd
      if (areaEnd.number !== signedEnd.number) {
        const problem = await followArea(store, areaId, signedEnd, areaEnd)
        if (problem) {
          if (!problems.some((known) => known.message === problem.message)) problems.push(problem)
          areaPlace = signedEnd
        }
      }
      if (runs.length === 0 && areaPlace.number === signedEnd.number) return null
      const list: Unsigned = {
        number: Math.max(last?.number ?? 0, ...lists.lost.map(({ to }) => to)) + 1,
        at: clock.now(),
        areaEventNumber: areaPlace.number,
        areaEventDigest: areaPlace.digest,
        previousDigest: last?.digest ?? null,
      }
      const digest = listDigest(areaId, list, runs)
      const row: RecordListRow = { ...list, runCount: runs.length, digest, keyId: signer.keyId, signature: signer.sign(signedText(digest)) }
      if (await store.inArea(areaId, (tx) => addRecordList(tx, row, runs), 'record.sign')) return row.number
      // Another program made this number at the same moment. Its list may hold the same runs; that does no harm.
    }
  }

  /** The lists that the other place has and the database has not: it came back from a backup. */
  async lost(areaId: string): Promise<{ from: number; to: number } | null> {
    const { store, copies } = this.options
    if (!copies) return null
    const from = ((await store.inArea(areaId, (tx) => lastRecordList(tx), 'record.lost'))?.number ?? 0) + 1
    let to = from - 1
    while ((await copies.get(listObject(areaId, to + 1))) !== null) to++
    return to < from ? null : { from, to }
  }

  /** Copies the lists that the other place lacks, the oldest first. Returns how many. After a failure the next call goes on. */
  async copy(areaId: string): Promise<number> {
    const { store, copies } = this.options
    if (!copies) return 0
    const last = await store.inArea(areaId, (tx) => lastRecordList(tx), 'record.copy')
    let from = last?.number ?? 0
    while (from > 0 && (await copies.get(listObject(areaId, from))) === null) from--
    let count = 0
    for (;;) {
      const page = await store.inArea(areaId, (tx) => listRecordLists(tx, { after: from, limit: 100 }), 'record.copy')
      if (page.length === 0) return count
      for (const list of page) {
        const runs = await store.inArea(areaId, (tx) => listRunsOfList(tx, list.number), 'record.copy')
        await copies.put(listObject(areaId, list.number), listFile(areaId, list, runs))
        from = list.number
        count++
      }
    }
  }
}
