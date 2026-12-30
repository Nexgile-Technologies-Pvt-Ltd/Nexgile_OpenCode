/** What somebody says about a website that a knowledge base reads. Pure. */
import type { JsonObject } from '../contracts/index.ts'
import { pageAddress, type Taken } from './addresses.ts'
import { hostsOf } from './site.ts'

export interface WebsiteSettings extends Taken {
  /** The first pages. Only their hosts are read. */
  start: readonly string[]
  /** So many clicks away from a first page, at the most. 0: only the first pages. */
  depth: number
  /** Pages of one reading, at the most. */
  most: number
  /** PDF, Office and text files behind links are read too. */
  files: boolean
  /** The connection of the area whose sign-in goes along. Null: everybody may read the pages. */
  connection: string | null
  read: WayToRead
  /** An element that has to be there before a page is read in a browser, as a style sheet names it: `main article`. */
  waitsFor: string | null
  /** Elements whose text is left out on every page: `nav, footer, .cookie`. */
  leavesOut: string | null
  /** Hosts beside those of the first pages from which a page may take its scripts and its data in the browser: `cdn.example.com`. No page is read there. */
  places: readonly string[]
}

/**
 * - `plain`: as the website gives its pages, without their scripts
 * - `browser`: each page is opened in a browser that runs its scripts
 * - `auto`: plain first, and in a browser when a page comes back empty, or nearly
 */
export const WAYS_TO_READ = ['plain', 'browser', 'auto'] as const
export type WayToRead = (typeof WAYS_TO_READ)[number]

export const MOST_STARTS = 10
export const MOST_PATTERNS = 50
export const DEEPEST = 20
export const MOST_PAGES = 10_000
export const MOST_PLACES = 10
export const LONGEST_SELECTOR = 500
export const USUAL_WEBSITE = { take: [], leave: [], depth: 4, most: 2_000, files: false, connection: null, read: 'plain', waitsFor: null, leavesOut: null, places: [] } as const satisfies Omit<WebsiteSettings, 'start'>

/** As it lies in the database. */
export const websiteOf = (settings: JsonObject): WebsiteSettings => ({ ...USUAL_WEBSITE, start: [], ...(settings as Partial<WebsiteSettings>) })

/** What was there before pages could be read in a browser, and beside it only what somebody has said since. So nothing looks as if it had changed. */
export function saidOfWebsite(settings: JsonObject): JsonObject {
  const { read, waitsFor, leavesOut, places, ...others } = websiteOf(settings)
  return { ...others, ...(read !== 'plain' && { read }), ...(waitsFor !== null && { waitsFor }), ...(leavesOut !== null && { leavesOut }), ...(places.length > 0 && { places }) } as unknown as JsonObject
}

/**
 * The addresses of a site in one way: a link with "http:" to a site that somebody has named with "https:" is written so. `withRoutes`: what stands behind
 * `#/` is a page of its own, for a source that can open it.
 */
export function addressesOf(start: readonly string[], withRoutes = false): { hosts: Set<string>; asWritten(address: string): URL | null } {
  const secure = hostsOf(start.filter((one) => one.startsWith('https:')))
  return {
    hosts: hostsOf(start),
    asWritten: (address) => {
      const url = pageAddress(address, undefined, withRoutes)
      if (url?.protocol === 'http:' && secure.has(url.host)) url.protocol = 'https:'
      return url
    },
  }
}
