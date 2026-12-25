/** Reads one document that the search has found, as the person who asks: whether they still may, which version holds, and its text. */
import type { Converted, DocumentReader, Part, Unreadable } from '../../documents/index.ts'
import { formOf, partsOf } from '../../documents/index.ts'
import { TooLarge, type Graph, type Hit, type Item, type SitePage, type WebPart } from './graph.ts'
import { siteOfPage, type Sites } from './sites.ts'

/** A bigger file is named and not read: 20 MB of a PDF are some thousand pages, or pictures. */
export const MOST_BYTES = 20 * 1024 * 1024

/** What a decision has to be able to name later. */
export interface About {
  /** `FoundDocument.page`: its own number at Microsoft, which it keeps with another name, another place in the library and a new version. */
  page: string
  title: string
  /** Where a person opens it. */
  address: string
  /** "3.0", as SharePoint counts, or "unknown". */
  version: string
  changedAt: string | null
  /** This person sees a draft of a page, and Microsoft does not say which version everybody sees. */
  isDraft?: true
}
/** With `withText: false`, `parts` is empty. */
export type Document = About & ({ parts: Part[]; notes: string[] } | { /** Why there is no text of it, as a sentence. */ unread: string })

export const UNKNOWN = 'unknown'

/** Where a document is asked for. */
type Place = Pick<Hit, 'driveId' | 'id' | 'siteId' | 'pageId'>
const isPage = ({ address, siteId, pageId }: Hit, sites: Sites): boolean => {
  const site = siteOfPage(address)
  return site !== null && sites.isNamed(site) && siteId !== null && pageId !== null
}
export const numberOf = (hit: Hit, sites: Sites): string => (isPage(hit, sites) ? `page/${hit.siteId}/${hit.pageId}` : `file/${hit.driveId}/${hit.id}`)
/** Null: no number of ours. */
export function placeOf(page: string): Place | null {
  const [, kind, where, id] = /^(file|page)\/([^/]{1,400})\/([^/]{1,400})$/.exec(page) ?? []
  if (kind === undefined) return null
  return kind === 'file' ? { driveId: where!, id: id!, siteId: null, pageId: null } : { driveId: '', id: '', siteId: where!, pageId: id! }
}

const UNREAD: Record<Unreadable, string> = {
  password: 'It opens only with a password, or with rights that a server of the company gives.',
  scan: 'It holds pictures of pages, and no text.',
  empty: 'There is no text in it.',
  damaged: 'The file is damaged, or it is not what its name says.',
  old_word: 'It is a Word file of the time before 2007 (".doc"). Somebody has to save it as ".docx" first.',
  other_kind: 'No text is read from this kind of file. PDF, Word, web pages and plain text are read.',
  too_much: 'It is too large or too complicated to be read in time.',
}

export interface Reading {
  graph: Graph
  sites: Sites
  reader: DocumentReader
  signal: AbortSignal
}

/** Null: this person may not read it now, it is gone, or it is no document of the named sites. Then it is as if the search had not found it. */
export async function readDocument(hit: Hit, reading: Reading, { withText }: { withText: boolean } = { withText: true }): Promise<Document | null> {
  return isPage(hit, reading.sites) ? readPage(hit.address, { siteId: hit.siteId!, pageId: hit.pageId! }, reading, withText) : readFile(hit, reading, withText)
}

/** The same for a document of which only its number is known. */
export async function readNumbered(page: string, reading: Reading, how: { withText: boolean }): Promise<Document | null> {
  const place = placeOf(page)
  if (place === null) return null
  if (place.pageId === null) return readDocument({ ...place, address: '' }, reading, how)
  const { siteId, pageId } = place as { siteId: string; pageId: string }
  const site = await reading.graph.siteAddress(siteId)
  return site === null || !reading.sites.isNamed(site) ? null : readPage(site, { siteId, pageId }, reading, how.withText)
}

