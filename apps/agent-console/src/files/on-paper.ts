/** Parts of a document that a program has read from a picture (BLD-4): which ones they are, and how one is asked for with some of its words. Light, for pages that show the picture later. */

/** Signs in an address, as the Runtime takes them (`knowledge_bases.document_place`). */
const MOST_SIGNS = 1000
export interface Words {
  start: number
  end: number
}

/** Whether this part stands on a scan or a photo, so that its page says more than its text. `on`: the pages of the document that are pictures. */
export function isOnPaper(recognised: { on: readonly number[] } | null, place: string): boolean {
  if (recognised === null) return false
  const [, page] = /^Page (\d+)$/.exec(place) ?? []
  if (page !== undefined) return recognised.on.includes(Number(page))
  // a photo has no pages, and in an archive each file has its own
  return place === '' || /, Page \d+$/.test(place) || /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic|avif)$/i.test(place)
}

/** `12-40,55-80`. Of very many places, the first ones. Null: all of the part. */
export function wordsAsked(words: readonly Words[]): string | null {
  let asked = ''
  for (const { start, end } of words) {
    const next = `${asked === '' ? '' : `${asked},`}${start}-${end}`
    if (next.length > MOST_SIGNS) break
    asked = next
  }
  return asked === '' ? null : asked
}
/** As it stands in an address that somebody has changed: what is none of it counts as nothing. */
export const wordsIn = (asked: string | null): string | null => (asked !== null && asked.length <= MOST_SIGNS && /^\d{1,7}-\d{1,7}(?:,\d{1,7}-\d{1,7})*$/.test(asked) ? asked : null)
