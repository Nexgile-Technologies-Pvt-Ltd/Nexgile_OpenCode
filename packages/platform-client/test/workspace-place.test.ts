import { describe, expect, test } from 'bun:test'
import { COWORK_RIGHTS, ORG_ROLES, WORKSPACE_ROLES, canWorkInWorkspaces, mayThere, ownsIt, placeIn, samePlace, worksThere, type MemberStanding, type RightId } from '../src/index.ts'

const all = [...COWORK_RIGHTS]
const place = (role: (typeof WORKSPACE_ROLES)[number], who: MemberStanding): unknown => {
  const answer = placeIn(role, who)
  return answer && [answer.role, answer.rights]
}

describe('what somebody may do in a workspace: their place and the rights of the organisation together', () => {
  test('for an Editor, an Admin and an Owner of the organisation the place alone decides, with own roles or without', () => {
    for (const role of ['editor', 'admin', 'owner'] as const) {
      for (const rights of [undefined, [], ['audit.read']] as Array<RightId[] | undefined>) {
        const who: MemberStanding = { role, ...(rights && { rights }) }
        expect([place('viewer', who), place('editor', who), place('owner', who)], `${role} ${rights}`).toEqual([['viewer', []], ['editor', all], ['owner', all]])
      }
    }
  })

  test('a Viewer without an own role only looks, but in their own workspace', () => {
    const who: MemberStanding = { role: 'viewer' }
    expect([place('viewer', who), place('editor', who), place('owner', who)]).toEqual([['viewer', []], ['viewer', []], ['owner', all]])
  })

  test('a Viewer with an own role has exactly its rights for a workspace, and never more than the place gives', () => {
    const who: MemberStanding = { role: 'viewer', rights: ['usage.read', 'cowork.merge', 'cowork.approve'] }
    const theirs = ['cowork.approve', 'cowork.merge']
    expect([place('viewer', who), place('editor', who), place('owner', who)]).toEqual([['viewer', []], ['editor', theirs], ['owner', theirs]])
    expect(COWORK_RIGHTS.filter((right) => mayThere(placeIn('editor', who), right)) as string[]).toEqual(theirs)
    expect(COWORK_RIGHTS.filter((right) => mayThere(placeIn('viewer', who), right))).toEqual([])
  })

  test('an own role without a right for work in a workspace lets a Viewer look only, also in their own one', () => {
    const who: MemberStanding = { role: 'viewer', rights: ['usage.read'] }
    expect([place('editor', who), place('owner', who)]).toEqual([['viewer', []], ['owner', []]])
  })

  test('an auditor and a Studio approver have no more there than their role', () => {
    expect(place('editor', { role: 'viewer', auditor: true, studioApprover: true })).toEqual(['viewer', []])
  })

  test('nobody without a place, and nobody who is no member any more, is there', () => {
    for (const who of [null, undefined]) expect(placeIn('owner', who)).toBeNull()
    for (const role of [null, undefined]) expect(placeIn(role, { role: 'owner' })).toBeNull()
    expect(COWORK_RIGHTS.some((right) => mayThere(null, right) || mayThere(undefined, right))).toBe(false)
    expect([worksThere(null), ownsIt(undefined), canWorkInWorkspaces(null)]).toEqual([false, false, false])
  })

  test('who works there and whose it is', () => {
    expect((['owner', 'editor', 'viewer'] as const).map((role) => [worksThere({ role }), ownsIt({ role })])).toEqual([[true, true], [true, false], [false, false]])
  })

  test('who can be given work in a workspace: whoever has a right for one', () => {
    expect(ORG_ROLES.filter((role) => canWorkInWorkspaces({ role }))).toEqual(['owner', 'admin', 'editor'])
    expect(canWorkInWorkspaces({ role: 'viewer', rights: ['cowork.comment'] })).toBe(true)
    expect(canWorkInWorkspaces({ role: 'viewer', rights: ['usage.read'] })).toBe(false)
  })
})

test('two answers are the same when the place and its rights are, whatever the order', () => {
  const a = { role: 'editor', rights: ['cowork.comment', 'cowork.merge'] } as const
  expect(samePlace(a, { role: 'editor', rights: ['cowork.merge', 'cowork.comment'] })).toBe(true)
  expect(samePlace(a, { ...a, role: 'owner' })).toBe(false)
  expect(samePlace(a, { ...a, rights: ['cowork.comment'] })).toBe(false)
  expect(samePlace({ ...a, rights: ['cowork.comment'] }, a)).toBe(false)
  expect(samePlace({ ...a, rights: ['cowork.comment', 'cowork.approve'] }, a)).toBe(false)
  expect([samePlace(null, null), samePlace(a, null), samePlace(null, a)]).toEqual([true, false, false])
})
