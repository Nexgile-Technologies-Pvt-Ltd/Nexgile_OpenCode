/** A page as a picture: one of a PDF is drawn at 300 dots an inch, and a photo is its own only page. This runs only in the process of `child.ts`. */
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { type Grey, greyOf } from '@nexgile/text-recognition'

/** Of what a page can come. */
export type PageForm = 'pdf' | 'picture'

const POINTS_AN_INCH = 72
const DOTS_AN_INCH = 300
/** An A3 page has 17 million dots at 300 dots an inch. A larger one is drawn smaller. */
const MOST_DOTS = 25_000_000

/** Page 1 is the first one. Throws for a page that is not there, and for a file that cannot be opened. */
export async function drawPage(form: PageForm, bytes: Uint8Array, page: number): Promise<Grey> {
  if (form === 'picture') return greyOf(bytes, page)
  const document = await (await PDFiumLibrary.init()).loadDocument(bytes)
  const drawn = document.getPage(page - 1)
  const { originalWidth, originalHeight } = drawn.getOriginalSize()
  const square = (originalWidth * originalHeight) / POINTS_AN_INCH ** 2
  if (!(square > 0)) throw new Error('the page has no size')
  const dots = Math.min(DOTS_AN_INCH, Math.sqrt(MOST_DOTS / square))
  const { data, width, height } = await drawn.render({ scale: dots / POINTS_AN_INCH, colorSpace: 'Gray', render: 'bitmap' })
  return { data, width, height }
}
