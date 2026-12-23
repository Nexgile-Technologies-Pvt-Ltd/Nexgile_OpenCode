/**
 * Which pages of a PDF are pictures of text (DRD-5): a page without a word on which something is drawn, or one with
 * few words (the stamp of a signing service, a page number) that pictures cover for the most part. PDFium, which draws
 * the pages for text recognition later (recognise/draw.ts), says what is on them and unpacks no picture for it.
 */

/** Letters and digits that a page with a scan on it may have of its own. */
export const SCAN_MAX_CHARS = 200
/** The part of a page that pictures cover at least when it has words of its own. */
const COVERED = 0.5
/** Groups of objects inside groups that are looked into. */
const DEPTH = 5
const IMAGE = 3
const FORM = 5

/** What is used of PDFium beyond the types of @hyzyla/pdfium: an object is a number, a box four floats of its memory. */
interface Pdfium {
  _FPDFPage_CountObjects(page: number): number
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
  wasmExports: { malloc(size: number): number; free(at: number): void }
  HEAPU8: Uint8Array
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

/** Whether the object is a picture, or a group that holds one. */
function hasPicture(pdfium: Pdfium, object: number, depth = 0): boolean {
  const type = pdfium._FPDFPageObj_GetType(object)
  if (type !== FORM || depth === DEPTH) return type === IMAGE
  return Array.from({ length: pdfium._FPDFFormObj_CountObjects(object) }, (_, i) => i).some((i) => hasPicture(pdfium, pdfium._FPDFFormObj_GetObject(object, i), depth + 1))
}

/** The numbers of the scanned pages, from the letters and digits that each page has as text; none for a file PDFium cannot open. */
export async function scannedPages(bytes: Uint8Array, characters: readonly number[], password: string | null = null): Promise<number[]> {
  const candidates = characters.flatMap((count, i) => (count <= SCAN_MAX_CHARS ? [i + 1] : []))
  if (candidates.length === 0) return []
  const { PDFiumLibrary } = await import('@hyzyla/pdfium')
  const library = await PDFiumLibrary.init()
  try {
    const document = await library.loadDocument(bytes, password ?? undefined)
    const pdfium = library['module'] as unknown as Pdfium
    return candidates.filter((number) => {
      const page = document.getPage(number - 1)
      try {
        const objects = Array.from({ length: page.getObjectCount() }, (_, i) => pdfium._FPDFPage_GetObject(page['pageIdx'], i))
        if (characters[number - 1] === 0) return objects.length > 0
        const { originalWidth, originalHeight } = page.getOriginalSize()
        const covered = objects.filter((object) => hasPicture(pdfium, object)).reduce((sum, object) => sum + areaOf(pdfium, object), 0)
        return covered >= originalWidth * originalHeight * COVERED
      } finally {
        page.close()
      }
    })
  } catch {
    // damaged: its report says that it has no text
    return []
  }
}