async function readFile(hit: Hit, { graph, sites, reader, signal }: Reading, withText: boolean): Promise<Document | null> {
  let before = await graph.item(hit)
  for (let attempt = 1; ; attempt++) {
    // the site stands in the item itself: a site below a named one has the same beginning of its address
    const site = before?.sharepointIds?.siteUrl
    if (!before || !site || !sites.isNamed(site) || before.folder) return null
    const about: About = { page: `file/${hit.driveId}/${hit.id}`, title: before.name, address: before.webUrl ?? encoded(hit.address), version: versionOf(before), changedAt: before.lastModifiedDateTime ?? null }
    const unread = (why: string): Document => ({ ...about, unread: why })

    if (before.malware) return unread('SharePoint has found harmful code in it.')
    if (before.remoteItem) return unread('It is only a link to a file in another place.')
    const form = formOf(before.name)
    if (before.package || form === null) return unread(UNREAD[/\.(doc|dot)$/i.test(before.name) ? 'old_word' : 'other_kind'])

    // what somebody is still writing does not hold yet
    const isDraft = before.publication?.level === 'draft' || /^\d+\.(?!0$)\d+$/.test(before.publication?.versionId ?? '')
    const published = isDraft ? await graph.lastPublished(hit) : null
    if (isDraft && published === null) return unread('It is a draft that was never published.')
    const size = (published ? published.size : before.size) ?? 0
    const tooLarge = (bytes: number) => unread(`It has ${Math.round(bytes / 1024 / 1024)} MB. Files of more than ${MOST_BYTES / 1024 / 1024} MB are not read.`)
    if (size > MOST_BYTES) return tooLarge(size)
    const held = published ? { version: published.id, changedAt: published.changedAt } : {}
    if (!withText) return { ...about, ...held, notes: [], parts: [] }

    let read: Converted
    try {
      const bytes = await graph.content(hit, published?.id ?? null, { site, mostBytes: MOST_BYTES })
      if (bytes === null) return null
      read = await reader.read(form, bytes, signal)
    } catch (error) {
      if (error instanceof TooLarge) return unread(`It has more than ${MOST_BYTES / 1024 / 1024} MB. Files of this size are not read.`)
      throw error
    }

    // a right that ended meanwhile counts, and a text belongs to exactly one version
    const after = await graph.item(hit)
    if (after === null) return null
    const isSame = isSameContent(before, after)
    before = after
    if (!isSame && attempt === 1) continue
    if (read.kind === 'unreadable') return unread(UNREAD[read.why])
    const notes = [...read.notes]
    if (!isSame) notes.unshift('It was changed again and again while it was read, so it is not certain to which version this text belongs.')
    if (published) notes.push(`There is a newer draft (${about.version}). This is the last published version.`)
    if (after.publication?.level === 'checkout') notes.push('It is checked out: somebody is changing it.')
    return { ...about, ...(isSame ? held : { version: UNKNOWN }), notes, parts: partsOf(read) }
  }
}

/** `cTag` changes with the content only. */
const isSameContent = (a: Item, b: Item): boolean => (a.cTag && b.cTag ? a.cTag === b.cTag : a.eTag === b.eTag) && versionOf(a) === versionOf(b)
/** A library that counts no versions still has a tag for each state of a file. */
const versionOf = ({ publication, eTag }: Pick<Item, 'publication' | 'eTag'>): string => publication?.versionId ?? eTag?.replaceAll('"', '') ?? UNKNOWN

/** `at`: the address of the page, or the one of its site when only that is known. */
async function readPage(at: string, { siteId, pageId }: { siteId: string; pageId: string }, { graph, reader, signal }: Reading, withText: boolean): Promise<Document | null> {
  // its text and its version come in one answer
  const page = await graph.page(siteId, pageId)
  if (page === null) return null
  const { level, versionId } = page.publishingState ?? {}
  const isDraft = Boolean(level && level !== 'published')
  const about: About = {
    page: `page/${siteId}/${pageId}`, title: page.title || page.name || 'Page without a title', address: siteOfPage(at) === null ? (URL.parse(page.webUrl, `${at.replace(/\/+$/, '')}/`)?.href ?? at) : encoded(at),
    version: versionId ?? UNKNOWN, changedAt: page.lastModifiedDateTime ?? null, ...(isDraft && { isDraft: true as const }),
  }
  if (isDraft && /^0\./.test(versionId ?? '')) return { ...about, unread: 'It is a draft that was never published.' }
  if (!withText) return { ...about, notes: [], parts: [] }
  const read = await reader.read('html', new TextEncoder().encode(`<!doctype html><meta charset="utf-8"><body>${webPartsOf(page).map(htmlOf).join('')}`), signal)
  if (read.kind === 'unreadable') return { ...about, unread: UNREAD[read.why] }
  return { ...about, notes: [...read.notes, ...(isDraft ? ['This is a draft of the page, which only its writers see. What everybody sees can say something else.'] : [])], parts: partsOf(read) }
}

const webPartsOf = ({ canvasLayout }: SitePage): WebPart[] => [
  ...(canvasLayout?.horizontalSections ?? []).flatMap(({ columns }) => (columns ?? []).flatMap(({ webparts }) => webparts ?? [])),
  ...(canvasLayout?.verticalSection?.webparts ?? []),
]
const escaped = (text: string): string => text.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`)
/** A text has its HTML. Another part, such as a list of links, has what the search finds in it. */
function htmlOf({ innerHtml, data }: WebPart): string {
  if (innerHtml) return `<div>${innerHtml}</div>`
  const { htmlStrings, searchablePlainTexts } = data?.serverProcessedContent ?? {}
  return [...(htmlStrings ?? []).map(({ value }) => value ?? ''), ...(searchablePlainTexts ?? []).map(({ value }) => escaped(value ?? ''))].filter((text) => text !== '').map((text) => `<div>${text}</div>`).join('')
}

/** An address that a person can open: the search gives it with its spaces. */
const encoded = (address: string): string => URL.parse(address)?.href ?? address
