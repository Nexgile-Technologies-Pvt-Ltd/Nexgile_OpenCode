/** What the tab Versions shows (CMP-7): `/o/:orgSlug/map/versions?from=<moment>&to=<moment>&entry=number/turnover`. A version is named by its moment. */
import type { CompanyMapVersion, CompanyMapVersions } from '@nexgile/platform-client'
import { COMPANY_MAP_KINDS } from '@nexgile/platform-client'

export interface VersionsPlace {
  /** Null: the version before `to`. */
  from: string | null
  /** Null: what counts now. */
  to: string | null
  /** Only what happened to this entry. */
  entry: string | null
}
/** A link in a line of its own is as high as a thumb where there is one. */
export const THUMB = 'inline-flex items-center pointer-coarse:min-h-11'

/** Before the first version, when nothing counted. */
export const BEFORE_ALL = new Date(0).toISOString()

/** Somebody can change an address by hand: what is no moment is none. */
function momentOf(value: string | null): string | null {
  if (value === null || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}

/** The day of a moment, by the clock of whoever looks at it. */
export const dayOf = (at: Date): string => [String(at.getFullYear()).padStart(4, '0'), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-')
/** The place in which stands what counted at the end of this day. Null: not a whole day yet, as while somebody types the year, or one that is still to come. */
export function placeOfDay(day: string, now: Date): Pick<VersionsPlace, 'to'> | null {
  const end = new Date(`${day}T23:59:59.999`)
  if (Number.isNaN(end.getTime()) || end.getFullYear() < 2000 || day > dayOf(now)) return null
  return { to: day === dayOf(now) ? null : end.toISOString() }
}
const ENTRY = new RegExp(`^(?:${COMPANY_MAP_KINDS.join('|')})/[^/,\\s]{1,64}$`)

export function versionsPlaceOf(search: string): VersionsPlace {
  const query = new URLSearchParams(search)
  const entry = query.get('entry')
  return { from: momentOf(query.get('from')), to: momentOf(query.get('to')), entry: entry !== null && ENTRY.test(entry) ? entry : null }
}
export const versionsQuery = (place: Partial<VersionsPlace>): string =>
  String(new URLSearchParams(Object.entries({ entry: place.entry, from: place.from, to: place.to }).filter((one): one is [string, string] => typeof one[1] === 'string')))

/** A list that was read in pages, with its first page read once more. When more happened meanwhile than one page holds, it begins again. */
export function withFirstPage(known: CompanyMapVersions | null, first: CompanyMapVersions): CompanyMapVersions {
  const last = first.versions.at(-1)?.version.at
  const newest = known?.versions[0]?.version.at
  if (!known || last === undefined || newest === undefined || first.next === null || newest < last) return first
  const older = known.versions.filter(({ version }) => version.at < last)
  const isHere = first.versions.some(({ counts }) => counts)
  return older.length === 0 ? first : { versions: [...first.versions, ...older.map((one): CompanyMapVersion => ({ ...one, isNow: false, ...(isHere && { counts: false, waits: false }) }))], next: known.next }
}
