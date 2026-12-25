/** What the record needs once an hour (RTM-8): the signed lists and their copies, and the end of what is too old. */

import type { RecordProblem } from './chain.ts'
import { cleanUp, deleteOldRecords, type DeletionOptions, type ForgettingEngine } from './deletion.ts'
import { RecordLists, type RecordListsOptions } from './lists.ts'

export interface KeptRecords {
  /** The numbers of the new signed lists. */
  lists: number[]
  copied: number
  deletedRuns: number
  problems: RecordProblem[]
}

/** Does it for one area. Several programs may do it at the same moment. `ending`: the program ends, and the rest waits for the next one. */
export async function keepRecords(options: RecordListsOptions & DeletionOptions & { engine: ForgettingEngine }, areaId: string, ending?: AbortSignal): Promise<KeptRecords> {
  const recordLists = new RecordLists(options)
  const { lists, problems } = await recordLists.sign(areaId, ending)
  // the copies come first: they are made also when the deletion fails
  let copied = await recordLists.copy(areaId)
  if (ending?.aborted) return { lists, copied, deletedRuns: 0, problems }
  // a record that is wrong is not on the list, so it is not deleted either: somebody has to look at it
  const deletedRuns = await deleteOldRecords(options, areaId)
  if (deletedRuns > 0) {
    // the line about the deletion is signed at once
    lists.push(...(await recordLists.sign(areaId)).lists)
    copied += await recordLists.copy(areaId)
  }
  await cleanUp(options, areaId)
  return { lists, copied, deletedRuns, problems }
}
