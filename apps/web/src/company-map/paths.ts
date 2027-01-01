/** The place of the made-up company, in front of the name of a tab: `/o/:orgSlug/map/example/:tab`. */
export const EXAMPLE = 'example'
/** Its name, without its map, which is loaded when somebody opens it. */
export const EXAMPLE_NAME = 'Lumina Lamps'
/** The addresses of the company map: `/o/:orgSlug/map/:tab`, and what a tab keeps of itself behind `?`. */
export const mapPath = (orgSlug: string, tab?: string, search = ''): string => `/o/${encodeURIComponent(orgSlug)}/map${tab ? `/${tab}` : ''}${search && `?${search.replace(/^\?/, '')}`}`
/** The tab Sources, or one source there by its key. */
export const sourcesPath = (orgSlug: string, source: string | null = null): string => mapPath(orgSlug, source === null ? 'sources' : `sources/${encodeURIComponent(source)}`)
/** The entries of the map that stand on a source. */
export const entriesOfSource = (orgSlug: string, source: string): string => mapPath(orgSlug, 'entries', String(new URLSearchParams({ source: `database ${source}` })))
