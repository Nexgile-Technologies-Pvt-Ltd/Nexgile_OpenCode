/** What an agent reads of a page that a program has recognised. It hears of every word that is not sure, so that it takes no wrong amount for a right one. */
import { type Cutting, pagesOf, type Part, partsOf } from '@nexgile/agent-spec/documents'
import { joined } from './pieces/join.ts'
import { type KeptPieces, piecesOn } from './pieces/kept.ts'
import type { PiecesOfPage } from './pieces/page-pieces.ts'
import { isUnclear, type KeptPage, type KeptWord } from './words.ts'

/** A page of a file as it was read. */
export interface PageOfFile {
  page: number
  state: 'read' | 'blank' | 'failed'
  why: 'too_much' | 'broken' | null
  words: number
  unsure: number
  certainty: number
  /** Null: there are no words, or nobody can open them any more. */
  content: KeptPage | null
  /** So often a person has put one of its words right. Left out: never. */
  corrections?: number
  /** Everything else that was looked for on it (BLD-4): what is written by hand, charts, stamps and more. Left out: nobody wants it here. */
  pieces?: PiecesOfPage
  /** What is known of an earlier look for them that nobody gets now, because somebody has said that only the words of this file are read, or nobody is there who could go on. */
  unused?: Pick<PiecesOfPage, 'state' | 'why' | 'costUsd' | 'isKept' | 'version'>
}

/** A number that grows with everything that somebody finds on these pages or puts right there, whether or not an agent gets it. As `countPiecesSeen` of the store. */
export const seenOn = (pages: Iterable<PageOfFile>): number =>
  [...pages].reduce((sum, { corrections = 0, pieces, unused }) => sum + corrections + [pieces, unused].reduce((all, one) => all + (one?.isKept ? one.version : 0), 0), 0)

/** Whether somebody can say what stands on the page. */
export const isReadable = (page: PageOfFile): boolean => page.state === 'read' && (page.content !== null || (page.pieces?.found ?? null) !== null) && !isUnclear(page)

const sayUnsure = (cells: readonly (readonly KeptWord[])[]): string => {
  const unsure = cells.flat().filter(({ isSure }) => !isSure)
  // the words stay as they are, or the program that looks for account numbers would not see them any more
  return unsure.length === 0 ? '' : ` [not sure: ${unsure.map(({ text }) => text).join(', ')}]`
}

/** Lines of a page, the cells of a table with a bar between them. `saysUnsure`: behind a line stand its words that are not sure. */
export const linesOf = ({ lines }: Pick<KeptPage, 'lines'>, { saysUnsure = true }: { saysUnsure?: boolean } = {}): string[] =>
  lines.map((cells) => `${cells.map((cell) => cell.flatMap(({ text }) => text || []).join(' ')).join(' | ')}${saysUnsure ? sayUnsure(cells) : ''}`).filter((line) => /[^ |]/.test(line))

/** A part of a text has at most so many characters, as in `cut` of a document. */
const PART_CHARACTERS = 1_600

/** The same with everything that was found beside the words, each thing in its place between them. */
export function joinedLinesOf(content: KeptPage | null, found: KeptPieces | null, how: { saysUnsure?: boolean } = {}): string[] {
  if (found === null) return content === null ? [] : linesOf(content, how)
  return joined(content, found).flatMap((line) => ('cells' in line ? linesOf({ lines: [line.cells] }, how) : line.lines))
}
export const linesOfPage = ({ content, pieces }: Pick<PageOfFile, 'content' | 'pieces'>): string[] => joinedLinesOf(content, pieces?.found ?? null)

export function partsOfPage(page: Pick<PageOfFile, 'content' | 'pieces'>, place: string): Part[] {
  const parts: Part[] = []
  for (const line of linesOfPage(page)) {
    const last = parts.at(-1)
    if (last && last.text.length + line.length < PART_CHARACTERS) last.text += `\n${line}`
    else parts.push({ place, text: line })
  }
  return parts
}

export interface TextOfPages {
  /** By the number of the page. */
  parts: Map<number, Part[]>
  /** What an agent has to know about them. */
  notes: string[]
  /** Pages on which something stands that nobody could read for sure. */
  unclear: number[]
}

