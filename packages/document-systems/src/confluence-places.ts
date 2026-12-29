/**
 * The spaces and pages of a Confluence, in the cloud and of the Data Center, for somebody who looks for one: what each product answers in its own way (SRC-4.2,
 * #902), and the way down from a space to the pages in it (`PlacesOfConfluence`, KBS-8, #2001).
 *
 * - An address of any of Confluence's forms leads to its page: `/spaces/K/pages/1/T`, `/pages/viewpage.action?pageId=1`, `/display/K/T` and the short `/x/…`, which is
 *   the page's number in another writing (Atlassian: "How to programmatically generate the Tiny link of a Confluence page").
 * - A cursor holds only the value of Confluence's own, never a path: what a browser sends back cannot lead a call elsewhere.
 */
import { type Json, listOf, recordOf, textOf } from './calls.ts'
import { addressOf, nextV1, nextV2 } from './confluence-reader.ts'
import type { ConfluenceSettings } from './confluence-settings.ts'
import { type CallOptions, ConnectorError } from './connector.ts'
import type { ChosenPlace, FolderPlace, FolderPlaces, PlacesOfSystem, SystemHost } from './places.ts'

/** Why one that is there cannot be chosen; `other_place`: a page of another space. */
export type ConfluencePlaceReason = 'no_access' | 'personal' | 'archived' | 'other_place'
/** The answer to a path of Confluence; null when it is not there, or not for us. */
export interface ConfluenceCalls {
  /** The base address. */
  base: string
  get(path: string): Promise<Json | null>
}

export interface ConfluenceSpace {
  id: string
  key: string
  name: string
  url: string | null
  reason: ConfluencePlaceReason | null
}
export interface ConfluencePage {
  id: string
  title: string
  url: string | null
  reason: ConfluencePlaceReason | null
}
export interface ConfluencePart<T> {
  found: T[]
  next: string | null
}

/** What a person typed to find a page. */
export type PageRef = { by: 'id'; id: string } | { by: 'title'; space: string; title: string } | { by: 'elsewhere' }

/** The number in a short address: the bytes of the number, the lowest first, in base64 without the zeros at the end. */
export function idOfShortLink(code: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,11}$/.test(code)) return null
  const bytes = Buffer.from(code.replaceAll('-', '/').replaceAll('_', '+').padEnd(11, 'A'), 'base64')
  const id = bytes.readBigUInt64LE(0)
  return id > 0n ? id.toString() : null
}

/** The page an address of Confluence names, or null when the text is no address. */
export function pageRefOf(text: string, base: string): PageRef | null {
  if (!/^https?:\/\//i.test(text)) return null
  const own = new URL(base)
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { by: 'elsewhere' }
  }
  const root = own.pathname.replace(/\/$/, '')
  if (url.host.toLowerCase() !== own.host.toLowerCase() || !url.pathname.startsWith(`${root}/`)) return { by: 'elsewhere' }
  const path = url.pathname.slice(root.length)
  const id = /\/pages\/(?:[a-z][a-z0-9-]*\/)?(\d{1,30})(?:\/|$)/i.exec(path)?.[1] ?? /^\d{1,30}$/.exec(url.searchParams.get('pageId') ?? '')?.[0]
  if (id) return { by: 'id', id }
  const short = /^\/x\/([^/]+)\/?$/.exec(path)?.[1]
  const shortId = short ? idOfShortLink(short) : null
  if (shortId) return { by: 'id', id: shortId }
  const named = /^\/display\/([^/]+)\/([^/]+)\/?$/.exec(path)
  if (!named) return { by: 'elsewhere' }
  try {
    // `/display/KEY/A+title`: a plus is a space there
    return { by: 'title', space: decodeURIComponent(named[1]!), title: decodeURIComponent(named[2]!.replaceAll('+', ' ')) }
  } catch {
    return { by: 'elsewhere' }
  }
}

const reasonOf = (space: Json): ConfluencePlaceReason | null => (space.type === 'personal' ? 'personal' : space.status !== undefined && space.status !== 'current' ? 'archived' : null)
export const plain = (text: string) => text.normalize('NFC').toLowerCase()
const param = (path: string | null, name: string) => (path ? new URL(path, 'https://confluence.invalid').searchParams.get(name) : null)
const parts = (values: Record<string, string>) => new URLSearchParams(values).toString()

