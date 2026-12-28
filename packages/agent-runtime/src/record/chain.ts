/**
 * Follows the chain of a record (RTM-8) and names the first event that is wrong. Every check of the record goes through
 * here: that of one run, that of an area, and the one before a list is signed.
 */

import type { Json } from '../contracts/index.ts'
import { type AreaEventRow, followAreaEvents, getCaseKey, hasNewerColumns, listRunEvents, type RunEventRow, type Store, StoreError } from '../store/index.ts'
import { areaEventDigest, digestOf, jsonDigest, runEventDigest } from './digest.ts'
import { digestOfPart, isDeletedPart, loadPrivate, PrivatePartLost } from './private-part.ts'

const PAGE = 500

export type RecordProblemCode =
  /** An event that has to be there is not. */
  | 'missing'
  /** An event says something else than when it was written. */
  | 'changed'
  /** A newer version of the Runtime wrote it, and only that one can check it. The rest is right. This is no proof, and no sign that somebody changed something. */
  | 'newer'
  /** An event is there that the run does not know. */
  | 'added'
  /** The bytes of a large value are gone from the object store, or are others. */
  | 'bytes_lost'
  /** A signed list names another event with this number. */
  | 'not_as_listed'
  /** An action was sent with an approval that nobody gave, or not everybody who had to. The events are right: one that has to be before it was never written. */
  | 'not_decided'
  /** A run is on a signed list and not in the area. */
  | 'run_missing'
  | 'list_missing'
  | 'list_changed'
  | 'list_not_signed'
  /** The public key for a signature was not given, so nobody knows whether it is right. */
  | 'key_unknown'
  | 'copy_missing'
  | 'copy_differs'

export interface RecordProblem {
  code: RecordProblemCode
  areaId: string
  /** Null: it is about the record of the area itself, or about a list. */
  runId: string | null
  /** The number of the event, or of the list. */
  number: number | null
  message: string
}

/** The end of a chain, or a place in it: the number and the digest of an event. 0 and null: before the first one. */
export interface ChainPlace {
  number: number
  digest: string | null
}

export const BEFORE_THE_FIRST: ChainPlace = { number: 0, digest: null }

interface ChainRow extends ChainPlace {
  digest: string
  previousDigest: string | null
}

interface Chain<Row extends ChainRow> {
  areaId: string
  runId: string | null
  /** The rows after a number, in their order. */
  page(after: number): Promise<Row[]>
  /** The digest that the row should have, or what is lost of it. */
  digestOf(row: Row): Promise<string | { lost: string }>
  /** Whether a newer version wrote more into the row than this one knows. Asked only when the digest is not the one that the row should have. */
  isNewer(row: Row): Promise<boolean | null>
}

export function problemOf(place: { areaId: string; runId: string | null }, number: number, code: RecordProblemCode, text: string): RecordProblem {
  const where = place.runId === null ? `Area ${place.areaId}, event ${number}` : `Run ${place.runId}, event ${number}`
  return { code, areaId: place.areaId, runId: place.runId, number, message: `${where}: ${text}` }
}

export const newerProblem = (place: { areaId: string; runId: string | null }, number: number): RecordProblem =>
  problemOf(place, number, 'newer', 'a newer version of the Runtime wrote it, and only that version can check it.')

/** The first of these, but `newer` only when it is the only one: it must not hide a real one. */
export const worstOf = (...problems: Array<RecordProblem | null>): RecordProblem | null =>
  problems.find((problem) => problem !== null && problem.code !== 'newer') ?? problems.find((problem) => problem !== null) ?? null

/**
 * Checks the events after `from` up to `to`, which the run or the area names as its end. `listed` is a place that a signed
 * list names. The answer is the first problem, or null. An event that only a newer version can check holds nothing up: that it stands in its
 * place is proven by the event after it.
 */
