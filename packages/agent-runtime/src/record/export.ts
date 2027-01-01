/**
 * The record as lines of JSON (RTM-8), for an auditor or another system. It is read page by page and written line by
 * line, so an area with millions of events needs no more memory than a small one.
 */

import type { Json, JsonObject, RunEvent, RunScope } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { type AreaEventRow, followAreaEvents, listRecordLists, listRunEvents, listRunRecordEnds, listRunsOfList, type RecordTime, type RunEventRow, type Store } from '../store/index.ts'
import type { RuntimeKeys } from './case-keys.ts'
import { caseTestsOf } from './case-tests.ts'
import { asWritten } from './event-schemas.ts'
import { opinionsOf } from './judged.ts'
import { listFile } from './lists.ts'
import { isLostValue } from './private-part.ts'
import { openCase, type OpenedCase, openRow } from './run-record.ts'
import { sheetsIn, type SpokenTurn, spokenIn, summariesIn } from './talk.ts'

export type IsLeftOut = (event: RunEvent, number: number) => boolean

export interface ExportOptions {
  store: Store
  /** With them, the personal data is in the export. Without them it is left out, and each line says so. */
  keys?: RuntimeKeys
  /**
   * Whose personal data is left out, also with the keys. It is asked for each run when its last event for this export is known: a run goes on
   * meanwhile, and what it reads later can decide about what stands there. The events are given without their personal data. That of a newer
   * version's event is left out too: nobody can ask whose it is.
   */
  leftOut?: (runId: string) => Promise<IsLeftOut>
}

export interface ExportCount {
  runs: number
  events: number
  areaEvents: number
  lists: number
  /** So many of the events lack something that the object store has lost: their personal data (`"personalData": "lost"`), or everything that they say (`eventLineWithout`). */
  lostEvents: number
}

/** Few at a time: an event can hold 64 KB of personal data in its row. */
const EVENTS_AT_ONCE = 100

/**
 * Writes the signed lists, the record of the area and the record of every run, or only that of one run or of one case. With `time`: the runs that
 * began then with all their events, also later ones, what happened in the area then, and the lists of then and of these runs. Each line has a
 * `kind`: `list`, `area-event`, `run`, `run-event`, `message`, `summary` or `record-deleted`. The line of a run whose record was deleted says so. When it is deleted while
 * its events are written, `record-deleted` comes after those that were still there. An event whose values the object store has lost has a line that
 * says so, and all others come whole. It waits for `write`, so a slow reader is not flooded.
 */
export async function exportRecords(options: ExportOptions, scope: { areaId: string; runId?: string; caseId?: string; time?: RecordTime }, write: (line: string) => Promise<void> | void): Promise<ExportCount> {
  const { store } = options
  const { areaId, runId, caseId, time } = scope
  const count: ExportCount = { runs: 0, events: 0, areaEvents: 0, lists: 0, lostEvents: 0 }
  const writeLine = (value: Json): Promise<void> | void => write(`${canonicalJson(value)}\n`)

  if (runId === undefined && caseId === undefined) {
    for (let after = 0; ; ) {
      const page = await store.inArea(areaId, (tx) => listRecordLists(tx, { after, limit: 100, ...(time && { time }) }), 'record.export')
      if (page.length === 0) break
      for (const list of page) {
        const runs = await store.inArea(areaId, (tx) => listRunsOfList(tx, list.number), 'record.export')
        await writeLine({ kind: 'list', ...(JSON.parse(new TextDecoder().decode(listFile(areaId, list, runs))) as { [name: string]: Json }) })
        count.lists++
        after = list.number
      }
    }
    for (let after = 0; ; ) {
      const page: AreaEventRow[] = await store.inArea(areaId, (tx) => followAreaEvents(tx, { after, limit: EVENTS_AT_ONCE }), 'record.export')
      if (page.length === 0) break
      for (const event of page) {
        after = event.number
        if (time && !(event.at >= time.from && event.at < time.to)) continue
        await writeLine(areaEventLine(areaId, event))
        count.areaEvents++
      }
    }
  }

  for (let after = ''; ; ) {
    const runs = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { after, limit: 500, ...(runId === undefined ? {} : { runId }), ...(caseId === undefined ? {} : { caseId }), ...(time && { began: time }) }), 'record.export')
    if (runs.length === 0) return count
    for (const run of runs) {
      after = run.runId
      count.runs++
      await writeLine({ kind: 'run', areaId, runId: run.runId, caseId: run.caseId, events: run.number, digest: run.digest, recordDeletedBy: run.deletedBy })
      if (run.deletedBy !== null) continue
      const counted = { events: 0, lostEvents: 0 }
      const failure = await exportRun(options, { areaId, runId: run.runId, caseId: run.caseId }, run.number, counted, writeLine).then(() => null, (err: unknown) => ({ err }))
      count.events += counted.events
      count.lostEvents += counted.lostEvents
      if (!failure && counted.events === run.number) continue
      // its events, or their bytes in the object store, can have gone meanwhile
      const [now] = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { runId: run.runId, limit: 1 }), 'record.export')
      if (now && now.deletedBy !== null) await writeLine({ kind: 'record-deleted', areaId, runId: run.runId, written: counted.events, recordDeletedBy: now.deletedBy })
      else if (failure) throw failure.err
    }
  }
}

