/**
 * The client's copy of the matrix (`ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts, used by the web
 * app to hide what a role cannot use) must be the server's POLICY. Change both in one commit.
 */
import { describe, expect, test } from 'bun:test'
import {
  AUDITOR_ACTIONS, memberAllows as clientMemberAllows, ORG_ROLES, PERSONAL_SPACE_BLOCKED_ACTIONS, personalSpaceAllows, ROLE_ACTIONS, roleAllows as clientRoleAllows, STUDIO_APPROVER_ACTIONS,
} from '@nexgile/platform-client'
import { ACTIONS, type Action } from '../actions.ts'
import { actionsOfRole, memberAllows, roleAllows } from '../policy.ts'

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

const EXTRA_RIGHTS: { right: 'studioApprover' | 'auditor'; actions: readonly string[]; are: Action[] }[] = [
  { right: 'studioApprover', actions: STUDIO_APPROVER_ACTIONS, are: ['studio.entry.approve', 'studio.project.lock', 'studio.release.approve', 'studio.skill.approve', 'studio.store.approve'] },
  { right: 'auditor', actions: AUDITOR_ACTIONS, are: ['audit.read'] },
]

describe.each(EXTRA_RIGHTS)('the extra right $right', ({ right, actions, are }) => {
  test('a member to whom an administrator gives it has these actions on top of the role, and nothing else', () => {
    expect([...actions]).toEqual([...are])
    for (const role of ORG_ROLES) {
      for (const action of ACTIONS) {
        const expected = roleAllows(role, action) || actions.includes(action)
        expect([role, action, memberAllows({ role, [right]: true }, action)]).toEqual([role, action, expected])
        expect([role, action, clientMemberAllows({ role, [right]: true }, action)]).toEqual([role, action, expected])
        for (const member of [{ role }, { role, [right]: false }]) {
          expect(memberAllows(member, action)).toBe(roleAllows(role, action))
          expect(clientMemberAllows(member, action)).toBe(roleAllows(role, action))
        }
      }
    }
  })

  test('Owners and Admins have them by their role; Editors and Viewers do not, but Editors lock what they manage (ORG-4)', () => {
    for (const action of ACTIONS.filter(a => actions.includes(a))) expect([action, ORG_ROLES.filter(role => roleAllows(role, action))]).toEqual([action, ORG_ROLES.filter(role => role === 'owner' || role === 'admin' || (role === 'editor' && action === 'studio.project.lock'))])
  })
})

describe('PERSONAL_SPACE_BLOCKED_ACTIONS (ADR 0014)', () => {
  test('every name is an action of the server, each once, sorted', () => {
    const known = new Set<string>(ACTIONS)
    for (const a of PERSONAL_SPACE_BLOCKED_ACTIONS) expect([a, known.has(a)]).toEqual([a, true])
    expect([...PERSONAL_SPACE_BLOCKED_ACTIONS]).toEqual([...new Set(PERSONAL_SPACE_BLOCKED_ACTIONS)].sort())
  })

  test('what needs a second person, hands the space over or ends it by itself is blocked; the rest is not', () => {
    expect([...PERSONAL_SPACE_BLOCKED_ACTIONS]).toEqual(['directory.sync', 'guest.manage', 'member.invite', 'member.remove', 'member.role.update', 'org.delete', 'org.sso.manage', 'org.transfer', 'role.manage', 'studio.people.manage', 'studio.project.lock', 'studio.project.share', 'studio.release.approve', 'studio.unit.manage'])
    for (const action of ACTIONS) expect([action, personalSpaceAllows(action)]).toEqual([action, !PERSONAL_SPACE_BLOCKED_ACTIONS.includes(action)])
    // A deleted account's space is restored with it, and its one member stays (the last-owner rule, not this list)
    for (const allowed of ['org.read', 'org.update', 'org.restore', 'member.list', 'member.leave', 'workspace.create', 'billing.manage', 'secret.org.manage']) expect([allowed, personalSpaceAllows(allowed)]).toEqual([allowed, true])
  })
})
