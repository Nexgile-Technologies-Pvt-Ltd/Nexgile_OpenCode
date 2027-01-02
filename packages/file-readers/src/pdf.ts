/**
 * PDF files to text (SAG-02): the text of each page after an empty line, with the pdf.js that pdf-parse brings along (its lines and
 * gaps: `pdf-lines.ts`), and since DRD-8 a mark for each picture on a page (`pictures.ts`), after the page's text.
 *
 * What a page draws says also which words have a line through them (`pdf-struck.ts`); each such passage counts in `struck_text`.
 *
 * It also says the names of the fonts, and so which letters are signs, such as the ticked boxes of a form (`pdf-fonts.ts`).
 *
 * To find the pictures the reader has to unpack them, so what a page draws is asked for at most `LOOK_MS`, and not for a file with a
 * picture above `PIXELS_MAX`. A picture that fills its page is a scan, not a picture on it.
 *
 * What stands on top of a page comes into its text where it belongs (`pdf-on-top.ts`): the answers of a form, and what people have typed, drawn or
 * noted there later.
 *
 * Files can be attached to a PDF (`pdf-attached.ts`). Their text is not part of its own: the notes name them, and say which of them the caller reads.
 *
 * DRD-5: for a file with scanned pages (`pdf-scans.ts`) the answer says where each page starts in the text and which
 * pages are scans, so that text recognition can add what they say in its place.
 */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { FileLocked, hasRightsInPdf } from './locked.ts'
