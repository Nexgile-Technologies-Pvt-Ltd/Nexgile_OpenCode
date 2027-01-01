/** What the page Security shows stands in its address, so that a link shows the same to somebody else: what is searched, and the finding that is open. */
import { CODE_FINDING_SEVERITIES, CODE_FINDING_SOURCE_KINDS, CODE_FINDING_STATES, CODE_QUALITY_AREAS, PACKAGE_ANSWER_LIMITS, type CodeFindingSeverity, type CodeFindingSourceKind, type CodeFindingState, type CodeQualityArea } from '@nexgile/platform-client'

export const GROUPS_BY = ['repository', 'alike'] as const
export type GroupsBy = (typeof GROUPS_BY)[number]
const WHO = ['me', 'nobody'] as const
const SHOWN_STATES = [...CODE_FINDING_STATES, 'all'] as const

export interface Asked {
  query: string
  /** Null: the open ones. */
  state: CodeFindingState | 'all' | null
  severity: CodeFindingSeverity | null
  area: string | null
  repository: string | null
  /** What is alike: the key of a group. */
  group: string | null
  source: CodeFindingSourceKind | null
  who: (typeof WHO)[number] | null
  by: GroupsBy | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isId = (word: string | null | undefined): word is string => typeof word === 'string' && UUID.test(word)

const oneOf = <T extends string>(words: readonly T[], word: string | null): T | null => words.find((one) => one === word) ?? null
const text = (word: string | null, max: number): string | null => (word && word.trim() !== '' ? word.slice(0, max) : null)

/** What nobody could have chosen is left out, as if it did not stand there. */
export function askedOf(search: string): Asked {
  const params = new URLSearchParams(search)
  const [area, repository] = [params.get('area'), params.get('repository')]
  return {
    query: text(params.get('query'), 200) ?? '', state: oneOf(SHOWN_STATES, params.get('state')), severity: oneOf(CODE_FINDING_SEVERITIES, params.get('severity')),
    area: area !== null && /^[a-z][a-z0-9_]{0,39}$/.test(area) ? area : null, repository: isId(repository) ? repository.toLowerCase() : null,
    group: text(params.get('group'), 400), source: oneOf(CODE_FINDING_SOURCE_KINDS, params.get('source')), who: oneOf(WHO, params.get('who')), by: oneOf(GROUPS_BY, params.get('by')),
  }
}

export const NOTHING_ASKED: Asked = askedOf('')

/** The address of the list, or of one finding beside it. */
export function securityPath(orgSlug: string, asked: Partial<Asked> = {}, findingId: string | null = null): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(asked)) if (value) params.set(key, value)
  const search = params.size > 0 ? `?${params}` : ''
  return `/o/${encodeURIComponent(orgSlug)}/agents/security${findingId ? `/${findingId}` : ''}${search}`
}

/** The page of the scanners stands behind the same address: it can be no finding, whose number is a UUID. */
export const SCANNERS = 'scanners'
export const scannersPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/agents/security/${SCANNERS}`

/** "Are we affected?" (SCN-4): the packages of all repositories. What was asked stands in the address, so that a link shows the same answer. */
export const PACKAGES = 'packages'
export const packagesPath = (orgSlug: string, question = ''): string => `/o/${encodeURIComponent(orgSlug)}/agents/security/${PACKAGES}${question ? `?${new URLSearchParams({ q: question })}` : ''}`
export const questionOf = (search: string): string => (new URLSearchParams(search).get('q') ?? '').trim().slice(0, PACKAGE_ANSWER_LIMITS.questionChars)

/** Slow places, unused code, missing tests and barriers have a view of their own (SCN-5); null: what is about security. */
export const viewOf = ({ area }: Pick<Asked, 'area'>): CodeQualityArea | null => oneOf(CODE_QUALITY_AREAS, area)
/** Another view begins with all that is open there; the repository stays. */
export const otherView = ({ repository }: Asked, area: CodeQualityArea | null): Asked => ({ ...NOTHING_ASKED, repository, area })

/** Whether the list shows less than all open ones of its view, apart from how it is grouped. */
export const isFiltered = ({ by: _, area, ...asked }: Asked): boolean => (area !== null && viewOf({ area }) === null) || Object.values(asked).some(Boolean)

/** What the platform is asked. */
export function filterOf({ query, state, severity, area, repository, group, source, who }: Asked) {
  return {
    ...(query.trim() && { query: query.trim() }), ...(state && { state }), ...(severity && { severity }), ...(area && { area }), ...(repository && { repositoryId: repository }), ...(group && { group }), ...(source && { source }),
    ...(who && { assignee: who }),
  }
}
