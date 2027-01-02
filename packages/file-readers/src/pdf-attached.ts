/**
 * The files attached to a PDF: to the file as a whole, such as the data of an invoice beside its page for people (`factur-x.xml`), and to a place on a
 * page, where a pin or a paper clip stands. Whoever opens a collection of files that is saved as one PDF finds all its content there, and one page that
 * says so.
 *
 * What a file holds is seen only when it is unpacked, and a small one can become a gigabyte. So PDFium has a limit for its memory here: a file
 * that goes over it is named as too large, and the others are read.
 */
import { ARCHIVE_LIMITS, ArchiveRefused } from './archive.ts'
import { AttachedNames } from './attached-names.ts'
import type { FileBytes } from './bytes.ts'
import type { OpenPdf } from './inside.ts'
import type { AttachedFile, AttachmentRules } from './message-parts.ts'
import { PdfFile, type PdfFileOptions } from './pdf-file.ts'
import { mayHoldFiles } from './pdf-signs.ts'
import { fileOn, onAnnotations, type PdfiumOnTop, textBy, within } from './pdf-on-top.ts'

/** What is used of PDFium. An attached file is a number. */
interface Pdfium extends PdfiumOnTop {
  _FPDFDoc_GetAttachmentCount(document: number): number
  _FPDFDoc_GetAttachment(document: number, index: number): number
  _FPDFAttachment_GetFile(file: number, into: number, length: number, size: number): number
}

export interface AttachedToPdf {
  name: string
  size: number
  /** `other_way`: it is only named, and lies elsewhere. Null: it can be read. */
  why: 'other_way' | 'too_large' | null
}

/** Where it is attached. */
type Place = { index: number } | OnPage
type OnPage = { page: number; annotation: number }

/** A file of 100 MB, its packed form and two copies of it while it is unpacked. */
const MOST_MEMORY = 512 * 1024 * 1024
/** Where the files of Knowledge are read: each has 50 MB at most, and the process 1 GB. */
const LESS_MEMORY = 320 * 1024 * 1024
/** So many of one PDF may be too large. After that nobody unpacks another one. */
const MOST_TOO_LARGE = 3
/** So long the pages are looked at, when nobody says another time. */
const MOST_MS = 10_000

const inside = (file: PdfFile): Pdfium => file.library['module'] as unknown as Pdfium

/** The names of those that belong to the file as a whole. What stands on a page is found with the page (`onTopOf`), and its name comes from `names` too. */
export function attachedTo(file: PdfFile, names = new AttachedNames()): string[] {
  const pdfium = inside(file)
  const count = Math.min(Math.max(0, pdfium._FPDFDoc_GetAttachmentCount(file.number)), ARCHIVE_LIMITS.lines)
  return Array.from({ length: count }, (_, index) => names.next(nameOf(pdfium, pdfium._FPDFDoc_GetAttachment(file.number, index))))
}

/** For `Inside`. `mostMs`: so long the pages are looked at for files. */
export const insidePdf = (mostMs?: number): OpenPdf => (bytes, left) => FilesOfPdf.open(bytes, { left, ...(mostMs !== undefined && { mostMs }) })

/**
 * Those that `rules` read, with at most `left` bytes in all. One without bytes cannot be read: it is too large, empty, or only named. Throws when the PDF has
 * a password.
 */
export async function filesAttached<Type extends string>(bytes: FileBytes, rules: AttachmentRules<Type>, { left }: { left: number }): Promise<AttachedFile<Type>[]> {
  if (!mayHoldFiles(bytes)) return []
  const pdf = await FilesOfPdf.open(bytes, { mostMemory: LESS_MEMORY })
  const files: AttachedFile<Type>[] = []
  try {
    for (const [index, { name, size, why }] of pdf.files.entries()) {
      const contentType = rules.typeOf(name)
      if (contentType === null || files.length === rules.max) continue
      const fits = why === null && size <= left
      if (fits) left -= size
      files.push({ name, contentType, bytes: fits ? pdf.bytesOf(index) : new Uint8Array() })
    }
  } finally {
    pdf.close()
  }
  return files
}

/** All attached files with the names that `FilesOfPdf` gives them, without a look into one of them. `page`: on which it stands, from 1; null: it belongs to the file as a whole. */
export async function namesAttached(bytes: FileBytes, password: string | null = null): Promise<Array<{ name: string; page: number | null }>> {
  if (!mayHoldFiles(bytes)) return []
  // what cannot be opened here is the matter of whoever reads the file
  const file = await PdfFile.open(bytes, { password, mostMemory: MOST_MEMORY }).catch(() => null)
  if (!file) return []
  try {
    const names = new AttachedNames()
    const whole = attachedTo(file, names).map((name) => ({ name, page: null }))
    return [...whole, ...onPages(file, MOST_MS).map((place) => ({ name: names.next(use(file, place, nameOf) ?? ''), page: place.page + 1 }))]
  } catch {
    return []
  } finally {
    file.close()
  }
}

