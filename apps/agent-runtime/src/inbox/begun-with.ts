/** The files with which a run began and those that its agents and its steps have made, as somebody sees them who decides about an action of it. Opening one is `files.content` (`given-file.ts`). */
import { type AreaTx, type FileRow, listFilesBehind, namesOfIds, OUT_OF_PAGE } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id } from '../http/fields.ts'
import { seenInList, SeenInList, type Shows } from './recognised.ts'

export const MadeBy = z.object({
  /** The agent whose program has written it. Null: a step of the workflow has written it from data. */
  agent: z.string().nullable(),
  step: z.string(),
  /** The template of the package that was filled. */
  template: z.string().nullable(),
  /** Of a picture that a model has made for the agent (FIL-6): which model, and how many dots it has. The file itself says it too, in its metadata. */
  drawn: z.object({ model: z.string(), width: z.int(), height: z.int() }).nullable(),
})

/** How much is in a file that the Runtime has written. Of a page of HTML: what its writer has taken out of it (`script_out`, `address_out`, …). */
export const Holds = z.array(z.object({ what: z.enum(['pages', 'sheets', 'rows', 'slides', ...OUT_OF_PAGE]), count: z.int() }))

export const makerOf = ({ step, givenBy, template, drawn }: Pick<FileRow, 'step' | 'givenBy' | 'template' | 'drawn'>): z.input<typeof MadeBy> | null =>
  step === null ? null : { agent: givenBy.kind === 'agent' ? givenBy.id : null, step, template, drawn: drawn && { model: drawn.model, width: drawn.width, height: drawn.height } }

export const FileBehind = z.object({
  id: Id,
  /** With `other_person` only its ending: `….csv`. */
  name: z.string(),
  type: z.string(),
  size: z.int(),
  /** The name of the person or of the access key; the start, when an event brought it. Null: nobody knows it any more, or an agent or a step has made it. */
  givenBy: z.string().nullable(),
  madeBy: MadeBy.nullable(),
  /** Of a file that the Runtime has written: one with the same name in the same case is its next version. Null for every other file. */
  version: z.int().nullable(),
  /** The version that has come after it. It is here all the same when the action gets exactly this one. */
  newer: Id.nullable(),
  /** Of a file that the Runtime has written. Null: nobody has counted it yet. */
  holds: Holds.nullable(),
  /** The program that found no virus in it. Null: nobody has looked for viruses. */
  lookedBy: z.string().nullable(),
  /**
   * `other_person`: it rests on what was read with the own access of a person, so only they and auditors open it. When the action gets this file, whoever decides opens it all the same.
   * `opened`: a step has decrypted what is in it, and the area does not say that the people who are asked read that.
   */
  values: z.enum(['shown', 'other_person', 'opened']),
  ...SeenInList,
})
export type FileBehind = z.input<typeof FileBehind>

/** With every version of what was written: `filesShown` says which of them somebody sees who decides about one action. */
export async function filesBehind(tx: AreaTx, shows: Shows, runId: string): Promise<FileBehind[]> {
  const files = await listFilesBehind(tx, runId)
  const giver = await giversOf(tx, files)
  const seen = await seenInList(tx, shows, files)
  return files.map((file) => ({ id: file.id, name: file.name, type: file.type, size: file.size, givenBy: giver(file), madeBy: makerOf(file), version: file.version, newer: file.newer, holds: file.holds, lookedBy: file.lookedBy, values: file.opened === null ? 'shown' : 'opened', ...seen(file) }))
}

type Given = Pick<FileRow, 'givenBy'>

/** Who handed in each of them, with one question to the database. */
export async function giversOf(tx: AreaTx, files: readonly Given[]): Promise<(file: Given) => string | null> {
  const ids = (kind: FileRow['givenBy']['kind']) => [...new Set(files.flatMap(({ givenBy }) => (givenBy.kind === kind ? [givenBy.id] : [])))]
  const [people, keys] = [ids('person'), ids('api')]
  const names = people.length + keys.length === 0 ? { people: {}, keys: {} } : await namesOfIds(tx, { people, keys })
  return ({ givenBy: { kind, id } }) => (kind === 'agent' || kind === 'workflow' ? null : kind === 'event' || kind === 'connection' ? id : ((kind === 'person' ? names.people : names.keys)[id] ?? null))
}
