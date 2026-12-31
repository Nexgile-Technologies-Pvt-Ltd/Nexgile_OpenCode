/**
 * One page of a site as a knowledge base takes it: its text in Markdown, its links, and what it asks of programs (`@nexgile/file-readers/web-page`).
 * This runs only in the process of `page-child.ts`: a page comes from anybody, and some of them are made to do harm.
 */
import { convertText, cut, decoded, placeOfHeadings } from '@nexgile/agent-spec/documents'
import { orderSigns, readingOf } from '@nexgile/agent-spec/orders'
import { withoutUnseen, withoutUnseenMarks } from '@nexgile/file-readers/unseen-words'
import { readWebPage, type WebPage } from '@nexgile/file-readers/web-page'
import type { OrderMark } from '../contracts/index.ts'
import { plainTextBut } from '../documents/whole/plain-text.ts'
import { type Noticed, sentenceOf } from '../documents/whole/said.ts'
import { pageAddress } from './addresses.ts'

/** What the site said about the page. */
export interface PageOrder {
  /** Where it was read. Its links are relative to it. */
  address: string
  /** Of the header `content-type`. */
  charset: string | null
  /** What the source says about its pages (`readWebPage`). */
  leavesOut?: string | null
  waitsFor?: string | null
  /** Addresses behind `#/` are pages of their own. */
  withRoutes?: boolean
}

export interface ReadPage extends Pick<WebPage, 'isClosed' | 'isEnd' | 'changedOn' | 'madeOn' | 'asksForPassword' | 'needsScripts' | 'comesEmpty' | 'hasAwaited' | 'hasPictures'> {
  title: string | null
  /** In Markdown. Empty: there is nothing to read. */
  text: string
  /** What is not in the text, in words for an agent, and in codes for people. */
  notes: string[]
  noticed: Array<Pick<Noticed, 'code' | 'count'>>
  /** By the place of a part (`Returns > How long`), which name in the page leads to it. */
  anchors: Record<string, string>
  /** Each address once, in the way in which they are all written. */
  links: string[]
  canonical: string | null
  goesTo: string | null
  /** What looks like an order to a model, in its text or in words that nobody sees. */
  marks: OrderMark[]
}

const MOST_LINKS = 5_000
const MOST_ANCHORS = 500
const LONGEST_TITLE = 200
/** For the comparison of a heading with the place of a part. */
const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** A page with one of them somewhere is shown by every browser as if it were not there. With many, it is no text. */
function withoutStray(bytes: Uint8Array): Uint8Array {
  const zeros = bytes.reduce((sum, one) => sum + (one === 0 ? 1 : 0), 0)
  return zeros > 0 && zeros * 50 <= bytes.length ? bytes.filter((one) => one !== 0) : bytes
}

/** Null: these bytes are no text. */
export function readPage(bytes: Uint8Array, { address, charset, leavesOut = null, waitsFor = null, withRoutes = false }: PageOrder): ReadPage | null {
  const said = charset ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(Buffer.from(bytes.subarray(0, 4_000)).toString('latin1'))?.[1]
  const signs = decoded(withoutStray(bytes), said)
  if (!signs) return null
  const page = readWebPage(signs.text, { leavesOut, waitsFor })
  const base = URL.parse(page.base ?? '', address) ?? new URL(address)
  const full = (written: string | null): string | null => (written === null ? null : (pageAddress(written, base, withRoutes)?.href ?? null))
  const { text: seen, places } = withoutUnseen(page.markdown)
  // a line that begins with "#" and is no heading stays marked as that
  const text = plainTextBut(seen.replaceAll('~~ (removed)', '~~').split(/\n{3,}/).join('\n\n'), (line) => /^\s*\\#/.test(line)).trim()
  const noticed: Noticed[] = [...page.notes, ...(places > 0 ? [{ code: 'unseen' as const, count: places, places: [] }] : []), ...(signs.isGuessed ? [{ code: 'encoding_guessed' as const, count: 1, places: [] }] : [])]
  // the words that a person does not see are the ones that somebody would hide
  const read = orderSigns(text, readingOf(text))
  const unread = `${page.hidden}\n${places > 0 ? withoutUnseenMarks(page.markdown) : ''}`
  const hidden = places > 0 || page.hidden !== '' ? orderSigns(unread, readingOf(unread)) : null
  const isHiddenOrder = hidden !== null && hidden.orders > (places > 0 ? read.orders : 0)
  return {
    title: page.title === null ? null : [...page.title].slice(0, LONGEST_TITLE).join('').trim(), text,
    notes: noticed.map(sentenceOf), noticed: noticed.map(({ code, count }) => ({ code, count })),
    anchors: anchorsOf(text, page.headings),
    links: [...new Set(page.links.flatMap((link) => ((withRoutes ? /^\s*(?:#(?!!?\/.)|$)/ : /^\s*(?:#|$)/).test(link) ? [] : (full(link) ?? []))))].slice(0, MOST_LINKS),
    canonical: full(page.canonical), goesTo: full(page.goesTo),
    marks: [...(read.orders > 0 || isHiddenOrder ? ['speaks_to_model' as const] : []), ...(isHiddenOrder ? ['unseen_text' as const] : []), ...(read.invisible.length > 0 ? ['invisible_characters' as const] : []), ...(read.coded > 0 ? ['coded_part' as const] : [])],
    isClosed: page.isClosed, isEnd: page.isEnd, changedOn: page.changedOn, madeOn: page.madeOn, asksForPassword: page.asksForPassword, needsScripts: page.needsScripts, comesEmpty: page.comesEmpty, hasAwaited: page.hasAwaited, hasPictures: page.hasPictures,
  }
}

function anchorsOf(text: string, headings: WebPage['headings']): Record<string, string> {
  if (!headings.some(({ anchor }) => anchor !== null)) return {}
  const read = cut(convertText(text, 'markdown'))
  if (read.kind !== 'text') return {}
  const open: Array<{ level: number; text: string }> = []
  const byPath = new Map<string, string>()
  for (const { level, text: words, anchor } of headings) {
    while (open.length > 0 && open.at(-1)!.level >= level) open.pop()
    open.push({ level, text: words })
    const path = plain(placeOfHeadings(open))
    if (anchor !== null && !byPath.has(path)) byPath.set(path, anchor)
  }
  const found: Record<string, string> = {}
  for (const place of new Set(read.parts.map((part) => part.place))) {
    const anchor = byPath.get(plain(place))
    if (place !== '' && anchor !== undefined && Object.keys(found).length < MOST_ANCHORS) found[place] = anchor
  }
  return found
}
