/**
 * Opens a PDF with PDFium so that it asks for the parts of the file that it needs, and never for all of them at once (STP-7): of 100 MB, a page is drawn with one. PDFium keeps what it has
 * read of a file, so after a while the file is closed and opened again. This runs only in processes of their own.
 */
import { PDFiumDocument, PDFiumLibrary, type PDFiumPage } from '@hyzyla/pdfium'
import type { FileBytes } from '@nexgile/file-readers/bytes'

/** What is used of PDFium to open a file, beyond the types of the package. */
interface Opener {
  HEAPU8: Uint8Array
  wasmExports: { malloc(size: number): number; free(at: number): void }
  addFunction(does: (param: number, from: number, into: number, length: number) => number, types: string): number
  _FPDF_LoadCustomDocument(access: number, password: number): number
  _FPDF_GetLastError(): number
}

/** "Password required or incorrect password" and "Unsupported security scheme" in PDFium's `fpdfview.h`. */
const NEEDS_PASSWORD = [4, 5]
/** PDFium counts the bytes of a file in 32 bits, with a sign. */
const MOST_BYTES = 2 ** 31 - 1
/** `FPDF_FILEACCESS`: the length, the function that reads, and a value of its caller. */
const ACCESS_BYTES = 12
/** So much of a file it may have read before it is opened anew. */
const ANEW_AFTER = 48 * 1024 * 1024

export class PdfNotOpened extends Error {
  constructor(readonly why: 'password' | 'damaged' | 'too_much') {
    super(`a PDF cannot be opened: ${why}`)
  }
}

export class PdfFile {
  /** Those of the document that is open. */
  private read = 0
  private document: PDFiumDocument
  private readonly access: number
  /** How many it has. */
  readonly pages: number

  private constructor(readonly library: PDFiumLibrary, private readonly file: FileBytes) {
    const pdfium = this.opener
    const reads = pdfium.addFunction((_, from, into, length) => this.give(from >>> 0, into >>> 0, length >>> 0), 'iiiii')
    this.access = pdfium.wasmExports.malloc(ACCESS_BYTES)
    const access = new DataView(pdfium.HEAPU8.buffer, this.access, ACCESS_BYTES)
    for (const [index, value] of [file.length, reads, 0].entries()) access.setUint32(index * 4, value, true)
    this.document = this.load()
    this.pages = this.document.getPageCount()
  }

  /** Throws `PdfNotOpened`. */
  static async open(file: FileBytes): Promise<PdfFile> {
    if (file.length > MOST_BYTES) throw new PdfNotOpened('too_much')
    return new PdfFile(await PDFiumLibrary.init(), file)
  }

  /** The first one is 0. Whoever asks for one has closed those before. Throws for a page that is not there or that is broken. */
  page(index: number): PDFiumPage {
    if (this.read > ANEW_AFTER) {
      this.document.destroy()
      this.document = this.load()
    }
    return this.document.getPage(index)
  }

  /** What its author has written about it, such as `Title`. Empty: nothing. */
  property(name: string): string {
    return this.document.getMetaText(name) ?? ''
  }

  /** What PDFium calls the open document. Another one after `page`. */
  get number(): number {
    return this.document['documentIdx']
  }

  /** What PDFium needs for the fields of a form on its pages. Another one after `page`. */
  get form(): number {
    return this.document.initializeFormFields()
  }

  close(): void {
    this.document.destroy()
  }

  private get opener(): Opener {
    return this.library['module'] as unknown as Opener
  }

  private load(): PDFiumDocument {
    this.read = 0
    const module = this.opener
    const documentIdx = module._FPDF_LoadCustomDocument(this.access, 0)
    if (documentIdx === 0) throw new PdfNotOpened(NEEDS_PASSWORD.includes(module._FPDF_GetLastError()) ? 'password' : 'damaged')
    // its bytes lie in no memory of PDFium, so there is nothing to give back
    return new PDFiumDocument({ module: this.library['module'], documentIdx, documentPtr: 0 })
  }

  /** PDFium asks for a place, and wants the bytes there. 0: there are none. */
  private give(from: number, into: number, length: number): number {
    if (from + length > this.file.length) return 0
    this.read += length
    this.opener.HEAPU8.set(this.file.subarray(from, from + length), into)
    return 1
  }
}
