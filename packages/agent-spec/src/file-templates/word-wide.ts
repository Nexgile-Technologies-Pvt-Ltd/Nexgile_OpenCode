/** Pages that are turned in a document of Word, because a table on them has more columns than an upright page has room for. */
import type { PageRoom } from './word-words.ts'

/** Around what shall stand on a turned page. They are taken away before the file is written. */
export const [WIDE_BEGINS, WIDE_ENDS] = ['<!--written here: wide-->', '<!--written here: /wide-->']
/** What somebody sees on a page. */
const SEEN = /<w:(?:t|tbl|drawing|pict|object|sym|fldSimple|instrText)[\s>/]/
const SECTION = /<w:sectPr\b[^>]*?(?:\/>|>[\s\S]*?<\/w:sectPr>)/g

const numberIn = (xml: string, element: string, name: string, other: number): number => {
  const value = new RegExp(String.raw`<w:${element}\b[^>]*?\sw:${name}="(\d+)"`).exec(xml)?.[1]
  return value === undefined ? other : Number(value)
}

/** The last section stands at the end of the document. */
export function pageRoomOf(xml: string): PageRoom {
  const section = xml.match(SECTION)?.at(-1) ?? ''
  const [width, height, margins] = [numberIn(section, 'pgSz', 'w', 11_906), numberIn(section, 'pgSz', 'h', 16_838), numberIn(section, 'pgMar', 'left', 1_440) + numberIn(section, 'pgMar', 'right', 1_440)]
  // in columns beside each other a page is not as wide as it is
  const canTurn = height > width && /<w:pgSz\b/.test(section) && numberIn(section, 'cols', 'num', 1) === 1
  return { width: Math.max(2_000, width - margins), turned: canTurn ? height - margins : null }
}

/** The same section on a page that is turned. */
function turned(section: string): string {
  const [width, height] = [numberIn(section, 'pgSz', 'w', 11_906), numberIn(section, 'pgSz', 'h', 16_838)]
  return section.replace(/<w:pgSz\b[^>]*>/, `<w:pgSz w:w="${height}" w:h="${width}" w:orient="landscape"/>`)
}
/** One that goes on behind another one: on a new page, and not with the head of the first page or the first number again. */
function goingOn(section: string): string {
  const open = section.replace(/<w:titlePg\b[^>]*\/>|<w:type\b[^>]*\/>/g, '').replace(/(<w:pgNumType\b[^>]*?)\sw:start="\d+"/g, '$1')
  // the type stands behind the heads, the feet and the notes, and before the size of the page
  return open.replace(/<w:pgSz\b/, '<w:type w:val="nextPage"/>$&')
}
const ending = (section: string): string => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${section}</w:pPr></w:p>`

export function withTurnedPages(xml: string): string {
  if (!xml.includes(WIDE_BEGINS)) return xml
  const written: string[] = []
  let at = 0
  for (const { 0: section, index } of xml.matchAll(SECTION)) {
    written.push(...turnedIn(xml.slice(at, index), section))
    at = index + section.length
  }
  return `${written.join('')}${xml.slice(at)}`.replaceAll(WIDE_BEGINS, '').replaceAll(WIDE_ENDS, '')
}

/** What stands in one section, and the section behind it. A page on which nobody would see something is not written. */
function* turnedIn(inside: string, section: string): Generator<string> {
  let at = 0
  let own = section
  for (let from = inside.indexOf(WIDE_BEGINS); from >= 0; from = inside.indexOf(WIDE_BEGINS, at)) {
    const to = inside.indexOf(WIDE_ENDS, from)
    const before = inside.slice(at, from)
    yield before
    if (SEEN.test(before)) {
      yield ending(own)
      own = goingOn(section)
    }
    yield inside.slice(from, to)
    at = to
    if (inside.indexOf(WIDE_BEGINS, at) < 0 && !SEEN.test(inside.slice(at))) {
      own = turned(own)
      break
    }
    yield ending(turned(own))
    own = goingOn(section)
  }
  yield inside.slice(at)
  yield own
}
