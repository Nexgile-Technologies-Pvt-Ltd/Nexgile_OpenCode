/**
 * What the pages of a project ask platform-api for when a person opens them, as `record.ts` saw it in the browser
 * (`pages.json`): each request in the wave that it was sent in, with a name in the place of each id. The people of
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
const RecordedPage = z.strictObject({
  name: z.string().min(1),
  /** The address under the project's. */
  at: z.string(),
  /** Requests that go out together; a wave waits for the one before it. */
  waves: z.array(z.array(RecordedRequest).min(1)).min(1),
  /** What the open page asks for again when somebody else changed something in the project. */
  again: z.array(RecordedRequest),
  /** The document that the page holds open to write in it, as its place. */
  document: z.enum(['feature', 'design', 'specDocument']).nullable(),
})
const Recording = z.strictObject({ commit: z.string(), pages: z.array(RecordedPage).min(1) })
export type RecordedRequest = z.infer<typeof RecordedRequest>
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
  return out
}

export interface Seen extends RecordedRequest {
  sentAt: number
  endedAt: number
}

/**
 * The requests of one page in waves. A request that went out after the end of another one may have needed its answer, so it
 * stands one wave after it. That says more waits than there were, never fewer.
 */
export function wavesOf(seen: readonly Seen[]): RecordedRequest[][] {
  const waves: RecordedRequest[][] = []
  const placed: Array<{ wave: number; endedAt: number }> = []
  for (const one of [...seen].sort((a, b) => a.sentAt - b.sentAt)) {
    const wave = Math.max(0, ...placed.filter((before) => before.endedAt <= one.sentAt).map((before) => before.wave + 1))
    placed.push({ wave, endedAt: one.endedAt })
    ;(waves[wave] ??= []).push({ route: one.route, path: one.path })
  }
  return waves
}

/** How often people open a page, beside 1 for every other one: the places that the day goes by. */
const OFTEN: Readonly<Record<string, number>> = { '/': 14, '/requirements': 14, '/features/*': 26, '/design': 8, '/design/*': 6, '/s/*/requirements': 14, '/s/*/design': 5, '/s/*/tasks': 5, '/items': 8, '/items/board': 8, '/items/*': 10, '/knowledge': 5, '/knowledge/*': 4, '/agent': 6 }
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
