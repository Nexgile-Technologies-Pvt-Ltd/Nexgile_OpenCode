/**
 * What was read from the scans and photos among the files of a case (FIL-2), for whoever may open the file (`given-file.ts`): the words of a page with
 * their places, and the page as a picture that is drawn anew. Somebody who works on the case says what a word is when it was read wrongly.
 */
import { NotNow } from '@nexgile/agent-runtime/contracts'
import { type Paper, paperOf, type PrintedForLook } from '@nexgile/agent-runtime/documents'
import { FileLost } from '@nexgile/agent-runtime/files'
import { type Corrected, formOfFile, type KeptWord, type PageOfFile } from '@nexgile/agent-runtime/recognition'
import { keepPages, listPrintsOf, loadFile, namesOfIds } from '@nexgile/agent-runtime/store'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { askedAboutFile, type Found } from './given-file.ts'
import { isPrinted, PageState, stateOf } from './recognised.ts'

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
const papersIn = async (runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<readonly Paper[]> =>
  isPrinted(runtime.files, found.file) ? [{ name: '', inside: null, form: 'pdf', first: 1, count: Infinity, scans: [] }] : runtime.files.papers.of(area, found.file, () => bytesOf(runtime, area, found), signal)

/**
 * The bytes of which the pages of a file are drawn: its own, or those of the PDF that is printed of a file of Word or PowerPoint. Where the Runtime has
 * made a PDF of it, that one is shown, because it is the one that goes out.
 */
async function drawnFrom(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<{ ok: true; bytes: Uint8Array } | Extract<PrintedForLook, { ok: false }> | { ok: false; why: 'away' }> {
  const { file } = found
  if (!isPrinted(runtime.files, file)) {
    const bytes = await bytesOf(runtime, area, found)
    return bytes === null ? { ok: false, why: 'lost' } : { ok: true, bytes }
  }
  const [made] = await runtime.store.inArea(area, (tx) => listPrintsOf(tx, file.id), 'files.printed')
  const bytes = made?.told === null ? await bytesOf(runtime, area, { kind: 'start', file: made }) : null
  if (bytes !== null) return { ok: true, bytes }
  const { printed } = runtime.files
  try {
    const answer = await printed.of(`${area}/${file.id}`, printed.typeOf(file)!, () => bytesOf(runtime, area, found), signal)
    return answer.ok ? { ok: true, bytes: answer.pdf } : answer
  } catch (error) {
    if (error instanceof NotNow) return { ok: false, why: 'away' }
    throw error
  }
}
const isThere = ({ kind, file }: Found): boolean => kind === 'answer' || file.state === 'ready'

/** Those in an archive or on an email. None for a file that is a paper itself. */
export async function papersOf(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<Array<z.input<typeof PaperInFile>>> {
  const papers = isThere(found) && formOfFile(found.file) === null && !isPrinted(runtime.files, found.file) ? await papersIn(runtime, area, found, signal) : []
  return papers.map(({ name, first, count }) => ({ name, first, count }))
}

/** What a file holds never changes, so it is opened once for this question. */
const counts = new WeakMap<Runtime, Map<string, number>>()
const MOST_COUNTS = 5000

/** How many pages a file has that is a paper itself. Null: it is no picture and no PDF, or nobody can open it. `isAway`: the program that prints it gives no answer now. */
export async function countOfPages(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<{ count: number | null; isAway: boolean }> {
  const known = counts.get(runtime) ?? new Map<string, number>()
  counts.set(runtime, known)
  const key = `${area}/${found.file.id}`
  const before = known.get(key)
  if (before !== undefined) return { count: before, isAway: false }
  const form = isPrinted(runtime.files, found.file) ? 'pdf' : formOfFile(found.file)
  const drawn = form && isThere(found) ? await drawnFrom(runtime, area, found, signal) : null
  if (form === null || !drawn?.ok) return { count: null, isAway: drawn?.ok === false && drawn.why === 'away' }
  const count = await runtime.files.shower.count(drawn.bytes, form, signal)
  if (count === null) return { count, isAway: false }
  // a list says from now on how many there are
  if (found.kind === 'start' && found.file.version !== null && found.file.type === TYPES.docx) await runtime.store.inArea(area, (tx) => keepPages(tx, { id: found.file.id, pages: count }), 'files.counted')
  if (known.size >= MOST_COUNTS) known.delete(known.keys().next().value!)
  known.set(key, count)
  return { count, isAway: false }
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
  const drawn = await drawnFrom(runtime, area, found, signal)
  if (!drawn.ok && drawn.why === 'away') throw new HttpError('unavailable', 'The program that shows the pages of such a file gives no answer now. Try again in a moment.', { reason: 'no_printer', headers: { 'retry-after': '15' } })
  if (!drawn.ok) throw drawn.why === 'lost' ? fileLost() : new HttpError('not_found', WHY_NO_PAGES[drawn.why], { reason: 'no_picture' })
  const papers = await papersIn(runtime, area, found, signal)
  if (papers.length === 0) throw new HttpError('not_found', 'No page of this file can be shown as a picture.', { reason: 'no_picture' })
  const at = paperOf(papers, page)
  const shown = at ? await runtime.files.shower.show(drawn.bytes, { form: at.paper.form, inside: at.paper.inside, page: at.page, mostSide }, signal) : { ok: false as const, why: 'broken' as const }
  if (shown.ok) return new Response(shown.bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/webp' } })
  if (shown.why === 'no_room') throw new HttpError('unavailable', 'This machine has no memory left to show a picture. Try again in a moment.', { headers: { 'retry-after': '5' } })
  throw new HttpError('not_found', shown.why === 'broken' ? 'There is no such page, or it is damaged.' : 'This page is too large to be shown. Save the file, and open it with a program of your own.', { reason: shown.why === 'broken' ? 'page_damaged' : 'page_too_large' })
}

const WHY_NO_PAGES: Readonly<Record<'not_here' | 'too_much' | 'broken', string>> = {
  not_here: 'No program that shows the pages of such a file is set up here.',
  too_much: 'The pages of this file took more time or memory than one file may. Save it, and open it with a program of your own.',
  broken: 'The program that shows the pages could not read this file. Save it, and open it with a program of your own.',
}
export const fileLost = (): HttpError => new HttpError('not_found', 'This file is not there any more as it was given.', { reason: 'file_lost' })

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
