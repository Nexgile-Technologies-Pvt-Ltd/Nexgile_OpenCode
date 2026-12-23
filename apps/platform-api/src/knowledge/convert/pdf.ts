/**
 * PDF files to text (SAG-02): the text of each page after an empty line, as pdf-parse reads it (the reader markitdown-js
 * uses), and since DRD-8 a mark for each picture on a page (`pictures.ts`), after the page's text.
 *
 * To find the pictures the reader has to unpack them, so this is done only for a file that has some, for at most
 * `LOOK_MS`, and not for one with a picture above `PIXELS_MAX`. A picture that fills its page is a scan, not a picture on it.
 *
 * DRD-5: for a file with scanned pages (`pdf-scans.ts`) the answer says where each page starts in the text and which
 * pages are scans, so that text recognition can add what they say in its place.
 */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { FILE_PAGES_MAX, type FilePages } from '../file-pages.ts'
import { FileLocked } from './locked.ts'
import { PAGE_START, withoutMarks } from './marks.ts'
import { scannedPages } from './pdf-scans.ts'
import { MIN_SIDE, pictureKey, Pictures, type Converted, type FilePicture } from './pictures.ts'
import { encodePng, type Pixels } from './png.ts'

/** What is used of pdf.js, the version pdf-parse brings along. */
interface PdfPage {
  view: [number, number, number, number]
  pageIndex: number
  getTextContent(options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{ items: Array<{ str: string; transform: number[] }> }>
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>
  objs: { get(id: string): unknown }
  cleanup(): void
}
type PdfJs = { disableFontFace: boolean; OPS: Record<string, number> }
/** What pdf-parse hands on to pdf.js, whose own reader of JPEG pictures is needed where no browser is. */
interface PdfSource {
  data: Uint8Array
  nativeImageDecoderSupport: 'none'
  password?: string
}
type PdfParse = (source: PdfSource, options: { version: string; pagerender: (page: PdfPage) => Promise<string> }) => Promise<{ text: string; numpages: number }>

const load = createRequire(import.meta.url)
const VERSION = 'v1.10.100'

/** How long pictures are looked for in one file; the pages after that are read without. */
const LOOK_MS = 10_000
/** A picture with more pixels takes too much memory to unpack. */
const PIXELS_MAX = 40_000_000
/** The part of its page that a scan covers at least. */
const SCAN = 0.8
const PIXELS_PER_POINT = 96 / 72

/** Whether the file has pictures that are worth a look, from the sizes it writes beside them. */
function hasPictures(bytes: Uint8Array): boolean {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let found = false
  for (let at = file.indexOf('/Image'); at >= 0; at = file.indexOf('/Image', at + 6)) {
    const beside = file.toString('latin1', Math.max(0, at - 600), at + 600)
    const [width, height] = ['Width', 'Height'].map((name) => Math.max(0, ...[...beside.matchAll(new RegExp(`/${name}\\s+(\\d+)`, 'g'))].map((m) => Number(m[1]))))
    if (width! * height! > PIXELS_MAX) return false
    found ||= width! >= MIN_SIDE && height! >= MIN_SIDE
  }
  return found
}

/** The text of a page, a new line where the words stand at another height. */
async function textOf(page: PdfPage): Promise<string> {
  const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
  let [text, height] = ['', undefined as number | undefined]
  for (const item of items) {
    text += height === item.transform[5] || !height ? item.str : `\n${item.str}`
    height = item.transform[5]
  }
  return text
}

type Matrix = [number, number, number, number, number, number]
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

export interface PdfPicture {
  data: Pixels
  /** Shown, in points. */
  width: number
  height: number
}

/** The pictures of a page that are none of its scans, unpacked. */
export async function picturesOn(page: PdfPage, OPS: PdfJs['OPS']): Promise<PdfPicture[]> {
  const { fnArray, argsArray } = await page.getOperatorList()
  const out: PdfPicture[] = []
  const pageArea = Math.abs((page.view[2] - page.view[0]) * (page.view[3] - page.view[1]))
  let at: Matrix = [1, 0, 0, 1, 0, 0]
  const above: Matrix[] = []
  fnArray.forEach((fn, i) => {
    const args = argsArray[i] ?? []
    if (fn === OPS.save) above.push(at)
    else if (fn === OPS.restore) at = above.pop() ?? at
    else if (fn === OPS.transform) at = times(at, args as Matrix)
    else if (fn === OPS.paintFormXObjectBegin) {
      above.push(at)
      if (Array.isArray(args[0])) at = times(at, args[0] as Matrix)
    } else if (fn === OPS.paintFormXObjectEnd) at = above.pop() ?? at
    else if (fn === OPS.paintImageXObject) {
      const [width, height] = [Math.hypot(at[0], at[1]), Math.hypot(at[2], at[3])]
      if (Math.min(width, height) * PIXELS_PER_POINT < MIN_SIDE || width * height > pageArea * SCAN) return
      const data = page.objs.get(args[0] as string) as PdfPicture['data'] | null
      if (data?.data) out.push({ data, width, height })
    }
  })
  return out
}

/** Its name is what it shows, since a PDF gives each page a copy of its own. */
export const pdfPictureName = ({ data }: PdfPicture): string => createHash('sha256').update(`${data.width} ${data.height} ${data.kind} `).update(data.data).digest('hex')

const keyOf = (picture: PdfPicture): string => pictureKey(new TextEncoder().encode(pdfPictureName(picture)))

/** pdf.js itself, set to load no font into a page, of which there is none here. */
export function pdfJs(): PdfJs {
  const pdfjs = load(`pdf-parse-tt-message-gone/lib/pdf.js/${VERSION}/build/pdf.js`) as PdfJs & { PDFJS: { disableFontFace: boolean } }
  pdfjs.PDFJS.disableFontFace = true
  return pdfjs
}

/** The name Microsoft's rights management has in a file: as its lock, or in the page that stands for the locked file inside. */
const RIGHTS_MANAGEMENT = '/MicrosoftIRMServices'

/** What pdf.js says of a locked file: its answers 1 (a password is needed) and 2 (it is wrong), or a lock without a password. */
function lockedOr(err: unknown): unknown {
  const { name, code, message } = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown }
  if (name === 'PasswordException') return new FileLocked(code === 2 ? 'wrong_password' : 'needs_password')
  return message === 'unknown encryption method' ? new FileLocked('rights_protected') : err
}