/** Of an empty name PDFium gives the two signs that stand for its alphabet. */
const nameOf = (pdfium: Pdfium, file: number): string => (file === 0 ? '' : textBy(pdfium, (into, length) => pdfium._FPDFAttachment_GetName(file, into, length)).replace(/^þÿ$/, ''))

/** The attached files of an open PDF. Whoever has opened it closes it. */
export class FilesOfPdf {
  private constructor(private file: PdfFile, private readonly places: readonly Place[], readonly files: readonly AttachedToPdf[]) {}

  /** `left`: so many bytes all of them may have. Throws `PdfNotOpened`, and `ArchiveRefused` when they have more. */
  static async open(bytes: FileBytes, { left = Infinity, mostMs = MOST_MS, password = null, mostMemory = MOST_MEMORY }: { left?: number; mostMs?: number } & PdfFileOptions = {}): Promise<FilesOfPdf> {
    const again = (): Promise<PdfFile> => PdfFile.open(bytes, { password, mostMemory })
    let file = await again()
    try {
      const names = new AttachedNames()
      const places: Place[] = attachedTo(file, names).map((_, index) => ({ index }))
      places.push(...onPages(file, mostMs))
      if (places.length > ARCHIVE_LIMITS.lines) throw new ArchiveRefused('archive_size')
      const files: AttachedToPdf[] = []
      let [all, tooLarge] = [0, 0]
      const own = new AttachedNames()
      for (const place of places) {
        const name = own.next(use(file, place, nameOf) ?? '')
        if (tooLarge === MOST_TOO_LARGE) {
          files.push({ name, size: 0, why: 'too_large' })
          continue
        }
        try {
          const size = use(file, place, sizeOf) ?? null
          files.push({ name, size: size ?? 0, why: size === null ? 'other_way' : null })
          if ((all += size ?? 0) > left) throw new ArchiveRefused('archive_size')
        } catch (error) {
          if (error instanceof ArchiveRefused) throw error
          // PDFium has come to an end, and nothing else can be asked of it
          tooLarge++
          files.push({ name, size: 0, why: 'too_large' })
          file = await again()
        }
      }
      return new FilesOfPdf(file, places, files)
    } catch (error) {
      file.close()
      throw error
    }
  }

  bytesOf(index: number): Uint8Array {
    const { size, why } = this.files[index]!
    if (why !== null) throw new Error('this file cannot be read')
    const bytes = use(this.file, this.places[index]!, (pdfium, file) => bytesIn(pdfium, file, size))
    if (!bytes) throw new Error('the file is not there any more')
    return bytes
  }

  close(): void {
    this.file.close()
  }
}

/** Those that stand on the pages, in their order. */
function onPages(file: PdfFile, mostMs: number): OnPage[] {
  const pdfium = inside(file)
  const end = performance.now() + mostMs
  const places: OnPage[] = []
  for (let page = 0; page < file.pages && performance.now() < end; page++) {
    const loaded = pdfium._FPDF_LoadPage(file.number, page)
    if (loaded === 0) continue
    onAnnotations(pdfium, loaded, (annotation, at) => void (fileOn(pdfium, annotation) !== 0 && places.push({ page, annotation: at })))
    pdfium._FPDF_ClosePage(loaded)
  }
  return places
}

/** `does`: with the attached file. Null: there is none. */
function use<T>(file: PdfFile, place: Place, does: (pdfium: Pdfium, file: number) => T): T | null {
  const pdfium = inside(file)
  if ('index' in place) {
    const attached = pdfium._FPDFDoc_GetAttachment(file.number, place.index)
    return attached === 0 ? null : does(pdfium, attached)
  }
  const page = pdfium._FPDF_LoadPage(file.number, place.page)
  if (page === 0) return null
  const annotation = pdfium._FPDFPage_GetAnnot(page, place.annotation)
  const attached = annotation === 0 ? 0 : pdfium._FPDFAnnot_GetFileAttachment(annotation)
  const found = attached === 0 ? null : does(pdfium, attached)
  if (annotation !== 0) pdfium._FPDFPage_CloseAnnot(annotation)
  pdfium._FPDF_ClosePage(page)
  return found
}

/** When it is unpacked. Null: only its name is in the PDF. */
const sizeOf = (pdfium: Pdfium, file: number): number | null =>
  within(pdfium, 4, (at) => (pdfium._FPDFAttachment_GetFile(file, 0, 0, at) ? new DataView(pdfium.HEAPU8.buffer, at, 4).getUint32(0, true) : null))

const bytesIn = (pdfium: Pdfium, file: number, size: number): Uint8Array =>
  within(pdfium, size + 4, (at) => {
    if (!pdfium._FPDFAttachment_GetFile(file, at + 4, size, at)) throw new Error('the file cannot be unpacked')
    return pdfium.HEAPU8.slice(at + 4, at + 4 + size)
  })
