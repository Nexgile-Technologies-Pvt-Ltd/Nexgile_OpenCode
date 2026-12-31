/** The files that come with a message. The person has handed them in before (FIL-1), and from then on they belong to the case of the conversation. */
import { MOST_FILES } from '../agent-step/index.ts'
import { fileProblems, type FilePlace, type Files, isWaiting, sameFile } from '../files/index.ts'
import { type FileRow, sha256 } from '../store/index.ts'
import type { SaidFile } from './texts.ts'
import type { TalkRefused, TalkRequest } from './types.ts'

/** What people hand in, and the areas that take it. */
export type FilesOfPeople = Pick<Files, 'whenAllLookedAt' | 'sizesOf'> & { isOn(areaId: string): boolean }

/** So long a message waits until somebody has looked at its files. */
const LOOK_MS = 10_000

export interface Handed {
  ids: string[]
  /** Those of them that this person gave, after a look. */
  found: Map<string, FileRow>
  /** Why they cannot come with a message. Null: they can. */
  refusal: TalkRefused | null
}
const NONE: Handed = { ids: [], found: new Map(), refusal: null }

export async function handedIn(files: FilesOfPeople | undefined, { areaId, person, files: given = [] }: Pick<TalkRequest, 'areaId' | 'person' | 'files'>): Promise<Handed> {
  const ids = [...new Set(given)]
  if (ids.length === 0) return NONE
  const refuse = (refusal: Omit<TalkRefused, 'kind'>): Handed => ({ ids, found: new Map(), refusal: { kind: 'refused', ...refusal } })
  if (!files?.isOn(areaId)) return refuse({ reason: 'files_wrong', message: 'This area takes no files in conversations.' })
  if (ids.length > MOST_FILES) return refuse({ reason: 'files_wrong', message: `At most ${MOST_FILES} files come with one message.` })
  const found = await files.whenAllLookedAt(areaId, ids, { kind: 'person', id: person.id }, LOOK_MS)
  const places = ids.map((id, index): FilePlace => ({ path: ['files', index], id, types: undefined, maxBytes: null }))
  const fields = fileProblems(places, found, files.sizesOf(areaId)).map(({ path, code, message }) => ({ field: path.join('.'), code, message }))
  if (fields[0]) return { ids, found, refusal: { kind: 'refused', reason: 'files_wrong', message: fields[0].message, fields } }
  if (isWaiting(places, found)) return { ids, found, refusal: { kind: 'refused', reason: 'files_wait', message: 'Nobody has looked for viruses in these files yet. Send the message again in a moment.' } }
  return { ids, found, refusal: null }
}

/** As they stand in the message. */
export const saidFiles = ({ ids, found }: Handed): SaidFile[] => ids.flatMap((id) => {
  const file = found.get(id)
  return file ? [{ id, name: file.name, type: file.type, size: file.size, ...(file.link?.stays && { staysIn: file.link.title }) }] : []
})

/** SHA-256 of what the person sends, by which the same message is known again. The same file has another number each time that it is handed in. Null: nobody can say it, because one of them is not here any more. */
export function digestOf(text: string, { ids, found }: Handed): string | null {
  if (ids.length === 0) return sha256(text)
  const digests = ids.map((id) => {
    const file = found.get(id)
    return file ? sameFile(file) : null
  })
  return digests.includes(null) ? null : sha256(JSON.stringify([text, ...digests]))
}

/** For the rows of the files: where each of them stands in the message. */
export const placesOf = ({ ids }: Handed): Array<{ id: string; field: string }> => ids.map((id, index) => ({ id, field: `files.${index + 1}` }))
