/**
 * From a PDF to text, page by page, with PDFium as WebAssembly: a file that was made to do harm stays inside its memory. A page that is a
 * picture of text is told and not read. How that is found (`picturesOn`) is taken over from `packages/file-readers/src/pdf-scans.ts`.
 */
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { Blocks, type Converted, pagesOf, plainWords, unreadable } from '@nexgile/agent-spec/documents'
import { mended } from './broken-words.ts'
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

type Library = Awaited<ReturnType<typeof PDFiumLibrary.init>>
type Page = ReturnType<Awaited<ReturnType<Library['loadDocument']>>['getPage']>

/** What is used of PDFium beyond the types of the package: an object is a number, a box four floats of its memory. */
interface Pdfium extends LettersOfPage {
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
  _FPDF_GetLastError(): number
  _FPDFImageObj_GetImageDataRaw(picture: number, buffer: number, length: number): number
}
const insideOf = (library: Library) => library['module'] as unknown as Pdfium

/** "Password required or incorrect password" and "Unsupported security scheme" in PDFium's `fpdfview.h`. */
const NEEDS_PASSWORD = [4, 5]

export async function convertPdf(bytes: Uint8Array, { now = () => performance.now() } = {}): Promise<Converted> {
  return (await countPdf(bytes, { now })).read
}

/** The same with how many pages it has, and the page of each picture that stands beside a text. */
export async function countPdf(bytes: Uint8Array, { now = () => performance.now() } = {}): Promise<{ read: Converted; pages: number; pictures: number[] }> {
  const library = await PDFiumLibrary.init()
  const pdfium = insideOf(library)
  let document: Awaited<ReturnType<Library['loadDocument']>>
  try {
    document = await library.loadDocument(bytes)
  } catch {
    return { read: unreadable(NEEDS_PASSWORD.includes(pdfium._FPDF_GetLastError()) ? 'password' : 'damaged'), pages: 0, pictures: [] }
  }
  const blocks = new Blocks()
  const pictures: number[] = []
  const broken: number[] = []
  /** Those that stand on pages with a text, each once: a logo on every page is one. */
  const seen = new Map<string, number>()
  const count = document.getPageCount()
  const end = now() + MOST_MS
  let read = 0
  for (; read < count && !blocks.isFull && now() < end; read++) {
    const number = read + 1
    try {
      const page = document.getPage(read)
      const text = textOf(pdfium, page)
      if (isPicture(pdfium, page, text.match(/[\p{L}\p{N}]/gu)?.length ?? 0)) pictures.push(number)
      else for (const picture of picturesOn(pdfium, page)) if (!seen.has(picture)) seen.set(picture, number)
      for (const part of text.split(/\n\s*\n/)) blocks.add({ text: part, page: number })
      page.close()
    } catch {
      broken.push(number)
    }
  }
  document.destroy()
  // the words of all pages say how a word is written that a line has broken
  for (const [at, text] of mended(blocks.all.map((block) => block.text)).entries()) blocks.all[at]!.text = text
  const all = (read: Converted) => ({ read, pages: count, pictures: [...seen.values()] })
  const scans = pictures.length > 0 ? { pages: pictures, of: count } : undefined
  if (blocks.all.length === 0 && scans) return all({ ...unreadable('scan'), scans })
  if (blocks.all.length === 0 && broken.length > 0) return all(unreadable('damaged'))
  return all(blocks.result([
    ...(broken.length > 0 ? [`${pagesOf(broken)} of ${count} ${broken.length === 1 ? 'is damaged and was' : 'are damaged and were'} not read.`] : []),
    ...(read < count && !blocks.isFull ? [`The document has ${count} pages. Only the first ${read} were read.`] : []),
  ], scans))
}

/** How many pages it has. None: it cannot be opened. */
export async function pagesOfPdf(bytes: Uint8Array): Promise<number> {
  const library = await PDFiumLibrary.init()
  try {
    const document = await library.loadDocument(bytes)
    const count = document.getPageCount()
    document.destroy()
    return count
  } catch {
    return 0
  }
}

function textOf(pdfium: Pdfium, page: Page): string {
  const read = page.getText()
  const text = hasRightToLeft(read) ? readRightToLeft(pdfium, page['pageIdx'], read) : hasSpacedLetters(read) ? closeLetters(pdfium, page['pageIdx'], read) : read
  return plainWords(text).replaceAll('\r\n', '\n')
    .replace(/[\uF02A\uF0D3\uF0E0\uF0E3]/g, (sign) => DRAWN[sign]!).replace(/^[\uF020-\uF0FF](?=\s*\S)/gm, '•')
}
/** Symbol and Wingdings, the fonts of Word for signs, have no letters. One of them at the beginning of a line is the point of a list, whatever it looks like. */
const DRAWN: Readonly<Record<string, string>> = { '\uF02A': '*', '\uF0D3': '©', '\uF0E0': '→', '\uF0E3': '©' }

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
