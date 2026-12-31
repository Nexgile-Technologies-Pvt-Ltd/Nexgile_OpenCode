/** The addresses of the searches of repositories: `/o/:orgSlug/agents/searches`, one repository of them, and one search. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idIn = (word: string | null): string | null => (word !== null && UUID.test(word) ? word.toLowerCase() : null)

export interface SearchesPlace {
  repositoryId?: string | null
  searchId?: string | null
  /** What a new search costs is asked at once. */
  isStarting?: boolean
}

export function searchesPath(orgSlug: string, { repositoryId = null, searchId = null, isStarting = false }: SearchesPlace = {}): string {
  const params = new URLSearchParams({ ...(repositoryId && !searchId && { repository: repositoryId }), ...(isStarting && { start: 'weaknesses' }) })
  return `/o/${encodeURIComponent(orgSlug)}/agents/searches${searchId ? `/${encodeURIComponent(searchId)}` : ''}${params.size > 0 ? `?${params}` : ''}`
}

/** What stands behind `/agents/searches`. `isWrong`: it can be no search. */
export function placeOf(rest: string, search: string): Required<SearchesPlace> & { isWrong: boolean } {
  const params = new URLSearchParams(search)
  const word = rest.replace(/\/+$/, '')
  const searchId = idIn(word)
  return { searchId, repositoryId: searchId ? null : idIn(params.get('repository')), isStarting: !searchId && params.has('start'), isWrong: word !== '' && !searchId }
}
