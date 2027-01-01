/**
 * The modern pages of a SharePoint site as a source (SRC-14, #917): team rules and guides that are pages, not files. Each
 * page becomes an HTML file with its title and the text of its text web parts, which the HTML reader (DRD-4) converts. Any
 * other web part is named as not included, with what its author wrote about it.
 *
 * - **What changed**: Graph has no list of changes for pages, so each run lists all of them; a page with the version we
 *   hold is not read. The list has a page's version (`3.0`), so that is cheap.
 * - **Which version is read**: Graph gives a page as it is now, with the draft of somebody who works on it. So a page that
 *   is being edited is left out as `being_edited` until it is published, and a copy that is here already stays as it is. A
 *   page that was never published is `not_published`.
 * - **Not read**: pages of another kind (a link to a news article, a video). They are named with their type.
 */
import { escapeHtml } from './entities.ts'
import { listOf, momentOf, recordOf, textOf, type Json } from './calls.ts'
import { ConnectorError, type ItemErrorCode, type SourceItem, type SourceReader } from './connector.ts'
import { GRAPH, linkOf, PAGE_TIMEOUT_MS, part, wentWhere, type GraphCalls } from './graph-calls.ts'
import { Once } from './readers.ts'
import { shortOfList, type Holds } from './sharepoint-lists.ts'
import type { PermissionCalls, PermissionPlaces } from './sharepoint-readers.ts'

const PAGES_AT_ONCE = 200
const LISTED = '$select=id,name,title,webUrl,eTag,lastModifiedDateTime,lastModifiedBy,publishingState,pageLayout'

/** What `knowledge_sources.settings` keeps of a site whose pages were chosen. */
export interface PagesSettings {
  siteId: string
  pages: true
}

export function pagesSettingsOf(value: unknown): PagesSettings | null {
  const { siteId, pages } = recordOf(value)
  return typeof siteId === 'string' && siteId && pages === true ? { siteId, pages } : null
}

const pagesAt = (siteId: string) => `/sites/${part(siteId)}/pages`

/** How many pages a site has; null when the app may not read them, or Graph does not know. */
export async function countPages(calls: GraphCalls, siteId: string, signal: AbortSignal): Promise<Holds | null> {
  try {
    const answer = await calls.get(`${pagesAt(siteId)}?$select=id&$top=${PAGES_AT_ONCE}`, { siteId, one: true }, signal)
    return { count: listOf(answer.value).length, more: textOf(answer['@odata.nextLink']) !== null }
  } catch (err) {
    if (!(err instanceof ConnectorError) || err.code === 'unauthorized' || err.code === 'throttled') throw err
    return null
  }
}

// ── one page ─────────────────────────────────────────────────────────────────

/** Whether what Graph answers of a page is what everybody sees. */
function problemOf(page: Json): ItemErrorCode | null {
  const type = textOf(page['@odata.type'])
  if (type !== null && !/\.sitePage$/i.test(type)) return 'unsupported_type'
  const { level, versionId } = recordOf(page.publishingState)
  if (level === undefined || level === 'published') return null
  const [, major, minor] = /^(\d+)\.(\d+)$/.exec(textOf(versionId) ?? '') ?? []
  // Checked out, and nothing written yet: it is still the published version
  if (major !== undefined && Number(major) > 0 && Number(minor) === 0) return null
  return Number(major ?? 0) === 0 ? 'not_published' : 'being_edited'
}

const versionOf = (page: Json): string | null => {
  const version = textOf(recordOf(page.publishingState).versionId)
  return version ? `page:${version}` : textOf(page.eTag)
}
const titleOf = (page: Json): string => textOf(page.title)?.trim() || (textOf(page.name) ?? '-').replace(/\.aspx$/i, '')
const changedBy = (page: Json): string | null => textOf(recordOf(recordOf(page.lastModifiedBy).user).displayName)

