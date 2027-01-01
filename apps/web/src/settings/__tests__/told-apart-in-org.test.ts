/** Two members of one name on the pages of an organisation (#2215): whose workspace, whose token, whose shared preview. */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { createWebPlatformClient } from '../../shell/platform'
import { fakeFetch, IDS } from '../../shell/__tests__/fake-fetch'
import { namesToTellApart, withNamesApart } from '../../specs/use-told-apart'
import { readNamesApart } from '../told-apart-in-org'

setupI18n()

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const member = (n: number, displayName: string | null, role: string, day: string, email: string | null = null) => ({ userId: id(n), displayName, email, role, joinedAt: `2026-${day}T10:00:00.000Z` })
const askedFor = ({ path }: { path: string }): string | null => new URL(path, 'http://x').searchParams.get('q')
const workspace = (name: string, n: number, displayName: string | null) => ({ id: name, name, owner: { userId: id(n), displayName } })

describe('two members of one name', () => {
  const pages = [
    { items: [member(1, 'Anna Berg', 'admin', '03-03', 'anna@acme.test'), member(2, 'Bo', 'viewer', '03-04')], nextCursor: 'next' },
    { items: [member(3, 'Anna Berg', 'viewer', '11-09', 'a.berg@acme.test'), member(4, null, 'viewer', '11-10')], nextCursor: null },
  ]

  test('are told apart by role and day, wherever they stand in an answer, and everybody else keeps their name', async () => {
    const { fetch, requests } = fakeFetch((_request, index) => ({ status: 200, body: pages[index] }))
    const apart = await readNamesApart(IDS.acme, ['anna berg'], createWebPlatformClient({ onUnauthorized: () => {}, fetch }))
    expect(requests.map(askedFor)).toEqual(['anna berg', 'anna berg'])
    expect([...apart.keys()]).toEqual([id(1), id(3)])
    const shown = withNamesApart([workspace('shop', 1, 'Anna Berg'), workspace('till', 3, 'Anna Berg'), workspace('Anna Berg', 2, 'Bo'), workspace('none', 4, null)], apart)
    expect(shown.map(({ owner }) => owner.displayName)).toEqual([expect.stringMatching(/^Anna Berg \(Admin, since .*Mar.*\)$/), expect.stringMatching(/^Anna Berg \(Viewer, since .*Nov.*\)$/), 'Bo', null])
    // the address is for Owners and Admins alone, so no name holds it; and what is no name of a person stays
    expect(JSON.stringify(shown)).not.toContain('@')
    expect(shown.map(({ name }) => name)).toEqual(['shop', 'till', 'Anna Berg', 'none'])
    // whoever asks for more money is called by `id` and `name`, and the group that it is about may be called like a person
    const asks = withNamesApart([{ id: id(9), user: { id: id(3), name: 'Anna Berg' }, group: { id: id(8), name: 'Anna Berg' }, answeredBy: { id: id(2), name: 'Bo' } }], apart)
    expect(asks).toEqual([{ id: id(9), user: { id: id(3), name: expect.stringMatching(/^Anna Berg \(Viewer, since .*Nov.*\)$/) }, group: { id: id(8), name: 'Anna Berg' }, answeredBy: { id: id(2), name: 'Bo' } }])
  })

  test('are asked for by name, and where a page names many, all members are read once', async () => {
    const asked = async (names: string[]) => {
      const { fetch, requests } = fakeFetch(() => ({ status: 200, body: { items: [], nextCursor: null } }))
      await readNamesApart(IDS.acme, names, createWebPlatformClient({ onUnauthorized: () => {}, fetch }))
      return requests.map(askedFor)
    }
    expect(await asked(['anna berg', 'bo'])).toEqual(['anna berg', 'bo'])
    expect(await asked(Array.from({ length: 9 }, (_, i) => `person ${i}`))).toEqual([null])
  })

  test('are the only reason to read members, unless somebody decides about one person', () => {
    expect(namesToTellApart([workspace('shop', 1, 'Anna Berg'), workspace('till', 1, 'Anna Berg'), workspace('desk', 2, 'Bo')], false)).toEqual([])
    expect(namesToTellApart([workspace('shop', 1, 'Anna Berg'), workspace('till', 3, 'anna  berg'), workspace('desk', 2, 'Bo')], false)).toEqual(['anna berg'])
    expect(namesToTellApart([{ id: id(9), user: { id: id(1), name: 'Cleo' }, answeredBy: null }, { id: id(8), user: { id: id(2), name: 'Bo' }, answeredBy: { id: id(1), name: 'Cleo' } }], true)).toEqual(['bo', 'cleo'])
    expect(namesToTellApart(null, true)).toEqual([])
  })
})
