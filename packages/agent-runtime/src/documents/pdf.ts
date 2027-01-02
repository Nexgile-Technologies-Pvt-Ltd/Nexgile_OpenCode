/**
 * From a PDF to text, page by page, with PDFium as WebAssembly: a file that was made to do harm stays inside its memory. A page that is a
 * picture of text is told and not read. How that is found (`picturesOn`) is taken over from `packages/file-readers/src/pdf-scans.ts`.
 */
import type { PDFiumLibrary, PDFiumPage as Page } from '@hyzyla/pdfium'
import { Blocks, type Converted, pagesOf, plainWords, unreadable } from '@nexgile/agent-spec/documents'
import { AttachedNames } from '@nexgile/file-readers/attached-names'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { attachedTo } from '@nexgile/file-readers/pdf-attached'
import { PdfFile, PdfNotOpened } from '@nexgile/file-readers/pdf-file'
import type { PdfiumOnTop } from '@nexgile/file-readers/pdf-on-top'
import { withPoints } from '@nexgile/file-readers/pdf-points'
import { type PdfiumFonts, signsOn, withSigns } from '@nexgile/file-readers/pdf-sign-letters'
import { mended } from './broken-words.ts'
import { OnPages } from './on-top.ts'
import { type Noticed, sentenceOf } from './whole/said.ts'
import { type OwnDays, ownDays, timeInPdf } from './whole/own-days.ts'
import { hasRightToLeft, type LettersOfPage, readRightToLeft } from './right-to-left.ts'
import { closeLetters, hasSpacedLetters } from './spaced-letters.ts'

/** Letters that a page with a scan on it may have of its own: a stamp, a page number. */
const SCAN_MOST_LETTERS = 200
/** The part of a page that pictures cover at least when it has words of its own. */
const COVERED = 0.5
const IMAGE = 3
const FORM = 5
/** Groups of objects inside groups that are looked into. */
const DEPTH = 5
/** After that, the pages that are left are not read. */
const MOST_MS = 8_000

/** What is used of PDFium beyond the types of the package: an object is a number, a box four floats of its memory. */
interface Pdfium extends LettersOfPage, PdfiumFonts, PdfiumOnTop {
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
  _FPDFImageObj_GetImageDataRaw(picture: number, buffer: number, length: number): number
}
const insideOf = (library: PDFiumLibrary) => library['module'] as unknown as Pdfium

export interface PdfReading {
  now?: () => number
  /** After that, the pages that are left are not read. */
  mostMs?: number
}

export interface PdfRead {
  read: Converted
  pages: number
  pictures: number[]
  noticed: Noticed[]
  files: string[]
  days?: OwnDays
}

export async function convertPdf(bytes: FileBytes, options?: PdfReading): Promise<Converted> {
  const { read, noticed, files } = await countPdf(bytes, options)
  const all: Noticed[] = files.length > 0 ? [...noticed, { code: 'attachments_left_out', count: files.length, places: files }] : noticed
  return read.kind === 'text' ? { ...read, notes: [...all.map(sentenceOf), ...read.notes] } : read
}

/** The same with how many pages it has, the page of each picture that stands beside a text, what stands on top of the pages (`on-top.ts`), and the names of the attached files. */
export async function countPdf(bytes: FileBytes, { now = () => performance.now(), mostMs = MOST_MS }: PdfReading = {}): Promise<PdfRead> {
  let document: PdfFile
  try {
    document = await PdfFile.open(bytes)
  } catch (error) {
    if (error instanceof PdfNotOpened) return { read: unreadable(error.why), pages: 0, pictures: [], noticed: [], files: [] }
    throw error
  }
  const pdfium = insideOf(document.library)
  const blocks = new Blocks()
  const pictures: number[] = []
  const broken: number[] = []
  const names = new AttachedNames()
  const files = attachedTo(document, names)
  const onTop = new OnPages(names)
  /** Those that stand on pages with a text, each once: a logo on every page is one. */
  const seen = new Map<string, number>()
  const count = document.pages
  const end = now() + mostMs
  let read = 0
  for (; read < count && !blocks.isFull && now() < end; read++) {
    const number = read + 1
    try {
      const page = document.page(read)
      const text = textOf(pdfium, page)
      const isScan = isPicture(pdfium, page, text.match(/[\p{L}\p{N}]/gu)?.length ?? 0)
      if (isScan) pictures.push(number)
      else for (const picture of picturesOn(pdfium, page)) if (!seen.has(picture)) seen.set(picture, number)
      const whole = onTop.add(pdfium, { page: page['pageIdx'], index: read, document: document.number, form: document.form }, text, isScan)
      for (const part of whole.split(/\n\s*\n/)) blocks.add({ text: part, page: number })
      page.close()
    } catch {
      broken.push(number)
    }
  }
  const days = ownDays({ made: timeInPdf(document.property('CreationDate')), changed: timeInPdf(document.property('ModDate')) })
  document.close()
  // the words of all pages say how a word is written that a line has broken
  for (const [at, text] of mended(blocks.all.map((block) => block.text)).entries()) blocks.all[at]!.text = text
  const all = (read: Converted) => ({ read, pages: count, pictures: [...seen.values()], noticed: onTop.noticed, files: [...files, ...onTop.files], days })
  const scans = pictures.length > 0 ? { pages: pictures, of: count } : undefined
  if (blocks.all.length === 0 && scans) return all({ ...unreadable('scan'), scans })
  if (blocks.all.length === 0 && broken.length > 0) return all(unreadable('damaged'))
  return all(blocks.result([
    ...(broken.length > 0 ? [`${pagesOf(broken)} of ${count} ${broken.length === 1 ? 'is damaged and was' : 'are damaged and were'} not read.`] : []),
    ...(read < count && !blocks.isFull ? [`The document has ${count} pages. Only the first ${read} were read.`] : []),
  ], scans))
}

