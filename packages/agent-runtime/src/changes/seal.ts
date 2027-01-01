/** Whether the record of what people changed in an area is as it was written (SEE-6): each event of it, its signed lists, and the seal of each change of a setting. It only reads. */
import { checkSeal } from '../area-settings/seal.ts'
import type { Clock } from '../contracts/index.ts'
import { type CheckOptions, type RecordProblemCode, type RuntimeKeys, verifyOwnRecord } from '../record/index.ts'
import { type AreaTx, followAreaEvents, listSettingsFrom } from '../store/index.ts'

const PAGE = 500

export interface ChangesSeal {
  checkedAt: Date
  /** Of the record of the area, and how many of them no signed list covers yet. */
  events: number
  notListed: number
  /** The newest signed list. Null: there is none yet. */
  signed: { number: number; at: Date } | null
  /** Changes of settings whose seal was looked at. */
  changes: number
  /**
   * The first thing that is not as it was written. `event`: with this number in the record of the area. `list`: a signed list. `change`: of a setting.
   * `at`: when it happened, or null when it is gone. Null: everything is right.
   */
  broken: { what: 'event' | 'list' | 'change'; number: number; why: RecordProblemCode; at: Date | null } | null
  /** Nothing is wrong, and only a newer version of the Runtime can say that all is right. */
  isNewer: boolean
}

async function firstWrongChange(options: CheckOptions, keys: RuntimeKeys, areaId: string): Promise<{ changes: number; wrong: { number: number; at: Date | null } | null }> {
  let changes = 0
  for (;;) {
    const page = await options.store.inArea(areaId, (tx) => listSettingsFrom(tx, changes, PAGE), 'changes.seal')
    for (const row of page) {
      changes++
      // the numbers have no gap: a row that somebody took away is missing here
      if (row.number !== changes || checkSeal(keys, areaId, row) === 'wrong') return { changes, wrong: { number: changes, at: row.number === changes ? row.at : null } }
    }
    if (page.length < PAGE) return { changes, wrong: null }
  }
}

const timeOfEvent = async (tx: AreaTx, number: number): Promise<Date | null> => {
  const [row] = await followAreaEvents(tx, { after: number - 1, limit: 1 })
  return row?.number === number ? row.at : null
}

export async function checkChanges(options: CheckOptions & { clock: Pick<Clock, 'now'>; keys: RuntimeKeys }, areaId: string): Promise<ChangesSeal> {
  const { store, clock, keys } = options
  const [{ problem, ...own }, { changes, wrong }] = [await verifyOwnRecord(options, areaId), await firstWrongChange(options, keys, areaId)]
  const result = { checkedAt: clock.now(), ...own, changes, isNewer: problem?.code === 'newer', broken: null }
  if (problem && problem.code !== 'newer') {
    const isList = problem.code.startsWith('list_') || problem.code === 'key_unknown' || problem.code.startsWith('copy_')
    const number = problem.number ?? 0
    return { ...result, broken: { what: isList ? 'list' : 'event', number, why: problem.code, at: isList ? null : await store.inArea(areaId, (tx) => timeOfEvent(tx, number), 'changes.seal') } }
  }
  return wrong ? { ...result, broken: { what: 'change', number: wrong.number, why: 'changed', at: wrong.at } } : result
}
