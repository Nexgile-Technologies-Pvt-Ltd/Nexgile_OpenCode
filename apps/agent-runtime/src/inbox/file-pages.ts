/**
 * What was read from the scans and photos among the files of a case (FIL-2), for whoever may open the file (`given-file.ts`): the words of a page with
 * their places, and the page as a picture that is drawn anew. Somebody who works on the case says what a word is when it was read wrongly. The same for
 * the files of a knowledge base (`readable-file.ts`), where whoever changes its documents says so.
 */
import { NotNow } from '@nexgile/agent-runtime/contracts'
import { type Paper, paperOf, type PrintedForLook } from '@nexgile/agent-runtime/documents'
import type { GivenBytes } from '@nexgile/agent-runtime/own-process'
import { beginOf, isGone, isLinked } from '@nexgile/agent-runtime/files'
import { type Corrected, formOfFile, type KeptWord, linesOfPage, type Owner, type OwnerOfFile, type PageOfFile, type PagesAsked, type PieceContent, type PieceCorrected, usedOf } from '@nexgile/agent-runtime/recognition'
import { asOpened, keepPages, listPrintsOf, loadFile, namesOfIds } from '@nexgile/agent-runtime/store'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { askedAboutFile, fileIsShut, type Found, isShut } from './given-file.ts'
import { FoundOnPage, foundOnPage, foundSummary, FoundSummary } from './page-found.ts'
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
  /** Something that was found on the page says it, such as the note by hand in its place, so an agent does not get this word, and nobody has to look at it. */
  isReplaced: z.boolean(),
  /** A person has looked at it. `was`: what the program has read there. */
  corrected: z.object({ was: z.string(), by: z.string().nullable(), at: Time }).nullable(),
})
export const FilePageSummary = z.object({ page: z.int(), state: PageState, words: z.int(), unsure: z.int(), /** Everything else that was looked for on it. */ found: FoundSummary })
/** A photo, a scan or a PDF in an archive, or on an email or another PDF. */
export const PaperInFile = z.object({
  /** Its way in the file, such as `photos/1.jpg`. Empty: the PDF itself, to which the others are attached. */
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
  /** Everything that was found beside the words: what is written by hand, tables, formulas, charts, stamps and more. Null: nobody wants more than the words. */
  everything: FoundOnPage.nullable(),
  /** The page as an agent gets it, line by line. */
  text: z.array(z.string()),
  /** Whether the caller can say what a word or a thing on the page is. */
  mayCorrect: z.boolean(),
})
type FilePage = z.input<typeof FilePage>

const caseOf = (area: string, { file }: Found): OwnerOfFile | null => (file.runId === null || file.caseId === null ? null : { areaId: area, runId: file.runId, caseId: file.caseId, reading: file.reading })
const ownerOf = (area: string, found: Found): Owner | null => (found.kind === 'start' && found.ofBase ? { areaId: area, file: found.file, reading: found.file.reading } : caseOf(area, found))

/** The pages that were read as pictures, in their order. */
export async function pagesOf(runtime: Runtime, area: string, found: Found): Promise<PageOfFile[]> {
  const owner = ownerOf(area, found)
  return owner ? [...(await runtime.files.pages.kept(owner, found.file.id)).values()] : []
}
export const summaryOf = (page: PageOfFile): z.input<typeof FilePageSummary> => ({ page: page.page, state: stateOf(page), words: page.words, unsure: page.unsure, found: foundSummary(page) })