/** The folders between the library of pages and the page, from its address (`…/SitePages/HR/Leave.aspx`). */
function foldersOf(url: string | null): string[] {
  const inside = /\/SitePages\/([^?#]+)$/i.exec(url ?? '')?.[1]?.split('/').slice(0, -1) ?? []
  try {
    return inside.map(decodeURIComponent)
  } catch {
    return inside
  }
}

function itemOf(page: Json): SourceItem | null {
  const externalId = textOf(page.id)
  if (!externalId) return null
  const problem = problemOf(page)
  const url = textOf(page.webUrl)
  return {
    externalId,
    name: `${titleOf(page)}.html`,
    folderPath: foldersOf(url),
    url,
    version: versionOf(page),
    modifiedAt: momentOf(page.lastModifiedDateTime),
    modifiedBy: changedBy(page),
    contentType: 'text/html',
    sizeBytes: null,
    ...(problem ? { leftOut: problem } : {}),
  }
}

// ── its text ─────────────────────────────────────────────────────────────────

const IMAGE = 'd1d91016-032f-456d-98a4-721247c305e8'
/** Space and lines between others: nothing is missing without them. */
const EMPTY_PARTS: ReadonlySet<string> = new Set(['2161a1c6-db61-4731-b97c-3cdb303f7cbb', '8654b779-4886-46d4-8ffb-b5ed960ee986'])

/** "(Web part: Image, not included. Floor plan of Berlin)": what is there, and what its author wrote about it. */
function notIncluded(webPart: Json): string {
  const id = textOf(webPart.webPartType)?.toLowerCase() ?? ''
  if (EMPTY_PARTS.has(id)) return ''
  const data = recordOf(webPart.data)
  const properties = recordOf(data.properties)
  const name = textOf(data.title) ?? (id === IMAGE ? 'Image' : 'unknown')
  const words = [properties.altText, properties.captionText].flatMap((text) => textOf(text)?.trim() || [])
  return `<p>(Web part: ${escapeHtml(name)}, not included${words.length > 0 ? `. ${[...new Set(words)].map(escapeHtml).join('. ')}` : ''})</p>`
}

const byId = (items: unknown): Json[] => listOf(items).sort((a, b) => Number(textOf(a.id) ?? 0) - Number(textOf(b.id) ?? 0) || 0)

/** The page as HTML: its title, then its sections from the top, each from left to right, and at the end the one at its side. */
export function pageHtml(page: Json): string {
  const canvas = recordOf(page.canvasLayout)
  const webParts = [...byId(canvas.horizontalSections).flatMap((section) => byId(section.columns).flatMap((column) => listOf(column.webparts))), ...listOf(recordOf(canvas.verticalSection).webparts)]
  const body = webParts.map((webPart) => {
    const html = textOf(webPart.innerHtml)
    return html === null && !/textWebPart$/i.test(textOf(webPart['@odata.type']) ?? '') ? notIncluded(webPart) : `<div>${html ?? ''}</div>`
  })
  const title = escapeHtml(titleOf(page))
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head><body>\n<h1>${title}</h1>\n${body.filter(Boolean).join('\n')}\n</body></html>\n`
}

// ── the reader ───────────────────────────────────────────────────────────────

/**
 * SRC-6.3: a page is a row of the site's library of pages. Graph tells who may read it by the row's unique id, which is the
 * page's own. The library is found by its kind: its name is another one in another language.
 */
export function pagePlaces(calls: Pick<PermissionCalls, 'get'>, { siteId }: PagesSettings): PermissionPlaces {
  const lists = `/sites/${part(siteId)}/lists`
  const library = new Once<string | null>()
  const found = (signal: AbortSignal) => library.get('pages', () => listOfPages((address) => calls.get(address, signal), siteId))
  return {
    whole: async (signal) => {
      const id = await found(signal)
      return id && `${lists}/${part(id)}/permissions`
    },
    of: async (externalId, signal) => {
      const id = await found(signal)
      return id ? [`${lists}/${part(id)}/items/${part(externalId)}/permissions`] : 'no_right'
    },
  }
}

/** The list whose rows are the pages of a site. Null: nobody shows it to us. */
export async function listOfPages(get: (address: string) => Promise<Json>, siteId: string): Promise<string | null> {
  for (let address: string | null = `/sites/${part(siteId)}/lists?$select=id,name,list`; address; ) {
    const page: Json = await get(address)
    const its = listOf(page.value).find((list) => recordOf(list.list).template === 'webPageLibrary')
    if (its) return textOf(its.id)
    address = linkOf(page, '@odata.nextLink')
  }
  return null
}

export function pagesReader(calls: GraphCalls, { siteId }: PagesSettings): SourceReader {
  const one = { siteId, one: true }
  const pageAt = (id: string) => `${pagesAt(siteId)}/${part(id)}`
  let worked = false
  return {
    // Graph has a list of changes for the list behind the pages. An app that may read pages and no lists does without it
    short: shortOfList(calls, siteId, (signal) => listOfPages((address) => calls.get(address, one, signal), siteId).catch((err: unknown) => {
      if (err instanceof ConnectorError && (err.code === 'blocked' || err.code === 'not_found')) return null
      throw err
    })),

    async changes(marker, { signal }) {
      if (marker !== null && !marker.startsWith(`${GRAPH}/`)) throw new ConnectorError('marker_expired')
      const page = await calls.get(marker ?? `${pagesAt(siteId)}?${LISTED}&$top=${PAGES_AT_ONCE}`, { siteId }, signal, PAGE_TIMEOUT_MS)
      if (!worked) await calls.works(siteId)
      worked = true
      const next = linkOf(page, '@odata.nextLink')
      return { items: listOf(page.value).flatMap((p) => itemOf(p) ?? []), marker: next, more: next !== null }
    },

    async read(item, { signal }) {
      const page = await calls.get(`${pageAt(item.externalId)}/microsoft.graph.sitePage?$expand=canvasLayout`, one, signal)
      const problem = problemOf(page)
      if (problem) throw new ConnectorError(problem)
      return { body: new Blob([pageHtml(page)]).stream(), version: versionOf(page), modifiedAt: momentOf(page.lastModifiedDateTime), createdAt: momentOf(page.createdDateTime), modifiedBy: changedBy(page) }
    },

    whyGone: ({ externalId }, { signal }) => wentWhere(calls, `${pageAt(externalId)}?$select=id`, siteId, signal, null),
  }
}