/** What the two products answer each in their own way. */
export interface ConfluenceFinder {
  spaces(cursor: string | null): Promise<ConfluencePart<ConfluenceSpace>>
  space(key: string): Promise<ConfluenceSpace | null>
  topPages(space: ConfluenceSpace, cursor: string | null): Promise<ConfluencePart<ConfluencePage>>
  allPages(space: ConfluenceSpace, cursor: string | null): Promise<ConfluencePart<ConfluencePage>>
  titled(space: ConfluenceSpace, title: string): Promise<ConfluencePage[]>
  /** Those directly below a page. */
  below(id: string, cursor: string | null): Promise<ConfluencePart<ConfluencePage>>
  /** `other_place` when it is a page of another space. */
  page(space: ConfluenceSpace, id: string): Promise<ConfluencePage | null>
}

/** The products answer the same questions at other addresses. */
export const confluenceFinder = (isCloud: boolean, calls: ConfluenceCalls): ConfluenceFinder => (isCloud ? cloudCalls(calls) : dataCenterCalls(calls))

function cloudCalls({ base, get }: ConfluenceCalls): ConfluenceFinder {
  const spaceOf = (s: Json): ConfluenceSpace => ({ id: textOf(s.id)!, key: textOf(s.key)!, name: textOf(s.name) ?? textOf(s.key)!, url: addressOf(base, recordOf(s._links).webui), reason: reasonOf(s) })
  const pageOf = (p: Json): ConfluencePage => ({ id: textOf(p.id)!, title: textOf(p.title) ?? textOf(p.id)!, url: addressOf(base, recordOf(p._links).webui), reason: p.status === 'archived' ? 'archived' : p.status === 'current' ? null : 'no_access' })
  const pages = async (space: ConfluenceSpace, more: Record<string, string>, cursor: string | null): Promise<ConfluencePart<ConfluencePage>> => {
    const answer = recordOf(await get(`/api/v2/spaces/${encodeURIComponent(space.id)}/pages?${parts({ status: 'current', limit: '250', ...more, ...(cursor ? { cursor } : {}) })}`))
    return { found: listOf(answer.results).filter((p) => textOf(p.id)).map(pageOf), next: param(nextV2(answer), 'cursor') }
  }
  return {
    async spaces(cursor) {
      const answer = recordOf(await get(`/api/v2/spaces?${parts({ status: 'current', limit: '250', ...(cursor ? { cursor } : {}) })}`))
      return { found: listOf(answer.results).filter((s) => textOf(s.id) && textOf(s.key)).map(spaceOf), next: param(nextV2(answer), 'cursor') }
    },
    async space(key) {
      // a key is written in capitals, and a person may type it in small letters
      const keys = [...new Set([key, key.toUpperCase()])]
      const answer = recordOf(await get(`/api/v2/spaces?${parts({ keys: keys.join(','), limit: '2' })}`))
      const found = listOf(answer.results).find((s) => textOf(s.id) && textOf(s.key)?.toLowerCase() === key.toLowerCase())
      return found ? spaceOf(found) : null
    },
    topPages: (space, cursor) => pages(space, { depth: 'root' }, cursor),
    allPages: (space, cursor) => pages(space, {}, cursor),
    titled: async (space, title) => (await pages(space, { title }, null)).found,
    async below(id, cursor) {
      const answer = recordOf(await get(`/api/v2/pages/${encodeURIComponent(id)}/children?${parts({ limit: '250', ...(cursor ? { cursor } : {}) })}`))
      return { found: listOf(answer.results).filter((p) => textOf(p.id) && p.status === 'current').map(pageOf), next: param(nextV2(answer), 'cursor') }
    },
    async page(space, id) {
      const p = await get(`/api/v2/pages/${encodeURIComponent(id)}`)
      return p ? { ...pageOf(p), ...(textOf(p.spaceId) === space.id ? {} : { reason: 'other_place' as const }) } : null
    },
  }
}

