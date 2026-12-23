/**
 * SRC-12 (#915): what a connection of Notion sees, as Notion's API tells it: for the check of a connection, and for a
 * person who chooses a page or a database.
 *
 * Notion has no list of what was shared with a connection. Its search finds pages and databases by their titles, and may
 * leave some out (https://developers.notion.com/reference/search-optimizations-and-limitations). So the places at the top are
 * worked out from what it finds: from each page up to the last one that the connection sees. That also finds a page which
 * the search left out, when it found one below it.
 */
import type { SafeResponse } from '../../http/safe-fetch.ts'
import type { SessionRequest } from './session.ts'

type Json = Record<string, unknown>
const recordOf = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v): v is Json => typeof v === 'object' && v !== null) : [])
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** One call; what is not there, or not shared, is null. */
export type NotionGet = (path: string, init?: Pick<SessionRequest, 'method' | 'headers' | 'body'>) => Promise<Json | null>
export const notionPost = (body: object): Pick<SessionRequest, 'method' | 'headers' | 'body'> => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export interface NotionThing {
  kind: 'page' | 'database'
  id: string
  title: string
  url: string | null
  /** What it is in; null at the top of the workspace. */
  parent: { kind: 'page' | 'database' | 'block'; id: string } | null
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
/** An id as Notion's answers have it. */
export const uuidOf = (value: unknown): string | null => {
  const id = textOf(value)?.toLowerCase() ?? ''
  return UUID.test(id) ? id : null
}

const words = (parts: unknown): string => listOf(parts).map((p) => textOf(p.plain_text) ?? '').join('').replace(/\s+/g, ' ').trim()
const titleOf = (given: Json): string => words(given.object === 'page' ? recordOf(Object.values(recordOf(given.properties)).find((p) => recordOf(p).type === 'title')).title : given.title)

function parentOf(value: unknown): NotionThing['parent'] {
  const parent = recordOf(value)
  const of = (kind: 'page' | 'database' | 'block', id: unknown) => (uuidOf(id) ? { kind, id: uuidOf(id)! } : null)
  // a row says the database beside its data source
  return of('page', parent.page_id) ?? of('database', parent.database_id) ?? of('block', parent.block_id)
}

/** A page, a database or a data source of an answer; a data source counts as its database. Null for one that is none, or in the trash. */
export function thingOf(given: Json): NotionThing | null {
  if (given.in_trash === true) return null
  const source = given.object === 'data_source'
  if (!source && given.object !== 'page' && given.object !== 'database') return null
  const id = uuidOf(source ? recordOf(given.parent).database_id : given.id)
  const url = textOf(given.url)
  return id ? { kind: given.object === 'page' ? 'page' : 'database', id, title: titleOf(given), url: url && /^https:\/\//.test(url) ? url : null, parent: parentOf(source ? given.database_parent : given.parent) } : null
}

const AT = { page: 'pages', database: 'databases' } as const
export async function thingAt(get: NotionGet, kind: 'page' | 'database', id: string): Promise<NotionThing | null> {
  const found = await get(`/v1/${AT[kind]}/${id}`)
  return found && thingOf(found)
}

/** Blocks inside each other above a page; Notion nests them deeper only when somebody tries to. */
const BLOCKS_MAX = 30
/** The page that a block is in; null: not there, or not for us. */
export async function pageOfBlock(get: NotionGet, id: string): Promise<string | null> {
  for (let at = id, n = 0; n < BLOCKS_MAX; n++) {
    const parent = parentOf((await get(`/v1/blocks/${at}`))?.parent)
    if (parent?.kind !== 'block') return parent?.kind === 'page' ? parent.id : null
    at = parent.id
  }
  return null
}

/** Answers of the search that are read for the places at the top: 100 pages or databases each. */
const SEARCHES_MAX = 5
/** Calls for what is above a page that the search did not find. */
const LOOKS_MAX = 40

/**
 * The pages and databases that were shared with the connection themselves, by title. `more`: there may be others, which a
 * search by title finds.
 */
export async function sharedPlaces(get: NotionGet): Promise<{ places: NotionThing[]; more: boolean }> {
  const known = new Map<string, NotionThing | null>()
  let more = false
  for (const value of ['data_source', 'page']) {
    let cursor: string | null = null
    for (let n = 0; n < SEARCHES_MAX; n++) {
      const answer: Json = recordOf(await get('/v1/search', notionPost({ filter: { property: 'object', value }, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) })))
      for (const given of listOf(answer.results)) {
        const thing = thingOf(given)
        if (thing) known.set(thing.id, thing)
      }
      cursor = answer.has_more === true ? textOf(answer.next_cursor) : null
      if (!cursor) break
    }
    more ||= cursor !== null
  }

  let looks = 0
  const pages = new Map<string, string | null>()
  /** What a page or a database is in, as far as the connection sees it; undefined: nobody looked. */
  async function above(thing: NotionThing): Promise<NotionThing | null | undefined> {
    let { parent } = thing
    if (parent?.kind === 'block') {
      if (!pages.has(parent.id)) {
        if (looks++ >= LOOKS_MAX) return undefined
        pages.set(parent.id, await pageOfBlock(get, parent.id))
      }
      const page = pages.get(parent.id)
      parent = page ? { kind: 'page', id: page } : null
    }
    if (parent === null || parent.kind === 'block') return null
    if (!known.has(parent.id)) {
      if (looks++ >= LOOKS_MAX) return undefined
      known.set(parent.id, await thingAt(get, parent.kind, parent.id))
    }
    return known.get(parent.id)
  }

  const tops = new Map<string, NotionThing>()
  /** What leads to a place that was found, or to one that nobody looked at. */
  const done = new Set<string>()
  for (const start of [...known.values()]) {
    for (let at: NotionThing | null | undefined = start; at && !done.has(at.id); ) {
      done.add(at.id)
      const next = await above(at)
      if (next === null) tops.set(at.id, at)
      if (next === undefined) more = true
      at = next
    }
  }
  return { places: [...tops.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })), more }
}

/** The object of an answer, for a `NotionGet`: null for 404; undefined for one that says nothing we know. */
export function answerOf(res: SafeResponse): Json | null | undefined {
  if (res.status === 404) return null
  if (res.status !== 200) return undefined
  try {
    return recordOf(res.json())
  } catch {
    return undefined
  }
}
