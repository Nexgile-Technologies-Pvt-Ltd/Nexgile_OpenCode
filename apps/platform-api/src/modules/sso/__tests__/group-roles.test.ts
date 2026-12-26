/**
 * #1147: which groups an identity provider sent (group-roles.ts) and which role they give. How a sign-in changes the membership is tested
 * against PostgreSQL in test/sso-oidc.integration.ts and test/sso-saml.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { groupsOf, roleOfGroups } from '../group-roles.ts'

describe('groupsOf', () => {
  test('the claim groups, or the one the map names: a list, or one name; each once, and nothing that is no name', () => {
    expect(groupsOf({ groups: ['a', 'b', 'a'] }, {})).toEqual(['a', 'b'])
    expect(groupsOf({ groups: 'only one' }, {})).toEqual(['only one'])
    expect(groupsOf({ groups: ['a'], teams: ['b'] }, { groups: 'teams' })).toEqual(['b'])
    expect(groupsOf({ groups: ['', 3, null, { id: 'x' }, 'x'.repeat(257), 'بناء ☎'] }, {})).toEqual(['بناء ☎'])
  })

  test('no claim, null or an empty list: in no group', () => {
    for (const claims of [{}, { groups: null }, { groups: [] }, { groups: { a: 1 } }]) expect(groupsOf(claims, {})).toEqual([])
  })

  test('left out because they are too many (Entra ID, in a token and in an assertion): nothing is known', () => {
    expect(groupsOf({ _claim_names: { groups: 'src1' } }, {})).toBeNull()
    expect(groupsOf({ hasgroups: true }, {})).toBeNull()
    expect(groupsOf({ 'http://schemas.microsoft.com/claims/groups.link': 'https://graph.example.test' }, { groups: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups' })).toBeNull()
    // another claim that is elsewhere says nothing about the groups
    expect(groupsOf({ _claim_names: { roles: 'src1' } }, {})).toEqual([])
    expect(groupsOf({ hasgroups: true, groups: ['a'] }, {})).toEqual(['a'])
  })
})

describe('roleOfGroups', () => {
  const table = [
    { group: 'v', role: 'viewer' as const },
    { group: 'e1', role: 'editor' as const },
    { group: 'e2', role: 'editor' as const },
    { group: 'a', role: 'admin' as const },
  ]
  test('the highest role wins, and of two groups with it the first of the table', () => {
    expect(roleOfGroups(table, ['e2', 'v', 'e1'])).toEqual({ group: 'e1', role: 'editor' })
    expect(roleOfGroups(table, ['v', 'a', 'e1'])).toEqual({ group: 'a', role: 'admin' })
    expect(roleOfGroups(table, ['v'])).toEqual({ group: 'v', role: 'viewer' })
  })
  test('a name counts exactly as it is; no group of the table: no role', () => {
    expect(roleOfGroups(table, ['A', 'a ', 'other'])).toBeNull()
    expect(roleOfGroups([], ['a'])).toBeNull()
    expect(roleOfGroups(table, [])).toBeNull()
  })
})
