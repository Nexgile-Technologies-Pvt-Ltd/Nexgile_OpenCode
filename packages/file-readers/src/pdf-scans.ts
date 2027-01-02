/**
 * Which pages of a PDF are pictures of text (DRD-5): a page without a word on which something is drawn, or one with
 * few words (the stamp of a signing service, a page number) that pictures cover for the most part. PDFium, which draws
 * the pages for text recognition later (recognise/draw.ts), says what is on them and unpacks no picture for it. It also
 * reads a page that pdf.js cannot: that one finds no page after a broken one (DRD-12). And it says what stands on top of a
 * page, such as the answers of a form (`pdf-on-top.ts`).
 */

import type { PDFiumLibrary } from '@hyzyla/pdfium'
import { type OnTop, onTopOf, type PdfiumOnTop } from './pdf-on-top.ts'
import { SIGN_NUMBERS, withPoints } from './pdf-points.ts'
import { type PdfiumFonts, signsOn, withSigns } from './pdf-sign-letters.ts'

/** Letters and digits that a page with a scan on it may have of its own. */
export const SCAN_MAX_CHARS = 200
/** The part of a page that pictures cover at least when it has words of its own. */
const COVERED = 0.5
/** Groups of objects inside groups that are looked into. */
const DEPTH = 5
const IMAGE = 3
const FORM = 5

/** What is used of PDFium beyond the types of @hyzyla/pdfium: an object is a number, a box four floats of its memory. */
interface Pdfium extends PdfiumFonts, PdfiumOnTop {
  _FPDFPage_CountObjects(page: number): number
  _FPDFPage_GetObject(page: number, index: number): number
  _FPDFPageObj_GetType(object: number): number
  _FPDFPageObj_GetBounds(object: number, left: number, bottom: number, right: number, top: number): number
  _FPDFFormObj_CountObjects(form: number): number
  _FPDFFormObj_GetObject(form: number, index: number): number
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

type Library = Awaited<ReturnType<typeof PDFiumLibrary.init>>
type Document = Awaited<ReturnType<Library['loadDocument']>>
type Page = ReturnType<Document['getPage']>

/** Says of one page after the other whether it is a scan. PDFium opens the file for the first page that may be one; it has none when PDFium cannot. */
export class ScanFinder {
  #opened: Promise<{ library: Library; document: Document } | null> | null = null

  /** `file`: its bytes, of which PDFium makes a copy. */
  constructor(
    readonly file: () => Promise<Uint8Array>,
    readonly password: string | null,
  ) {}

  async #open(): Promise<{ library: Library; document: Document } | null> {
    try {
      const library = await (await import('@hyzyla/pdfium')).PDFiumLibrary.init()
      return { library, document: await library.loadDocument(await this.file(), this.password ?? undefined) }
    } catch {
      // damaged: its report says that it has no text
      return null
    }
  }

  /** Null for a page that PDFium cannot open. */
  async #onPage<T>(number: number, use: (page: Page, pdfium: Pdfium) => T): Promise<T | null> {
    const opened = await (this.#opened ??= this.#open())
    if (!opened) return null
    try {
      const page = opened.document.getPage(number - 1)
      try {
        return use(page, opened.library['module'] as unknown as Pdfium)
      } finally {
        page.close()
      }
    } catch {
      return null
    }
  }

  /** `characters`: the letters and digits that the page has as text. */
  async isScan(number: number, characters: number): Promise<boolean> {
    if (characters > SCAN_MAX_CHARS) return false
    const isScan = await this.#onPage(number, (page, pdfium) => {
      const objects = Array.from({ length: page.getObjectCount() }, (_, i) => pdfium._FPDFPage_GetObject(page['pageIdx'], i))
      if (characters === 0) return objects.length > 0
      const { originalWidth, originalHeight } = page.getOriginalSize()
      const covered = objects.filter((object) => hasPicture(pdfium, object)).reduce((sum, object) => sum + areaOf(pdfium, object), 0)
      return covered >= originalWidth * originalHeight * COVERED
    })
    return isScan ?? false
  }

  /** The text of a page that pdf.js cannot read; null when there is nothing on it here either. */
  async textOf(number: number): Promise<string | null> {
    return this.#onPage(number, (page, pdfium) => {
      if (page.getObjectCount() === 0) return null
      const [at, written] = [page['pageIdx'], page.getText()]
      return withPoints(withSigns(pdfium, at, written, signsOn(pdfium, at, written)).replaceAll('\r\n', '\n'))
    })
  }

  /** The letters of a page that have the number of a sign, in their order. Null for a page that PDFium cannot open. */
  async signsOf(number: number): Promise<string[] | null> {
    return this.#onPage(number, (page) => page.getText().match(SIGN_NUMBERS) ?? [])
  }

  /** What stands on top of a page. Nothing for a page that PDFium cannot open. */
  async onTopOf(number: number): Promise<{ things: OnTop[]; hidden: number }> {
    return (await this.#onPage(number, (page, pdfium) => onTopOf(pdfium, { page: page['pageIdx'], document: page['documentIdx'], index: number - 1, form: page['document'].initializeFormFields() }))) ?? { things: [], hidden: 0 }
  }

  /** Gives its memory back. */
  async close(): Promise<void> {
    const opened = await this.#opened
    opened?.document.destroy()
    opened?.library.destroy()
  }
}
