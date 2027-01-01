/**
 * ONE-5 (#2445): reads all of a thing's fields that several systems have, in the name of one person, and holds them beside each other in a closed process. Each system is asked over the one way
 * (`ask` of data-connections), so the rights of that person, hidden columns, limits, the record of questions and the audit log count as for a question that they typed. What was read is forgotten
 * when it is over. Out of it come numbers, and where somebody wants the list of one field, the lines of that list.
 *
 * A system with more records than one look may read is looked at in part: the first records that the leading system gives, and the same ones in the others. Whoever gets numbers of a part hears it.
 */
import { ownProcess } from '@nexgile/agent-runtime/own-process'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { DIFFER_LIMITS, DIFFER_PROCESS, type Difference, differClosed, type Looked, type ToLook, type WholeThing, wholeOf, WaitingRows } from '@nexgile/data-across/differ'
import type { ClosedProcess } from '@nexgile/data-across/match'
import type { PlanPart } from '@nexgile/data-across/plan'
import type { Row } from '@nexgile/data-across/join'
import { DATA_ACROSS_LIMITS, type DataReason } from '@nexgile/platform-client'
import { ask } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { ApiError } from '../../http/errors.ts'
import { NoPart, type PartsSource, partsSource, recordOf } from '../across/parts.ts'
import type { Reader } from '../across/source.ts'
import type { ThingHere } from './thing.ts'

/** `nothing`: no two of its systems that this person may read have the same field. `nobody`: the right to one of them was taken away meanwhile. `limit`: a source gives less than was needed. */
export type WhyNoLook = 'nothing' | 'nobody' | 'away' | 'limit' | 'no_room' | 'failed'
/** `message`: what the source or its limits said, in their words. `part`: the part of the thing that gave no answer. */
export type NoLook = { ok: false; why: WhyNoLook; message: string | null; part: string | null }
/** `part`: so many records of the leading system were looked at, because there are more than one look may read. Null: all of them. */
export type DidLook = { ok: true; looked: Looked; /** The parts of the thing that were read, in the order of the values of a list. */ parts: string[]; part: number | null }

export interface LookOptions {
  title: string
  list?: { field: string; kinds: NonNullable<ToLook['list']>['kinds']; most: number }
  /** Somebody waits for it: what cannot be read whole in this time is looked at in part. */
  wholeMs?: number
  /** For tests: another closed process, and smaller limits. */
  own?: ClosedProcess
  most?: Partial<typeof MOST>
}
/** In one look: records of one system, bytes of all of them, and records of the leading one when only a part is looked at. */
const MOST = { rows: DIFFER_LIMITS.rows as number, bytes: 200 * 1024 ** 2, first: 20_000 }
/** So long it waits for a place while other questions of this person run. */
const PLACE_MS = 60_000
/** A question for a part gets less than all of its rows, as long as its source gives them in so many portions. */
const PORTIONS = DATA_ACROSS_LIMITS.questionsOfPart - 5
const AWAY: ReadonlySet<DataReason> = new Set(['not_reachable', 'connection_lost', 'not_ready', 'stopped', 'sign_in'])

class TooMany extends Error {}

let here: ClosedProcess | null = null

export async function lookNow(env: DataEnv, reader: Reader, thing: ThingHere, { title, list, wholeMs, own = (here ??= ownProcess(DIFFER_PROCESS)), most }: LookOptions, signal: AbortSignal): Promise<DidLook | NoLook> {
  const { rows: mostRows, bytes, first } = { ...MOST, ...most }
  const today = new Date(env.now()).toISOString().slice(0, 10)
  const whole = wholeOf(thing.table, { columnsOf: thing.columnsOf, today, limit: mostRows, ...(list && { list }) })
  if (!whole) return { ok: false, why: 'nothing', message: null, part: null }
  const stop = new AbortController()
  const until = AbortSignal.any([signal, stop.signal])
  const rows = whole.parts.map(() => new WaitingRows())
  const forget = (): void => { for (const one of rows) one.forget() }
  let source = sourceFor(env, reader, thing, whole, title)
  try {
    const isLarge = whole.parts.some(({ connection, tables: [table] }) => (thing.rowsOf(table!.id) ?? 0) > Math.min(mostRows, thing.places.get(connection)!.row.limits.rows * PORTIONS))
    let part: number | null = null
    try {
      if (isLarge) throw new TooMany()
      const time = wholeMs === undefined ? null : AbortSignal.timeout(wholeMs)
      await readAll(source, whole, rows, { rows: mostRows, bytes }, time ? AbortSignal.any([until, time]) : until).catch((error: unknown) => { throw time?.aborted && !until.aborted ? new TooMany() : error })
    } catch (error) {
      if (!(error instanceof TooMany) && !(error instanceof NoPart && error.state === 'over_limit' && error.reason === null)) throw error
      await source.settled()
      forget()
      source = sourceFor(env, reader, thing, whole, title)
      part = await readPart(source, thing, whole, rows, first, bytes, until)
    }
    const answer = await differClosed(own, whole.of, rows, signal)
    signal.throwIfAborted()
    if (!answer.ok) return { ok: false, why: answer.why === 'broken' ? 'failed' : 'no_room', message: null, part: null }
    return { ok: true, looked: answer.looked, parts: whole.of.parts.map(({ name }) => name), part }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof TooMany) return { ok: false, why: 'limit', message: null, part: null }
    // the right to it was taken away since
    if (error instanceof ApiError && error.code === 'not_found') return { ok: false, why: 'nobody', message: null, part: null }
    if (error instanceof NoPart) return { ok: false, why: error.reason !== null && AWAY.has(error.reason) ? 'away' : error.state === 'over_limit' ? 'limit' : 'failed', message: error.message, part: error.reason === null ? null : (whole.of.parts[whole.parts.findIndex(({ id }) => id === error.part)]?.name ?? null) }
    throw error
  } finally {
    stop.abort()
    await source.settled()
    forget()
  }
}

