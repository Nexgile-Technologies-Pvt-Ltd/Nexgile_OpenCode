/**
 * What the connector asks of Microsoft Graph, always with the access token of a person. From Microsoft's pages, read on 25 December 2026:
 *
 * - `POST /search/query` for `driveItem` finds "files, folders, pages, and news". It needs the delegated permission `Files.Read.All` or
 *   `Sites.Read.All`, runs "on behalf of the user", and "search results are scoped to enforce any access control applied to the items".
 *   https://learn.microsoft.com/en-us/graph/api/resources/search-api-overview (page of 13 May 2024) and
 *   https://learn.microsoft.com/en-us/graph/api/search-query (23 July 2025). The `hitId` of a `driveItem` is its id, and its `parentReference`
 *   names the library: https://learn.microsoft.com/en-us/graph/api/resources/searchhit (8 August 2024).
 * - The page says nothing about how soon the search knows of a changed right. So nothing is taken from a result but where the document is:
 *   its title, its text and whether this person may read it come from the document itself, at the same moment.
 * - `sharepointIds.siteUrl` is "the SharePoint URL for the site that contains the item":
 *   https://learn.microsoft.com/en-us/graph/api/resources/sharepointids (4 April 2024).
 * - The bytes of a file: 302 to an address that holds for some minutes and needs no `Authorization`.
 *   https://learn.microsoft.com/en-us/graph/api/driveitem-get-content (27 August 2025). Those of an older version in the same way; for the current
 *   one "not supported": https://learn.microsoft.com/en-us/graph/api/driveitemversion-get-contents (11 December 2025).
 * - A modern page: `GET /sites/{id}/pages/{id}/microsoft.graph.sitePage?$expand=canvasLayout`, which needs `Sites.Read.All`.
 *   https://learn.microsoft.com/en-us/graph/api/sitepage-get (19 April 2024). Its id is the one that a result has as `listItemUniqueId`: both
 *   stand in the `eTag` of the page.
 * - A site by its id: `GET /sites/{id}`, whose `webUrl` is its address: https://learn.microsoft.com/en-us/graph/api/site-get (read on the same day).
 * - 429 and 503 come with `Retry-After`, and a program names itself in `User-Agent`:
 *   https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online
 *   (10 August 2026).
 */
import { z } from 'zod'
import type { Json } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { valueIn } from '../http/answer.ts'
import type { HttpRequest } from '../http/request.ts'
import type { OpenSystem, SendOptions } from '../http/way.ts'
import { isHostOfSite } from './sites.ts'

export const USER_AGENT = 'ISV|Nexgile|Nexgile-Agents/1.0'
/** Pages of versions. A library keeps 511 drafts between two published versions at most. */
const MOST_PAGES = 5

const text = z.string().nullish()
const HitSchema = z.object({ hitId: z.string(), resource: z.object({ name: text, webUrl: z.string(), parentReference: z.object({ siteId: text, driveId: text, sharepointIds: z.object({ listItemUniqueId: text }).nullish() }) }) })
const SearchSchema = z.object({ value: z.array(z.object({ hitsContainers: z.array(z.object({ hits: z.array(z.unknown()).nullish(), moreResultsAvailable: z.boolean().nullish() })).nullish() })) })
const facet = z.record(z.string(), z.unknown()).nullish()
const ItemSchema = z.object({
  name: z.string(), webUrl: text, size: z.number().nullish(), eTag: text, cTag: text, lastModifiedDateTime: text, folder: facet, package: facet, remoteItem: facet, malware: facet, file: facet,
  publication: z.object({ level: text, versionId: text }).nullish(), sharepointIds: z.object({ siteUrl: text }).nullish(),
})
const ITEM_FIELDS = ['id', 'name', 'webUrl', 'size', 'eTag', 'cTag', 'lastModifiedDateTime', 'folder', 'package', 'remoteItem', 'malware', 'file', 'publication', 'sharepointIds'].join(',')
const VersionsSchema = z.object({ value: z.array(z.object({ id: z.string(), lastModifiedDateTime: text, size: z.number().nullish() })), '@odata.nextLink': text })
const WebPartSchema = z.object({ innerHtml: text, data: z.object({ title: text, description: text, serverProcessedContent: z.object({ htmlStrings: z.array(z.object({ value: text })).nullish(), searchablePlainTexts: z.array(z.object({ value: text })).nullish() }).nullish() }).nullish() })
const webparts = z.array(WebPartSchema).nullish()
const PageSchema = z.object({
  title: text, name: text, webUrl: z.string(), lastModifiedDateTime: text, publishingState: z.object({ level: text, versionId: text }).nullish(),
  canvasLayout: z.object({ horizontalSections: z.array(z.object({ columns: z.array(z.object({ webparts })).nullish() })).nullish(), verticalSection: z.object({ webparts }).nullish() }).nullish(),
})