/** An event of an area as a line of the record: in an export, and in the stream to the customer's own system. */
export const areaEventLine = (areaId: string, { at, ...event }: AreaEventRow): Json => ({ kind: 'area-event', areaId, at: at.toISOString(), ...event }) as unknown as Json

/**
 * An event of a run as a line. `opened`: with the personal data of the case, as far as its key is there. Null: without it. The line of an event
 * whose form this version does not know has everything that the event has, and says so (`formNotKnown`).
 */
export async function runEventLine(store: Pick<Store, 'load' | 'objects'>, run: Omit<RunScope, 'releaseDigest'>, row: RunEventRow, opened: OpenedCase | null): Promise<Json> {
  const { personalDataDeleted, event, ...kept } = await openRow(store, run, row, opened?.caseKey ?? null)
  const personalData = personalDataDeleted ? { personalData: opened ? (opened.isLost ? 'key lost' : 'deleted') : 'left out' } : {}
  return { kind: 'run-event', key: row.key, ...kept, event: asWritten(event), ...(event.type === 'newer' ? { formNotKnown: true } : {}), ...personalData } as unknown as Json
}

/** The line of an event whose content cannot be given: that it happened, when and by whom, and why nothing more stands there. */
export const eventLineWithout = ({ areaId, runId, caseId }: Omit<RunScope, 'releaseDigest'>, { key, releaseDigest, type, v, number, at, actor, previousDigest, digest }: RunEventRow, problem: 'value_lost' | 'too_large'): Json =>
  ({ kind: 'run-event', key, runId, caseId, releaseDigest, event: { type, v }, areaId, number, at: at.toISOString(), actor: { ...actor }, previousDigest, digest, problem })

