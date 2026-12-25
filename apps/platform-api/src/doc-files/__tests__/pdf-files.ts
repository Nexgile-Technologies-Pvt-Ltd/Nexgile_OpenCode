/**
 * Reads a PDF for the tests with PDFium, the reader of Chromium: its words as a person would select them, its bookmarks,
 * where its links lead, and the structure a screen reader follows.
 */
import { PDFiumLibrary } from '@hyzyla/pdfium'

/** An element of the structure on one page: what it is, its words with those of the elements in it, and what is said of it. */
export interface PdfElement {
  type: string
  text: string
  alt: string
  language: string
  children: PdfElement[]
}

export interface PdfPage {
  width: number
  height: number
  text: string
  /** Each link: an address, or the page it leads to (from 1). */
  links: (string | number)[]
  tree: PdfElement[]
  /** The words that are in no element, such as those of a header. */
  outside: string
  /** Where each run of words and each picture stands, in points from the left and from the bottom. */
  boxes: { words: string | null; left: number; bottom: number; right: number; top: number }[]
}

export interface PdfBookmark {
  title: string
  page: number
  children: PdfBookmark[]
}

/** PDFium's own functions: the package's classes give the text and pages, not the structure. */
type Raw = Record<`_${string}`, (...args: number[]) => number> & { wasmExports: { malloc: (size: number) => number; free: (at: number) => void }; HEAPU8: Uint8Array }

const library = (await PDFiumLibrary.init()) as unknown as { module: Raw }
const raw = library.module

/** Calls a function that says how many bytes it has and writes them when there is room. */
function bytesOf(call: (at: number, size: number) => number): Buffer {
  const size = call(0, 0)
  if (size <= 0) return Buffer.alloc(0)
  const at = raw.wasmExports.malloc(size)
  try {
    call(at, size)
    return Buffer.from(raw.HEAPU8.slice(at, at + size))
  } finally {
    raw.wasmExports.free(at)
  }
}
const wide = (call: (at: number, size: number) => number) => bytesOf(call).toString('utf16le').replace(/\0+$/, '')

/** As a reader compares text: letters of a joined form are the letters, and marks that are not seen do not count. */
export const plainText = (text: string) => text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufffe\ufeff\u0002]/g, '')

export async function pdfFile(bytes: Uint8Array) {
  const start = raw.wasmExports.malloc(bytes.length)
  raw.HEAPU8.set(bytes, start)
  const document = raw._FPDF_LoadMemDocument!(start, bytes.length, 0)
  if (!document) throw new Error('PDFium cannot open the file')
  try {
    const target = (link: number) => {
      const action = raw._FPDFLink_GetAction!(link)
      const address = action ? bytesOf((at, size) => raw._FPDFAction_GetURIPath!(document, action, at, size)).toString('utf8').replace(/\0+$/, '') : ''
      if (address) return address
      const place = raw._FPDFLink_GetDest!(document, link) || (action ? raw._FPDFAction_GetDest!(document, action) : 0)
      return raw._FPDFDest_GetDestPageIndex!(document, place) + 1
    }
    const bookmarks = (parent: number): PdfBookmark[] => {
      const out: PdfBookmark[] = []
      for (let at = raw._FPDFBookmark_GetFirstChild!(document, parent); at; at = raw._FPDFBookmark_GetNextSibling!(document, at)) {
        const place = raw._FPDFBookmark_GetDest!(document, at)
        out.push({ title: wide((to, size) => raw._FPDFBookmark_GetTitle!(at, to, size)), page: raw._FPDFDest_GetDestPageIndex!(document, place) + 1, children: bookmarks(at) })
      }
      return out
    }
    const pages = Array.from({ length: raw._FPDF_GetPageCount!(document) }, (_, i) => readPage(raw._FPDF_LoadPage!(document, i), target))
    return {
      pages,
      text: plainText(pages.map((p) => p.text).join('\n')),
      bookmarks: bookmarks(0),
      tagged: raw._FPDFCatalog_IsTagged!(document) === 1,
      language: wide((at, size) => raw._FPDFCatalog_GetLanguage!(document, at, size)),
      /** Everything as it is stored, for what a reader does not tell. */
      stored: Buffer.from(bytes).toString('latin1'),
      /** Every element of a kind, over all pages. */
      all: (type: string) => pages.flatMap((p) => elements(p.tree)).filter((e) => e.type === type),
    }
  } finally {
    raw._FPDF_CloseDocument!(document)
    raw.wasmExports.free(start)
  }
}
export type PdfFile = Awaited<ReturnType<typeof pdfFile>>

