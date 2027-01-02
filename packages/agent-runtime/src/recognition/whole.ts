/**
 * A whole file with pages that are pictures: which pages those are, and what was recognised on them between what is written on the others. A run (FIL-2)
 * and a knowledge base (KBS-10) read a file in the same way, and differ in how much of it they read.
 */
import { pagesOf, WHY_UNREADABLE, type Cutting, type Part, type ReadFile, type Unreadable } from '@nexgile/agent-spec/documents'
import { LINES_ON_TOP } from '@nexgile/file-readers/pdf-placed'
import { pagesOfPicture } from '@nexgile/text-recognition/picture'
import { nameOfPage, type Paper, paperOf } from '../documents/whole/papers.ts'
import type { WholeFile } from '../documents/whole/read-whole.ts'
import { allOf, type GivenBytes } from '../own-process/index.ts'
import type { Owner } from './owner.ts'
import type { ReadPages } from './read-pages.ts'
import { type PageOfFile, textOfPages } from './text.ts'

/** What a program has recognised in a file. */
export interface OfPictures {
  /** So many pages that are pictures were read. */
  pages: number
  words: number
  /** So many of the words are not sure. */
  unsure: number
  /** Pages on which nobody could read anything for sure, or that nobody has read. */
  unread: number
}

export interface RecognisedFile {
  /** Without any: `why`. */
  parts: Part[]
  why: Unreadable | null
  files?: Array<{ name: string; parts: number }>
  notes: string[]
  recognised: OfPictures
  /** Every page that was looked at. */
  pages: readonly PageOfFile[]
  /** The numbers of those of which the text is among the parts, and of those that nobody can read for sure. */
  clear: number[]
  unclear: number[]
}

/** The one paper of a photo, or of a TIFF with all its pages. None: it is damaged. */
export async function papersOfPicture(bytes: GivenBytes): Promise<Paper[]> {
  const count = pagesOfPicture(await allOf(bytes))
  return count === 0 ? [] : [{ name: '', inside: null, first: 1, form: 'picture', count, scans: upTo(count) }]
}
/** The PDF itself, or the papers in an archive or on an email. None: there is no page that is a picture. */
export function papersWithPictures({ scans, papers = [] }: Pick<WholeFile, 'scans' | 'papers'>): readonly Paper[] {
  if (scans) return [{ name: '', inside: null, first: 1, form: 'pdf', count: scans.of, scans: scans.pages }]
  return papers.some((paper) => paper.scans.length > 0) ? papers : []
}
/** The numbers of the pages that are pictures. */
export const picturesOn = (papers: readonly Paper[]): number[] => papers.flatMap(({ first, scans }) => scans.map((page) => first + page - 1))

/**
 * `written`: what stands in the same file as a text. `most`: so many pages of one file are recognised, and a note names the others. `cutting`: how the text
 * of a page is cut into parts, when not as for an agent that reads the file.
 */
export async function recognise(
  reader: Pick<ReadPages, 'read'>, owner: Owner, { id, bytes, papers }: { id: string; bytes: GivenBytes; papers: readonly Paper[] }, written: Written | null,
  { most, cutting }: { most: number; cutting?: Cutting }, signal?: AbortSignal,
): Promise<RecognisedFile> {
  const wanted = picturesOn(papers)
  const left = wanted.slice(most)
  const pages = await reader.read(owner, { id, bytes, papers }, wanted.slice(0, most), signal)
  const seen = papers.map((paper) => seenOn(paper, pages, cutting))
  const clear = seen.flatMap((one) => one.clear)
  const unclear = seen.flatMap((one) => one.unclear)
  const failed = pages.filter(({ state }) => state === 'failed')
  const isClear = new Set(clear)
  const read = pages.filter(({ page }) => isClear.has(page))
  const found = { recognised: { pages: read.length, words: sum(read, 'words'), unsure: sum(read, 'unsure'), unread: unclear.length + failed.length + left.length }, pages, clear, unclear }
  const { parts, files } = withPages(written, seen)
  if (parts.length === 0) return { ...found, parts, notes: [], why: unclear.length > 0 ? 'unclear' : failed.length > 0 ? (failed.every(({ why }) => why === 'broken') ? 'damaged' : 'too_much') : 'empty' }
  const notes = seen.flatMap((one) => one.notes)
  if (left.length > 0) {
    const names = left.slice(0, 10).map((number) => nameOfNumber(papers, number)).join('; ')
    notes.push(!written?.files
      ? `${pagesOf(left)} of ${papers[0]!.count} ${left.length === 1 ? 'is a picture' : 'are pictures'} too, and nobody has read ${left.length === 1 ? 'it' : 'them'}: of one file, ${most} such pages are read. What stands there is not known.`
      : `Of the pages that are pictures, ${left.length} ${left.length === 1 ? 'was' : 'were'} not read: ${names}${left.length > 10 ? '; …' : ''}. Of one file, ${most} such pages are read. What stands there is not known.`)
  }
  const ofText = written?.read.kind === 'text' ? written.read.notes : []
  // an archive says first what it is
  return { ...found, parts, why: null, notes: files ? [...ofText, ...notes] : [...notes, ...ofText], ...(files && { files }) }
}