/** The events up to the one that the line of the run names as its last. Later ones are for the next export. */
async function exportRun({ store, keys, leftOut }: ExportOptions, run: Omit<RunScope, 'releaseDigest'>, last: number, count: Pick<ExportCount, 'events' | 'lostEvents'>, writeLine: (value: Json) => Promise<void> | void): Promise<void> {
  const open = () => (keys ? store.inArea(run.areaId, (tx) => openCase(keys, tx, run), 'record.export') : null)
  let opened = await open()
  const isLeftOut = keys && leftOut ? await leftOut(run.runId) : null
  const lineOf = async (row: RunEventRow): Promise<Json> => {
    try {
      return await runEventLine(store, run, row, !keys || (isLeftOut !== null && (await isWithout(isLeftOut, store, run, row))) ? null : opened)
    } catch (err) {
      if (!isLostValue(err)) throw err
      // the bytes go too when somebody deletes the record, which the caller looks for, or the personal data of the case. Both can happen while this is written
      const [now] = await store.inArea(run.areaId, (tx) => listRunRecordEnds(tx, { runId: run.runId, limit: 1 }), 'record.export')
      if (!now || now.deletedBy !== null) throw err
      const before = opened
      if (before?.caseKey) opened = await open()
      if (before?.caseKey && !opened?.caseKey) return lineOf(row)
      count.lostEvents++
      try {
        return { ...((await runEventLine(store, run, row, null)) as JsonObject), personalData: 'lost' }
      } catch (error) {
        if (!isLostValue(error)) throw error
        return eventLineWithout(run, row, 'value_lost')
      }
    }
  }
  for (let after = 0; after < last; ) {
    const page = await store.inArea(run.areaId, (tx) => listRunEvents(tx, run.runId, { after, limit: Math.min(EVENTS_AT_ONCE, last - after) }), 'record.export')
    if (page.length === 0) return
    for (const row of page) {
      await writeLine(await lineOf(row))
      after = row.number
      count.events++
    }
  }
  // for whoever may read everything: what was said in a conversation has rules of its own, and no run gives it out
  if (!keys || leftOut) return
  for (const { conversationId, personId, number, upTo, by, at, holds } of await summariesIn(store, run, opened?.caseKey ?? null)) {
    await writeLine({ kind: 'summary', areaId: run.areaId, runId: run.runId, conversation: conversationId, person: personId, number, upTo, by, at: at.toISOString(), ...(holds ? { holds: holds as unknown as Json } : { holds: null, lost: true }) })
  }
  for (const { conversationId, personId, sheet, version, by, at, title, holds } of await sheetsIn(store, run, opened?.caseKey ?? null)) {
    await writeLine({ kind: 'sheet', areaId: run.areaId, runId: run.runId, conversation: conversationId, person: personId, sheet, version, by, at: at.toISOString(), title, ...(holds ? { holds: holds as unknown as Json } : { holds: null, lost: true }) })
  }
  const spoken = await spokenIn(store, run, opened?.caseKey ?? null)
  if (spoken) await writeSpoken(run, spoken, writeLine)
  for (const { at, isLost, ...one } of await opinionsOf(store, run, opened?.caseKey ?? null)) {
    await writeLine({ kind: 'opinion', areaId: run.areaId, runId: run.runId, ...one, at: at.toISOString(), ...(isLost ? { lost: true } : {}) })
  }
  for (const { test, state, madeBy, at, replaced, why, isLost } of await caseTestsOf(store, run, opened?.caseKey ?? null)) {
    await writeLine({ kind: 'case-test', areaId: run.areaId, runId: run.runId, test, state, by: madeBy, at: at.toISOString(), replaced: replaced.flatMap(({ value, isSecret }) => (isSecret ? [] : [value])), ...(why !== null ? { why } : {}), ...(isLost ? { lost: true } : {}) })
  }
}

async function writeSpoken(run: Omit<RunScope, 'releaseDigest'>, { conversationId, personId, number, messages, title }: SpokenTurn, writeLine: (value: Json) => Promise<void> | void): Promise<void> {
  for (const { by, at, text, sources } of messages) {
    const line = { kind: 'message', areaId: run.areaId, runId: run.runId, conversation: conversationId, person: personId, number, by, at: at.toISOString(), text, sources: sources as unknown as Json }
    await writeLine({ ...line, ...(title !== null && by === 'person' ? { title } : {}), ...(text === null ? { lost: true } : {}) })
  }
}

async function isWithout(isLeftOut: IsLeftOut, store: Store, run: Omit<RunScope, 'releaseDigest'>, row: RunEventRow): Promise<boolean> {
  const { event } = await openRow(store, run, row, null)
  return event.type === 'newer' || isLeftOut(event, row.number)
}
