/** The place of the made-up company, in front of the name of a tab: `/o/:orgSlug/map/example/:tab`. */
export const EXAMPLE = 'example'
/** Its name, without its map, which is loaded when somebody opens it. */
export const EXAMPLE_NAME = 'Lumina Lamps'
/** The addresses of the company map: `/o/:orgSlug/map/:tab`, and what a tab keeps of itself behind `?`. */
export const mapPath = (orgSlug: string, tab?: string, search = ''): string => `/o/${encodeURIComponent(orgSlug)}/map${tab ? `/${tab}` : ''}${search && `?${search.replace(/^\?/, '')}`}`
/** The tab Sources, or one source there by its key. */
export const sourcesPath = (orgSlug: string, source: string | null = null): string => mapPath(orgSlug, source === null ? 'sources' : `sources/${encodeURIComponent(source)}`)
/** The entries of the map that stand on a source. */
export const entriesOfSource = (orgSlug: string, source: string, state: 'outdated' | null = null): string => mapPath(orgSlug, 'entries', String(new URLSearchParams({ source: `database ${source}`, ...(state && { state }) })))
/** The numbers of the map, of which somebody may want to watch one. */
export const numbersPath = (orgSlug: string): string => mapPath(orgSlug, 'entries', 'kind=number')
/** The entries that give no answer until somebody has looked at them. */
export const outdatedEntries = (orgSlug: string): string => mapPath(orgSlug, 'entries', 'state=outdated')
/** One entry. */
export const entryPath = (orgSlug: string, { kind, id }: { kind: string; id: string }): string => mapPath(orgSlug, 'entries', String(new URLSearchParams({ entry: `${kind}/${id}` })))
/** What waits beside an entry, for whoever decides about it. */
export const PROPOSALS = '#proposals'
export const proposalPath = (orgSlug: string, entry: { kind: string; id: string }): string => `${entryPath(orgSlug, entry)}${PROPOSALS}`
/** The form of a new entry over this table. */
export const draftOfTable = (orgSlug: string, source: string, table: string): string => mapPath(orgSlug, 'entries', String(new URLSearchParams({ page: 'new', make: 'object', from: source, table })))
/** The notes and terms beside the map, with what is looked for there. */
export function notesPath(orgSlug: string, { state = null, query = '', entry = null }: { state?: string | null; query?: string; entry?: string | null } = {}): string {
  return mapPath(orgSlug, 'notes', String(new URLSearchParams({ ...(state && { state }), ...(query && { query }), ...(entry && { entry }) })))
}
