/**
 * CTL-3: the list of rights (packages/platform-client/src/schemas/rights.ts) against the policy. A new action of `authorize()` has to stand in exactly one
 * right, or be one that every member has, or one that stays with the built-in roles: else no organisation could give it, and nobody would notice.
 */
import { describe, expect, test } from 'bun:test'
import {
  actionsOfRight, BUILT_IN_ONLY_ACTIONS, COWORK_RIGHTS, groupOf, isRight, mayChangeMember, mayGiveRole, memberAllows as clientMemberAllows, ORG_ROLES, RIGHT_GROUPS, RIGHT_IDS, RIGHTS, rightOf, rightsLackedBy,
  rightsOfMember, rightsOfRole, rightsOpen, ROLE_ACTIONS, takenBy, withoutRight, withTaken, type OrgRole, type RightId,
} from '@nexgile/platform-client'
import { ROLE_ACTION_NAMES, type Action } from '../actions.ts'
import { memberAllows, POLICY, roleAllows, rolesWith } from '../policy.ts'

const everyMember = (action: Action): boolean => ORG_ROLES.every((role) => roleAllows(role, action))

describe('the list of rights', () => {
  test('every action is in one right, or every member has it, or it stays with the built-in roles', () => {
    for (const action of ROLE_ACTION_NAMES) {
      const places = [...RIGHT_IDS.filter((id) => actionsOfRight(id).includes(action)), ...(BUILT_IN_ONLY_ACTIONS.includes(action) ? ['built-in only'] : []), ...(everyMember(action) ? ['every member'] : [])]
      expect([action, places.length, places]).toEqual([action, 1, places])
    }
    for (const id of RIGHT_IDS) for (const action of actionsOfRight(id)) expect([id, action, Object.hasOwn(POLICY, action)]).toEqual([id, action, true])
    expect([...BUILT_IN_ONLY_ACTIONS]).toEqual([...BUILT_IN_ONLY_ACTIONS].sort())
  })

  test('stands in the document with what it takes along', async () => {
    const page = await Bun.file(new URL('../../../../../docs/cloud/roles.md', import.meta.url)).text()
    const rows = page.split('\n').filter((line) => /^\| `[a-z_.]+` \|/.test(line)).map((line) => line.split('|').map((cell) => cell.trim().replaceAll('`', '')))
    expect(rows.map((cells) => cells[1])).toEqual(RIGHT_GROUPS.flatMap((group) => RIGHT_IDS.filter((id) => groupOf(id) === group)))
    for (const [, id, , , takes] of rows) expect([id, takes]).toEqual([id, takenBy(id as RightId).join(', ')])
  })

  test('what only an Owner can do is in no right: handing over, deleting and paying for the organisation, how people sign in', () => {
    const owners = ROLE_ACTION_NAMES.filter((action) => rolesWith(action).join() === 'owner')
    expect(owners).toEqual(expect.arrayContaining(['org.delete', 'org.restore', 'org.transfer', 'billing.manage', 'org.sso.manage']))
    for (const action of owners) expect([action, rightOf(action), BUILT_IN_ONLY_ACTIONS.includes(action)]).toEqual([action, null, true])
    // and what puts people into groups from outside, so that a token of the directory is never somebody's own role
    expect(rightOf('directory.sync')).toBeNull()
  })

  test('no built-in role has only a part of a right', () => {
    for (const role of ORG_ROLES) {
      for (const id of RIGHT_IDS) {
        const has = actionsOfRight(id).filter((action) => roleAllows(role, action as Action)).length
        expect([role, id, has === 0 || has === actionsOfRight(id).length]).toEqual([role, id, true])
      }
      // so the rights and what stays give exactly the actions of the role
      const back = new Set([...rightsOfRole(role).flatMap((id) => [...actionsOfRight(id)]), ...ROLE_ACTIONS[role].filter((action) => BUILT_IN_ONLY_ACTIONS.includes(action) || everyMember(action as Action))])
      expect([...back].sort()).toEqual([...ROLE_ACTIONS[role]])
    }
  })

  test('each right is in a group, names what it opens, and takes along only rights of the list, all the way', () => {
    for (const id of RIGHT_IDS) {
      expect(RIGHT_GROUPS).toContain(groupOf(id))
      expect(actionsOfRight(id).length).toBeGreaterThan(0)
      for (const other of takenBy(id)) {
        expect([id, other, isRight(other), other !== id]).toEqual([id, other, true, true])
        // whoever is given the one was given the other: a built-in role never has the one alone
        for (const role of ORG_ROLES) if (rightsOfRole(role).includes(id)) expect([role, id, rightsOfRole(role).includes(other)]).toEqual([role, id, true])
      }
      const all = withTaken([id])
      expect(withTaken(all)).toEqual(all)
      expect(all).toContain(id)
    }
    expect(withTaken(['cowork.merge'])).toEqual(['cowork.approve', 'cowork.merge'])
    expect(withTaken(['nothing.like.it', 'secrets.manage'])).toEqual(['secrets.names', 'secrets.manage'])
    expect(withoutRight(['cowork.approve', 'cowork.merge', 'cowork.comment'], 'cowork.approve')).toEqual(['cowork.comment'])
    expect(withoutRight(['cowork.approve', 'cowork.merge'], 'cowork.merge')).toEqual(['cowork.approve'])
    expect(COWORK_RIGHTS).toEqual(RIGHT_IDS.filter((id): id is (typeof COWORK_RIGHTS)[number] => id.startsWith('cowork.')))
  })

  test('the groups stand in their order, and the rights of a group beside each other', () => {
    const order = RIGHT_IDS.map((id) => RIGHT_GROUPS.indexOf(groupOf(id)))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(order).size).toBe(RIGHT_GROUPS.length)
    expect(Object.keys(RIGHTS)).toEqual([...RIGHT_IDS])
  })
})