/** The photos, scans and PDFs in the file, or the file itself. None: no page of it can be shown. */
export const papersIn = async (runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<readonly Paper[]> =>
  isPrinted(runtime.files, found.file) ? [{ name: '', inside: null, form: 'pdf', first: 1, count: Infinity, scans: [] }] : runtime.files.papers.of(area, found.file, () => openedOf(runtime, area, found), signal)

/**
 * The bytes of which the pages of a file are drawn: its own, or those of the PDF that is printed of a file of Word or PowerPoint. Where the Runtime has
 * made a PDF of it, that one is shown, because it is the one that goes out.
 */
async function drawnFrom(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<{ ok: true; bytes: GivenBytes } | Extract<PrintedForLook, { ok: false }> | { ok: false; why: 'away' }> {
  const { file } = found
  if (!isPrinted(runtime.files, file)) {
    const bytes = await openedOf(runtime, area, found)
    return bytes === null ? { ok: false, why: 'lost' } : { ok: true, bytes }
  }
  const [made] = await runtime.store.inArea(area, (tx) => listPrintsOf(tx, file.id), 'files.printed')
  const bytes = made?.told === null ? await bytesOf(runtime, area, { ...found, kind: 'start', file: made }) : null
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

/** Those in an archive or on an email, and a PDF with those that are attached to it. None for every other file that is a paper itself. */
export async function papersOf(runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<Array<z.input<typeof PaperInFile>>> {
  const papers = isThere(found) && formOfFile(found.file) !== 'picture' && !isPrinted(runtime.files, found.file) ? await papersIn(runtime, area, found, signal) : []
  return papers.length === 1 && papers[0]!.name === '' ? [] : papers.map(({ name, first, count }) => ({ name, first, count }))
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
  const { content, pieces } = page
  // of a page that the first reading could not read, there is only what the second one has found
  const { width, height, angle } = content ?? pieces?.found ?? { width: 0, height: 0, angle: 0 }
  const lines = content?.lines ?? []
  const people = [...new Set([...lines.flat(2), ...(pieces?.found?.pieces ?? [])].flatMap(({ corrected }) => corrected?.by ?? []))]
  const names = people.length === 0 ? {} : (await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people }), 'files.who')).people
  const used = pieces?.found ? usedOf(content, pieces.found) : null
  const isHeldBack = pieces?.state === 'open' && !pieces.isBusy && (await runtime.stops.covering({ areaId: area })) !== null
  let number = 0
  const view = (word: KeptWord) => {
    const { text, x, y, w, h, isSure, corrected } = word
    return { number: ++number, text, x, y, w, h, isSure, isReplaced: used !== null && text !== '' && !used.words.has(word), corrected: corrected ? { was: corrected.was, by: names[corrected.by] ?? null, at: new Date(corrected.at) } : null }
  }
  return {
    ...summaryOf(page), width, height, angle, lines: lines.map((cells) => cells.map((cell) => cell.map(view))),
    everything: pieces ? foundOnPage(runtime, area, isHeldBack ? { ...pieces, why: 'stopped' } : pieces, { width, used: used?.pieces ?? null }, (person) => names[person] ?? null) : null, text: linesOfPage(page), mayCorrect: mayCorrect && (content !== null || (pieces?.found ?? null) !== null),
  }
}

/**
 * A person who works on the case: an operator, and whoever is asked something that names the file or has given it with an answer. An auditor only looks. Of a
 * knowledge base: whoever changes its documents.
 */
export async function mayCorrect(runtime: Runtime, area: string, caller: Caller, found: Found): Promise<boolean> {
  if (found.kind === 'start' && found.ofBase) return caller.kind === 'person' && found.ofBase.mayChange
  if (caller.kind !== 'person' || found.file.runId === null) return false
  return rolesOf(caller, area).has('operator') || (await askedAboutFile(runtime, area, caller.id, found))
}

export const correctWord = async (runtime: Runtime, area: string, by: string, found: Found, word: { page: number; word: number; was: string; since: string | null; now: string }): Promise<Corrected> => {
  const owner = ownerOf(area, found)
  return owner ? runtime.files.corrections.correct(owner, { fileId: found.file.id, by, ...word }) : { kind: 'unknown' }
}

export const correctPiece = async (runtime: Runtime, area: string, by: string, found: Found, piece: { page: number; piece: number; was: PieceContent; since: string | null; now: PieceContent | null }): Promise<PieceCorrected> => {
  const owner = ownerOf(area, found)
  return owner ? runtime.files.pieceCorrections.correct(owner, { fileId: found.file.id, by, ...piece }) : { kind: 'unknown' }
}

/** Somebody says how much is read of the file from now on, or wants one page read with everything on it. The pages are read at once, and nobody waits for them. */
export async function askForReading(runtime: Runtime, area: string, by: string, found: Found, what: { was: ReadingLevel | null; level: ReadingLevel } | { page: number }): Promise<PagesAsked> {
  const { asks } = runtime.files
  const fileId = found.file.id
  const [owner, ofCase] = [ownerOf(area, found), caseOf(area, found)]
  const asked = 'page' in what ? owner && (await asks.page(owner, { fileId, by, ...what })) : ofCase && (await asks.level(ofCase, { fileId, by, ...what }))
  if (asked === null) return { kind: 'unknown' }
  if (asked.kind === 'done' && asked.pages > 0) runtime.readPagesNext(area, fileId)
  return asked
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
  if (shown.why === 'no_room') throw new HttpError('unavailable', 'This machine has no memory left to show a picture. Try again in a moment.', { reason: 'no_memory', headers: { 'retry-after': '5' } })
  throw new HttpError('not_found', shown.why === 'broken' ? 'There is no such page, or it is damaged.' : 'This page is too large to be shown. Save the file, and open it with a program of your own.', { reason: shown.why === 'broken' ? 'page_damaged' : 'page_too_large' })
}

const WHY_NO_PAGES: Readonly<Record<'not_here' | 'too_much' | 'broken', string>> = {
  not_here: 'No program that shows the pages of such a file is set up here.',
  too_much: 'The pages of this file took more time or memory than one file may. Save it, and open it with a program of your own.',
  broken: 'The program that shows the pages could not read this file. Save it, and open it with a program of your own.',
}
const refuseNotReady = (): never => {
  throw new HttpError('conflict', 'Nobody has looked into this file yet, or it was refused. Nobody gets it.', { reason: 'file_not_ready' })
}
export const fileLost = (): HttpError => new HttpError('not_found', 'This file is not there any more as it was given.', { reason: 'file_lost' })

/** The file for a process that asks for the places that it needs. Whoever finds out then that the bytes are gone rejects with `FileLost`, which a person hears as `fileLost`. */
export async function openedOf({ store, files }: Runtime, area: string, found: Found): Promise<GivenBytes | null> {
  if (isShut(found)) throw fileIsShut()
  if (found.kind === 'answer') return loadFile(store.objects, area, found.file)
  return found.file.state === 'ready' ? files.opened(area, asOpened(found.file)) : refuseNotReady()
}
/** Of a long text that lies elsewhere. A person reads much less of it before they open it there. */
const MOST_OF_A_LOOK = 2 * 1024 * 1024
/**
 * For a look into the file. Of a long text that stays in the system in which it lies (STP-7), only the beginning is fetched, and `isWhole` is false. `work` ends
 * before somebody asks there whether the file was still the same one.
 */
export async function lookedInto<T>(runtime: Runtime, area: string, found: Found, isText: boolean, work: (bytes: GivenBytes, isWhole: boolean) => Promise<T>): Promise<T> {
  const bytes = await openedOf(runtime, area, found)
  if (bytes === null) throw fileLost()
  if (!isLinked(bytes)) return work(bytes, true)
  const begin = isText ? await beginOf(bytes, MOST_OF_A_LOOK) : null
  const result = await work(begin?.bytes ?? bytes, begin === null || begin.note === null)
  await bytes.settled()
  return result
}
/** All of what is read of it, at once: of a file that came with a password, the open one. Null: they are lost. */
export async function bytesOf({ store, files }: Runtime, area: string, found: Found): Promise<Uint8Array | null> {
  const { kind, file } = found
  if (isShut(found)) throw fileIsShut()
  if (kind === 'answer') return loadFile(store.objects, area, file)
  if (file.state !== 'ready') return refuseNotReady()
  try {
    return Buffer.concat(await Array.fromAsync(files.read(area, asOpened(file))))
  } catch (err) {
    if (isGone(err)) return null
    throw err
  }
}
