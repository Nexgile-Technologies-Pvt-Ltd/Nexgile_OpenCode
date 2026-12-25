/** Reads one document that the search has found, as the person who asks: whether they still may, which version holds, and its text. */
import type { Converted, DocumentReader, Part, Unreadable } from '../../documents/index.ts'
import { formOf, partsOf } from '../../documents/index.ts'
import { TooLarge, type Graph, type Hit, type Item, type SitePage, type WebPart } from './graph.ts'
import { siteOfPage, type Sites } from './sites.ts'

/** A bigger file is named and not read: 20 MB of a PDF are some thousand pages, or pictures. */
export const MOST_BYTES = 20 * 1024 * 1024

/** What a decision has to be able to name later. */
export interface About {
  title: string
  /** Where a person opens it. */
  address: string
  /** "3.0", as SharePoint counts, or "unknown". */
  version: string
  changedAt: string | null
}
export type Document = About & ({ parts: Part[]; notes: string[] } | { /** Why there is no text of it, as a sentence. */ unread: string })

const UNKNOWN = 'unknown'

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
export async function readDocument(hit: Hit, reading: Reading): Promise<Document | null> {
  const site = siteOfPage(hit.address)
  if (site !== null && reading.sites.isNamed(site) && hit.siteId !== null && hit.pageId !== null) return readPage(hit, { siteId: hit.siteId, pageId: hit.pageId }, reading)
  return readFile(hit, reading)
}

async function readFile(hit: Hit, { graph, sites, reader, signal }: Reading): Promise<Document | null> {
  let before = await graph.item(hit)
  for (let attempt = 1; ; attempt++) {
    // the site stands in the item itself: a site below a named one has the same beginning of its address
    const site = before?.sharepointIds?.siteUrl
    if (!before || !site || !sites.isNamed(site) || before.folder) return null
    const about: About = { title: before.name, address: before.webUrl ?? encoded(hit.address), version: versionOf(before), changedAt: before.lastModifiedDateTime ?? null }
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
    const held = !isSame ? { version: UNKNOWN } : published ? { version: published.id, changedAt: published.changedAt } : {}
    return { ...about, ...held, notes, parts: partsOf(read) }
  }
}

/** `cTag` changes with the content only. */
const isSameContent = (a: Item, b: Item): boolean => (a.cTag && b.cTag ? a.cTag === b.cTag : a.eTag === b.eTag) && versionOf(a) === versionOf(b)
/** A library that counts no versions still has a tag for each state of a file. */
const versionOf = ({ publication, eTag }: Pick<Item, 'publication' | 'eTag'>): string => publication?.versionId ?? eTag?.replaceAll('"', '') ?? UNKNOWN

async function readPage(hit: Hit, { siteId, pageId }: { siteId: string; pageId: string }, { graph, reader, signal }: Reading): Promise<Document | null> {
  // its text and its version come in one answer
  const page = await graph.page(siteId, pageId)
  if (page === null) return null
  const { level, versionId } = page.publishingState ?? {}
  const about: About = { title: page.title || page.name || 'Page without a title', address: encoded(hit.address), version: versionId ?? UNKNOWN, changedAt: page.lastModifiedDateTime ?? null }
  if (level && level !== 'published' && /^0\./.test(versionId ?? '')) return { ...about, unread: 'It is a draft that was never published.' }
  const read = await reader.read('html', new TextEncoder().encode(`<!doctype html><meta charset="utf-8"><body>${webPartsOf(page).map(htmlOf).join('')}`), signal)
  if (read.kind === 'unreadable') return { ...about, unread: UNREAD[read.why] }
  return { ...about, notes: [...read.notes, ...(level && level !== 'published' ? ['This is a draft of the page, which only its writers see. What everybody sees can say something else.'] : [])], parts: partsOf(read) }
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
