/**
 * The pictures of a scanned file (DRD-5): PDFium, the PDF reader of Chromium, as WebAssembly draws one page at a time
 * in grey, 300 dots an inch, turned as the PDF says. A page that would be larger than 25 million pixels (an A3 page
 * has 17 million) is drawn smaller. An image file is its own only page. Nothing is written to a disk.
 */
import { isKnowledgeImageType } from '../limits.ts'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { encodePng } from '@nexgile/file-readers/png'
import type { PageImage } from './engine.ts'
import { turnOf } from '@nexgile/shared/utils/photo'

export const DOTS_PER_INCH = 300
export const PAGE_MAX_PIXELS = 25_000_000
const POINTS_PER_INCH = 72

export interface PageSource {
  readonly pages: number
  /** The page's picture, counted from 1; it throws for a page that is not there or that cannot be drawn. */
  draw(page: number): Promise<PageImage>
}

/** The most dots an inch at which a page of this size (in points) stays within the limit. */
export function dotsPerInchFor(width: number, height: number): number {
  const pixelsAtOne = (width / POINTS_PER_INCH) * (height / POINTS_PER_INCH)
  return Math.min(DOTS_PER_INCH, Math.floor(Math.sqrt(PAGE_MAX_PIXELS / pixelsAtOne)))
}

async function openPdf(bytes: Uint8Array): Promise<PageSource> {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium')
  const document = await (await PDFiumLibrary.init()).loadDocument(bytes)
  return {
    pages: document.getPageCount(),
    async draw(number) {
      const page = document.getPage(number - 1)
      try {
        const { originalWidth, originalHeight } = page.getOriginalSize()
        if (!(originalWidth > 0 && originalHeight > 0)) throw new Error('the page has no size')
        const dotsPerInch = dotsPerInchFor(originalWidth, originalHeight)
        const { data, width, height } = await page.render({ scale: dotsPerInch / POINTS_PER_INCH, colorSpace: 'Gray', render: 'bitmap', renderFormFields: true })
        return { grey: data, width, height, dotsPerInch }
      } finally {
        page.close()
      }
    },
  }
}

/** The longer side of a page that somebody looks at: a model is shown no more of it. */
const SHOWN_SIDE = 2000

/** DPH-8: a page of a PDF in colour, as a PNG file of at most `maxBytes`; null for a page that is not there. */
export async function pagePicture(bytes: Uint8Array, number: number, maxBytes: number): Promise<Uint8Array | null> {
  const { PDFiumLibrary } = await import('@hyzyla/pdfium')
  const document = await (await PDFiumLibrary.init()).loadDocument(bytes)
  if (number > document.getPageCount()) return null
  const page = document.getPage(number - 1)
  try {
    const { originalWidth, originalHeight } = page.getOriginalSize()
    if (!(originalWidth > 0 && originalHeight > 0)) return null
    const { data, width, height } = await page.render({ scale: SHOWN_SIDE / Math.max(originalWidth, originalHeight), colorSpace: 'RGBA', render: 'bitmap', renderFormFields: true })
    return encodePng({ width, height, kind: RGBA, data }, maxBytes)
  } finally {
    page.close()
  }
}
/** As pdf.js counts the kinds of pixels (`Pixels.kind`). */
const RGBA = 3

function openImage(bytes: Uint8Array): PageSource {
  const info = imageInfo(bytes)
  if (!info) throw new Error('not an image')
  return {
    pages: 1,
    draw(number) {
      if (number !== 1) return Promise.reject(new Error('an image has one page'))
      if ((info.width ?? 0) * (info.height ?? 0) > PAGE_MAX_PIXELS) return Promise.reject(new Error('the image is too large'))
      return Promise.resolve({ file: bytes, exif: turnOf(bytes) })
    },
  }
}

/** The pages of a PDF or an image file; it throws for a file that cannot be opened. */
export async function openPages(bytes: Uint8Array, contentType: string): Promise<PageSource> {
  if (contentType === 'application/pdf') return openPdf(bytes)
  if (isKnowledgeImageType(contentType)) return openImage(bytes)
  throw new Error('unsupported content type')
}
