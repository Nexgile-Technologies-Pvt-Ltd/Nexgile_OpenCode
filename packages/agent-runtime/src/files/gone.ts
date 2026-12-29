/** Deletes the bytes of files that nobody may have any more: their time is over, somebody has deleted them, or the personal data of their case was deleted. After a stop, the next call goes on. */
import { forgetAnswerFile, forgetFile, listGoneAnswerFiles, listGoneFiles, type Store } from '../store/index.ts'

/** Everything about a file lies here. */
export const folderOfFile = (areaId: string, id: string): string => `${areaId}/files/${id}/`

export async function forgetOne(store: Store, areaId: string, id: string): Promise<void> {
  await store.objects.deleteUnder(folderOfFile(areaId, id))
  await store.inArea(areaId, (tx) => forgetFile(tx, id), 'files.forget')
}

/** Returns how many. One that cannot be deleted now holds up no other: its error comes at the end, and the next call tries it again. */
export async function forgetGoneFiles(store: Store, areaId: string): Promise<number> {
  let count = 0
  const failed: unknown[] = []
  const each = async <T extends { id: string }>(list: (after: string) => Promise<T[]>, forget: (one: T) => Promise<void>): Promise<void> => {
    for (let after = ''; ; ) {
      const gone = await list(after)
      if (gone.length === 0) return
      for (const one of gone) {
        try {
          await forget(one)
          count++
        } catch (error) {
          failed.push(error)
          // a store that is away does not come back between two files
          if (failed.length === MOST_FAILED) throw error
        }
      }
      after = gone.at(-1)!.id
    }
  }
  await each((after) => store.inArea(areaId, async (tx) => (await listGoneFiles(tx, { after })).map((id) => ({ id })), 'files.gone'), ({ id }) => forgetOne(store, areaId, id))
  await each((after) => store.inArea(areaId, (tx) => listGoneAnswerFiles(tx, { after }), 'files.gone'), async ({ id, runId, digest, isShared }) => {
    if (!isShared) await store.objects.delete(`${areaId}/runs/${runId}/${digest}`)
    await store.inArea(areaId, (tx) => forgetAnswerFile(tx, id), 'files.forget')
  })
  if (failed.length > 0) throw failed[0]
  return count
}
const MOST_FAILED = 5
