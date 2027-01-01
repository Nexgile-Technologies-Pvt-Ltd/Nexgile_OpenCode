/** What the map says about itself that the forms need, and whether what this person saves counts at once (GRF-2). */
import type { CompanyMapCalls } from '../../map'
import { ALL } from '../../place'

export interface About {
  /** They are alone in the organisation and may approve: then what they save counts. */
  isAlone: boolean
  roles: readonly string[]
  areas: readonly string[]
  /** The keys of the sources that somebody can ask. */
  sources: readonly string[]
}
export const NOTHING_ABOUT: About = { isAlone: false, roles: [], areas: [], sources: [] }

const NO_SOURCE_TO_ASK = /^(?:document|person) /
export async function readAbout(calls: Pick<CompanyMapCalls, 'list'>): Promise<About> {
  const { settings, may, facets } = await calls.list(ALL, { limit: 1 })
  return {
    isAlone: settings.alone === true && may?.approve === true,
    roles: facets.owners.flatMap(({ value }) => (value?.startsWith('role:') ? [value] : [])),
    areas: (facets.areas ?? []).flatMap(({ value }) => value ?? []),
    sources: [...new Set(facets.sources.flatMap(({ value }) => (NO_SOURCE_TO_ASK.test(value) ? [] : value.replace(/^\S+ /, ''))))],
  }
}