/** `isPicture`: the file is one picture, and has no pages. `cutting`: how a knowledge base cuts all of its documents. */
export function textOfPages(pages: readonly PageOfFile[], isPicture: boolean, cutting?: Cutting): TextOfPages {
  const clear = pages.filter(isReadable)
  const unclear = pages.filter((page) => page.state === 'read' && !isReadable(page)).map(({ page }) => page)
  const failed = pages.filter(({ state }) => state === 'failed').map(({ page }) => page)
  const words = clear.reduce((sum, page) => sum + page.words, 0)
  const unsure = clear.reduce((sum, page) => sum + page.unsure, 0)
  const what = isPicture ? 'This is a picture' : `${pagesOf(clear.map(({ page }) => page))} ${clear.length === 1 ? 'is a picture' : 'are pictures'}`
  const notes: string[] = []
  if (clear.length > 0) {
    notes.push(`${what}, and a program has read the text in ${isPicture || clear.length === 1 ? 'it' : 'them'}: ${words} ${words === 1 ? 'word' : 'words'}, ${unsure === 0 ? 'all of them sure' : `${unsure} of them not sure`}.${unsure === 0 ? '' : ' Behind a line stand its words that are not sure. Do not rely on such a word: compare it with something else, or say that a person has to look.'}`)
  }
  notes.push(...aboutPieces(pages, clear, isPicture))
  if (!isPicture && unclear.length > 0) notes.push(`${pagesOf(unclear)} cannot be read for sure, because of handwriting or a bad picture. Say so when you need what stands there, and do not guess it.`)
  if (!isPicture && failed.length > 0) notes.push(`${pagesOf(failed)} ${failed.length === 1 ? 'is a picture and was' : 'are pictures and were'} not read: it took too long or too much memory, or ${failed.length === 1 ? 'it is' : 'they are'} damaged. What stands there is not known.`)
  return { parts: new Map(clear.map((of) => [of.page, cutting ? partsOf({ blocks: linesOfPage(of).map((text) => ({ text, ...(!isPicture && { page: of.page }) })) }, Infinity, cutting) : partsOfPage(of, isPicture ? '' : `Page ${of.page}`)])), notes, unclear }
}

/** What stands in brackets before a thing of this kind. */
const FOUND: Readonly<Partial<Record<KindOfPiece, string>>> = { handwriting: 'what is written by hand', table: 'tables', formula: 'formulas', chart: 'charts', stamp: 'stamps', signature: 'whether somebody has signed', tick: 'tick boxes' }
type KindOfPiece = NonNullable<PiecesOfPage['found']>['pieces'][number]['kind']
const WHY_NOT: Readonly<Record<NonNullable<PiecesOfPage['why']>, string>> = {
  too_much: 'it took too long or too much memory',
  broken: 'nobody could open the picture',
  not_allowed: 'the rules of this area keep the page from the model that reads it',
  no_money: 'the limit of money for it is reached',
  too_many: 'the file has more such pages than are read of one file',
  away: 'who reads it does not answer now, and is asked again later',
  stopped: 'somebody has stopped this area, and it is read once the area goes on',
}

/** What was found beside the words, and on which pages somebody wanted to know and nobody could say. */
function aboutPieces(pages: readonly PageOfFile[], clear: readonly PageOfFile[], isPicture: boolean): string[] {
  const notes: string[] = []
  const where = (some: readonly PageOfFile[]): string => (isPicture ? 'in this picture' : `on ${lower(pagesOf(some.map(({ page }) => page)))}`)
  const found = clear.flatMap((page) => {
    const kinds = piecesOn(page.pieces?.found ?? { pieces: [] }).map(({ kind }) => kind).filter((kind) => FOUND[kind] !== undefined)
    return kinds.length === 0 ? [] : [{ page, kinds }]
  })
  if (found.length > 0) {
    const kinds = Object.keys(FOUND).filter((kind) => found.some((one) => one.kinds.includes(kind as KindOfPiece))) as KindOfPiece[]
    const names = kinds.map((kind) => FOUND[kind]!)
    notes.push(`A program has also read ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} ${where(found.map(({ page }) => page))}. Words in brackets say what each of them is.${kinds.includes('chart') ? ' The values of a chart were read from its picture and are not exact: say so when you use one.' : ''}`)
  }
  const missing = pages.filter(({ state, pieces }) => state !== 'blank' && pieces && pieces.found === null && pieces.state !== 'read')
  for (const [why, some] of Map.groupBy(missing, ({ pieces }) => pieces!.why ?? 'away')) {
    notes.push(`What is written by hand, or stands in a chart, a formula or a stamp ${where(some)}, was not read: ${WHY_NOT[why]}. Say so when you need it, and do not guess it.`)
  }
  return notes
}
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)
