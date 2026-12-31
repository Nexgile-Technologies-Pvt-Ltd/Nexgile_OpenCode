/** The addresses of the pull requests in Cowork: the list with what is searched in it, one pull request, and lines of it behind `#`. */
import { PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS, PULL_REQUEST_SORTS, PULL_REQUEST_VIEWS, type PullRequestEntry, type PullRequestPlace, type PullRequestSort, type PullRequestView } from '@nexgile/platform-client'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const NUMBER = /^[1-9]\d{0,9}$/
const MOST = 2_147_483_647

export interface Asked {
  view: PullRequestView
  repository: string | null
  query: string
  checks: PullRequestEntry['checks'] | null
  review: PullRequestEntry['review'] | null
  sort: PullRequestSort
}

const oneOf = <T extends string>(words: readonly T[], word: string | null): T | null => words.find((one) => one === word) ?? null

/** What nobody could have chosen is left out, as if it did not stand there. */
export function askedOf(search: string): Asked {
  const params = new URLSearchParams(search)
  const repository = params.get('repository')
  return {
    view: oneOf(PULL_REQUEST_VIEWS, params.get('view')) ?? 'open', repository: repository !== null && UUID.test(repository) ? repository.toLowerCase() : null, query: (params.get('query') ?? '').slice(0, 200).trim(),
    checks: oneOf(PULL_REQUEST_CHECKS, params.get('checks')), review: oneOf(PULL_REQUEST_REVIEWS, params.get('review')), sort: oneOf(PULL_REQUEST_SORTS, params.get('sort')) ?? 'changed',
  }
}
export const NOTHING_ASKED: Asked = askedOf('')

/** Whether the list shows fewer than the view has. */
export const isNarrowed = ({ repository, query, checks, review }: Asked): boolean => repository !== null || query !== '' || checks !== null || review !== null

export function listPath(orgSlug: string, asked: Partial<Asked> = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(asked)) if (value && value !== NOTHING_ASKED[key as keyof Asked]) params.set(key, value)
  return `/o/${encodeURIComponent(orgSlug)}/agents/pull-requests${params.size > 0 ? `?${params}` : ''}`
}

/** The page that looks for the pull request with this address at a Git host, and opens it. */
export const findPath = (orgSlug: string, url: string): string => `/o/${encodeURIComponent(orgSlug)}/agents/pull-requests?${new URLSearchParams({ at: url })}`
export const soughtOf = (search: string): string | null => new URLSearchParams(search).get('at')?.trim().slice(0, 2_048) || null
/** Whether the words of a search are the address of something. */
export const isAddress = (words: string): boolean => /^https?:\/\/\S{4,}$/i.test(words.trim())

/** Lines of a changed file; `lines` null: the file. */
export interface Spot {
  path: string
  lines: Pick<PullRequestPlace, 'side' | 'from' | 'to'> | null
}

export const pullRequestPath = (orgSlug: string, repositoryId: string, number: number, spot: Spot | null = null): string =>
  `/o/${encodeURIComponent(orgSlug)}/agents/pull-requests/${encodeURIComponent(repositoryId)}/${number}${spot ? hashOf(spot) : ''}`

export const hashOf = ({ path, lines }: Spot): string => `#${encodeURIComponent(path)}${lines ? `:${lines.side === 'old' ? 'old' : ''}${lines.from}${lines.to > lines.from ? `-${lines.to}` : ''}` : ''}`

/** What stands behind `#`; null: nothing that names a file. */
export function spotOf(hash: string): Spot | null {
  const [, name = '', side, from, to] = /^#([^:]+)(?::(old)?(\d{1,9})(?:-(\d{1,9}))?)?$/.exec(hash) ?? []
  if (name === '') return null
  let path = name
  try {
    path = decodeURIComponent(name)
  } catch {
    // it is taken as it stands
  }
  const first = Number(from ?? 0)
  return { path, lines: first > 0 ? { side: side ? 'old' : 'new', from: first, to: Math.max(first, Number(to ?? first)) } : null }
}

/** What stands behind `/agents/pull-requests/`. `isWrong`: it can be no pull request. */
export function placeOf(rest: string): { at: { repositoryId: string; number: number } | null; isWrong: boolean } {
  const [id = '', number = '', ...more] = rest.replace(/\/+$/, '').split('/')
  if (id === '') return { at: null, isWrong: false }
  if (!UUID.test(id) || !NUMBER.test(number) || Number(number) > MOST || more.length > 0) return { at: null, isWrong: true }
  return { at: { repositoryId: id.toLowerCase(), number: Number(number) }, isWrong: false }
}
