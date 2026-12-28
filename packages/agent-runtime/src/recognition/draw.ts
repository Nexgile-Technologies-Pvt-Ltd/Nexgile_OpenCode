/** A page as a picture: one of a PDF is drawn at 300 dots an inch, and a photo is its own only page. This runs only in the processes of `child.ts` and `show-child.ts`. */
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { type Grey, greyOf, pagesOfPicture, showDots, type Shown, type ShowOptions, showPicture } from '@nexgile/text-recognition'

/** Of what a page can come. */
export type PageForm = 'pdf' | 'picture'

const POINTS_AN_INCH = 72
const DOTS_AN_INCH = 300
/** An A3 page has 17 million dots at 300 dots an inch. A larger one is drawn smaller. */
const MOST_DOTS = 25_000_000

/** Page 1 is the first one. Throws for a page that is not there, and for a file that cannot be opened. */
export async function drawPage(form: PageForm, bytes: Uint8Array, page: number): Promise<Grey> {
  if (form === 'picture') return greyOf(bytes, page)
  const { data, width, height } = await drawn(bytes, page, 'Gray', (square) => Math.min(DOTS_AN_INCH, Math.sqrt(MOST_DOTS / square)))
  return { data, width, height }
}

/** How many pages a file has. Throws for one that cannot be opened. */
export async function pagesOf(form: PageForm, bytes: Uint8Array): Promise<number> {
  return form === 'picture' ? pagesOfPicture(bytes) : (await (await PDFiumLibrary.init()).loadDocument(bytes)).getPageCount()
}

/** The same page in its colours, for somebody who looks at it. */
export async function showPage(form: PageForm, bytes: Uint8Array, page: number, options: ShowOptions): Promise<Shown> {
  if (form === 'picture') return showPicture(bytes, page, options)
  return showDots({ ...(await drawn(bytes, page, 'RGBA', (_, longer) => options.mostSide / longer)), channels: 4 }, options)
}

/** `dotsOf`: how many dots an inch has, by the square inches of the page and its longer side. */
async function drawn(bytes: Uint8Array, page: number, colorSpace: 'Gray' | 'RGBA', dotsOf: (square: number, longer: number) => number): Promise<{ data: Uint8Array; width: number; height: number }> {
  const document = await (await PDFiumLibrary.init()).loadDocument(bytes)
  const sheet = document.getPage(page - 1)
  const { originalWidth, originalHeight } = sheet.getOriginalSize()
  const square = (originalWidth * originalHeight) / POINTS_AN_INCH ** 2
  if (!(square > 0)) throw new Error('the page has no size')
  const { data, width, height } = await sheet.render({ scale: dotsOf(square, Math.max(originalWidth, originalHeight) / POINTS_AN_INCH) / POINTS_AN_INCH, colorSpace, render: 'bitmap' })
  return { data, width, height }
}
