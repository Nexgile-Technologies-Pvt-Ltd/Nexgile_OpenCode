/** CTL-5: the words of the two rules, and of why somebody may not read a repository, as whoever runs the organisation reads them. */
import type { RepositoriesBy, RepositoryInTheWay, RepositoryRightsProblem } from '@nexgile/platform-client'
import { shortName } from '../../shell/display'

export const RULES: Readonly<Record<RepositoriesBy, { name: string; hint: string }>> = {
  list: { name: 'web.settings.git.rights.list', hint: 'web.settings.git.rights.listHint' },
  person: { name: 'web.settings.git.rights.person', hint: 'web.settings.git.rights.personHint' },
}

export const THEIR_REASONS: Readonly<Record<RepositoryRightsProblem, string>> = {
  no_access: 'web.settings.git.rights.reason.noAccess',
  not_linked: 'web.settings.git.rights.reason.notLinked',
  ended: 'web.settings.git.rights.reason.ended',
  sso: 'web.settings.git.rights.reason.sso',
  no_sign_in: 'web.settings.git.rights.reason.noSignIn',
  away: 'web.settings.git.rights.reason.away',
}

/** The repositories in the way, by name as far as the reader may know it. */
export const namesOf = (repositories: readonly RepositoryInTheWay[], unnamed: string): string[] => repositories.map(one => (one.fullName === null ? unnamed : shortName(one.fullName, 120)))

/** The whole new list for `workspaces.access.allow`: what was allowed stays. */
export const alsoAllowed = (allowed: readonly RepositoryInTheWay[], inTheWay: readonly RepositoryInTheWay[]): string[] => [...new Set([...allowed, ...inTheWay].map(one => one.id))]
