/**
 * The record as lines of JSON (RTM-8), for an auditor or another system. It is read page by page and written line by
 * line, so an area with millions of events needs no more memory than a small one.
 */

import type { Json, RunEvent, RunScope } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { type AreaEventRow, followAreaEvents, listRecordLists, listRunEvents, listRunRecordEnds, listRunsOfList, type RunEventRow, type Store } from '../store/index.ts'
import type { RuntimeKeys } from './case-keys.ts'
import { listFile } from './lists.ts'
import { openRow, readCaseKey } from './run-record.ts'

export interface ExportOptions {
  store: Store
  /** With them, the personal data is in the export. Without them it is left out, and each line says so. */
  keys?: RuntimeKeys
  /** The personal data of these events is left out, also with the keys. They are given without it. */
  isLeftOut?: (event: RunEvent) => boolean
}

export interface ExportCount {
  runs: number
  events: number
  areaEvents: number
  lists: number
}

/** Few at a time: an event can hold 64 KB of personal data in its row. */
const EVENTS_AT_ONCE = 100

/**
 * Writes the signed lists, the record of the area and the record of every run, or only that of one run. Each line has a
 * `kind`: `list`, `area-event`, `run` or `run-event`. The line of a run whose record was deleted says so. It waits for `write`, so a slow reader is not flooded.
 */
export async function exportRecords(options: ExportOptions, scope: { areaId: string; runId?: string }, write: (line: string) => Promise<void> | void): Promise<ExportCount> {
  const { store } = options
  const { areaId, runId } = scope
  const count: ExportCount = { runs: 0, events: 0, areaEvents: 0, lists: 0 }
  const writeLine = (value: Json): Promise<void> | void => write(`${canonicalJson(value)}\n`)

  if (runId === undefined) {
    for (let after = 0; ; ) {
      const page = await store.inArea(areaId, (tx) => listRecordLists(tx, { after, limit: 100 }), 'record.export')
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
        await writeLine(areaEventLine(areaId, event))
        count.areaEvents++
        after = event.number
      }
    }
  }

  for (let after = ''; ; ) {
    const runs = await store.inArea(areaId, (tx) => listRunRecordEnds(tx, { after, limit: 500, ...(runId === undefined ? {} : { runId }) }), 'record.export')
    if (runs.length === 0) return count
    for (const run of runs) {
      after = run.runId
      count.runs++
      await writeLine({ kind: 'run', areaId, runId: run.runId, caseId: run.caseId, events: run.number, digest: run.digest, recordDeletedBy: run.deletedBy })
      if (run.deletedBy === null) count.events += await exportRun(options, { areaId, runId: run.runId, caseId: run.caseId }, writeLine)
    }
  }
}

/** An event of an area as a line of the record: in an export, and in the stream to the customer's own system. */
export const areaEventLine = (areaId: string, { at, ...event }: AreaEventRow): Json => ({ kind: 'area-event', areaId, at: at.toISOString(), ...event }) as unknown as Json

/** An event of a run as a line. `opened`: with the personal data of the case, as far as its key is there. Null: without it. */
export async function runEventLine(store: Pick<Store, 'load' | 'objects'>, run: Omit<RunScope, 'releaseDigest'>, row: RunEventRow, opened: { caseKey: Uint8Array | null } | null): Promise<Json> {
  const { personalDataDeleted, ...event } = await openRow(store, run, row, opened?.caseKey ?? null)
  const personalData = personalDataDeleted ? { personalData: opened ? 'deleted' : 'left out' } : {}
  return { kind: 'run-event', key: row.key, ...event, ...personalData } as unknown as Json
}

async function exportRun({ store, keys, isLeftOut }: ExportOptions, run: Omit<RunScope, 'releaseDigest'>, writeLine: (value: Json) => Promise<void> | void): Promise<number> {
  const caseKey = keys ? await store.inArea(run.areaId, (tx) => readCaseKey(keys, tx, run), 'record.export') : null
  let count = 0
  for (let after = 0; ; ) {
    const page = await store.inArea(run.areaId, (tx) => listRunEvents(tx, run.runId, { after, limit: EVENTS_AT_ONCE }), 'record.export')
    if (page.length === 0) return count
    for (const row of page) {
      const isOut = !keys || (isLeftOut !== undefined && isLeftOut((await openRow(store, run, row, null)).event))
      await writeLine(await runEventLine(store, run, row, isOut ? null : { caseKey }))
      after = row.number
      count++
    }
  }
}