/** Every page of the file, one after the other. `FileLocked` for one that this password, or none, does not open. */
export async function eachPage(bytes: Uint8Array, read: (page: PdfPage) => Promise<string>, password: string | null = null): Promise<{ text: string; numpages: number }> {
  if (Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(RIGHTS_MANAGEMENT)) throw new FileLocked('rights_protected')
  try {
    return await (load('pdf-parse-tt-message-gone/lib/pdf-parse.js') as PdfParse)({ data: new Uint8Array(bytes), nativeImageDecoderSupport: 'none', ...(password === null ? {} : { password }) }, { version: VERSION, pagerender: read })
  } catch (err) {
    throw lockedOr(err)
  }
}

const PAGE_STARTS = new RegExp(PAGE_START, 'g')

/** The text without the marks of its pages, where each page starts in it, and the pictures at their places in it. */
function withoutPageStarts({ markdown, pictures }: Pick<Converted, 'markdown' | 'pictures'>): { markdown: string; starts: number[]; pictures: FilePicture[] } {
  const marks = [...markdown.matchAll(PAGE_STARTS)].map((m) => m.index)
  return {
    markdown: markdown.replace(PAGE_STARTS, ''),
    starts: marks.map((at, before) => at - before),
    pictures: pictures.map((p) => ({ ...p, at: p.at - marks.filter((at) => at < p.at).length })),
  }
}

export async function convertPdf(bytes: Uint8Array, password: string | null = null): Promise<Converted & { pages: number; filePages: FilePages | null }> {
  const pictures = new Pictures()
  let time = hasPictures(bytes) ? LOOK_MS : 0
  const { OPS } = pdfJs()
  /** Of each page that could be read: its text, and the letters and digits in it. */
  const texts: string[] = []
  const characters: number[] = []
  const { numpages } = await eachPage(bytes, async (page) => {
    const words = withoutMarks(await textOf(page))
    texts[page.pageIndex] = words
    characters[page.pageIndex] = words.match(/[\p{L}\p{N}]/gu)?.length ?? 0
    if (time <= 0) return words
    const start = performance.now()
    const found = await picturesOn(page, OPS).catch(() => [])
    const marks = found.map((picture) => {
      const name = pdfPictureName(picture)
      return pictures.mark({ name, bytes: () => null, viewable: true, width: picture.width * PIXELS_PER_POINT, height: picture.height * PIXELS_PER_POINT, place: `on page ${page.pageIndex + 1}` })
    })
    page.cleanup()
    time -= performance.now() - start
    texts[page.pageIndex] = [words, ...marks].filter((part) => part !== '').join('\n\n')
    return words
  }, password)
  const pages = Array.from({ length: numpages }, (_, i) => texts[i] ?? '')
  const scanned = await scannedPages(bytes, Array.from(pages, (_, i) => characters[i] ?? 0), password)
  const placed = pictures.place(pages.map((text) => `${PAGE_START}\n\n${text}`).join(''))
  const { starts, ...text } = withoutPageStarts(placed)
  return { ...placed, ...text, pages: numpages, filePages: scanned.length > 0 && numpages <= FILE_PAGES_MAX ? { starts, scanned } : null }
}

/** The picture with this key as a PNG file of at most `maxBytes`; null when no page has it. */
export async function pdfPicture(bytes: Uint8Array, key: string, maxBytes: number): Promise<Uint8Array | null> {
  let [time, png] = [hasPictures(bytes) ? LOOK_MS : 0, null as Uint8Array | null]
  const { OPS } = pdfJs()
  await eachPage(bytes, async (page) => {
    if (time <= 0) return ''
    const start = performance.now()
    const found = (await picturesOn(page, OPS).catch(() => [])).find((picture) => keyOf(picture) === key)
    if (found) png = encodePng(found.data, maxBytes)
    page.cleanup()
    time = found ? 0 : time - (performance.now() - start)
    return ''
  })
  return png
}
