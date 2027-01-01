/** To whom a file with pages belongs, and the key with which what is read on them is encrypted. */
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { keyOf } from '../files/parts.ts'
import { openCaseKey, readCaseKey, type RuntimeKeys, unwrapCaseKey } from '../record/index.ts'
import type { AreaTx, FileRow } from '../store/index.ts'

/** What somebody has said for the field or the knowledge base from which a file is. Left out: nobody has, so what the area says counts. */
interface Wished {
  reading?: ReadingLevel | null
}
export interface OwnerOfFile extends Wished {
  areaId: string
  caseId: string
  runId: string
}
/** A file of a knowledge base belongs to no case. What is read on its pages is encrypted with the key of the file, and goes with it. */
export interface OwnerOfBaseFile extends Wished {
  areaId: string
  file: Pick<FileRow, 'id' | 'dataKey'>
}
export type Owner = OwnerOfFile | OwnerOfBaseFile

const fileKey = (keys: RuntimeKeys, { areaId, file }: OwnerOfBaseFile): Uint8Array | null => file.dataKey && keyOf(keys, areaId, file.id, file.dataKey)

/** Null: what was read is deleted. */
export const keyToRead = async (keys: RuntimeKeys, tx: AreaTx, owner: Pick<OwnerOfFile, 'areaId' | 'caseId'> | OwnerOfBaseFile): Promise<Uint8Array | null> => ('file' in owner ? fileKey(keys, owner) : readCaseKey(keys, tx, owner))

export async function keyToKeep(keys: RuntimeKeys, tx: AreaTx, owner: Owner): Promise<Uint8Array> {
  const key = 'file' in owner ? fileKey(keys, owner) : await openCaseKey(keys, tx, owner, unwrapCaseKey)
  if (key === null) throw new Error(`The ${'file' in owner ? 'file' : 'personal data of this case'} was deleted, so nothing new is kept for it.`)
  return key
}
