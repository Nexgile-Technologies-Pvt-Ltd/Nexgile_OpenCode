/** What the list of checks shows stands in its address: `/o/:orgSlug/agents/searches/public-code?show=hits&repository=…&words=…` (SCN-7). */
const PLACE = 'public-code'
const SHOWN = ['all', 'hits', 'not_checked'] as const
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAX_WORDS = 200

export interface AskedChecks {
  show: (typeof SHOWN)[number]
  repository: string | null
  words: string
}

/** Whether the rest of an address below Searches is that of the checks. */
export const isPublicCode = (rest: string): boolean => rest.replace(/\/+$/, '') === PLACE

/** What nobody could have chosen is left out, as if it did not stand there. */
export function askedOf(search: string): AskedChecks {
  const params = new URLSearchParams(search)
  const repository = params.get('repository')
  return { show: SHOWN.find((one) => one === params.get('show')) ?? 'all', repository: repository && UUID.test(repository) ? repository.toLowerCase() : null, words: params.get('words')?.trim().slice(0, MAX_WORDS) ?? '' }
}

export function checksPath(orgSlug: string, { show = 'all', repository = null, words = '' }: Partial<AskedChecks> = {}): string {
  const params = new URLSearchParams({ ...(show !== 'all' && { show }), ...(repository && { repository }), ...(words && { words }) })
  return `/o/${encodeURIComponent(orgSlug)}/agents/searches/${PLACE}${params.size > 0 ? `?${params}` : ''}`
}

export const isFiltered = ({ show, repository, words }: AskedChecks): boolean => show !== 'all' || repository !== null || words !== ''

/** What the platform is asked. */
export const filterOf = ({ show, repository, words }: AskedChecks) => ({ show, ...(repository && { repositoryId: repository }), ...(words && { q: words }) })