const sourceFor = (env: DataEnv, reader: Reader, { places }: ThingHere, { parts }: WholeThing, title: string): PartsSource => partsSource({
  env, places, records: new Map(parts.map((part) => [part.id, recordOf(part, places, parts)])), person: { id: reader.userId, email: null }, onChange: () => {},
  ask: ({ connectionId, statement, recorded, lines }, signal) => ask(env, {
    orgId: reader.orgId, userId: reader.userId, manages: reader.manages, isProgram: reader.isProgram, connectionId, questionId: Bun.randomUUIDv7(), workspaceId: null, sessionId: null, title, statement, ...(recorded !== undefined && { recorded }), ...(lines !== undefined && { lines }), waitsForPlaceMs: PLACE_MS,
  }, signal),
})

/** Several sources at once, and one source with one question after the other. */
async function eachSource(parts: ReadonlyArray<readonly [PlanPart, number]>, read: (part: PlanPart, at: number) => Promise<void>): Promise<void> {
  const ended = await Promise.allSettled([...Map.groupBy(parts, ([{ connection }]) => connection).values()].map(async (own) => { for (const [part, at] of own) await read(part, at) }))
  for (const one of ended) if (one.status === 'rejected') throw one.reason
}
const bytesOf = (rows: readonly WaitingRows[]): number => rows.reduce((sum, one) => sum + one.bytes, 0)

async function readAll(source: PartsSource, { parts }: WholeThing, rows: readonly WaitingRows[], most: { rows: number; bytes: number }, signal: AbortSignal): Promise<void> {
  // the first one that cannot be read whole ends the others: then only a part of them is asked for
  const over = new AbortController()
  const until = AbortSignal.any([signal, over.signal])
  let why: unknown = null
  await eachSource(parts.map((part, at) => [part, at] as const), async (part, at) => {
    try {
      for await (const piece of source.ask(part, null, until)) {
        rows[at]!.add(piece)
        if (rows[at]!.count > most.rows || bytesOf(rows) > most.bytes) throw new TooMany()
      }
    } catch (error) { why ??= error; over.abort(); throw error }
  }).catch(() => { throw why })
}

/** The first records of the leading system, and the same ones in the others. How many there were. */
async function readPart(source: PartsSource, { places }: ThingHere, { of, parts, keys }: WholeThing, rows: readonly WaitingRows[], first: number, bytes: number, signal: AbortSignal): Promise<number> {
  const [leading, ...others] = parts
  const lines = Math.max(1, Math.min(first, places.get(leading!.connection)!.row.limits.rows - 1))
  const answer = await source.alone({ ...leading!, asks: { ...leading!.asks, limit: lines } }, signal)
  const make = makerOf(of.parts[0]!)
  const among = [...new Set(answer.rows.flatMap((row) => make(row) ?? []))]
  rows[0]!.add(answer.rows)
  if (among.length > 0) {
    await eachSource(others.map((part, at) => [part, at + 1] as const), async (part, at) => {
      const { key, columns, moved } = keys[at]!
      for (let from = 0; from < among.length; from += source.mostKeys(part.connection)) {
        for await (const piece of source.ask(part, { columns, rule: key.rule, ...(moved !== undefined && { moved }), keys: among.slice(from, from + source.mostKeys(part.connection)) }, signal)) {
          rows[at]!.add(piece)
          if (bytesOf(rows) > bytes) throw new TooMany()
        }
      }
    })
  }
  return among.length
}
function makerOf({ key }: ToLook['parts'][number]): (row: Row) => string | null {
  const make = commonKeyMaker(key.fields, key.rule, new Set(key.numbers))
  return (row) => make(key.at.map((at) => row[at] ?? null))
}

export type { Difference }