const SiteSchema = z.object({ webUrl: z.string() })

export interface Hit {
  /** The id of the file in its library. */
  id: string
  driveId: string
  siteId: string | null
  /** The id of a page in its site. */
  pageId: string | null
  /** Where it lies. Everything else is asked of the document itself. */
  address: string
}
export type Item = z.infer<typeof ItemSchema>
export type SitePage = z.infer<typeof PageSchema>
export type WebPart = z.infer<typeof WebPartSchema>
export interface Version {
  id: string
  changedAt: string | null
  size: number | null
}

/** The file has more bytes than are read. */
export class TooLarge extends CallFailure {
  constructor(system: string) {
    super('unusable', 'too_large', `${system} gave a file that is too large.`)
  }
}

/** `null` in place of a document: this person may not read it, or it is not there any more. */
export class Graph {
  private readonly base: string

  constructor(
    private readonly system: Pick<OpenSystem<{ url: string }>, 'settings' | 'name' | 'ask' | 'hide'>,
    /** Ends the requests before the call is over. */
    private readonly signal?: AbortSignal,
  ) {
    this.base = system.settings.url.replace(/\/+$/, '')
  }

  /** The same questions, which end sooner. */
  until(signal: AbortSignal): Graph {
    return new Graph(this.system, signal)
  }

  async search(query: string, size: number): Promise<{ hits: Hit[]; more: boolean }> {
    const body = JSON.stringify({ requests: [{ entityTypes: ['driveItem'], query: { queryString: query }, from: 0, size }] })
    const { value } = await this.json(SearchSchema, { method: 'POST', url: `${this.base}/search/query`, headers: new Headers({ 'content-type': 'application/json', 'user-agent': USER_AGENT }), body })
    const containers = value.flatMap(({ hitsContainers }) => hitsContainers ?? [])
    const hits = containers.flatMap(({ hits }) => hits ?? []).flatMap((one): Hit[] => {
      const found = HitSchema.safeParse(one)
      if (!found.success) return []
      const { hitId, resource: { webUrl, parentReference: { siteId, driveId, sharepointIds } } } = found.data
      return driveId ? [{ id: hitId, driveId, siteId: siteId ?? null, pageId: sharepointIds?.listItemUniqueId ?? null, address: webUrl }] : []
    })
    return { hits, more: containers.some(({ moreResultsAvailable }) => moreResultsAvailable === true) }
  }

  async item({ driveId, id }: Hit): Promise<Item | null> {
    return this.orNull(this.json(ItemSchema, this.get(`/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(id)}?$select=${ITEM_FIELDS}`)))
  }

  /** The last version that was published for everybody. */
  async lastPublished({ driveId, id }: Hit): Promise<Version | null> {
    let request: HttpRequest | null = this.get(`/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(id)}/versions`)
    for (let page = 0; request && page < MOST_PAGES; page++) {
      const answer: z.infer<typeof VersionsSchema> | null = await this.orNull(this.json(VersionsSchema, request))
      // "Versions are returned newest to oldest"
      const found = answer?.value.find((version) => /^\d+\.0$/.test(version.id))
      if (found) return { id: found.id, changedAt: found.lastModifiedDateTime ?? null, size: found.size ?? null }
      const next: string | null | undefined = answer?.['@odata.nextLink']
      request = next && URL.parse(next)?.origin === new URL(this.base).origin ? { ...request, url: next } : null
    }
    return null
  }

  /** The bytes of a file as it is now, or of an older version. */
  content(hit: Pick<Hit, 'driveId' | 'id'>, version: string | null, { site, mostBytes }: { site: string; mostBytes: number }): Promise<Uint8Array | null> {
    return this.orNull(this.open(hit, version, site, ({ body }) => bytesOf(body, mostBytes, this.system.name)))
  }

