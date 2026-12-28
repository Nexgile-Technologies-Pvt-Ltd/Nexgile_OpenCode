/** How much was read of the scans and photos among some files (FIL-2), for a list. The words themselves are in `file-pages.ts`. */
import { isUnclear, type PageForm } from '@nexgile/agent-runtime/recognition'
import { type AreaTx, countReadPages, type FileRow, type ReadPageRow } from '@nexgile/agent-runtime/store'
import { plainType } from '@nexgile/agent-spec/file-kinds'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import { z } from 'zod'

/** What was read of the pictures of a file. Null: it has none, or no agent has read it yet. */
export const Recognised = z.object({
  /** Pages of which an agent gets the text, and the words on them. */
  pages: z.int(),
  words: z.int(),
  /** Words that a person has to look at. An agent hears that they are not sure. */
  unsure: z.int(),
  /** Pages on which something stands that nobody could read. */
  unread: z.int(),
})
export type Recognised = z.input<typeof Recognised>

/** `unclear`: something stands there, and an agent hears that it cannot be read. */
export const PageState = z.enum(['read', 'unclear', 'blank', 'failed'])
export type PageState = z.input<typeof PageState>

export const stateOf = (page: Pick<ReadPageRow, 'state' | 'words' | 'unsure' | 'certainty'>): PageState =>
  page.state === 'read' ? (isUnclear(page) ? 'unclear' : 'read') : page.state === 'blank' ? 'blank' : 'failed'

/** By the numbers of the files, with one question to the database. */
async function recognisedIn(tx: AreaTx, files: readonly string[]): Promise<Map<string, Recognised>> {
  const rows = await countReadPages(tx, files)
  return new Map([...rows].flatMap(([id, all]) => {
    const pages = all.filter(({ state }) => state !== 'reading')
    if (pages.length === 0) return []
    const read = pages.filter((page) => stateOf(page) === 'read')
    const sum = (what: 'words' | 'unsure') => read.reduce((so, page) => so + page[what], 0)
    return [[id, { pages: read.length, words: sum('words'), unsure: sum('unsure'), unread: pages.filter((page) => ['unclear', 'failed'].includes(stateOf(page))).length }]]
  }))
}

/** How a page of it is drawn. Null: nothing here draws it, or somebody made it up for a try, and only its text is there. */
export function formOfFile({ told, type, name }: Pick<FileRow, 'told' | 'type' | 'name'>): PageForm | null {
  if (told !== null) return null
  const kind = plainType(type)
  const known = kind === 'application/octet-stream' ? mediaTypeOf(name) : kind
  return known === 'application/pdf' ? 'pdf' : PICTURE_TYPES.includes(known) ? 'picture' : null
}

/** What a list says of a file beside its name and its size. */
export const SeenInList = {
  recognised: Recognised.nullable(),
  /** Its pages can be shown as pictures (`files.page_picture`). */
  hasPictures: z.boolean(),
}
export type SeenInList = Pick<z.input<z.ZodObject<typeof SeenInList>>, 'recognised' | 'hasPictures'>

/** The same for several files, with one question to the database. */
export async function seenInList(tx: AreaTx, files: ReadonlyArray<Pick<FileRow, 'id' | 'told' | 'type' | 'name'>>): Promise<(file: Pick<FileRow, 'id' | 'told' | 'type' | 'name'>) => SeenInList> {
  const read = await recognisedIn(tx, files.map(({ id }) => id))
  return (file) => ({ recognised: read.get(file.id) ?? null, hasPictures: formOfFile(file) !== null })
}