export const elements = (tree: readonly PdfElement[]): PdfElement[] => tree.flatMap((e) => [e, ...elements(e.children)])

function readPage(page: number, target: (link: number) => string | number): PdfPage {
  const text = raw._FPDFText_LoadPage!(page)
  const at = raw.wasmExports.malloc(16)
  try {
    const count = raw._FPDFText_CountChars!(text)
    const boxes: PdfPage['boxes'] = []
    // the words of each piece of marked text, in the order they are drawn (Arabic is drawn from the left)
    const marked = new Map<number, string>()
    const read = (object: number) => {
      if (raw._FPDFPageObj_GetType!(object) === 5) for (let i = 0; i < raw._FPDFFormObj_CountObjects!(object); i++) read(raw._FPDFFormObj_GetObject!(object, i))
      const id = raw._FPDFPageObj_GetMarkedContentID!(object)
      const words = raw._FPDFPageObj_GetType!(object) === 1 ? wide((to, size) => raw._FPDFTextObj_GetText!(object, text, to, size)) : ''
      marked.set(id, (marked.get(id) ?? '') + words)
      if ((raw._FPDFPageObj_GetType!(object) === 1 || raw._FPDFPageObj_GetType!(object) === 3) && raw._FPDFPageObj_GetBounds!(object, at, at + 4, at + 8, at + 12)) {
        const [left, bottom, right, top] = [0, 4, 8, 12].map((i) => new DataView(raw.HEAPU8.buffer).getFloat32(at + i, true)) as [number, number, number, number]
        boxes.push({ words: raw._FPDFPageObj_GetType!(object) === 1 ? plainText(words) : null, left, bottom, right, top })
      }
    }
    for (let i = 0; i < raw._FPDFPage_CountObjects!(page); i++) read(raw._FPDFPage_GetObject!(page, i))

    const element = (el: number): PdfElement => {
      const children: PdfElement[] = []
      let words = ''
      const count = Math.max(raw._FPDF_StructElement_CountChildren!(el), raw._FPDF_StructElement_GetMarkedContentIdCount!(el))
      for (let i = 0; i < count; i++) {
        const id = raw._FPDF_StructElement_GetMarkedContentIdAtIndex!(el, i)
        const child = id < 0 ? raw._FPDF_StructElement_GetChildAtIndex!(el, i) : 0
        if (child) children.push(element(child))
        words += child ? children.at(-1)!.text : id < 0 ? '' : (marked.get(id) ?? '')
      }
      return {
        type: wide((to, size) => raw._FPDF_StructElement_GetType!(el, to, size)),
        text: plainText(words),
        alt: wide((to, size) => raw._FPDF_StructElement_GetAltText!(el, to, size)),
        language: wide((to, size) => raw._FPDF_StructElement_GetLang!(el, to, size)),
        children,
      }
    }
    const structure = raw._FPDF_StructTree_GetForPage!(page)
    const tree = structure ? Array.from({ length: Math.max(0, raw._FPDF_StructTree_CountChildren!(structure)) }, (_, i) => element(raw._FPDF_StructTree_GetChildAtIndex!(structure, i))) : []
    if (structure) raw._FPDF_StructTree_Close!(structure)

    const links: (string | number)[] = []
    // it keeps where it is in the first four bytes, and puts the link into the next
    raw.HEAPU8.fill(0, at, at + 8)
    while (raw._FPDFLink_Enumerate!(page, at, at + 4)) links.push(target(new DataView(raw.HEAPU8.buffer).getInt32(at + 4, true)))
    return {
      width: raw._FPDF_GetPageWidth!(page),
      height: raw._FPDF_GetPageHeight!(page),
      text: count > 0 ? bytesOf((to, size) => (size === 0 ? (count + 1) * 2 : raw._FPDFText_GetText!(text, 0, count, to))).toString('utf16le').replace(/\0+$/, '') : '',
      links,
      tree,
      outside: plainText(marked.get(-1) ?? ''),
      boxes,
    }
  } finally {
    raw.wasmExports.free(at)
    raw._FPDFText_ClosePage!(text)
    raw._FPDF_ClosePage!(page)
  }
}
