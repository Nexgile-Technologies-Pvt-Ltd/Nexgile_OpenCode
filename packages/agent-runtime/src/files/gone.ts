/** Deletes the bytes of files that nobody may have any more: their time is over, or the personal data of their case was deleted. After a stop, the next call goes on. */
import { forgetFile, listGoneFiles, type Store } from '../store/index.ts'

/** Everything about a file lies here. */
export const folderOfFile = (areaId: string, id: string): string => `${areaId}/files/${id}/`

export async function forgetOne(store: Store, areaId: string, id: string): Promise<void> {
  await store.objects.deleteUnder(folderOfFile(areaId, id))
  await store.inArea(areaId, (tx) => forgetFile(tx, id), 'files.forget')
}

/** Returns how many. */
export async function forgetGoneFiles(store: Store, areaId: string): Promise<number> {
  let count = 0
  for (let after = ''; ; ) {
    const gone = await store.inArea(areaId, (tx) => listGoneFiles(tx, { after }), 'files.gone')
    if (gone.length === 0) return count
    for (const id of gone) await forgetOne(store, areaId, id)
    count += gone.length
    after = gone.at(-1)!
  }
}
