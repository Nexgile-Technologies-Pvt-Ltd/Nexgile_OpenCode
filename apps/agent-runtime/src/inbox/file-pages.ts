/**
 * What was read from the scans and photos among the files of a case (FIL-2), for whoever may open the file (`given-file.ts`): the words of a page with
 * their places, and the page as a picture that is drawn anew. Somebody who works on the case says what a word is when it was read wrongly.
 */
import { FileLost } from '@nexgile/agent-runtime/files'
import { type Paper, paperOf } from '@nexgile/agent-runtime/documents'
import { type Corrected, formOfFile, type KeptWord, type PageOfFile } from '@nexgile/agent-runtime/recognition'
import { loadFile, namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { askedAboutFile, type Found } from './given-file.ts'
import { PageState, stateOf } from './recognised.ts'

const Word = z.object({
  /** Its place in the order in which a person reads the page. The first one is 1. */
  number: z.int(),
  /** Empty: a person has said that no word stands there. */
  text: z.string(),
  /** The middle of the word in the dots of the page, and its size. It is turned around its middle by the `angle` of the page. */
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  isSure: z.boolean(),
  /** A person has looked at it. `was`: what the program has read there. */
  corrected: z.object({ was: z.string(), by: z.string().nullable(), at: Time }).nullable(),
})
export const FilePageSummary = z.object({ page: z.int(), state: PageState, words: z.int(), unsure: z.int() })
/** A photo, a scan or a PDF in an archive or on an email. */
export const PaperInFile = z.object({
  /** Its way in the file, such as `photos/1.jpg`. */
  name: z.string(),
  /** The number of its first page among the pages of the file. */
  first: z.int(),
  count: z.int(),
})
export const FilePage = FilePageSummary.extend({
  /** Of the page, in the dots in which the places of the words are. */
  width: z.number(),
  height: z.number(),
  /** By how many degrees the text lies turned to the right. */
  angle: z.number(),
  /** In the order in which a person reads them. Each has its cells, and each cell its words. */
  lines: z.array(z.array(z.array(Word))),
  /** Whether the caller can say what a word is. */
  mayCorrect: z.boolean(),
})
type FilePage = z.input<typeof FilePage>

const ownerOf = (area: string, { file }: Found) => (file.runId === null || file.caseId === null ? null : { areaId: area, runId: file.runId, caseId: file.caseId })

/** The pages that were read as pictures, in their order. */
export async function pagesOf(runtime: Runtime, area: string, found: Found): Promise<PageOfFile[]> {
  const owner = ownerOf(area, found)
  return owner ? [...(await runtime.files.pages.kept(owner, found.file.id)).values()] : []
}
export const summaryOf = (page: PageOfFile): z.input<typeof FilePageSummary> => ({ page: page.page, state: stateOf(page), words: page.words, unsure: page.unsure })

/** The photos, scans and PDFs in the file, or the file itself. None: no page of it can be shown. */
const papersIn = (runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<readonly Paper[]> => runtime.files.papers.of(area, found.file, () => bytesOf(runtime, area, found), signal)
const isThere = ({ kind, file }: Found): boolean => kind === 'answer' || file.state === 'ready'

/** Those in an archive or on an email. None for a file that is a paper itself. */
export async function papersOf(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<Array<z.input<typeof PaperInFile>>> {
  const papers = isThere(found) && formOfFile(found.file) === null ? await papersIn(runtime, area, found, signal) : []
  return papers.map(({ name, first, count }) => ({ name, first, count }))
}

/** What a file holds never changes, so it is opened once for this question. */
const counts = new WeakMap<Runtime, Map<string, number>>()
const MOST_COUNTS = 5000

/** How many pages a file has that is a paper itself. Null: it is no picture and no PDF, or nobody can open it. */
export async function countOfPages(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<number | null> {
  const known = counts.get(runtime) ?? new Map<string, number>()
  counts.set(runtime, known)
  const key = `${area}/${found.file.id}`
  const before = known.get(key)
  if (before !== undefined) return before
  const form = formOfFile(found.file)
  const bytes = form && isThere(found) ? await bytesOf(runtime, area, found) : null
  if (form === null || bytes === null) return null
  const count = await runtime.files.shower.count(bytes, form, signal)
  if (count === null) return null
  if (known.size >= MOST_COUNTS) known.delete(known.keys().next().value!)
  known.set(key, count)
  return count
}

export async function viewOfPage(runtime: Runtime, area: string, page: PageOfFile, mayCorrect: boolean): Promise<FilePage> {
  const { width = 0, height = 0, angle = 0, lines = [] } = page.content ?? {}
  const people = [...new Set(lines.flat(2).flatMap(({ corrected }) => corrected?.by ?? []))]
  const names = people.length === 0 ? {} : (await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people }), 'files.who')).people
  let number = 0
  const view = ({ text, x, y, w, h, isSure, corrected }: KeptWord) => ({ number: ++number, text, x, y, w, h, isSure, corrected: corrected ? { was: corrected.was, by: names[corrected.by] ?? null, at: new Date(corrected.at) } : null })
  return { ...summaryOf(page), width, height, angle, lines: lines.map((cells) => cells.map((cell) => cell.map(view))), mayCorrect: mayCorrect && page.content !== null }
}

/** A person who works on the case: an operator, and whoever is asked something that names the file or has given it with an answer. An auditor only looks. */
export async function mayCorrect(runtime: Runtime, area: string, caller: Caller, found: Found): Promise<boolean> {
  if (caller.kind !== 'person' || found.file.runId === null) return false
  return rolesOf(caller, area).has('operator') || (await askedAboutFile(runtime, area, caller.id, found))
}

export const correctWord = async (runtime: Runtime, area: string, by: string, found: Found, word: { page: number; word: number; was: string; since: string | null; now: string }): Promise<Corrected> => {
  const owner = ownerOf(area, found)
  return owner ? runtime.files.corrections.correct(owner, { fileId: found.file.id, by, ...word }) : { kind: 'unknown' }
}

export async function pictureOfPage(runtime: Runtime, area: string, found: Found, page: number, mostSide: number, signal: AbortSignal): Promise<Response> {
  const bytes = await bytesOf(runtime, area, found)
  if (bytes === null) throw new HttpError('not_found', 'This file is not there any more as it was given.', { reason: 'file_lost' })
  const papers = await papersIn(runtime, area, found, signal)
  if (papers.length === 0) throw new HttpError('not_found', 'No page of this file can be shown as a picture.', { reason: 'no_picture' })
  const at = paperOf(papers, page)
  const shown = at ? await runtime.files.shower.show(bytes, { form: at.paper.form, inside: at.paper.inside, page: at.page, mostSide }, signal) : { ok: false as const, why: 'broken' as const }
  if (shown.ok) return new Response(shown.bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/webp' } })
  if (shown.why === 'no_room') throw new HttpError('unavailable', 'This machine has no memory left to show a picture. Try again in a moment.', { headers: { 'retry-after': '5' } })
  throw new HttpError('not_found', shown.why === 'broken' ? 'There is no such page, or it is damaged.' : 'This page is too large to be shown. Save the file, and open it with a program of your own.', { reason: shown.why === 'broken' ? 'page_damaged' : 'page_too_large' })
}

/** Null: they are lost. */
export async function bytesOf({ store, files }: Runtime, area: string, { kind, file }: Found): Promise<Uint8Array | null> {
  if (kind === 'answer') return loadFile(store.objects, area, file)
  if (file.state !== 'ready') throw new HttpError('conflict', 'Nobody has looked into this file yet, or it was refused. Nobody gets it.', { reason: 'file_not_ready' })
  try {
    return Buffer.concat(await Array.fromAsync(files.read(area, file)))
  } catch (err) {
    if (err instanceof FileLost) return null
    throw err
  }
}