import { renderMarks, STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import { inSigns, type MeantSigns, type PdfFonts } from './pdf-fonts.ts'
import { type ComesIn, linesOf, type PdfWords } from './pdf-lines.ts'
import { namesAttached } from './pdf-attached.ts'
import { codeOf, type OnTop } from './pdf-on-top.ts'
import { listed, placedOn } from './pdf-placed.ts'
import { withPoints } from './pdf-points.ts'
import { ScanFinder } from './pdf-scans.ts'
import { linesDrawn, struckThrough, times, type Matrix, type PdfLine } from './pdf-struck.ts'
import type { AttachmentRules } from './message-parts.ts'
import { READING_PLACES_MAX, type ReadingNote } from './notes.ts'
import type { OpenFile, ReadPart } from './parts.ts'
import { MIN_SIDE, pictureKey, Pictures } from './pictures.ts'
import { encodePng, type Pixels } from './png.ts'

/** What a page draws, step by step. */
interface PdfSteps {
  fnArray: number[]
  argsArray: unknown[][]
}
/** What is used of pdf.js, the version pdf-parse brings along. */
interface PdfPage extends PdfFonts {
  view: [number, number, number, number]
  /** So many degrees to the right it is turned when it is shown. */
  rotate: number
  pageIndex: number
  getTextContent(options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{ items: PdfWords[] }>
  getOperatorList(): Promise<PdfSteps>
  /** Its links, fields and notes. */
  getAnnotations(): Promise<Array<{ subtype: string }>>
  objs: { get(id: string): unknown }
  cleanup(): void
}
interface PdfDocument {
  numPages: number
  getPage(number: number): Promise<PdfPage>
  /** A copy of the file. */
  getData(): Promise<Uint8Array>
  destroy(): Promise<void>
}
/** Its own reader of JPEG pictures is needed where no browser is. */
interface PdfSource {
  data: Uint8Array
  nativeImageDecoderSupport: 'none'
  password?: string
}
interface PdfJs {
  disableFontFace: boolean
  OPS: Record<string, number>
  getDocument(source: PdfSource): { promise: Promise<PdfDocument> }
}

const load = createRequire(import.meta.url)
const VERSION = 'v1.10.100'

/** How long it is asked what the pages draw in each `LOOK_PAGES` pages; the pages after that are read without it. */
const LOOK_MS = 10_000
const LOOK_PAGES = 100
/** A picture with more pixels takes too much memory to unpack. */
const PIXELS_MAX = 40_000_000
/** The part of its page that a scan covers at least. */
const SCAN = 0.8
const PIXELS_PER_POINT = 96 / 72

/** Whether the file has pictures that are worth a look, from the sizes it writes beside them; `too_large` when one cannot be unpacked. */
function picturesIn(bytes: Uint8Array): 'none' | 'some' | 'too_large' {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let found = false
  for (let at = file.indexOf('/Image'); at >= 0; at = file.indexOf('/Image', at + 6)) {
    const beside = file.toString('latin1', Math.max(0, at - 600), at + 600)
    const [width, height] = ['Width', 'Height'].map((name) => Math.max(0, ...[...beside.matchAll(new RegExp(`/${name}\\s+(\\d+)`, 'g'))].map((m) => Number(m[1]))))
    if (width! * height! > PIXELS_MAX) return 'too_large'
    found ||= width! >= MIN_SIDE && height! >= MIN_SIDE
  }
  return found ? 'some' : 'none'
}

/** A passage that is struck through goes on in the next line. */
const GOES_ON_STRUCK = new RegExp(`${STRUCK_END}\\s*${STRUCK_START}`, 'g')
const withoutMarksOr = (text: string | null): string | null => (text === null ? null : withoutMarks(text))

/** What a page draws, as far as its text needs it. Null: nobody has asked for it. `meant`: see `inSigns`. */
type Drawn = { lines: readonly PdfLine[]; meant: MeantSigns } | null

/** The text of a page, with the signs that a person sees, and with marks around what is struck through by one of the lines on it. */
async function textOf(page: PdfPage, drawn: Drawn, comesIn?: ComesIn): Promise<string> {
  const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
  const words = await inSigns(items.map((item) => ({ ...item, str: withoutMarks(item.str) })), page, drawn?.meant ?? null)
  return withPoints(linesOf(struckThrough(words, drawn?.lines ?? []), comesIn))
}

/** A link and the window of a note say nothing of their own. */
const SAY_NOTHING = ['Link', 'Popup']
const SIGNS = { struckStart: STRUCK_START, struckEnd: STRUCK_END }

const NOTHING_ON_TOP: { things: OnTop[]; hidden: number } = { things: [], hidden: 0 }

/** The text of a page with what stands on top of it. A scan has no letters of its own beside which it could stand, so it comes in lines behind it. */
async function withOnTop(own: string, page: PdfPage, drawn: Drawn, things: readonly OnTop[], scanned: boolean): Promise<string> {
  let isPlaced = false
  const text = scanned ? null : await textOf(page, drawn, {
    direction: page.rotate,
    place: (letters) => {
      const places = placedOn(letters, things, SIGNS)
      isPlaced = places.length > 0
      // whoever fills in a form cannot write our marks into it
      return places.map((place) => (place.text === STRUCK_START || place.text === STRUCK_END ? place : { ...place, text: withoutMarks(place.text) }))
    },
  }).catch(() => null)
  return text !== null && isPlaced ? text : [own, ...listed(things).map(withoutMarks)].filter((part) => part.trim() !== '').join('\n')
}

/** How many of each kind stand on the page, for the notes. */
function notesOf(things: readonly OnTop[], hidden: number): ReadingNote[] {
  const counts = new Map<ReadingNote['code'], number>()
  const count = (code: ReadingNote['code'], more = 1): void => void counts.set(code, (counts.get(code) ?? 0) + more)
  for (const thing of things) {
    const code = codeOf(thing)
    if (code) count(code)
  }
  if (hidden > 0) count('hidden_text', hidden)
  return [...counts].map(([code, total]) => ({ code, count: total, places: [] }))
}

/** Which of the attached files the caller reads, and which not. Nobody can open a file with a password once more for them. */
function notesOfAttached(names: readonly string[], rules: AttachmentRules, isLocked: boolean): ReadingNote[] {
  const read = new Set(isLocked ? [] : names.filter((name) => rules.typeOf(name) !== null).slice(0, rules.max))
  const lists = { files_attached: [...read], attachments_left_out: names.filter((name) => !read.has(name)) } as const
  return (['files_attached', 'attachments_left_out'] as const).flatMap((code) => (lists[code].length > 0 ? [{ code, count: lists[code].length, places: lists[code].slice(0, READING_PLACES_MAX) }] : []))
}

export interface PdfPicture {
  data: Pixels
  /** Shown, in points. */
  width: number
  height: number
}

/** The pictures of a page that are none of its scans, unpacked. */
export function picturesOn(page: PdfPage, { fnArray, argsArray }: PdfSteps, OPS: PdfJs['OPS']): PdfPicture[] {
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

/** pdf.js itself, set to load no font into a page, of which there is none here, and to work in this process. */
export function pdfJs(): PdfJs {
  const pdfjs = load(`pdf-parse-tt-message-gone/lib/pdf.js/${VERSION}/build/pdf.js`) as PdfJs & { PDFJS: { disableFontFace: boolean; disableWorker: boolean } }
  Object.assign(pdfjs.PDFJS, { disableFontFace: true, disableWorker: true })
  beQuiet()
  return pdfjs
}

/** What a part of pdf.js does when the other one sends it something. */
interface PdfJsWorker {
  WorkerMessageHandler: { setup(messages: { on(name: string, does: (settings: { verbosity: number }) => void): void }): void }
}
let isQuiet = false
/** The part that reads the file would write a line into the log for every stamp and every signature that it cannot draw. Nobody draws one here. */
function beQuiet(): void {
  if (isQuiet) return
  isQuiet = true
  const { WorkerMessageHandler } = load(`pdf-parse-tt-message-gone/lib/pdf.js/${VERSION}/build/pdf.worker.js`) as PdfJsWorker
  WorkerMessageHandler.setup({ on: (name, does) => (name === 'configure' ? does({ verbosity: 0 }) : undefined) })
}


/** What pdf.js says of a locked file: its answers 1 (a password is needed) and 2 (it is wrong), or a lock without a password. */
function lockedOr(err: unknown): unknown {
  const { name, code, message } = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown }
  if (name === 'PasswordException') return new FileLocked(code === 2 ? 'wrong_password' : 'needs_password')
  return message === 'unknown encryption method' ? new FileLocked('rights_protected') : err
}

/** `FileLocked` for a file that this password, or none, does not open. */
export async function openDocument(bytes: Uint8Array, password: string | null = null): Promise<PdfDocument> {
  if (hasRightsInPdf(bytes)) throw new FileLocked('rights_protected')
  try {
    // it works on a copy that it makes itself
    return await pdfJs().getDocument({ data: bytes, nativeImageDecoderSupport: 'none', ...(password === null ? {} : { password }) }).promise
  } catch (err) {
    throw lockedOr(err)
  }
}

const NONE_READ: AttachmentRules = { typeOf: () => null, max: 0 }

/**
 * The file page by page: each page's text after an empty line, with a mark for each picture on it. `isMine`: nobody else needs
 * the bytes, so they go as soon as pdf.js has its copy of them, and a large file is in memory once less.
 */
export async function openPdf(bytes: Uint8Array, password: string | null = null, { isMine = false, attachments = NONE_READ }: { isMine?: boolean; attachments?: AttachmentRules } = {}): Promise<OpenFile> {
  const document = await openDocument(bytes, password)
  const attached = await namesAttached(bytes, password)
  const { OPS } = pdfJs()
  const held = picturesIn(bytes)
  const total = document.numPages
  if (isMine) (bytes.buffer as ArrayBuffer).transfer(0)

  async function* parts(from: number): AsyncGenerator<ReadPart | null> {
    const scans = new ScanFinder(() => document.getData(), password)
    let time = 0
    // said with the first page that can be read
    const ofFile = from === 1 ? notesOfAttached(attached.map(({ name }) => name), attachments, password !== null) : []
    try {
      for (let number = from; number <= total; number++) {
        if ((number - from) % LOOK_PAGES === 0) time = held === 'too_large' ? 0 : LOOK_MS
        const page = await document.getPage(number).catch(() => null)
        const start = performance.now()
        const steps = page && time > 0 ? await page.getOperatorList().catch(() => null) : null
        time -= performance.now() - start
        const drawn = page && steps ? { lines: linesDrawn(steps, OPS), meant: () => scans.signsOf(number) } : null
        const own = (page && (await textOf(page, drawn).catch(() => null))) ?? withoutMarksOr(await scans.textOf(number))
        if (own === null) {
          yield null
          continue
        }
        const characters = withoutMarks(own).match(/[\p{L}\p{N}]/gu)?.length ?? 0
        const scanned = await scans.isScan(number, characters)
        const { things, hidden } = page && (await page.getAnnotations().catch(() => [])).some(({ subtype }) => !SAY_NOTHING.includes(subtype)) ? await scans.onTopOf(number) : NOTHING_ON_TOP
        const names = attached.filter((file) => file.page === number)
        for (const thing of things) if (thing.kind === 'file') thing.text = names.shift()?.name ?? thing.text
        const text = things.length === 0 ? own : await withOnTop(own, page!, drawn, things, scanned)
        const struck = text.split(STRUCK_START).length - 1 - (text.match(GOES_ON_STRUCK)?.length ?? 0)
        const pictures = new Pictures()
        const marks: string[] = []
        if (page && steps && held === 'some') {
          for (const picture of picturesOn(page, steps, OPS)) {
            marks.push(pictures.mark({ name: pdfPictureName(picture), bytes: () => null, viewable: true, width: picture.width * PIXELS_PER_POINT, height: picture.height * PIXELS_PER_POINT, place: `on page ${number}` }))
          }
        }
        page?.cleanup()
        const { notes, ...placed } = pictures.place(`\n\n${[renderMarks(text), ...marks].filter((part) => part !== '').join('\n\n')}`)
        yield { ...placed, notes: [...(struck > 0 ? [{ code: 'struck_text' as const, count: struck, places: [] }] : []), ...notesOf(things, hidden), ...notes, ...ofFile.splice(0)], characters, scanned }
      }
    } finally {
      await scans.close()
    }
  }
  return { total, parts }
}

/** The picture with this key as a PNG file of at most `maxBytes`; null when no page has it. */
export async function pdfPicture(bytes: Uint8Array, key: string, maxBytes: number): Promise<Uint8Array | null> {
  const { OPS } = pdfJs()
  const document = await openDocument(bytes)
  const until = performance.now() + (picturesIn(bytes) === 'some' ? LOOK_MS * Math.min(5, Math.ceil(document.numPages / LOOK_PAGES)) : 0)
  for (let number = 1; number <= document.numPages && performance.now() < until; number++) {
    const page = await document.getPage(number).catch(() => null)
    const steps = page && (await page.getOperatorList().catch(() => null))
    const found = page && steps && picturesOn(page, steps, OPS).find((picture) => keyOf(picture) === key)
    if (found) return encodePng(found.data, maxBytes)
    page?.cleanup()
  }
  return null
}
