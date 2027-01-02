/**
 * Opens a PDF with PDFium so that it asks for the parts of the file that it needs, and never for all of them at once (STP-7): of 100 MB, a page is drawn with one. PDFium keeps what it has
 * read of a file, so after a while the file is closed and opened again. This runs only in processes of their own.
 */
import { PDFiumDocument, PDFiumLibrary, type PDFiumPage } from '@hyzyla/pdfium'
import { type FileBytes, together } from './bytes.ts'

/** What is used of PDFium to open a file, beyond the types of the package. */
interface Opener {
  HEAPU8: Uint8Array
  wasmExports: { malloc(size: number): number; free(at: number): void; memory: Memory }
  addFunction(does: (param: number, from: number, into: number, length: number) => number, types: string): number
  _FPDF_LoadCustomDocument(access: number, password: number): number
  _FPDF_GetLastError(): number
  _FPDF_SaveAsCopy(document: number, write: number, how: number): number
}
/** The memory in which PDFium works. Its program asks for more with `grow`, and an error says that there is none. */
interface Memory {
  buffer: ArrayBuffer
  grow(pages: number): number
}
const MEMORY_PAGE = 64 * 1024

/** "Password required or incorrect password" and "Unsupported security scheme" in PDFium's `fpdfview.h`. */
const NEEDS_PASSWORD = [4, 5]
/** `FPDF_REMOVE_SECURITY`, and `FPDF_FILEWRITE`: its version, and the function that takes what is written. */
const WITHOUT_LOCK = 3
const WRITE_BYTES = 8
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

let program: Promise<WebAssembly.Module> | null = null

/** PDFium with a memory of its own. An archive can hold hundreds of PDFs, and the program is made ready only for the first one, which takes ten times as long as all the rest. */
async function ownLibrary(): Promise<PDFiumLibrary> {
  const module = await (program ??= Bun.file(new URL(import.meta.resolve('@hyzyla/pdfium/pdfium.wasm'))).arrayBuffer().then((bytes) => WebAssembly.compile(bytes)))
  return PDFiumLibrary.init({
    instantiateWasm(imports, done) {
      void WebAssembly.instantiate(module, imports).then((instance) => done(instance, module))
      return {}
    },
  })
}

export interface PdfFileOptions {
  password?: string | null
  /** PDFium may take so many bytes of memory. Whatever needs more throws, and nothing of this file can be read after that. */
  mostMemory?: number
}

export class PdfFile {
  /** Those of the document that is open. */
  private read = 0
  private document: PDFiumDocument
  private readonly access: number
  /** Where it stands in PDFium's memory. 0: there is none. */
  private readonly password: number = 0
  /** How many it has. */
  readonly pages: number

  private constructor(readonly library: PDFiumLibrary, private readonly file: FileBytes, { password = null, mostMemory = Infinity }: PdfFileOptions) {
    const pdfium = this.opener
    if (mostMemory < Infinity) held(pdfium.wasmExports.memory, mostMemory)
    if (password !== null) {
      const words = new TextEncoder().encode(`${password}\0`)
      this.password = pdfium.wasmExports.malloc(words.length)
      pdfium.HEAPU8.set(words, this.password)
    }
    const reads = pdfium.addFunction((_, from, into, length) => this.give(from >>> 0, into >>> 0, length >>> 0), 'iiiii')
    this.access = pdfium.wasmExports.malloc(ACCESS_BYTES)
    const access = new DataView(pdfium.HEAPU8.buffer, this.access, ACCESS_BYTES)
    for (const [index, value] of [file.length, reads, 0].entries()) access.setUint32(index * 4, value, true)
    this.document = this.load()
    this.pages = this.document.getPageCount()
  }

  /** Throws `PdfNotOpened`. */
  static async open(file: FileBytes, options: PdfFileOptions = {}): Promise<PdfFile> {
    if (file.length > MOST_BYTES) throw new PdfNotOpened('too_much')
    return new PdfFile(await ownLibrary(), file, options)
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

  /** The same file as one that opens without a password, with all that is attached to it. PDFium writes it, so a signature in it does not hold any more. */
  withoutLock(): Uint8Array {
    const { opener } = this
    const pieces: Uint8Array[] = []
    const takes = opener.addFunction((_, from, length) => {
      pieces.push(opener.HEAPU8.slice(from >>> 0, (from >>> 0) + (length >>> 0)))
      return 1
    }, 'iiii')
    const write = opener.wasmExports.malloc(WRITE_BYTES)
    for (const [index, value] of [1, takes].entries()) new DataView(opener.HEAPU8.buffer).setUint32(write + index * 4, value, true)
    const isWritten = opener._FPDF_SaveAsCopy(this.number, write, WITHOUT_LOCK) !== 0
    opener.wasmExports.free(write)
    if (!isWritten) throw new PdfNotOpened('damaged')
    return together(pieces)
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
    const documentIdx = module._FPDF_LoadCustomDocument(this.access, this.password)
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

function held(memory: Memory, most: number): void {
  const grow = memory.grow.bind(memory)
  memory.grow = (pages) => {
    if (memory.buffer.byteLength + pages * MEMORY_PAGE > most) throw new RangeError('a PDF needs more memory than it may have')
    return grow(pages)
  }
}
