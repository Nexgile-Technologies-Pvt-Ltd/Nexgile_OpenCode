/** What the page Searches reads from the platform (SCN-2). */
import type { CodeSearch, CodeSearchRow, CodeSearchStatus, PlatformClient, RepositoryCodeSearches } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { useRows, type Rows } from '../use-rows'

export type SearchesClient = Pick<PlatformClient, 'call'>
export type OneKind = RepositoryCodeSearches['searches'][number]

const OPEN: ReadonlySet<CodeSearchStatus> = new Set(['queued', 'running', 'stopping'])
export const isAtWork = ({ status }: Pick<CodeSearchRow, 'status'>): boolean => OPEN.has(status)

export const useSearchesOf = (client: SearchesClient, orgId: string, repositoryId: string | null): Read<RepositoryCodeSearches> =>
  useAnswer(repositoryId, (signal) => client.call('codeSearches.of', { params: { orgId, repositoryId: repositoryId! } }, { signal }))

export const useSearch = (client: SearchesClient, orgId: string, searchId: string | null): Read<CodeSearch> =>
  useAnswer(searchId, (signal) => client.call('codeSearches.get', { params: { orgId, searchId: searchId! } }, { signal }))

/** The repository of the newest search: what the page shows when nobody chose one. */
export const useLastRepository = (client: SearchesClient, orgId: string, isAsked: boolean): Read<{ repositoryId: string | null }> =>
  useAnswer(isAsked ? orgId : null, async (signal) => ({ repositoryId: (await client.call('codeSearches.list', { params: { orgId }, query: { limit: 1 } }, { signal })).items[0]?.repository.id ?? null }))

/** The searches, the newest first: of one repository, or of all that this person may open. */
export const useSearchRows = (client: SearchesClient, orgId: string, repositoryId: string | null): Rows<CodeSearchRow> =>
  useRows(repositoryId ?? 'all', (query, signal) => client.call('codeSearches.list', { params: { orgId }, query: { ...query, ...(repositoryId && { repositoryId }) } }, { signal }), ({ id }) => id)

/** What stands in the first card: the search that is at work, or else the newest one. */
export function firstOf(searches: readonly OneKind[]): CodeSearch | null {
  const all = searches.flatMap(({ latest }) => latest ?? [])
  return all.find(isAtWork) ?? all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null
}

/** The answer to a press takes the place of what the page showed of this search. */
export const withSearch = (of: RepositoryCodeSearches, search: CodeSearch): RepositoryCodeSearches =>
  ({ ...of, searches: of.searches.map((one) => (one.search !== search.search || (one.latest && one.latest.id !== search.id && Date.parse(one.latest.createdAt) > Date.parse(search.createdAt)) ? one : { ...one, latest: search })) })