/** How many pages it has. None: it cannot be opened. */
export async function pagesOfPdf(bytes: FileBytes): Promise<number> {
  try {
    const document = await PdfFile.open(bytes)
    document.close()
    return document.pages
  } catch (error) {
    if (error instanceof PdfNotOpened) return 0
    throw error
  }
}

function textOf(pdfium: Pdfium, page: Page): string {
  const [at, written] = [page['pageIdx'], page.getText()]
  const signs = signsOn(pdfium, at, written)
  const read = withSigns(pdfium, at, written, signs)
  const text = hasRightToLeft(read) ? readRightToLeft(pdfium, at, read, signs) : hasSpacedLetters(read) ? closeLetters(pdfium, at, read, signs) : read
  return withPoints(plainWords(text).replaceAll('\r\n', '\n')).replace(UNKNOWN_POINT, '•')
}
/** A sign that only its font knows. At the beginning of a line it is the point of a list, whatever it looks like. */
const UNKNOWN_POINT = /^[\uF020-\uF0FF](?=\s*\S)/gm

function isPicture(pdfium: Pdfium, page: Page, letters: number): boolean {
  if (letters > SCAN_MOST_LETTERS) return false
  const objects = Array.from({ length: page.getObjectCount() }, (_, i) => pdfium._FPDFPage_GetObject(page['pageIdx'], i))
  if (letters === 0) return objects.length > 0
  const { originalWidth, originalHeight } = page.getOriginalSize()
  const covered = objects.filter((object) => hasPicture(pdfium, object)).reduce((sum, object) => sum + areaOf(pdfium, object), 0)
  return covered >= originalWidth * originalHeight * COVERED
}

/** Pictures that a person sees as such: shown with sides of 100 dots at least, as in the files of an office. Smaller ones are icons and lines. */
const LEAST_POINTS = 75
function picturesOn(pdfium: Pdfium, page: Page): string[] {
  const objects = Array.from({ length: page.getObjectCount() }, (_, i) => pdfium._FPDFPage_GetObject(page['pageIdx'], i))
  return objects.flatMap((object) => {
    const box = boxOf(pdfium, object)
    if (!box || box.width < LEAST_POINTS || box.height < LEAST_POINTS) return []
    const pictures = picturesIn(pdfium, object)
    return pictures.length > 0 ? [pictures.map((picture) => contentOf(pdfium, picture)).join(' ')] : []
  })
}

/** A name for what the picture shows, so that the same one in two places is known. */
function contentOf(pdfium: Pdfium, picture: number): string {
  const size = pdfium._FPDFImageObj_GetImageDataRaw(picture, 0, 0)
  const at = pdfium.wasmExports.malloc(size)
  try {
    pdfium._FPDFImageObj_GetImageDataRaw(picture, at, size)
    return `${size}:${Bun.hash(pdfium.HEAPU8.subarray(at, at + size))}`
  } finally {
    pdfium.wasmExports.free(at)
  }
}

/** The object itself when it is a picture, or those in a group. */
function picturesIn(pdfium: Pdfium, object: number, depth = 0): number[] {
  const type = pdfium._FPDFPageObj_GetType(object)
  if (type !== FORM || depth === DEPTH) return type === IMAGE ? [object] : []
  return Array.from({ length: pdfium._FPDFFormObj_CountObjects(object) }, (_, i) => picturesIn(pdfium, pdfium._FPDFFormObj_GetObject(object, i), depth + 1)).flat()
}
const hasPicture = (pdfium: Pdfium, object: number): boolean => picturesIn(pdfium, object).length > 0

/** The area of an object's box in square points. */
function areaOf(pdfium: Pdfium, object: number): number {
  const box = boxOf(pdfium, object)
  return box ? box.width * box.height : 0
}

function boxOf(pdfium: Pdfium, object: number): { width: number; height: number } | null {
  const at = pdfium.wasmExports.malloc(16)
  try {
    if (!pdfium._FPDFPageObj_GetBounds(object, at, at + 4, at + 8, at + 12)) return null
    const box = new DataView(pdfium.HEAPU8.buffer, at, 16)
    const side = (from: number) => Math.max(0, box.getFloat32(from + 8, true) - box.getFloat32(from, true))
    return { width: side(0), height: side(4) }
  } finally {
    pdfium.wasmExports.free(at)
  }
}
