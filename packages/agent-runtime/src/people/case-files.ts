/**
 * Reads the text of a file of a case for one of its agents: a file with which its run began (FIL-1), or one that a person gave with an answer (#1656).
 * A photo and the scanned pages of a PDF are recognised, in the areas that have this (FIL-2).
 *
 * In a try and in a test it can be a made-up one, of which only the text is there (#1691). A package holds only texts, and nobody makes a PDF for it:
 * the text is what the reader would have found in it. What the reader makes of a real PDF is no matter of a package.
 */
import { type Part, type ReadFile, type Scans, pagesOf } from '@nexgile/agent-spec/documents'
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { pagesOfPicture, PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import type { CaseFiles, FileOfCase, PicturesOfFile } from '../agent-step/index.ts'
import type { RunScope } from '../contracts/index.ts'
import { createDocumentReader, type DocumentReader, type Form, formOf } from '../documents/index.ts'
import { FileParts } from '../files/index.ts'
import { type OwnerOfFile, type PageForm, type PageOfFile, type ReadPages, textOfPages } from '../recognition/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaTx, type FileRow, getFile, getQuestionFile, hasGoneOnFrom, loadFile, type Store } from '../store/index.ts'

/** What a look into the file says, and what browsers say about one whose name has no ending, or an unknown one. Of all others, no text is read. */
const BY_TYPE: Readonly<Record<string, Form>> = {
  'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html', 'text/markdown': 'markdown', 'text/csv': 'table', 'text/plain': 'text',
}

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
  shownToModels?(areaId: string): ShownToModels
}

export class StoredCaseFiles implements CaseFiles {
  private readonly reader: DocumentReader
  private readonly parts: FileParts

  constructor(private readonly deps: { store: Store; keys: RuntimeKeys; reader?: DocumentReader; pictures?: PicturesOfCases }) {
    this.reader = deps.reader ?? createDocumentReader()
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  async read({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<FileOfCase | null> {
    const { store, pictures } = this.deps
    const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'files.read')
    if (found === null) return null
    const { ofRun, ofAnswer } = found
    const { name, type, told, runId, caseId: owner } = (ofRun ?? ofAnswer)!
    if (/\.doc$/i.test(name) || type === TYPES.doc) return { name, kind: 'no_text', why: 'old_word' }
    const isRead = pictures?.isOn(areaId) === true
    // somebody has looked into the one, and the other is what its name says
    const form = ofRun && told === null ? BY_TYPE[type] : (formOf(name) ?? BY_TYPE[type])
    const isPicture = isRead && form === undefined && PICTURE_TYPES.includes(plainType(type))
    if (form === undefined && !isPicture) return { name, kind: 'no_text', why: 'other_kind' }
    if (told === 'nothing') return { name, kind: 'no_text', why: isPicture ? 'unclear' : form === 'pdf' ? 'scan' : 'empty' }
    const bytes = await bytesOf(this.parts, store, areaId, found)
    if (bytes === null) return { name, kind: 'no_text', why: 'lost' }
    const file = { id, bytes, owner: { areaId, caseId: owner!, runId: runId! } }
    if (isPicture && !told) {
      const count = pagesOfPicture(bytes)
      return { name, ...(count === 0 ? { kind: 'no_text', why: 'damaged' } : await this.recognised(file, 'picture', { pages: upTo(count), of: count }, null, signal)) }
    }
    if (isRead && !told) {
      const { scans, ...read } = await this.reader.readApart(form!, bytes, signal)
      return { name, ...(scans ? await this.recognised(file, 'pdf', scans, read, signal) : asOfCase(read)) }
    }
    const read = await this.reader.read(told && form ? AS_TOLD[form] : (form ?? 'text'), bytes, signal)
    const parts = read.kind !== 'text' ? [] : told ? read.parts.map((part) => ({ ...part, place: form ? placeIn(form, part.place) : '' })) : read.parts
    return { name, ...asOfCase(read.kind === 'text' ? { ...read, parts } : read) }
  }

  /** `written`: what stands in the same file as a text. */
  private async recognised({ id, bytes, owner }: { id: string; bytes: Uint8Array; owner: OwnerOfFile }, form: PageForm, scans: Scans, written: ReadFile | null, signal?: AbortSignal): Promise<Told> {
    const wanted = scans.pages.slice(0, MOST_PICTURES)
    const pages = await this.deps.pictures!.pages.read(owner, { id, form, bytes }, wanted, signal)
    const left = scans.pages.slice(MOST_PICTURES)
    const { parts, notes, unclear } = textOfPages(pages, form === 'picture' && scans.of === 1)
    const failed = pages.filter(({ state }) => state === 'failed')
    const read = pages.filter(({ page }) => parts.has(page))
    const recognised = { pages: read.length, words: sum(read, 'words'), unsure: sum(read, 'unsure'), unread: unclear.length + failed.length + left.length }
    const ofText = written?.kind === 'text' ? written.parts.filter(({ place }) => !parts.has(pageOf(place))) : []
    // a page with a stamp on it has a text too, and the picture shows the stamp once more
    const all = [...ofText, ...[...parts].flatMap(([, some]) => some)].map((part, index) => ({ part, index, page: pageOf(part.place) })).sort((a, b) => a.page - b.page || a.index - b.index).map(({ part }) => part)
    const pictures = this.shown(owner.areaId, pages, unclear)
    if (all.length === 0) return { kind: 'no_text', ...pictures, why: unclear.length > 0 ? 'unclear' : failed.length > 0 ? (failed.every(({ why }) => why === 'broken') ? 'damaged' : 'too_much') : 'empty', recognised }
    if (left.length > 0) notes.push(`${pagesOf(left)} of ${scans.of} ${left.length === 1 ? 'is a picture' : 'are pictures'} too, and nobody has read ${left.length === 1 ? 'it' : 'them'}: of one file, ${MOST_PICTURES} such pages are read. What stands there is not known.`)
    return { kind: 'text', ...pictures, parts: all, notes: [...notes, ...(written?.kind === 'text' ? written.notes : [])], recognised }
  }

  /** The pages that a model may see. One that is empty, or that cannot be opened, is not among them. */
  private shown(areaId: string, pages: readonly PageOfFile[], unclear: readonly number[]): { pictures?: PicturesOfFile } {
    const may = this.deps.pictures?.shownToModels?.(areaId) ?? NOTHING_SHOWN
    if (!may.read) return {}
    const unread = pages.filter(({ page, state, why }) => unclear.includes(page) || (state === 'failed' && why !== 'broken')).map(({ page }) => page)
    const seen = pages.filter(({ page, state }) => (state === 'read' && !unread.includes(page)) || (may.unread && unread.includes(page))).map(({ page }) => page)
    return seen.length === 0 ? {} : { pictures: { pages: seen, unread: unread.filter((page) => seen.includes(page)) } }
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
const asOfCase = (read: ReadFile): Told => (read.kind === 'text' ? { kind: 'text', parts: read.parts, notes: read.notes } : { kind: 'no_text', why: read.why })
const upTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1)
const sum = (pages: readonly PageOfFile[], what: 'words' | 'unsure'): number => pages.reduce((all, page) => all + page[what], 0)
/** The parts of a PDF stand on its pages, and nowhere else. */
const pageOf = (place: Part['place']): number => Number(/^Page (\d+)$/.exec(place)?.[1] ?? 0)
