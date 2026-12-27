/** The rules of the card "People from your directory" (docs/cloud/directory.md). The page with a server behind it is in apps/web/e2e/sso.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { DIRECTORY_LISTS, type ApiToken, type DirectorySettings } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { DIRECTORY_LIST_HINTS, DIRECTORY_LIST_KEYS, directoryConnection, directoryTabs, firstTab, groupsWithoutRole, sentPeople } from '../pages/directory-model'

const token = (over: Partial<ApiToken> = {}) => ({ state: 'active', lastUsedAt: null, ...over }) as ApiToken
const settings = (over: Partial<DirectorySettings> = {}): DirectorySettings => ({
  url: 'https://nexgile.test/scim',
  tokens: [],
  people: { member: 0, waiting: 0, off: 0, removed: 0 },
  unknownMembers: 0,
  groups: { total: 0, items: [] },
  signInOn: true,
  ...over,
})

describe('the connection', () => {
  test('nothing, a token that waits for its first call, and the last call of whichever token made it', () => {
    expect(directoryConnection(settings())).toEqual({ is: 'none' })
    expect(directoryConnection(settings({ tokens: [token()] }))).toEqual({ is: 'quiet' })
    const [older, newer] = ['2026-12-26T10:00:00.000Z', '2026-12-27T10:00:00.000Z']
    expect(directoryConnection(settings({ tokens: [token(), token({ lastUsedAt: older }), token({ lastUsedAt: newer, state: 'expired' })] }))).toEqual({ is: 'calls', last: newer })
  })

  test('without a token that works it is cut, not absent: whoever leaves keeps their access until somebody makes a new one', () => {
    expect(directoryConnection(settings({ tokens: [token({ state: 'expired' })] }))).toEqual({ is: 'cut' })
    expect(directoryConnection(settings({ people: { member: 1, waiting: 0, off: 0, removed: 0 } }))).toEqual({ is: 'cut' })
    expect(directoryConnection(settings({ groups: { total: 1, items: [] } }))).toEqual({ is: 'cut' })
  })
})

describe('the people and groups', () => {
  test('every list has a tab with its number, a name and a sentence; whom the directory does not know only when there is somebody', () => {
    const people = { member: 4, waiting: 3, off: 2, removed: 1 }
    expect(directoryTabs(settings({ people, unknownMembers: 5 }))).toEqual([
      { list: 'member', count: 4 }, { list: 'waiting', count: 3 }, { list: 'off', count: 2 }, { list: 'removed', count: 1 }, { list: 'unknown', count: 5 },
    ])
    expect(sentPeople(people)).toBe(10)
    expect(directoryTabs(settings({ people })).map(tab => tab.list)).toEqual(DIRECTORY_LISTS.filter(list => list !== 'unknown'))
    for (const key of [...Object.values(DIRECTORY_LIST_KEYS), ...Object.values(DIRECTORY_LIST_HINTS)]) expect([key, key in en]).toEqual([key, true])
  })

  test('the first tab with somebody opens', () => {
    expect(firstTab({ member: 0, waiting: 3, off: 1, removed: 0 })).toBe('waiting')
    expect(firstTab({ member: 0, waiting: 0, off: 0, removed: 0 })).toBe('member')
  })

  test('the groups that give a role already are not offered again, also when the table names them by their id', () => {
    const group = (name: string, role: DirectorySettings['groups']['items'][number]['role']) => ({ id: name, name, people: 1, role })
    expect(groupsWithoutRole(settings({ groups: { total: 2, items: [group('Admins', 'admin'), group('Staff', null)] } }))).toEqual(['Staff'])
    expect(groupsWithoutRole(null)).toEqual([])
  })
})
