/**
 * A person says something about a page: to whom the file belongs, what has to be held for it, and where it is told. For a file of a case that is the record
 * of its run, with what stood there and what stands there now. A document of a knowledge base belongs to no run: the record of the area says who has looked
 * at which page, and nothing of what stands on it, because more people read that record than the document.
 */
import type { Clock, JsonObject, RunEvent } from '../contracts/index.ts'
import { addAreaEvent, readCaseKey, type RuntimeKeys, type StoredRunRecord } from '../record/index.ts'
import { type AreaTx, getRelease, getRun, holdBaseOfFile, holdRun, wantPagesAgain } from '../store/index.ts'
import { keyToRead, type Owner } from './owner.ts'

export interface ToldParts {
  keys: RuntimeKeys
  record: Pick<StoredRunRecord, 'appendIn'>
  clock: Pick<Clock, 'now'>
}

export interface HeldForPerson {
  /** Null: what was read is deleted, or nothing was. */
  key: Uint8Array | null
  /** As the rows of its pages have it. */
  runId: string | null
  /** For the record of the run, before the page is written: whoever deletes the values of a run holds it first. */
  before(eventKey: string, event: RunEvent): Promise<void>
  /** For the record of the area, as the last thing. Of a page that says something else now, the documents are made again. */
  after(type: 'base.page_corrected' | 'base.page_asked', details: JsonObject): Promise<void>
}

/** Null: the file, its run or its base is not there any more. */
export async function heldFor(tx: AreaTx, { keys, record, clock }: ToldParts, owner: Owner, by: string): Promise<HeldForPerson | null> {
  const actor = { kind: 'person', id: by } as const
  if ('file' in owner) {
    // the base before the page, as everybody who deletes one holds them
    const base = await holdBaseOfFile(tx, owner.file.id)
    const key = base && (await keyToRead(keys, tx, owner))
    if (!base || !key) return null
    return {
      key, runId: null,
      before: () => Promise.resolve(),
      async after(type, details) {
        if (type === 'base.page_corrected') await wantPagesAgain(tx, base, owner.file.id)
        await addAreaEvent(tx, clock, { type, v: 1, actor, details: { base: base.id, file: owner.file.id, ...details } })
      },
    }
  }
  const { areaId, runId, caseId } = owner
  // the run before its pages, as whoever reads them (`page-pieces.ts`) and whoever deletes the values of a run
  const run = (await holdRun(tx, runId)) && (await getRun(tx, runId))
  const release = run && (await getRelease(tx, run.releaseId))
  if (!release) return null
  return {
    key: await readCaseKey(keys, tx, { areaId, caseId }), runId,
    before: async (eventKey, event) => void (await record.appendIn(tx, { scope: { areaId, runId, caseId, releaseDigest: release.digest }, eventKey, actor, event })),
    after: () => Promise.resolve(),
  }
}