async function follow<Row extends ChainRow>(chain: Chain<Row>, from: ChainPlace, to: ChainPlace, listed?: ChainPlace & { list: number }): Promise<RecordProblem | null> {
  const problem = (number: number, code: RecordProblemCode, text: string): RecordProblem => problemOf(chain, number, code, text)
  let last = from
  let newer: RecordProblem | null = null
  while (last.number < to.number) {
    const rows = await chain.page(last.number)
    if (rows.length === 0) return problem(last.number + 1, 'missing', 'it is missing.')
    for (const row of rows) {
      if (row.number !== last.number + 1) return problem(last.number + 1, 'missing', 'it is missing.')
      const right = await chain.digestOf(row)
      if (typeof right !== 'string') return problem(row.number, 'bytes_lost', right.lost)
      if (right !== row.digest) {
        if (!(await chain.isNewer(row))) return problem(row.number, 'changed', 'it was changed after it was written.')
        newer ??= newerProblem(chain, row.number)
      }
      if (row.previousDigest !== last.digest) {
        return last.number === 0 ? problem(row.number, 'changed', 'it is not the first event that was written.') : problem(last.number, 'changed', `it was replaced: the event after it holds the digest of another one.`)
      }
      last = row
      if (listed?.number === row.number && listed.digest !== row.digest) {
        return problem(row.number, 'not_as_listed', `the signed list ${listed.list} names another one. It was written again, or one before it was.`)
      }
      // what was written after the check began is for the next one
      if (last.number === to.number) break
    }
  }
  if (last.digest !== to.digest) return problem(to.number, 'changed', 'it is not the event that is named as the last one.')
  return newer
}

const lostBytes = (err: unknown): { lost: string } => {
  if (err instanceof PrivatePartLost) return { lost: `${err.message}.` }
  if (err instanceof StoreError && err.code === 'value_lost') return { lost: 'the bytes of its details are gone from the object store, or were changed.' }
  throw err
}

/** `onEvent` gets each event with its details, before it is compared. */
export function followRun(store: Store, run: { areaId: string; runId: string; caseId: string }, from: ChainPlace, to: ChainPlace, { listed, onEvent }: { listed?: ChainPlace & { list: number }; onEvent?: (row: RunEventRow, details: Json) => void } = {}): Promise<RecordProblem | null> {
  const { areaId, runId, caseId } = run
  /** Large personal data may be gone when it was deleted. What the row says of it stays, and that is in the digest. */
  const checkPrivate = async (part: Uint8Array): Promise<void> => {
    try {
      await loadPrivate(store.objects, run, part)
    } catch (err) {
      // asked only now: the data of the case can go while the check runs
      const key = err instanceof PrivatePartLost ? await store.inArea(areaId, (tx) => getCaseKey(tx, caseId), 'record.check') : null
      if (key?.kind !== 'destroyed') throw err
    }
  }
  return follow<RunEventRow>(
    {
      areaId,
      runId,
      page: (after) => store.inArea(areaId, (tx) => listRunEvents(tx, runId, { after, limit: PAGE }), 'record.check'),
      async digestOf(row) {
        try {
          const details = row.details ? await store.load(areaId, row.details) : {}
          onEvent?.(row, details)
          if (row.private && !isDeletedPart(row.private)) await checkPrivate(row.private)
          return runEventDigest({ ...run, ...row, detailsDigest: jsonDigest(details), privateDigest: row.private ? digestOfPart(row.private) : null })
        } catch (err) {
          return lostBytes(err)
        }
      },
      isNewer: ({ number }) => store.inArea(areaId, (tx) => hasNewerColumns(tx, runId, number), 'record.check'),
    },
    from,
    to,
    listed,
  )
}

export function followArea(store: Store, areaId: string, from: ChainPlace, to: ChainPlace, listed?: ChainPlace & { list: number }): Promise<RecordProblem | null> {
  return follow<AreaEventRow>(
    {
      areaId,
      runId: null,
      page: (after) => store.inArea(areaId, (tx) => followAreaEvents(tx, { after, limit: PAGE }), 'record.check'),
      digestOf: async (row) => areaEventDigest({ areaId, ...row }),
      isNewer: ({ number }) => store.inArea(areaId, (tx) => hasNewerColumns(tx, null, number), 'record.check'),
    },
    from,
    to,
    listed,
  )
}
