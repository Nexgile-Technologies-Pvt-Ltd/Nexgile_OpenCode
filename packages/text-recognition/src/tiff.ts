/**
 * TIFF, as scanners, fax machines and archives write it: one file with several pages. Leptonica, which comes with Tesseract, opens the first page of a
 * file, so the head of the file is made to begin with the page that is wanted (TIFF 6.0, section 2).
 */
import { pngBy } from './tesseract.ts'

const MOST_PAGES = 10_000
/** NewSubfileType: a smaller copy of another page, or a mask. */
const KIND = 254
const NO_PAGE = 0b101
const X_DOTS = 282
const Y_DOTS = 283
/** The kinds of values that a field here can have, and their bytes. */
const SHORT = 3
const LONG = 4

export const isTiff = (file: Uint8Array): boolean => file.length > 8 && ((file[0] === 0x49 && file[1] === 0x49 && file[2] === 42 && file[3] === 0) || (file[0] === 0x4d && file[1] === 0x4d && file[2] === 0 && file[3] === 42))

interface TiffPage {
  /** Where the list of its fields begins. */
  at: number
  /** So many times as wide as high is a dot, when the paper is measured: a fax of the usual kind has half as many lines as it needs. */
  narrowed: number
}

/** The pages of a file, one after the other. A file that says nonsense has those up to there. */
export function pagesOfTiff(file: Uint8Array): TiffPage[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const isLittle = file[0] === 0x49
  const [short, long] = [(at: number) => view.getUint16(at, isLittle), (at: number) => view.getUint32(at, isLittle)]
  const pages: TiffPage[] = []
  const seen = new Set<number>()
  for (let at = long(4); at !== 0 && at + 2 <= file.length && !seen.has(at) && pages.length < MOST_PAGES; ) {
    seen.add(at)
    const count = short(at)
    const end = at + 2 + count * 12
    if (end + 4 > file.length) break
    let isPage = true
    const dots: Record<number, number> = {}
    for (let field = at + 2; field < end; field += 12) {
      const [tag, type] = [short(field), short(field + 2)]
      if (tag === KIND) isPage = ((type === SHORT ? short(field + 8) : type === LONG ? long(field + 8) : 0) & NO_PAGE) === 0
      if (tag !== X_DOTS && tag !== Y_DOTS) continue
      const place = long(field + 8)
      if (place + 8 <= file.length && long(place + 4) > 0) dots[tag] = long(place) / long(place + 4)
    }
    const narrowed = dots[X_DOTS]! / dots[Y_DOTS]!
    if (isPage) pages.push({ at, narrowed: narrowed > 0.2 && narrowed < 5 ? narrowed : 1 })
    at = long(end)
  }
  return pages
}

/** One page as a PNG, and how much higher than it is it has to be drawn. */
export async function pngOfTiff(file: Uint8Array, page: number): Promise<{ png: Uint8Array; higher: number }> {
  const found = pagesOfTiff(file)[page - 1]
  if (!found) throw new Error('the file has no such page')
  const own = file.slice()
  new DataView(own.buffer).setUint32(4, found.at, own[0] === 0x49)
  return { png: await pngBy(own), higher: found.narrowed }
}