  /** The bytes of a file while they come. They come from the host of its site, which is told no token. */
  async open<T>({ driveId, id }: Pick<Hit, 'driveId' | 'id'>, version: string | null, site: string, take: (response: Response) => Promise<T>): Promise<T> {
    const path = `/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(id)}${version === null ? '' : `/versions/${encodeURIComponent(version)}`}/content`
    const { name } = this.system
    const place = await this.asked(this.get(path), { takesRedirects: true, isRead: true }, async (response) => {
      await response.body?.cancel()
      return response.headers.get('location') ?? ''
    })
    const address = this.ownAddress(place, site)
    if (!address) throw new CallFailure('refused', 'redirected', `${name} sends the call for a file to another host than the one of its site. It was not called.`)
    try {
      return await this.asked({ method: 'GET', url: address, headers: new Headers({ 'user-agent': USER_AGENT }), body: null }, { withoutSignIn: true, isRead: true }, take)
    } catch (error) {
      // it says nothing about the sign-in of the person
      if (error instanceof CallFailure && error.code === 'sign_in_needed') throw new CallFailure('refused', 'server_refused', `${name} does not give out the file at the address that it named itself.`)
      throw error
    }
  }

  /** An address that Microsoft gives out for a file of this site: whoever has it can get the file, or write it, for some time. Null: it is of another host. */
  ownAddress(place: string, site: string): string | null {
    const address = URL.parse(place)
    for (const value of address?.searchParams.values() ?? []) if (value.length >= 20) this.system.hide(value)
    return address && address.protocol === new URL(site).protocol && isHostOfSite(address.host, site) ? address.href : null
  }

  async page(siteId: string, pageId: string): Promise<SitePage | null> {
    return this.orNull(this.json(PageSchema, this.get(`/sites/${siteId.split(',').map(encodeURIComponent).join(',')}/pages/${encodeURIComponent(pageId)}/microsoft.graph.sitePage?$expand=canvasLayout`)))
  }

  /** Where a site lies. */
  async siteAddress(siteId: string): Promise<string | null> {
    const site = await this.orNull(this.json(SiteSchema, this.get(`/sites/${siteId.split(',').map(encodeURIComponent).join(',')}?$select=id,webUrl`)))
    return site?.webUrl ?? null
  }

  /** Whether this person may open the site at an address. */
  async opens(site: string): Promise<boolean> {
    const { host, pathname } = new URL(site)
    const path = pathname.replace(/\/+$/, '')
    return (await this.orNull(this.json(SiteSchema, this.get(`/sites/${host}${path === '' ? '' : `:${path}`}?$select=id,webUrl`)))) !== null
  }

  get(path: string): HttpRequest {
    return { method: 'GET', url: `${this.base}${path}`, headers: new Headers({ 'user-agent': USER_AGENT }), body: null }
  }

  async json<T>(schema: z.ZodType<T>, request: HttpRequest, options: SendOptions = {}): Promise<T> {
    request.headers.set('accept', 'application/json')
    return this.asked(request, options, (response) => this.valueOf(schema, response))
  }

  async valueOf<T>(schema: z.ZodType<T>, response: Response): Promise<T> {
    const { name } = this.system
    const value: Json | undefined = (await valueIn(response, name)).value
    const found = schema.safeParse(value)
    if (!found.success) throw new CallFailure('unusable', 'bad_answer', `${name} gave an answer of another form than Microsoft describes: ${found.error.issues[0]!.path.join('.')}.`)
    return found.data
  }

  asked<T>(request: HttpRequest, options: SendOptions, take: (response: Response) => Promise<T>): Promise<T> {
    return this.system.ask(request, take, { ...options, signal: this.signal })
  }

  async orNull<T>(asked: Promise<T>): Promise<T | null> {
    try {
      return await asked
    } catch (error) {
      if (error instanceof CallFailure && (error.code === 'not_found' || error.code === 'not_allowed')) return null
      throw error
    }
  }
}

async function bytesOf(body: ReadableStream<Uint8Array> | null, most: number, system: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let length = 0
  for await (const part of body ?? []) {
    length += part.length
    if (length > most) throw new TooLarge(system)
    parts.push(part)
  }
  return new Uint8Array(Buffer.concat(parts))
}
