/** What a judge or a person has written about a run, as it lies in the database: encrypted with the key of its case, and bound to its place. */
import { CannotDecrypt } from '../record/case-keys.ts'
import { closePrivate, openPrivate, PrivatePartLost } from '../record/private-part.ts'
import type { ObjectStore } from '../store/index.ts'

type Place = { areaId: string; runId: string }
/** Who wrote it: a judge about the work of an agent, about a whole conversation or one call of a tool (`piece`), or a person about the run. No event of the record has such a name. */
export type Writer = { agent: string; judge: string } | { piece: string; judge: string } | { person: string }
const placeOf = (writer: Writer): string =>
  'person' in writer ? `quality.mark ${writer.person}` : 'piece' in writer ? `quality.piece ${JSON.stringify([writer.piece, writer.judge])}` : `quality.score ${JSON.stringify([writer.agent, writer.judge])}`
/** The judge, about this piece of work. */
export const writerOf = (piece: string | null, agent: string, judge: string): Writer => (piece === null ? { agent, judge } : { piece, judge })

/** Null: the data of the case is deleted, and nothing about it is written down any more. */
export const closeWords = async (objects: ObjectStore, { areaId, runId }: Place, writer: Writer, key: Uint8Array | null, text: string | null): Promise<Uint8Array | null> =>
  key === null || text === null ? null : await closePrivate(objects, { areaId, runId }, placeOf(writer), key, { text })

/** Null: nobody can read it any more. */
export async function openWords(objects: ObjectStore, { areaId, runId }: Place, writer: Writer, key: Uint8Array | null, bytes: Uint8Array | null): Promise<string | null> {
  if (key === null || bytes === null) return null
  try {
    return (await openPrivate(objects, { areaId, runId }, placeOf(writer), key, bytes)).text as string
  } catch (error) {
    if (error instanceof CannotDecrypt || error instanceof PrivatePartLost) return null
    throw error
  }
}
