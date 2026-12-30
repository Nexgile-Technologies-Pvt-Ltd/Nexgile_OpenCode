/** What the form that makes a repository says (BLD-8), without React. */
import type { TFunction } from 'i18next'
import { STUDIO_GIT_LIMITS, STUDIO_GIT_NOT_MADE, studioRepositoryNameProblem, type StudioGitNotMade, type StudioGitOwner, type StudioGitRight } from '@nexgile/platform-client'
import { detailString, reasonOf } from '../../shell/errors'
import { slugFromName } from '../../shell/slug'
import { connectProblem, type Words } from '../git/model'
import type { StudioProblem } from '../studio-errors'

/** What the right is called over there: somebody has to find it. */
export const RIGHTS: Readonly<Record<StudioGitRight, string>> = {
  github_repository_creation: 'studio.repository.right.github', gitlab_api: 'studio.repository.right.gitlab', azure_create_repository: 'studio.repository.right.azure',
  bitbucket_repository_admin: 'studio.repository.right.bitbucketCloud', bitbucket_project_admin: 'studio.repository.right.bitbucketServer',
}

const NOT_MADE: Readonly<Record<StudioGitNotMade, string>> = {
  no_right: 'studio.repository.not.right', personal_account: 'studio.repository.not.person', one_repository: 'studio.repository.not.oneRepository', behind_relay: 'studio.repository.not.relay',
  suspended: 'studio.repository.not.suspended', credential_invalid: 'studio.repository.not.token', place_decides: 'studio.repository.not.placeDecides', not_allowed: 'studio.repository.not.allowed',
  owner_unknown: 'studio.repository.not.owner', name_taken: 'studio.repository.not.name', refused: 'studio.repository.not.refused',
}
/** Those that somebody repairs in the Git settings. */
export const IN_SETTINGS: ReadonlySet<StudioGitNotMade> = new Set(['one_repository', 'credential_invalid', 'owner_unknown'])

const isNotMade = (reason: string | undefined): reason is StudioGitNotMade => (STUDIO_GIT_NOT_MADE as readonly (string | undefined)[]).includes(reason)

/** Why there is none at this place, as far as it is known, or as the host said. */
export const notMade = (t: TFunction, why: StudioGitNotMade, { owner, right }: Pick<StudioGitOwner, 'owner' | 'right'>, name = ''): Words => ({ key: NOT_MADE[why], values: { owner, name, right: t(RIGHTS[right]) } })

export interface MakeProblem extends StudioProblem {
  /** What the host said, in its own words. */
  said?: string
  why?: StudioGitNotMade
}

/** What a refused repository says. */
export function makeProblem(t: TFunction, error: unknown, place: Pick<StudioGitOwner, 'owner' | 'right'>, name: string): MakeProblem {
  const reason = reasonOf(error)
  const said = detailString(error, 'said')
  if (isNotMade(reason)) return { ...notMade(t, reason, place, name), why: reason, ...(said && { said }) }
  if (reason === 'git_host_unavailable') return { key: 'studio.repository.not.away' }
  if (reason === 'already_connected') return { key: 'studio.repository.not.connected', values: { repository: detailString(error, 'repository') ?? '' } }
  return connectProblem(error)
}

const NAME_PROBLEMS = { empty: 'studio.repository.name.empty', too_long: 'studio.repository.name.tooLong', form: 'studio.repository.name.form' } as const

export function repositoryNameFault(typed: string): Words | null {
  const problem = studioRepositoryNameProblem(typed.trim())
  return problem === null ? null : { key: NAME_PROBLEMS[problem], values: { max: STUDIO_GIT_LIMITS.repository } }
}

/** `refund-a-customer`: what the field begins with. Empty for a title without Latin letters. */
export function repositoryFor(title: string): string {
  const name = slugFromName(title)
  return studioRepositoryNameProblem(name) === null ? name : ''
}

/** Two connections can have an owner of the same name: at two hosts, or with two tokens. */
export function ownerName(place: StudioGitOwner, all: readonly StudioGitOwner[]): string {
  const { owner, host } = place
  return new Set(all.map((one) => one.host)).size > 1 ? `${owner} (${host})` : owner
}

/** The first one that can make one, or the first one at all, which says why it cannot. */
export const firstOwner = (owners: readonly StudioGitOwner[]): StudioGitOwner | null => owners.find(({ problem }) => problem === null) ?? owners[0] ?? null

export const keyOf = ({ connectionId, owner }: Pick<StudioGitOwner, 'connectionId' | 'owner'>): string => `${connectionId} ${owner}`
