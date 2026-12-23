/**
 * SRC-4.2 (#902): finding a space, and a page in it, in Confluence Cloud and Confluence Data Center.
 *
 * - **Spaces**: all that the account reads, in parts; personal ones are not in the list. A key or an address is looked up,
 *   and the answer says why the space cannot be chosen: a personal or archived one, or one that is not there for us.
 * - **Pages** of a space: the ones at its top, or a search. Version 2 of Cloud finds a title only as a whole (its search in
 *   words needs a right we do not ask for), so the pages of the space are read and their titles compared here, in parts; a
 *   page with exactly this title comes first. An address of any of Confluence's forms leads to its page: `/spaces/K/pages/1/T`,
 *   `/pages/viewpage.action?pageId=1`, `/display/K/T` and the short `/x/…`, which is the page's number in another writing
 *   (Atlassian: "How to programmatically generate the Tiny link of a Confluence page").
 *
 * A cursor holds only the value of Confluence's own, never a path: what a client sends back cannot lead a call elsewhere.
 */
import type { KnowledgePlace, KnowledgePlaceReason, KnowledgePlaces, KnowledgePlacesQuery } from '@nexgile/platform-client'
import { spaceKeyOf } from '../connections/kinds.ts'
import { otherKind, PlaceRefused, type Choice, type Chosen, type PickerCalls, type SourcePicker } from '../connections/picker.ts'
import { addressOf, nextV1, nextV2, type ConfluenceKind, type ConfluenceSettings } from './confluence.ts'
import { listOf, recordOf, textOf, type Json } from './connection-reader.ts'

/** Entries of one answer: no further part of the list is read after so many. */
const ENOUGH_SPACES = 1000
const ENOUGH_PAGES = 50
const NAME_MAX = 255

interface Space {
  id: string
  key: string
  name: string
  url: string | null
  reason: KnowledgePlaceReason | null
}
interface Page {
  id: string
  title: string
  url: string | null
  reason: KnowledgePlaceReason | null
}
interface Part<T> {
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

const reasonOf = (space: Json): KnowledgePlaceReason | null => (space.type === 'personal' ? 'personal' : space.status !== undefined && space.status !== 'current' ? 'archived' : null)
const plain = (text: string) => text.normalize('NFC').toLowerCase()
const param = (path: string | null, name: string) => (path ? new URL(path, 'https://confluence.invalid').searchParams.get(name) : null)
const parts = (values: Record<string, string>) => new URLSearchParams(values).toString()

/** What the two products answer each in their own way. */
interface Calls {
  spaces(cursor: string | null): Promise<Part<Space>>
  space(key: string): Promise<Space | null>
  topPages(space: Space, cursor: string | null): Promise<Part<Page>>
  allPages(space: Space, cursor: string | null): Promise<Part<Page>>
  titled(space: Space, title: string): Promise<Page[]>
  /** `other_place` when it is a page of another space. */
  page(space: Space, id: string): Promise<Page | null>
}

function cloudCalls({ config, get }: Pick<PickerCalls, 'config' | 'get'>): Calls {
  const base = config.address!
  const spaceOf = (s: Json): Space => ({ id: textOf(s.id)!, key: textOf(s.key)!, name: textOf(s.name) ?? textOf(s.key)!, url: addressOf(base, recordOf(s._links).webui), reason: reasonOf(s) })
  const pageOf = (p: Json): Page => ({ id: textOf(p.id)!, title: textOf(p.title) ?? textOf(p.id)!, url: addressOf(base, recordOf(p._links).webui), reason: p.status === 'archived' ? 'archived' : p.status === 'current' ? null : 'no_access' })
  const pages = async (space: Space, more: Record<string, string>, cursor: string | null): Promise<Part<Page>> => {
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
    async page(space, id) {
      const p = await get(`/api/v2/pages/${encodeURIComponent(id)}`)
      return p ? { ...pageOf(p), ...(textOf(p.spaceId) === space.id ? {} : { reason: 'other_place' as const }) } : null
    },
  }
}

function dataCenterCalls({ config, get }: Pick<PickerCalls, 'config' | 'get'>): Calls {
  const base = config.address!
  const spaceOf = (s: Json): Space => ({ id: textOf(s.id)!, key: textOf(s.key)!, name: textOf(s.name) ?? textOf(s.key)!, url: addressOf(base, recordOf(s._links).webui), reason: reasonOf(s) })
  const pageOf = (p: Json): Page => ({ id: textOf(p.id)!, title: textOf(p.title) ?? textOf(p.id)!, url: addressOf(base, recordOf(p._links).webui), reason: p.status === 'current' ? null : p.status === 'archived' ? 'archived' : 'no_access' })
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
    titled: async (space, title) => pagesOf(recordOf(await get(`/rest/api/content?${parts({ type: 'page', status: 'current', limit: '5', spaceKey: space.key, title })}`))),
    async page(space, id) {
      const p = await get(`/rest/api/content/${encodeURIComponent(id)}?expand=space`)
      if (!p || (p.type !== undefined && p.type !== 'page')) return null
      return { ...pageOf(p), ...(textOf(recordOf(p.space).key) === space.key ? {} : { reason: 'other_place' as const }) }
    },
  }
}