/** What stands as a text in a file that has pictures too. `files`: how many of its parts are of which file in it. */
export interface Written {
  read: ReadFile
  files?: ReadonlyArray<{ name: string; parts: number }>
}
interface SeenOn {
  paper: Paper
  /** The numbers of its pages among those of all papers. */
  clear: number[]
  unclear: number[]
  /** By its own pages. */
  parts: ReadonlyMap<number, Part[]>
  notes: string[]
}

export const nameOfNumber = (papers: readonly Paper[], number: number): string => {
  const { paper, page } = paperOf(papers, number)!
  return nameOfPage(paper, page)
}

/** What was recognised on the pages of one paper. */
function seenOn(paper: Paper, all: readonly PageOfFile[], cutting?: Cutting): SeenOn {
  const { name, first, count, form } = paper
  const pages = all.filter(({ page }) => page >= first && page < first + count).map((page) => ({ ...page, page: page.page - first + 1 }))
  const isPicture = form === 'picture' && count === 1
  const { parts, notes, unclear } = textOfPages(pages, isPicture, cutting)
  const inAll = (page: number) => page + first - 1
  // the whole file has no text then. In an archive, it is one of several
  if (name !== '' && isPicture && pages.length === 1 && parts.size === 0) notes.push(WHY_UNREADABLE[unclear.length > 0 ? 'unclear' : pages[0]!.state === 'blank' ? 'empty' : pages[0]!.why === 'broken' ? 'damaged' : 'too_much'])
  return { paper, clear: [...parts.keys()].map(inAll), unclear: unclear.map(inAll), parts, notes: name === '' ? notes : notes.map((note) => `In "${name}": ${note}`) }
}

/** The recognised pages between the written ones, in their order; in an archive, each paper in its place. */
function withPages(written: Written | null, seen: readonly SeenOn[]): { parts: Part[]; files?: Array<{ name: string; parts: number }> } {
  const texts = written?.read.kind === 'text' ? written.read.parts : []
  if (!written?.files) return { parts: betweenPages(texts, seen[0]!.parts, '') }
  let from = 0
  const files = written.files.map(({ name, parts }) => {
    const own = texts.slice(from, (from += parts))
    const on = seen.find(({ paper }) => paper.name === name)
    return { name, parts: on ? betweenPages(own, on.parts, name) : own }
  })
  return { parts: files.flatMap(({ parts }) => parts), files: files.map(({ name, parts }) => ({ name, parts: parts.length })) }
}
function betweenPages(texts: readonly Part[], pages: ReadonlyMap<number, Part[]>, name: string): Part[] {
  const before = name === '' ? '' : `${name}, `
  // a page with a stamp on it has a text too, and the picture shows the stamp once more
  const all = texts.map((part) => ({ part, page: pageOf(part.place.slice(before.length)) }))
  const written = all.filter(({ page }) => !pages.has(page))
  // the answers of a form over it are known for certain, and the recognition of a picture does not see what a tick is about
  const onTop = all.flatMap(({ part, page }) => { const lines = pages.has(page) ? part.text.match(LINES_ON_TOP) : null; return lines ? [{ part: { ...part, text: lines.join('\n') }, page }] : [] })
  const read = [...pages].flatMap(([page, some]) => some.map((part) => ({ part: { ...part, place: part.place === '' ? name : `${before}${part.place}` }, page })))
  return [...written, ...read, ...onTop].map((one, index) => ({ ...one, index })).sort((a, b) => a.page - b.page || a.index - b.index).map(({ part }) => part)
}
const upTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1)
const sum = (pages: readonly PageOfFile[], what: 'words' | 'unsure'): number => pages.reduce((all, page) => all + page[what], 0)
/** The parts of a PDF stand on its pages, and nowhere else. */
const pageOf = (place: Part['place']): number => Number(/^Page (\d+)$/.exec(place)?.[1] ?? 0)
