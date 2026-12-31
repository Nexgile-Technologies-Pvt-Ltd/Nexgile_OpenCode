/**
 * What the pages of a project ask platform-api for when a person opens them, as `record.ts` saw it in the browser
 * (`pages.json`): each request with the one it waited for, and a name in the place of each id. The people of
 * `people.ts` open the same pages without a browser.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

/** What an id in an address stands for. `{feature}` and the others are filled with a thing of the product, the same one in a whole page. */
export const PLACES = ['org', 'project', 'key', 'feature', 'featureName', 'design', 'designName', 'spec', 'specSlug', 'specDocument', 'item', 'itemId', 'file', 'chat', 'me'] as const
export type Place = (typeof PLACES)[number]
export type Places = Record<Place, string>

const RecordedRequest = z.strictObject({
  /** The route's id in ROUTES. */
  route: z.string().min(1),
  /** The address with places in it, from `/api/v1`. */
  path: z.string().startsWith('/api/v1/'),
})
const PageRequest = RecordedRequest.extend({
  /** The place in the list of the request that this one waited for: it went out when that one had ended. Null: it went out at once. */
  after: z.number().int().min(0).nullable(),
})
const inOrder = (requests: ReadonlyArray<z.infer<typeof PageRequest>>) => requests.every(({ after }, n) => after === null || after < n)
const RecordedPage = z.strictObject({
  name: z.string().min(1),
  /** The address under the project's. */
  at: z.string(),
  /** What the page asks for in a new tab, in the order in which it was sent. */
  requests: z.array(PageRequest).min(1).refine(inOrder, 'each request waits for one before it'),
  /** The same for somebody who comes from another page of the project: the app knows already who they are and what project it is. */
  inside: z.array(PageRequest).refine(inOrder, 'each request waits for one before it'),
  /** What the open page asks for again when somebody else changed something in the project. */
  again: z.array(RecordedRequest),
  /** The document that the page holds open to write in it, as its place. */
  document: z.enum(['feature', 'design', 'specDocument']).nullable(),
})
const Recording = z.strictObject({ commit: z.string(), pages: z.array(RecordedPage).min(1) })
export type RecordedRequest = z.infer<typeof RecordedRequest>
export type PageRequest = z.infer<typeof PageRequest>
export type RecordedPage = z.infer<typeof RecordedPage>
export type Recording = z.infer<typeof Recording>

export const PAGES_FILE = join(import.meta.dir, 'pages.json')
export const readPages = (file = PAGES_FILE): Recording => Recording.parse(JSON.parse(readFileSync(file, 'utf8')))

const PLACE = /\{([a-zA-Z]+)\}/g

/** An address with every place filled. A place that nobody knows is a mistake of the recording, not an address to ask for. */
export function filled(path: string, places: Places): string {
  return path.replace(PLACE, (whole, name: string) => {
    const value = places[name as Place]
    if (value === undefined) throw new Error(`${path}: nobody knows ${whole}`)
    return encodeURIComponent(value)
  })
}

/** The other way round: every id of the product that stands in an address becomes its place. `known` has the longest first. */
export function withPlaces(path: string, known: ReadonlyArray<readonly [value: string, place: Place]>): string {
  let out = path
  for (const [value, place] of known) {
    // a whole part of an address or a whole value of the query: the key SHOP is not a part of SHOP-12
    out = out.replace(new RegExp(`(?<=[/=,]|%2C)${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[/?&,:]|%2C|$)`, 'g'), `{${place}}`)
  }
  // two things of one kind in a question have become the same one, which is asked for once
  const [address, query] = out.split('?')
  return query === undefined ? out : `${address}?${[...new Set(query.split('&'))].join('&')}`
}

export interface Seen extends RecordedRequest {
  sentAt: number
  endedAt: number
}

/**
 * The requests of one page, each with the one that it waited for: the last that had ended when it was sent, since a page sends the
 * next request as soon as it has the answer that it needs. Where nobody waited, that says a wait too many, never one too few.
 */
export function inTurn(seen: readonly Seen[]): PageRequest[] {
  const sorted = [...seen].sort((a, b) => a.sentAt - b.sentAt)
  return sorted.map(({ route, path, sentAt }) => {
    let after: number | null = null
    for (const [n, { endedAt }] of sorted.entries()) if (endedAt <= sentAt && (after === null || endedAt > sorted[after]!.endedAt)) after = n
    return { route, path, after }
  })
}

/** Sums over the whole project (`isOnlySums` of the web app): in a crowd a page asks for them again less often. The home and the map are nothing else. */
const SUMS = new Set(['specs.projects.menuCounts', 'specs.automations.offers', 'specs.automations.codeDriftOffer', 'specs.differences.counts', 'specs.differences.checks'])
export const isSum = (page: Pick<RecordedPage, 'name'>, route: string): boolean => page.name === '/' || page.name === '/design' || SUMS.has(route)

/** The one thing that a page is about (`usePageIsAbout` of the web app); null for a list, which every change may be about. */
export function aboutOf(page: Pick<RecordedPage, 'name'>, places: Places): string[] | null {
  if (page.name.startsWith('/s/')) return [places.spec]
  return page.name === '/features/*' ? [places.feature] : page.name === '/design/*' ? [places.design] : page.name === '/items/*' ? [places.itemId] : null
}

/** How many requests of a page wait for each other in a row, at most. */
export const longestRow = (requests: readonly PageRequest[]): number => {
  const rows: number[] = []
  for (const { after } of requests) rows.push(after === null ? 1 : rows[after]! + 1)
  return Math.max(0, ...rows)
}

/** How often people open a page, beside 1 for every other one: the places that the day goes by. */
export const OFTEN: Readonly<Record<string, number>> = { '/': 14, '/requirements': 14, '/features/*': 26, '/design': 8, '/design/*': 6, '/s/*/requirements': 14, '/s/*/design': 5, '/s/*/tasks': 5, '/items': 8, '/items/board': 8, '/items/*': 10, '/knowledge': 5, '/knowledge/*': 4, '/ask': 6 }
export const weightOf = (page: Pick<RecordedPage, 'name'>): number => OFTEN[page.name] ?? 1

/** One name for the pages of a kind: `/features/saved-basket` is `/features/*`. */
export function nameOf(at: string): string {
  const path = at.split(/[?#]/)[0]! || '/'
  const parts = path.split('/')
  return parts.map((part, n) => {
    if (n < 2 || part === '') return part
    const isThing = /\d/.test(part) || (n === 2 && /^(s|features|design|product|skills|knowledge)$/.test(parts[1]!)) || (n === 3 && parts[1] === 'design')
    return isThing ? '*' : part
  }).join('/')
}