const cut = (text: string) => ([...text].length > NAME_MAX ? [...text].slice(0, NAME_MAX).join('') : text)
const spacePlace = (s: Space): KnowledgePlace => ({ kind: 'space', id: s.key, name: s.name, url: s.url, reason: s.reason })
const pagePlace = (p: Page): KnowledgePlace => ({ kind: 'page', id: p.id, name: p.title, url: p.url, reason: p.reason })

export function confluencePicker(kind: ConfluenceKind, calls: Pick<PickerCalls, 'config' | 'get' | 'until'>): SourcePicker {
  const there = kind === 'confluence_cloud' ? cloudCalls(calls) : dataCenterCalls(calls)
  const base = calls.config.address!

  /** Parts of a list until there are enough, the time is over or it ends. */
  async function collect<T>(read: (cursor: string | null) => Promise<Part<T>>, from: string | null, enough: number, keep: (one: T) => boolean): Promise<Part<T>> {
    const found: T[] = []
    let next = from
    do {
      const part = await read(next)
      found.push(...part.found.filter(keep))
      // a list that leads to itself would be read for ever
      next = part.next === next ? null : part.next
    } while (next !== null && found.length < enough && Date.now() < calls.until)
    return { found, next }
  }

  async function requireSpace(key: string): Promise<Space> {
    const space = await there.space(key)
    if (!space) throw new PlaceRefused('space', 'no_access')
    if (space.reason) throw new PlaceRefused('space', space.reason)
    return space
  }

  async function findSpaces(q: string | undefined, cursor: string | null): Promise<KnowledgePlaces> {
    if (!q) {
      const { found, next } = await collect(there.spaces, cursor, ENOUGH_SPACES, (s) => s.reason === null)
      return { places: found.map(spacePlace), nextCursor: next }
    }
    if (/^https?:\/\//i.test(q)) {
      const own = new URL(base)
      const isOwn = URL.canParse(q) && new URL(q).host.toLowerCase() === own.host.toLowerCase()
      if (!isOwn) return { places: [{ kind: 'space', id: '-', name: cut(q), url: null, reason: 'other_place' }], nextCursor: null }
    }
    const key = spaceKeyOf(q)
    if (!key) return { places: [], nextCursor: null }
    const space = await there.space(key)
    return { places: [space ? spacePlace(space) : { kind: 'space', id: key, name: key, url: null, reason: 'no_access' }], nextCursor: null }
  }

  async function findPages(space: Space, q: string | undefined, cursor: string | null): Promise<KnowledgePlaces> {
    if (!q) {
      const { found, next } = await collect((at) => there.topPages(space, at), cursor, ENOUGH_PAGES, () => true)
      return { places: found.map(pagePlace), nextCursor: next }
    }
    const none = (id: string, reason: KnowledgePlaceReason): KnowledgePlaces => ({ places: [{ kind: 'page', id, name: cut(q), url: null, reason }], nextCursor: null })
    const ref = pageRefOf(q, base)
    if (ref) {
      if (ref.by === 'elsewhere' || (ref.by === 'title' && ref.space.toLowerCase() !== space.key.toLowerCase())) return none('-', 'other_place')
      const page = ref.by === 'id' ? await there.page(space, ref.id) : (await there.titled(space, ref.title))[0]
      return page ? { places: [pagePlace(page)], nextCursor: null } : none('-', 'no_access')
    }
    const first: Page[] = []
    if (cursor === null) {
      first.push(...(await there.titled(space, q)))
      const numbered = /^\d{1,30}$/.test(q) ? await there.page(space, q) : null
      if (numbered && numbered.reason !== 'other_place') first.push(numbered)
    }
    const had = new Set(first.map((p) => p.id))
    const wanted = plain(q)
    const { found, next } = await collect((at) => there.allPages(space, at), cursor, ENOUGH_PAGES, (p) => !had.has(p.id) && plain(p.title).includes(wanted))
    return { places: [...first, ...found].map(pagePlace), nextCursor: next }
  }

  return {
    async places(query) {
      const cursor = query.cursor ?? null
      if (query.kind === 'place') throw otherKind('query.kind')
      return query.kind === 'space' ? findSpaces(query.q || undefined, cursor) : findPages(await requireSpace(query.in!), query.q || undefined, cursor)
    },
    async choose(choice: Choice): Promise<Chosen> {
      if ('place' in choice) throw otherKind('choice')
      const space = await requireSpace(choice.space)
      const settings: ConfluenceSettings = { space: { id: space.id, key: space.key, name: cut(space.name) } }
      if (choice.page !== undefined) {
        const page = await there.page(space, choice.page)
        if (!page || page.reason) throw new PlaceRefused('page', page?.reason ?? 'no_access')
        return { settings: { ...settings, page: { id: page.id, title: cut(page.title) } }, name: `${space.name} - ${page.title}` }
      }
      // Confluence keeps labels in small letters
      const label = choice.label?.toLowerCase()
      return label ? { settings: { ...settings, label: { name: label } }, name: `${space.name} - ${label}` } : { settings: { ...settings }, name: space.name }
    },
  }
}