function dataCenterCalls({ base, get }: ConfluenceCalls): ConfluenceFinder {
  const spaceOf = (s: Json): ConfluenceSpace => ({ id: textOf(s.id)!, key: textOf(s.key)!, name: textOf(s.name) ?? textOf(s.key)!, url: addressOf(base, recordOf(s._links).webui), reason: reasonOf(s) })
  const pageOf = (p: Json): ConfluencePage => ({ id: textOf(p.id)!, title: textOf(p.title) ?? textOf(p.id)!, url: addressOf(base, recordOf(p._links).webui), reason: p.status === 'current' ? null : p.status === 'archived' ? 'archived' : 'no_access' })
  const pagesOf = (answer: Json) => listOf(answer.results).filter((p) => textOf(p.id)).map(pageOf)
  return {
    async spaces(cursor) {
      const answer = recordOf(await get(`/rest/api/space?${parts({ type: 'global', status: 'current', limit: '200', start: cursor ?? '0' })}`))
      return { found: listOf(answer.results).filter((s) => textOf(s.id) && textOf(s.key)).map(spaceOf), next: param(nextV1(answer), 'start') }
    },
    async space(key) {
      const answer = await get(`/rest/api/space/${encodeURIComponent(key)}`)
      return answer && textOf(answer.id) && textOf(answer.key) ? spaceOf(answer) : null
    },
    async topPages(space, cursor) {
      const answer = recordOf(await get(`/rest/api/space/${encodeURIComponent(space.key)}/content/page?${parts({ depth: 'root', limit: '200', start: cursor ?? '0' })}`))
      return { found: pagesOf(answer), next: param(nextV1(answer), 'start') }
    },
    async allPages(space, cursor) {
      const answer = recordOf(await get(`/rest/api/content/scan?${parts({ spaceKey: space.key, type: 'page', status: 'current', limit: '200', ...(cursor ? { cursor } : {}) })}`))
      return { found: pagesOf(answer), next: param(nextV1(answer), 'cursor') }
    },
    async below(id, cursor) {
      const answer = recordOf(await get(`/rest/api/content/${encodeURIComponent(id)}/child/page?${parts({ limit: '200', start: cursor ?? '0' })}`))
      return { found: pagesOf(answer), next: param(nextV1(answer), 'start') }
    },
    titled: async (space, title) => pagesOf(recordOf(await get(`/rest/api/content?${parts({ type: 'page', status: 'current', limit: '5', spaceKey: space.key, title })}`))),
    async page(space, id) {
      const p = await get(`/rest/api/content/${encodeURIComponent(id)}?expand=space`)
      if (!p || (p.type !== undefined && p.type !== 'page')) return null
      return { ...pageOf(p), ...(textOf(recordOf(p.space).key) === space.key ? {} : { reason: 'other_place' as const }) }
    },
  }
}

// ── the places of a connection ───────────────────────────────────────────────

/** `space/<key>` or `page/<key>/<id>`, each part encoded. */
type PlaceId = { key: string; page: string | null }
const placeIdOf = ({ key, page }: PlaceId): string => (page === null ? `space/${encodeURIComponent(key)}` : `page/${encodeURIComponent(key)}/${encodeURIComponent(page)}`)
function readPlaceId(id: string): PlaceId | null {
  try {
    const [kind, key, page, more] = id.split('/').map(decodeURIComponent)
    if (!key || more !== undefined) return null
    if (kind === 'space' && page === undefined) return { key, page: null }
    return kind === 'page' && page && /^\d{1,30}$/.test(page) ? { key, page } : null
  } catch {
    return null
  }
}

/** Entries of one answer: no further part of a list is read after so many, or after so long. */
const ENOUGH = 100
const LOOKS_MS = 15_000
const NAME_MAX = 255
const cut = (text: string) => ([...text].length > NAME_MAX ? [...text].slice(0, NAME_MAX).join('') : text)

export class PlacesOfConfluence implements PlacesOfSystem {
  constructor(private readonly host: SystemHost) {}

