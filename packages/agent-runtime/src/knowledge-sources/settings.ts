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
}

export const MOST_STARTS = 10
export const MOST_PATTERNS = 50
export const DEEPEST = 20
export const MOST_PAGES = 10_000
export const USUAL_WEBSITE = { take: [], leave: [], depth: 4, most: 2_000, files: false, connection: null } as const satisfies Omit<WebsiteSettings, 'start'>

/** As it lies in the database. */
export const websiteOf = (settings: JsonObject): WebsiteSettings => ({ ...USUAL_WEBSITE, start: [], ...(settings as Partial<WebsiteSettings>) })

/** The addresses of a site in one way: a link with "http:" to a site that somebody has named with "https:" is written so. */
export function addressesOf(start: readonly string[]): { hosts: Set<string>; asWritten(address: string): URL | null } {
  const secure = hostsOf(start.filter((one) => one.startsWith('https:')))
  return {
    hosts: hostsOf(start),
    asWritten: (address) => {
      const url = pageAddress(address)
      if (url?.protocol === 'http:' && secure.has(url.host)) url.protocol = 'https:'
      return url
    },
  }
}
