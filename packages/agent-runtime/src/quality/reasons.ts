/** What a judge or a person has written about a run, as it lies in the database: encrypted with the key of its case, and bound to its place. */
import { CannotDecrypt } from '../record/case-keys.ts'
import { closePrivate, openPrivate, PrivatePartLost } from '../record/private-part.ts'
import type { ObjectStore } from '../store/index.ts'

type Place = { areaId: string; runId: string }
/** Who wrote it: a judge about the work of an agent, in a round that somebody asked for (`round`) or not, about a whole conversation or one call of a tool (`piece`), or a person about the run, or about what came of it when it was looked at again (`recheck`). No event of the record has such a name. */
export type Writer = { agent: string; judge: string } | { round: string; agent: string; judge: string } | { piece: string; judge: string } | { person: string } | { recheck: string }
const placeOf = (writer: Writer): string => {
  if ('person' in writer) return `quality.mark ${writer.person}`
  if ('recheck' in writer) return `recheck.note ${writer.recheck}`
  if ('piece' in writer) return `quality.piece ${JSON.stringify([writer.piece, writer.judge])}`
  if ('round' in writer) return `quality.round ${JSON.stringify([writer.round, writer.agent, writer.judge])}`
  return `quality.score ${JSON.stringify([writer.agent, writer.judge])}`
}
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
