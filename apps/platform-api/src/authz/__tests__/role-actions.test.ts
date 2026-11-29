/**
 * The client's copy of the matrix (`ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts, used by the web
 * app to hide what a role cannot use) must be the server's POLICY. Change both in one commit.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_ROLES, ROLE_ACTIONS, roleAllows as clientRoleAllows } from '@nexgile/platform-client'
import { ACTIONS } from '../actions.ts'
import { actionsOfRole, roleAllows } from '../policy.ts'

describe('ROLE_ACTIONS (client) and POLICY (server)', () => {
  for (const role of ORG_ROLES) {
    test(`${role}: the same actions`, () => {
      expect([...ROLE_ACTIONS[role]].sort()).toEqual(actionsOfRole(role))
      expect([...ROLE_ACTIONS[role]]).toEqual([...ROLE_ACTIONS[role]].sort())
    })
  }

  test('roleAllows agrees for every action and role', () => {
    for (const role of ORG_ROLES) for (const action of ACTIONS) expect(clientRoleAllows(role, action)).toBe(roleAllows(role, action))
  })

  test('the client names no action the server does not have', () => {
    const known = new Set<string>(ACTIONS)
    for (const role of ORG_ROLES) for (const a of ROLE_ACTIONS[role]) expect(known.has(a)).toBe(true)
  })
})
