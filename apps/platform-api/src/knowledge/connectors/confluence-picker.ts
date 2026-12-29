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
import { confluenceFinder, pageRefOf, plain, type ConfluencePage as Page, type ConfluencePart as Part, type ConfluenceSpace as Space } from '@nexgile/document-systems/confluence-places'
import type { ConfluenceKind, ConfluenceSettings } from './confluence.ts'

export { idOfShortLink, pageRefOf, type PageRef } from '@nexgile/document-systems/confluence-places'

/** Entries of one answer: no further part of the list is read after so many. */
const ENOUGH_SPACES = 1000
const ENOUGH_PAGES = 50
const NAME_MAX = 255

const cut = (text: string) => ([...text].length > NAME_MAX ? [...text].slice(0, NAME_MAX).join('') : text)
const spacePlace = (s: Space): KnowledgePlace => ({ kind: 'space', id: s.key, name: s.name, url: s.url, reason: s.reason })
const pagePlace = (p: Page): KnowledgePlace => ({ kind: 'page', id: p.id, name: p.title, url: p.url, reason: p.reason })

export function confluencePicker(kind: ConfluenceKind, calls: Pick<PickerCalls, 'config' | 'get' | 'until'>): SourcePicker {
  const base = calls.config.address!
  const there = confluenceFinder(kind === 'confluence_cloud', { base, get: calls.get })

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