describe('own rights of a member', () => {
  test('each right opens its actions for every role, on the server and in the web app, and nothing else', () => {
    for (const role of ORG_ROLES) {
      for (const id of RIGHT_IDS) {
        for (const action of ROLE_ACTION_NAMES) {
          const expected = roleAllows(role, action) || actionsOfRight(id).includes(action)
          expect([role, id, action, memberAllows({ role, rights: [id] }, action)]).toEqual([role, id, action, expected])
          expect([role, id, action, clientMemberAllows({ role, rights: [id] }, action)]).toEqual([role, id, action, expected])
        }
      }
    }
  })

  test('no right, however it is written, opens what stays with the built-in roles, and one that nobody knows opens nothing', () => {
    const everything = [...RIGHT_IDS, ...ROLE_ACTION_NAMES, 'owner', '*', '__proto__', 'toString']
    for (const action of BUILT_IN_ONLY_ACTIONS) {
      expect(rightsOpen(everything, action)).toBe(false)
      expect(memberAllows({ role: 'viewer', rights: everything }, action as Action)).toBe(false)
    }
    expect(isRight('toString')).toBe(false)
    // (some rights have the name of their one action: those count, by the list and not by the name)
    for (const action of ROLE_ACTION_NAMES) if (!isRight(action)) expect([action, memberAllows({ role: 'viewer', rights: ['later.right', action] }, action)]).toEqual([action, roleAllows('viewer', action)])
  })
})

describe('who may give what', () => {
  test('nobody gives a right that they do not have', () => {
    expect(rightsLackedBy({ role: 'owner' }, RIGHT_IDS)).toEqual([])
    expect(rightsLackedBy({ role: 'admin' }, RIGHT_IDS)).toEqual([])
    expect(rightsLackedBy({ role: 'viewer', rights: ['roles.manage', 'cowork.approve'] }, ['cowork.approve', 'cowork.merge', 'usage.read', 'later.right'])).toEqual(['cowork.merge', 'usage.read', 'later.right'])
    // the extra right that an administrator gave counts as theirs
    expect(rightsLackedBy({ role: 'viewer', auditor: true }, ['audit.read'])).toEqual([])
    expect(rightsOfMember({ role: 'viewer', auditor: true, rights: ['usage.read'] })).toEqual(['audit.read', 'usage.read'])
  })

  test('a built-in role is given by whoever can do everything it opens: as before for the four, and never by an own role that knows less', () => {
    const may = (giver: OrgRole, role: OrgRole, before: OrgRole | null = null) => mayGiveRole(giver, role, before)
    for (const role of ORG_ROLES) expect([role, may('owner', role), may('admin', role)]).toEqual([role, true, role !== 'owner'])
    // changing somebody from one role to another gives only what is new
    expect(may('viewer', 'viewer')).toBe(true)
    expect(may('admin', 'owner', 'owner')).toBe(true)
    const looksAfterPeople = { role: 'viewer' as const, rights: ['people.manage', 'people.invite'] satisfies RightId[] }
    expect(ORG_ROLES.filter((role) => mayGiveRole(looksAfterPeople, role))).toEqual(['viewer'])
    expect(ORG_ROLES.filter((role) => mayGiveRole({ role: 'viewer', rights: [...RIGHT_IDS] }, role))).toEqual(['editor', 'viewer'])
  })

  test('nobody changes somebody with a power that only a built-in role gives and that they lack', () => {
    const table = (['owner', 'admin', 'editor', 'viewer'] as const).map((who) => [who, ORG_ROLES.filter((target) => mayChangeMember(who, target))])
    expect(table).toEqual([['owner', ['owner', 'admin', 'editor', 'viewer']], ['admin', ['admin', 'editor', 'viewer']], ['editor', ['editor', 'viewer']], ['viewer', ['editor', 'viewer']]])
    expect(ORG_ROLES.filter((target) => mayChangeMember({ role: 'viewer', rights: [...RIGHT_IDS] }, target))).toEqual(['editor', 'viewer'])
  })
})
