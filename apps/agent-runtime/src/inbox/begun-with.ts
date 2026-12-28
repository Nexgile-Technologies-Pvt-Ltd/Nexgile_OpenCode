/** The files with which a run began and those that its agents have made, as somebody sees them who decides about an action of it. Opening one is `files.content` (`given-file.ts`). */
import { type AreaTx, type FileRow, listFilesBehind, namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id } from '../http/fields.ts'
import { seenInList, SeenInList } from './recognised.ts'

/** The agent whose program has written a file, and the step in which it did. */
export const MadeBy = z.object({ agent: z.string(), step: z.string() })
export const makerOf = ({ step, givenBy }: Pick<FileRow, 'step' | 'givenBy'>): z.input<typeof MadeBy> | null => (step === null ? null : { agent: givenBy.id, step })

export const FileBehind = z.object({
  id: Id,
  name: z.string(),
  type: z.string(),
  size: z.int(),
  /** The name of the person or of the access key; the start, when an event brought it. Null: nobody knows it any more, or an agent has made it. */
  givenBy: z.string().nullable(),
  madeBy: MadeBy.nullable(),
  /** The program that found no virus in it. Null: nobody has looked for viruses. */
  lookedBy: z.string().nullable(),
  ...SeenInList,
})
export type FileBehind = z.input<typeof FileBehind>

export async function filesBehind(tx: AreaTx, runId: string): Promise<FileBehind[]> {
  const files = await listFilesBehind(tx, runId)
  const giver = await giversOf(tx, files)
  const seen = await seenInList(tx, files)
  return files.map((file) => ({ id: file.id, name: file.name, type: file.type, size: file.size, givenBy: giver(file), madeBy: makerOf(file), lookedBy: file.lookedBy, ...seen(file) }))
}

type Given = Pick<FileRow, 'givenBy'>

/** Who handed in each of them, with one question to the database. */
export async function giversOf(tx: AreaTx, files: readonly Given[]): Promise<(file: Given) => string | null> {
  const ids = (kind: FileRow['givenBy']['kind']) => [...new Set(files.flatMap(({ givenBy }) => (givenBy.kind === kind ? [givenBy.id] : [])))]
  const [people, keys] = [ids('person'), ids('api')]
  const names = people.length + keys.length === 0 ? { people: {}, keys: {} } : await namesOfIds(tx, { people, keys })
  return ({ givenBy: { kind, id } }) => (kind === 'agent' ? null : kind === 'event' || kind === 'connection' ? id : ((kind === 'person' ? names.people : names.keys)[id] ?? null))
}
