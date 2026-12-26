/**
 * From a PDF to text, page by page, with PDFium as WebAssembly: a file that was made to do harm stays inside its memory. A page that is a
 * picture of text is told and not read. How that is found (`picturesOn`) is taken over from `apps/platform-api/src/knowledge/convert/pdf-scans.ts`.
 */
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { Blocks, unreadable, type Converted } from '@nexgile/agent-spec/documents'
import { plainWords } from '@nexgile/agent-spec/documents'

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
interface Pdfium {
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
  _FPDF_GetLastError(): number
  wasmExports: { malloc(size: number): number; free(at: number): void }
  HEAPU8: Uint8Array
}
const insideOf = (library: Library) => library['module'] as unknown as Pdfium

/** "Password required or incorrect password" and "Unsupported security scheme" in PDFium's `fpdfview.h`. */
const NEEDS_PASSWORD = [4, 5]

export async function convertPdf(bytes: Uint8Array, { now = () => performance.now() } = {}): Promise<Converted> {
  const library = await PDFiumLibrary.init()
  const pdfium = insideOf(library)
  let document: Awaited<ReturnType<Library['loadDocument']>>
  try {
    document = await library.loadDocument(bytes)
  } catch {
    return unreadable(NEEDS_PASSWORD.includes(pdfium._FPDF_GetLastError()) ? 'password' : 'damaged')
  }
  const blocks = new Blocks()
  const pictures: number[] = []
  const broken: number[] = []
  const count = document.getPageCount()
  const end = now() + MOST_MS
  let read = 0
  for (; read < count && !blocks.isFull && now() < end; read++) {
    const number = read + 1
    try {
      const page = document.getPage(read)
      const text = textOf(page)
      if (isPicture(pdfium, page, text.match(/[\p{L}\p{N}]/gu)?.length ?? 0)) pictures.push(number)
      for (const part of text.split(/\n\s*\n/)) blocks.add({ text: part, page: number })
      page.close()
    } catch {
      broken.push(number)
    }
  }
  document.destroy()
  if (blocks.all.length === 0 && pictures.length > 0) return unreadable('scan')
  if (blocks.all.length === 0 && broken.length > 0) return unreadable('damaged')
  return blocks.result([
    ...(pictures.length > 0 ? [`${pagesOf(pictures)} of ${count} ${pictures.length === 1 ? 'is a picture' : 'are pictures'} without a text. What stands there is not known.`] : []),
    ...(broken.length > 0 ? [`${pagesOf(broken)} of ${count} ${broken.length === 1 ? 'is damaged and was' : 'are damaged and were'} not read.`] : []),
    ...(read < count && !blocks.isFull ? [`The document has ${count} pages. Only the first ${read} were read.`] : []),
  ])
}

/** PDFium writes a word that is cut at the end of a line with one of two marks. */
const textOf = (page: Page) => plainWords(page.getText()).replaceAll('\r\n', '\n').replaceAll(/[\u0002\uFFFE]\n?/g, '')

function isPicture(pdfium: Pdfium, page: Page, letters: number): boolean {
  if (letters > SCAN_MOST_LETTERS) return false
  const objects = Array.from({ length: page.getObjectCount() }, (_, i) => pdfium._FPDFPage_GetObject(page['pageIdx'], i))
  if (letters === 0) return objects.length > 0
  const { originalWidth, originalHeight } = page.getOriginalSize()
  const covered = objects.filter((object) => hasPicture(pdfium, object)).reduce((sum, object) => sum + areaOf(pdfium, object), 0)
  return covered >= originalWidth * originalHeight * COVERED
}

/** Whether the object is a picture, or a group that holds one. */
function hasPicture(pdfium: Pdfium, object: number, depth = 0): boolean {
  const type = pdfium._FPDFPageObj_GetType(object)
  if (type !== FORM || depth === DEPTH) return type === IMAGE
  return Array.from({ length: pdfium._FPDFFormObj_CountObjects(object) }, (_, i) => i).some((i) => hasPicture(pdfium, pdfium._FPDFFormObj_GetObject(object, i), depth + 1))
}

/** The area of an object's box in square points. */
function areaOf(pdfium: Pdfium, object: number): number {
  const at = pdfium.wasmExports.malloc(16)
  try {
    if (!pdfium._FPDFPageObj_GetBounds(object, at, at + 4, at + 8, at + 12)) return 0
    const box = new DataView(pdfium.HEAPU8.buffer, at, 16)
    const side = (from: number) => Math.max(0, box.getFloat32(from + 8, true) - box.getFloat32(from, true))
    return side(0) * side(4)
  } finally {
    pdfium.wasmExports.free(at)
  }
}

/** "The pages 1, 2 and 7", and not more than ten of them. */
function pagesOf(numbers: readonly number[]): string {
  const some = numbers.slice(0, 10).join(', ')
  return numbers.length === 1 ? `Page ${some}` : `The pages ${some}${numbers.length > 10 ? ` and ${numbers.length - 10} more` : ''}`
}