  private async open(signal: AbortSignal): Promise<ConfluenceFinder & { base: string }> {
    const reader = await this.host.open()
    const base = reader.session.config.address!
    return { base, ...confluenceFinder(reader.session.kind === 'confluence_cloud', { base, get: (path) => reader.get(path, { signal }) }) }
  }

  /** With `words`: the spaces with them in their name or key, or the pages of the space with them in their title. An address leads to its page. */
  async places(within: string | null, page: string | null, { signal }: CallOptions, words?: string): Promise<FolderPlaces> {
    const there = await this.open(signal)
    const wanted = words ? plain(words.trim()) : ''
    const until = this.host.now() + LOOKS_MS
    const collect = async <T>(read: (cursor: string | null) => Promise<ConfluencePart<T>>, keep: (one: T) => boolean): Promise<ConfluencePart<T>> => {
      const found: T[] = []
      let next = page
      do {
        const part = await read(next)
        found.push(...part.found.filter(keep))
        // a list that leads to itself would be read for ever
        next = part.next === next ? null : part.next
      } while (next !== null && found.length < ENOUGH && this.host.now() < until)
      return { found, next }
    }
    if (within === null) {
      const { found, next } = await collect(there.spaces, ({ name, key, reason }) => reason === null && (plain(name).includes(wanted) || plain(key) === wanted))
      return { places: found.map(spacePlace), next }
    }
    const at = readPlaceId(within)
    if (!at) throw new ConnectorError('not_found')
    const { key } = at
    const pagePlace = ({ id, title, url, reason }: ConfluencePage): FolderPlace => ({ id: placeIdOf({ key, page: id }), kind: 'page', name: title, url: url ?? `${there.base}/spaces/${encodeURIComponent(key)}/pages/${id}`, access: reason === null ? 'read' : 'none' })
    if (at.page !== null) {
      const { found, next } = await collect((cursor) => there.below(at.page!, cursor), () => true)
      return { places: found.map(pagePlace), next }
    }
    const space = await spaceOf(there, key)
    if (wanted === '') {
      const { found, next } = await collect((cursor) => there.topPages(space, cursor), () => true)
      return { places: found.map(pagePlace), next }
    }
    const ref = pageRefOf(words!.trim(), there.base)
    if (ref) {
      const [one] = ref.by === 'elsewhere' ? [] : ref.by === 'id' ? [await there.page(space, ref.id)] : ref.space.toLowerCase() === key.toLowerCase() ? await there.titled(space, ref.title) : []
      return { places: one && one.reason !== 'other_place' ? [pagePlace(one)] : [], next: null }
    }
    // the one with exactly this title comes first
    const first = page === null ? await there.titled(space, words!.trim()) : []
    const known = new Set(first.map(({ id }) => id))
    const { found, next } = await collect((cursor) => there.allPages(space, cursor), ({ id, title }) => !known.has(id) && plain(title).includes(wanted))
    return { places: [...first, ...found].map(pagePlace), next }
  }

  async choose(id: string, { signal }: CallOptions): Promise<ChosenPlace> {
    const at = readPlaceId(id)
    if (!at) throw new ConnectorError('not_found')
    const there = await this.open(signal)
    const space = await spaceOf(there, at.key)
    const settings: ConfluenceSettings = { space: { id: space.id, key: space.key, name: cut(space.name) } }
    if (at.page === null) return { settings: { ...settings }, topFolder: null, names: [space.name], url: space.url }
    const page = await there.page(space, at.page)
    if (!page || page.reason === 'other_place') throw new ConnectorError('not_found')
    if (page.reason !== null) throw new ConnectorError('blocked')
    return { settings: { ...settings, page: { id: page.id, title: cut(page.title) } }, topFolder: null, names: [space.name, page.title], url: page.url }
  }
}

const spacePlace = ({ key, name, url, reason }: ConfluenceSpace): FolderPlace => ({ id: placeIdOf({ key, page: null }), kind: 'space', name, url, access: reason === null ? 'read' : 'none' })

async function spaceOf(there: ConfluenceFinder, key: string): Promise<ConfluenceSpace> {
  const space = await there.space(key)
  if (!space) throw new ConnectorError('not_found')
  if (space.reason !== null) throw new ConnectorError('blocked')
  return space
}
