/** What a page says about a connection to the web (APP-4): which service searches for it, what that finds, and on how many sites. The settings of the connection say it, and nothing of its secret. */
import { EVERY_SITE, type WebFind } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { PROVIDERS } from './providers/index.ts'
import { NAME_OF_SEARCH, type SearchName, WebWaySchema } from './settings.ts'

export interface SearchOfConnection {
  service: SearchName
  /** What a person knows the service by. */
  name: string
  finds: readonly WebFind[]
  /** It answers a question itself, with its sources. */
  answers: boolean
  /** So many sites it may look at. Null: all of the internet. */
  sites: number | null
  /** The country for which it searches when nobody says another one. */
  country: string | null
}
/** Null: the connection only opens pages, or its settings are not right. */
export function searchOfConnection(settings: { readonly [name: string]: Json }): SearchOfConnection | null {
  const read = WebWaySchema.safeParse(settings)
  if (!read.success || read.data.search === undefined) return null
  const { search, sites, country } = read.data
  const { alsoFinds = [], answer } = PROVIDERS[search]
  return { service: search, name: NAME_OF_SEARCH[search], finds: ['pages', ...alsoFinds], answers: answer !== undefined, sites: sites.includes(EVERY_SITE) ? null : sites.length, country: country ?? null }
}

/** The sites that a browser may open with this connection. Empty: it opens none. */
export function browserSitesOf(settings: { readonly [name: string]: Json }): readonly string[] {
  const read = WebWaySchema.safeParse(settings)
  return read.success && read.data.browser ? read.data.sites : []
}
