/** What an agent reads of a page that a program has recognised. It hears of every word that is not sure, so that it takes no wrong amount for a right one. */
import { type Cutting, pagesOf, type Part, partsOf } from '@nexgile/agent-spec/documents'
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
}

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

export function partsOfPage(page: KeptPage, place: string): Part[] {
  const parts: Part[] = []
  for (const line of linesOf(page)) {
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
  const clear = pages.filter((page) => page.state === 'read' && page.content !== null && !isUnclear(page))
  const unclear = pages.filter((page) => page.state === 'read' && (page.content === null || isUnclear(page))).map(({ page }) => page)
  const failed = pages.filter(({ state }) => state === 'failed').map(({ page }) => page)
  const words = clear.reduce((sum, page) => sum + page.words, 0)
  const unsure = clear.reduce((sum, page) => sum + page.unsure, 0)
  const what = isPicture ? 'This is a picture' : `${pagesOf(clear.map(({ page }) => page))} ${clear.length === 1 ? 'is a picture' : 'are pictures'}`
  const notes: string[] = []
  if (clear.length > 0) {
    notes.push(`${what}, and a program has read the text in ${isPicture || clear.length === 1 ? 'it' : 'them'}: ${words} ${words === 1 ? 'word' : 'words'}, ${unsure === 0 ? 'all of them sure' : `${unsure} of them not sure`}.${unsure === 0 ? '' : ' Behind a line stand its words that are not sure. Do not rely on such a word: compare it with something else, or say that a person has to look.'}`)
  }
  if (!isPicture && unclear.length > 0) notes.push(`${pagesOf(unclear)} cannot be read for sure, because of handwriting or a bad picture. Say so when you need what stands there, and do not guess it.`)
  if (!isPicture && failed.length > 0) notes.push(`${pagesOf(failed)} ${failed.length === 1 ? 'is a picture and was' : 'are pictures and were'} not read: it took too long or too much memory, or ${failed.length === 1 ? 'it is' : 'they are'} damaged. What stands there is not known.`)
  return { parts: new Map(clear.map(({ page, content }) => [page, cutting ? partsOf({ blocks: linesOf(content!).map((text) => ({ text, ...(!isPicture && { page }) })) }, Infinity, cutting) : partsOfPage(content!, isPicture ? '' : `Page ${page}`)])), notes, unclear }
}
