/** The addresses of the searches of repositories: `/o/:orgSlug/agents/searches`, one repository of them, and one search. */
import { CODE_SEARCHES, type CodeSearchKind } from '@nexgile/platform-client'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idIn = (word: string | null): string | null => (word !== null && UUID.test(word) ? word.toLowerCase() : null)

export interface SearchesPlace {
  repositoryId?: string | null
  searchId?: string | null
  /** A new search of this kind is wanted: what it costs is asked at once. */
  starting?: CodeSearchKind | null
}

export function searchesPath(orgSlug: string, { repositoryId = null, searchId = null, starting = null }: SearchesPlace = {}): string {
  const params = new URLSearchParams({ ...(repositoryId && !searchId && { repository: repositoryId }), ...(starting && { start: starting }) })
  return `/o/${encodeURIComponent(orgSlug)}/agents/searches${searchId ? `/${encodeURIComponent(searchId)}` : ''}${params.size > 0 ? `?${params}` : ''}`
}

/** What stands behind `/agents/searches`. `isWrong`: it can be no search. */
export function placeOf(rest: string, search: string): Required<SearchesPlace> & { isWrong: boolean } {
  const params = new URLSearchParams(search)
  const word = rest.replace(/\/+$/, '')
  const searchId = idIn(word)
  const start = params.get('start')
  // a word that nobody knows here is an older or a newer link: what was meant first counts
  const starting = searchId || start === null ? null : (CODE_SEARCHES.find((one) => one === start) ?? 'weaknesses')
  return { searchId, repositoryId: searchId ? null : idIn(params.get('repository')), starting, isWrong: word !== '' && !searchId }
}
