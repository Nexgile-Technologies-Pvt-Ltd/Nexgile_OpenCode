/** How much was read of some files, for a list: of the scans and photos among them (FIL-2), and what is in the others (FIL-3). The words themselves are in `file-pages.ts`. */
import { containerOf, formOfFile, isUnclear } from '@nexgile/agent-runtime/recognition'
import { papersLeft } from '@nexgile/agent-runtime/gateway'
import { type AreaTx, countPagePieces, countReadPages, type FileRow, readingsOf, type ReadPageRow, usedPapersOf } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { FileDesk } from '../files-part.ts'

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

/** By the numbers of the files, with two questions to the database. A page on which more than its words was found (BLD-4) counts with both together. */
async function recognisedIn(tx: AreaTx, files: readonly string[]): Promise<Map<string, Recognised>> {
  const [rows, found] = await Promise.all([countReadPages(tx, files), countPagePieces(tx, files)])
  return new Map([...rows].flatMap(([id, all]) => {
    const more = new Map(found.get(id)?.map((page) => [page.page, page]))
    const pages = all.filter(({ state }) => state !== 'reading').map((page): Pick<ReadPageRow, 'state' | 'words' | 'unsure' | 'certainty'> => {
      const both = more.get(page.page)
      return both ? { ...both, state: 'read' } : page
    })
    if (pages.length === 0) return []
    const read = pages.filter((page) => stateOf(page) === 'read')
    const sum = (what: 'words' | 'unsure') => read.reduce((so, page) => so + page[what], 0)
    return [[id, { pages: read.length, words: sum('words'), unsure: sum('unsure'), unread: pages.filter((page) => ['unclear', 'failed'].includes(stateOf(page))).length }]]
  }))
}

/** What an agent got of a file, in numbers. */
export const FileReading = z.object({
  /** Null: the agent has the text. Otherwise why there is none, such as `password` or `damaged`. */
  why: z.string().nullable(),
  /** `pages`, `sheets`, `rows`, `formulas`, `slides`, `notes` or `files`. */
  holds: z.array(z.object({ what: z.string(), count: z.int() })),
  /** What the reader has noticed, by its code: `hidden_sheets`, `pictures` that have no text, `cells_left_out`. */
  noticed: z.array(z.object({ code: z.string(), count: z.int() })),
})
export type FileReading = z.input<typeof FileReading>

/** What a list says of a file beside its name and its size. */
export const SeenInList = {
  /** Null: no agent of the case has got it yet. */
  read: FileReading.nullable(),
  recognised: Recognised.nullable(),
  /** Its pages can be shown as pictures (`files.page_picture`). */
  hasPictures: z.boolean(),
  /** Several papers lie in it, and actions of the case took their values out of some of them: the pages of the others. Null: of none so far. */
  papersLeft: z.array(z.object({ from: z.int(), to: z.int() })).nullable(),
}
export type SeenInList = Pick<z.input<z.ZodObject<typeof SeenInList>>, keyof typeof SeenInList>

type Looked = Pick<FileRow, 'id' | 'told' | 'type' | 'name' | 'caseId'> & Partial<Pick<FileRow, 'hasPassword' | 'unlocked'>>
/** Files of Word and PowerPoint are printed for whoever looks at them, where somebody prints them. */
export type Shows = Pick<FileDesk, 'printed'>

export const isPrinted = ({ printed }: Shows, file: Looked): boolean => file.told === null && (file.unlocked?.isPartly ?? file.hasPassword) !== true && printed.typeOf(file) !== null

/** The same for several files, with three questions to the database, and one more when an agent has found several papers in one of them. */
export async function seenInList(tx: AreaTx, shows: Shows, files: readonly Looked[]): Promise<(file: Looked) => SeenInList> {
  const [recognised, readings] = await Promise.all([recognisedIn(tx, files.map(({ id }) => id)), readingsOf(tx, files)])
  const piles = files.filter(({ id }) => readings.get(id)?.holds.some(({ what }) => what === 'documents'))
  const used = piles.length === 0 ? null : await usedPapersOf(tx, piles)
  return (file) => {
    const reading = readings.get(file.id)
    const read = recognised.get(file.id) ?? null
    const papers = used?.get(file.id)
    // whether an archive has a photo in it is known when an agent has got it
    return { read: reading ? { why: reading.why, holds: reading.holds, noticed: reading.noticed } : null, recognised: read, hasPictures: formOfFile(file) !== null || isPrinted(shows, file) || (read !== null && containerOf(file) !== null), papersLeft: papers ? papersLeft(papers.all, papers.used) : null }
  }
}
