/**
 * What a token opens in Studio, and what it never does (OPN-1, docs/agents/studio-for-programs.md): the words of the page for each of the three
 * rights and for each thing that only people do, and the rights that the person has chosen, which stand in the address: they have to outlive the
 * sign-in that the platform may ask for before it makes a token.
 */
import { API_TOKEN_SCOPES, STUDIO_SCOPES, type ApiTokenScopeInfo, type MemberStanding, type StudioPeopleOnly, type StudioScope } from '@nexgile/platform-client'
import { scopeAllowed } from '../../account/tokens/token-form'

export const RIGHTS: readonly (ApiTokenScopeInfo & { scope: StudioScope })[] = STUDIO_SCOPES.map((scope) => ({ ...API_TOKEN_SCOPES.find((info) => info.scope === scope)!, scope }))

export const OPENS: Readonly<Record<StudioScope, string>> = {
  'studio:read': 'studio.programs.opens.read',
  'studio:write': 'studio.programs.opens.write',
  'studio:release': 'studio.programs.opens.release',
}

/** In the order of the page: what a build server asks for most comes first. */
export const PEOPLE_ONLY = Object.entries({
  approve_release: 'studio.programs.people.approveRelease',
  approve_rule: 'studio.programs.people.approveRule',
  signing_key: 'studio.programs.people.signingKey',
  members: 'studio.programs.people.members',
  unlock: 'studio.programs.people.unlock',
  marks: 'studio.programs.people.marks',
  store: 'studio.programs.people.store',
  skills: 'studio.programs.people.skills',
  runtimes: 'studio.programs.people.runtimes',
  git: 'studio.programs.people.git',
  assistant: 'studio.programs.people.assistant',
  settings: 'studio.programs.people.settings',
  company_map: 'studio.programs.people.companyMap',
} satisfies Record<StudioPeopleOnly, string>) as [StudioPeopleOnly, string][]

/** What an organisation without the company map is told: nothing of it (#2424). */
export const peopleOnly = (isMapOn: boolean) => PEOPLE_ONLY.filter(([why]) => isMapOn || why !== 'company_map')

/** Chosen at first. To ask for a release is chosen by whoever wants it. */
const AT_FIRST: readonly StudioScope[] = ['studio:read', 'studio:write']
const nameOf = (scope: StudioScope): string => scope.slice('studio:'.length)

/** The rights that are chosen, as far as the role allows them: a token would not have the others. */
export function chosenRights(search: string, who: MemberStanding): StudioScope[] {
  const named = new URLSearchParams(search).get('rights')?.split(',')
  return RIGHTS.filter((right) => scopeAllowed(right, who) && (named ? named.includes(nameOf(right.scope)) : AT_FIRST.includes(right.scope))).map(({ scope }) => scope)
}

/** The value of `?rights=`. */
export const rightsInAddress = (rights: readonly StudioScope[]): string => STUDIO_SCOPES.filter((scope) => rights.includes(scope)).map(nameOf).join(',')
