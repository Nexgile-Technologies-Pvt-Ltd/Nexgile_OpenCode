/**
 * Reads the text of a file of a case for one of its agents: a file with which its run began (FIL-1), or one that a person gave with an answer (#1656).
 * A photo and the scanned pages of a PDF are recognised, in the areas that have this (FIL-2).
 *
 * In a try and in a test it can be a made-up one, of which only the text is there (#1691). A package holds only texts, and nobody makes a PDF for it:
 * the text is what the reader would have found in it. What the reader makes of a real PDF is no matter of a package.
 */
import { noSheet, type RowsRead } from '@nexgile/agent-spec/data-step'
import { type Part, type ReadFile, pagesOf } from '@nexgile/agent-spec/documents'
import { kindOfBytes, plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { pagesOfPicture, PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import type { CaseFiles, FileOfCase, PicturesOfFile } from '../agent-step/index.ts'
import type { ContentKind, ContentOf, RunScope } from '../contracts/index.ts'
import { type AboutFile, createDocumentReader, type DocumentReader, type Form, FORM_BY_TYPE, formOf, isReadOnce, isTable, LOST, nameOfPage, NO_FILES_HERE, NO_TABLE, type Paper, paperOf, readerTypeOf, type RowsOrder, sheetOfText, type WholeFile, WHY_UNREADABLE } from '../documents/index.ts'
import { FileLost, FileParts } from '../files/index.ts'
import { type OwnerOfFile, type PageOfFile, type ReadPages, textOfPages } from '../recognition/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaTx, type FileRow, getFile, getQuestionFile, hasGoneOnFrom, loadFile, noteFoundInFile, PERSONAL_KINDS, type Store } from '../store/index.ts'

/** Those that are text already are read as such. For PDF and Word, the text is what the reader would have found: a PDF has no headings, only pages. */
const AS_TOLD: Readonly<Record<Form, Form>> = { pdf: 'text', docx: 'markdown', html: 'html', markdown: 'markdown', table: 'table', text: 'text' }
/** Where a part of it stands. The lines are those of the made-up text, and neither a PDF nor a Word file has any. */
const placeIn = (form: Form, place: string): string => (form === 'pdf' ? 'Page 1' : form === 'docx' ? place.replace(/^Line \d+$/, '') : place)

/** So many pages of one file are recognised, which is more than an agent gets of a text. */
export const MOST_PICTURES = 30

/** Which pictures of its files an area shows to a model that can see. `unread`: also those on which nobody can say what stands there. */
export interface ShownToModels {
  read: boolean
  unread: boolean
}
export const NOTHING_SHOWN: ShownToModels = { read: false, unread: false }

/** Who recognises the text of pictures, and in which areas. */
export interface PicturesOfCases {
  pages: Pick<ReadPages, 'read'>
  isOn(areaId: string): boolean
  /** Without it: none. */
  shownToModels?(of: ContentOf): Promise<ShownToModels>
}

export class StoredCaseFiles implements CaseFiles {
  private readonly reader: DocumentReader
  private readonly parts: FileParts

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; reader?: DocumentReader; pictures?: PicturesOfCases }) {
    this.reader = deps.reader ?? createDocumentReader()
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  async noteFound({ areaId }: Pick<RunScope, 'areaId'>, id: string, kinds: readonly ContentKind[]): Promise<void> {
    const personal = [...new Set(kinds)].filter((kind) => PERSONAL_KINDS.includes(kind))
    if (personal.length > 0) await this.deps.store.inArea(areaId, (tx) => noteFoundInFile(tx, id, personal), 'files.note_found')
  }

  async read({ areaId, caseId, releaseDigest }: Pick<RunScope, 'areaId' | 'caseId'> & Partial<Pick<RunScope, 'releaseDigest'>>, id: string, signal?: AbortSignal): Promise<FileOfCase | null> {
    const { store, pictures } = this.deps
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (found === null) return null
    const { ofRun, ofAnswer } = found
    const { name, type, told, runId, caseId: owner } = (ofRun ?? ofAnswer)!
    const isRead = pictures?.isOn(areaId) === true
    if (isRead && told === null) return { name, ...(await this.whole(found, { areaId, caseId: owner!, runId: runId! }, { areaId, caseId, ...(releaseDigest && { release: releaseDigest }) }, signal)) }
    if (!isRead && (/\.doc$/i.test(name) || type === TYPES.doc)) return { name, kind: 'no_text', why: 'old_word' }
    // somebody has looked into the one, and the other is what its name says
    const known = ofRun && told === null ? FORM_BY_TYPE[type] : (formOf(name) ?? FORM_BY_TYPE[type])
    // the text that somebody made up for a workbook or a slide deck is what a reader would have found there
    const form = known ?? (isRead && readerTypeOf({ name, type: TYPES.unknown }) !== null ? 'docx' : undefined)
    const isPicture = isRead && form === undefined && PICTURE_TYPES.includes(plainType(type))
    if (form === undefined && !isPicture) return { name, kind: 'no_text', why: isRead ? 'other_file' : 'other_kind' }
    if (told === 'nothing') return { name, kind: 'no_text', why: isPicture ? 'unclear' : form === 'pdf' ? 'scan' : 'empty' }
    const bytes = await bytesOf(this.parts, store, areaId, found)
    if (bytes === null) return { name, kind: 'no_text', why: 'lost' }
    const read = await this.reader.read(told && form ? AS_TOLD[form] : (form ?? 'text'), bytes, signal)
    const parts = read.kind !== 'text' ? [] : told ? read.parts.map((part) => ({ ...part, place: form ? placeIn(form, part.place) : '' })) : read.parts
    return { name, ...asOfCase(read.kind === 'text' ? { ...read, parts } : read) }
  }

  async rows({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, order: RowsOrder, signal?: AbortSignal): Promise<RowsRead | null> {
    const { store, pictures } = this.deps
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (found === null) return null
    // somebody has written the text of it for a try or a test, and there it is the same in every area
    const { name, type: said, told } = (found.ofRun ?? found.ofAnswer)!
    if (told === null && pictures?.isOn(areaId) !== true) return NO_FILES_HERE
    if (told === 'nothing') return NO_TABLE
    const bytes = await bytesOf(this.parts, store, areaId, found)
    if (bytes === null) return LOST
    const type = readerTypeOf({ type: told !== null || found.ofRun ? said : (await kindOfBytes(bytes, name)).type, name })
    if (!isTable(type)) return NO_TABLE
    if (told === null) return this.reader.rows(type, bytes, order, signal)
    const { sheet, ...table } = order.table
    const text = sheetOfText(new TextDecoder().decode(bytes), sheet)
    return text === null ? noSheet(sheet!, 0) : this.reader.rows(TYPES.csv, new TextEncoder().encode(text), { ...order, table }, signal)
  }

  /** A real file of any kind, where the area reads files (FIL-3): its text, and what of it is missing. */
  private async whole(found: FileFound, owner: OwnerOfFile, readBy: ContentOf, signal?: AbortSignal): Promise<Told> {
    const { id, name, type: said } = (found.ofRun ?? found.ofAnswer)!
    const early = await this.piecewise(found, owner.areaId, signal)
    if (early !== null && !early.scans) return toldOf(early)
    const bytes = await bytesOf(this.parts, this.deps.store, owner.areaId, found)
    if (bytes === null) return { kind: 'no_text', why: 'lost' }
    // somebody has looked into a file with which a run began. Of one with an answer, only the browser of the person has said something
    const type = found.ofRun ? said : (await kindOfBytes(bytes, name)).type
    const file = { id, bytes, owner, readBy }
    const alone = { name: '', inside: null, first: 1 }
    if (PICTURE_TYPES.includes(plainType(type))) {
      const count = pagesOfPicture(bytes)
      const about: AboutFile = { holds: count > 1 ? { pages: count } : {}, noticed: [] }
      return { ...(count === 0 ? { kind: 'no_text', why: 'damaged' } : await this.recognised(file, [{ ...alone, form: 'picture', count, scans: upTo(count) }], null, signal)), about }
    }
    const reader = readerTypeOf({ type, name })
    if (reader === null) return { kind: 'no_text', why: PICTURE_TYPES.includes(mediaTypeOf(name)) ? 'damaged' : 'other_file', about: { holds: {}, noticed: [] } }
    const whole = early ?? (await this.reader.readWhole(reader, bytes, signal))
    const { scans, about, files, papers = [], ...read } = whole
    if (scans) return { ...(await this.recognised(file, [{ ...alone, form: 'pdf', count: scans.of, scans: scans.pages }], { read }, signal)), about }
    return papers.some((paper) => paper.scans.length > 0) ? { ...(await this.recognised(file, papers, { read, ...(files && { files }) }, signal)), about } : toldOf(whole)
  }

  /** A file that one process reads goes there piece by piece, so that a large one never lies here as a whole. Null: it is another kind, or not of a run, or its bytes are lost. */
  private async piecewise({ ofRun }: FileFound, areaId: string, signal?: AbortSignal): Promise<WholeFile | null> {
    const type = ofRun && !PICTURE_TYPES.includes(plainType(ofRun.type)) ? readerTypeOf(ofRun) : null
    if (type === null || !isReadOnce(type)) return null
    try {
      return await this.reader.readWhole(type, () => this.parts.proven(areaId, ofRun!, signal), signal)
    } catch (error) {
      if (error instanceof FileLost) return null
      throw error
    }
  }

  /** `papers`: the file itself, or those in an archive or on an email. `written`: what stands in the same file as a text. */
  private async recognised({ id, bytes, owner, readBy }: { id: string; bytes: Uint8Array; owner: OwnerOfFile; readBy: ContentOf }, papers: readonly Paper[], written: Written | null, signal?: AbortSignal): Promise<Told> {
    const wanted = papers.flatMap(({ first, scans }) => scans.map((page) => first + page - 1))
    const pages = await this.deps.pictures!.pages.read(owner, { id, bytes, papers }, wanted.slice(0, MOST_PICTURES), signal)
    const left = wanted.slice(MOST_PICTURES)
    const seen = papers.map((paper) => seenOn(paper, pages))
    const clear = new Set(seen.flatMap((one) => one.clear))
    const unclear = seen.flatMap((one) => one.unclear)
    const failed = pages.filter(({ state }) => state === 'failed')
    const read = pages.filter(({ page }) => clear.has(page))
    const recognised = { pages: read.length, words: sum(read, 'words'), unsure: sum(read, 'unsure'), unread: unclear.length + failed.length + left.length }
    const { parts, files } = withPages(written, seen)
    const isAlone = !written?.files
    const pictures = await this.shown(readBy, pages, unclear, isAlone ? null : (number) => nameOf(papers, number))
    if (parts.length === 0) return { kind: 'no_text', ...pictures, why: unclear.length > 0 ? 'unclear' : failed.length > 0 ? (failed.every(({ why }) => why === 'broken') ? 'damaged' : 'too_much') : 'empty', recognised }
    const notes = seen.flatMap((one) => one.notes)
    if (left.length > 0) {
      const names = left.slice(0, 10).map((number) => nameOf(papers, number)).join('; ')
      notes.push(isAlone
        ? `${pagesOf(left)} of ${papers[0]!.count} ${left.length === 1 ? 'is a picture' : 'are pictures'} too, and nobody has read ${left.length === 1 ? 'it' : 'them'}: of one file, ${MOST_PICTURES} such pages are read. What stands there is not known.`
        : `Of the pages that are pictures, ${left.length} ${left.length === 1 ? 'was' : 'were'} not read: ${names}${left.length > 10 ? '; …' : ''}. Of one file, ${MOST_PICTURES} such pages are read. What stands there is not known.`)
    }
    const ofText = written?.read.kind === 'text' ? written.read.notes : []
    // an archive says first what it is
    return { kind: 'text', ...pictures, parts, notes: files ? [...ofText, ...notes] : [...notes, ...ofText], ...(files && { files }), recognised }
  }

  /** The pages that a model may see. One that is empty, or that cannot be opened, is not among them. */
  private async shown(of: ContentOf, pages: readonly PageOfFile[], unclear: readonly number[], nameOf: ((page: number) => string) | null): Promise<{ pictures?: PicturesOfFile }> {
    const may = (await this.deps.pictures?.shownToModels?.(of)) ?? NOTHING_SHOWN
    if (!may.read) return {}
    const unread = pages.filter(({ page, state, why }) => unclear.includes(page) || (state === 'failed' && why !== 'broken')).map(({ page }) => page)
    const seen = pages.filter(({ page, state }) => (state === 'read' && !unread.includes(page)) || (may.unread && unread.includes(page))).map(({ page }) => page)
    return seen.length === 0 ? {} : { pictures: { pages: seen, unread: unread.filter((page) => seen.includes(page)), ...(nameOf && { names: seen.map(nameOf) }) } }
  }
}

/** Rows of a file that belongs to this case, or to one from which it has gone on. Null: a number can come from anywhere, also from a model, and a file of another case is nobody's here. */
export interface FileFound {
  ofRun: FileRow | null
  ofAnswer: Awaited<ReturnType<typeof getQuestionFile>>
}
export async function fileOfCase(tx: AreaTx, caseId: string, id: string): Promise<FileFound | null> {
  const [ofRun, ofAnswer] = [await getFile(tx, id), await getQuestionFile(tx, id)]
  const owner = (ofRun ?? ofAnswer)?.caseId ?? null
  return owner === caseId || (owner !== null && (await hasGoneOnFrom(tx, caseId, owner))) ? { ofRun, ofAnswer } : null
}
/** Null: they are lost. */
export const bytesOf = (parts: FileParts, { objects }: Pick<Store, 'objects'>, areaId: string, { ofRun, ofAnswer }: FileFound): Promise<Uint8Array | null> =>
  ofRun ? parts.whole(areaId, ofRun) : loadFile(objects, areaId, ofAnswer!)

type Told = FileOfCase extends infer File ? (File extends { name: string } ? Omit<File, 'name'> : never) : never
const toldOf = ({ scans: _, about, files, papers: __, ...read }: WholeFile): Told => ({ ...asOfCase(read), ...(read.kind === 'text' && files && { files }), about })
const asOfCase = (read: ReadFile): Told => (read.kind === 'text' ? { kind: 'text', parts: read.parts, notes: read.notes } : { kind: 'no_text', why: read.why })

/** What stands as a text in a file that has pictures too. `files`: how many of its parts are of which file in it. */
interface Written {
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

const nameOf = (papers: readonly Paper[], number: number): string => {
  const { paper, page } = paperOf(papers, number)!
  return nameOfPage(paper, page)
}

/** What was recognised on the pages of one paper. */
function seenOn(paper: Paper, all: readonly PageOfFile[]): SeenOn {
  const { name, first, count, form } = paper
  const pages = all.filter(({ page }) => page >= first && page < first + count).map((page) => ({ ...page, page: page.page - first + 1 }))
  const isPicture = form === 'picture' && count === 1
  const { parts, notes, unclear } = textOfPages(pages, isPicture)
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
  const written = texts.map((part) => ({ part, page: pageOf(part.place.slice(before.length)) })).filter(({ page }) => !pages.has(page))
  const read = [...pages].flatMap(([page, some]) => some.map((part) => ({ part: { ...part, place: part.place === '' ? name : `${before}${part.place}` }, page })))
  return [...written, ...read].map((one, index) => ({ ...one, index })).sort((a, b) => a.page - b.page || a.index - b.index).map(({ part }) => part)
}
const upTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1)
const sum = (pages: readonly PageOfFile[], what: 'words' | 'unsure'): number => pages.reduce((all, page) => all + page[what], 0)
/** The parts of a PDF stand on its pages, and nowhere else. */
const pageOf = (place: Part['place']): number => Number(/^Page (\d+)$/.exec(place)?.[1] ?? 0)
