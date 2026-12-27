/**
 * The client's copy of the matrix (`ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts, used by the web
 * app to hide what a role cannot use) must be the server's POLICY. Change both in one commit.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_ROLES, PERSONAL_SPACE_BLOCKED_ACTIONS, personalSpaceAllows, ROLE_ACTIONS, roleAllows as clientRoleAllows } from '@nexgile/platform-client'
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

describe('PERSONAL_SPACE_BLOCKED_ACTIONS (ADR 0014)', () => {
  test('every name is an action of the server, each once, sorted', () => {
    const known = new Set<string>(ACTIONS)
    for (const a of PERSONAL_SPACE_BLOCKED_ACTIONS) expect([a, known.has(a)]).toEqual([a, true])
    expect([...PERSONAL_SPACE_BLOCKED_ACTIONS]).toEqual([...new Set(PERSONAL_SPACE_BLOCKED_ACTIONS)].sort())
  })

  test('what needs a second person, hands the space over or ends it by itself is blocked; the rest is not', () => {
    expect([...PERSONAL_SPACE_BLOCKED_ACTIONS]).toEqual(['directory.sync', 'guest.manage', 'member.invite', 'member.remove', 'member.role.update', 'org.delete', 'org.sso.manage', 'org.transfer', 'studio.release.approve'])
    for (const action of ACTIONS) expect([action, personalSpaceAllows(action)]).toEqual([action, !PERSONAL_SPACE_BLOCKED_ACTIONS.includes(action)])
    // A deleted account's space is restored with it, and its one member stays (the last-owner rule, not this list)
    for (const allowed of ['org.read', 'org.update', 'org.restore', 'member.list', 'member.leave', 'workspace.create', 'billing.manage', 'secret.org.manage']) expect([allowed, personalSpaceAllows(allowed)]).toEqual([allowed, true])
  })
})
