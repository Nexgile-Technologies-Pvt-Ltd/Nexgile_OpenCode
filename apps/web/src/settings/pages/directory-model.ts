/** The rules of the card "People from your directory" on the single sign-on page (docs/cloud/directory.md), apart from React. */
import type { DIRECTORY_LISTS, DirectorySettings } from '@nexgile/platform-client'

export type DirectoryList = (typeof DIRECTORY_LISTS)[number]
type DirectoryState = keyof DirectorySettings['people']

/** Whoever has access, whoever gets it, and the two ways of not having it. */
const SENT: readonly DirectoryState[] = ['member', 'waiting', 'off', 'removed']

/** The tabs with how many people each has; whom the directory does not know only when there is somebody. */
export const directoryTabs = ({ people, unknownMembers }: Pick<DirectorySettings, 'people' | 'unknownMembers'>): Array<{ list: DirectoryList; count: number }> => [
  ...SENT.map(list => ({ list, count: people[list] })),
  ...(unknownMembers > 0 ? [{ list: 'unknown' as const, count: unknownMembers }] : []),
]

export const DIRECTORY_LIST_KEYS: Readonly<Record<DirectoryList, string>> = {
  member: 'web.sso.directory.state.member',
  waiting: 'web.sso.directory.state.waiting',
  off: 'web.sso.directory.state.off',
  removed: 'web.sso.directory.state.removed',
  unknown: 'web.sso.directory.state.unknown',
}
/** What it means, in a sentence above the people. */
export const DIRECTORY_LIST_HINTS: Readonly<Record<DirectoryList, string>> = {
  member: 'web.sso.directory.stateHint.member',
  waiting: 'web.sso.directory.stateHint.waiting',
  off: 'web.sso.directory.stateHint.off',
  removed: 'web.sso.directory.stateHint.removed',
  unknown: 'web.sso.directory.stateHint.unknown',
}

/**
 * `none`: nothing is connected; `cut`: the directory sent people or groups, and has no token that works any more, so nobody who leaves
 * loses access; `quiet`: it has a token and has not called yet; `calls`: it called.
 */
export type DirectoryConnection = { is: 'none' | 'cut' | 'quiet' } | { is: 'calls'; last: string }

export function directoryConnection({ tokens, people, groups }: Pick<DirectorySettings, 'tokens' | 'people' | 'groups'>): DirectoryConnection {
  const last = tokens.map(token => token.lastUsedAt ?? '').sort().at(-1) ?? ''
  if (!tokens.some(token => token.state === 'active')) return { is: tokens.length + sentPeople(people) + groups.total > 0 ? 'cut' : 'none' }
  return last === '' ? { is: 'quiet' } : { is: 'calls', last }
}

export const sentPeople = (people: DirectorySettings['people']): number => SENT.reduce((sum, state) => sum + people[state], 0)

/** The tab that opens first: the first that has somebody. */
export const firstTab = (people: DirectorySettings['people']): DirectoryList => SENT.find(state => people[state] > 0) ?? 'member'

/** The groups of the directory that give no role yet, for "Roles from groups". */
export const groupsWithoutRole = (settings: DirectorySettings | null): string[] => settings?.groups.items.filter(group => group.role === null).map(group => group.name) ?? []
