/** The addresses of the company map: `/o/:orgSlug/map/:tab`, and what a tab keeps of itself behind `?`. */
export const mapPath = (orgSlug: string, tab?: string, search = ''): string => `/o/${encodeURIComponent(orgSlug)}/map${tab ? `/${tab}` : ''}${search && `?${search.replace(/^\?/, '')}`}`
