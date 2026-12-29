/** Who a work item can be given to: the same people the server takes (`checkAssignee`), and nobody it refuses. */
import { describe, expect, test } from 'bun:test'
import type { SpecProjectMember } from '@nexgile/platform-client'
import { editorsOf, loadPeopleOfProject, managersOf, ofWholeProject } from '../project-people'
import { member, ORG_ID } from './fixtures'

const uuid = (group: string, n: number) => `00000000-0000-4000-8000-${group}${String(n).padStart(8, '0')}`
const person = (n: number, displayName: string, role: SpecProjectMember['role'], over: Partial<SpecProjectMember> = {}): SpecProjectMember => ({ userId: uuid('0e00', n), displayName, role, addedBy: null, addedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over })
const MEMBERS = [person(1, 'Olivia', 'owner'), person(2, 'Eddie', 'editor'), person(3, 'Carl', 'commenter'), person(4, 'Vera', 'editor', { countsAs: 'viewer' })]
const PARTS = [{ userId: uuid('0e00', 5), displayName: 'Paula', role: 'editor' as const }, { userId: uuid('0e00', 6), displayName: 'Victor', role: 'viewer' as const }]
const GUESTS = [{ userId: uuid('0e00', 7), displayName: 'Gina', role: 'editor' as const, domain: 'club.test' }]

function client(orgPeople: 'readable' | 'refused') {
  return {
    call: (async (id: string, input: { query: { cursor?: string } }) => {
      if (id === 'orgs.members.list') {
        if (orgPeople === 'refused') throw new Error('403')
        return { items: [member({ userId: uuid('0e00', 1), displayName: 'Olivia', role: 'owner' }), member({ userId: uuid('0e00', 8), displayName: 'Adam', role: 'admin' }), member({ userId: uuid('0e00', 9), displayName: 'Mia', role: 'editor' })], nextCursor: null }
      }
      return input.query.cursor ? { items: MEMBERS.slice(2), nextCursor: null } : { items: MEMBERS.slice(0, 2), parts: PARTS, guests: GUESTS, nextCursor: '2' }
    }) as never,
  }
}
const names = (people: ReadonlyArray<{ displayName: string | null }>) => people.map((p) => p.displayName)

describe('the people of a project', () => {
  test('an item can be given to Editors and above, not to a Commenter, a Viewer of the organisation or a guest', () => {
    expect(names(editorsOf({ items: MEMBERS, parts: PARTS }))).toEqual(['Olivia', 'Eddie', 'Paula'])
    expect(editorsOf({ items: [], parts: PARTS })[0]!.onPart).toBe(true)
  })

  test('the Owners and Admins of the organisation can be given one too; everybody of the project keeps a name', async () => {
    const { people, assignees } = await loadPeopleOfProject(client('readable'), ORG_ID, { id: uuid('0a00', 1) })
    expect(names(assignees)).toEqual(['Adam', 'Eddie', 'Olivia', 'Paula'])
    expect(names(people)).toEqual(['Adam', 'Carl', 'Eddie', 'Gina (club.test)', 'Olivia', 'Paula', 'Vera', 'Victor'])
  })

  test('who deleted their account keeps the name for the days they are still a member, is given nothing and is asked for nothing', async () => {
    const gone = [person(1, 'Olivia', 'owner', { accountDeleted: true, countsAs: 'viewer' }), person(2, 'Eddie', 'editor', { accountDeleted: true, countsAs: 'viewer' }), person(10, 'Zoe', 'admin')]
    const adam = member({ userId: uuid('0e00', 8), displayName: 'Adam', role: 'admin', accountDeleted: true })
    const parts = [{ ...PARTS[0]!, accountDeleted: true as const }]
    const read = { call: (async (id: string) => (id === 'orgs.members.list' ? { items: [adam], nextCursor: null } : { items: gone, parts, nextCursor: null })) as never }
    const { people, assignees } = await loadPeopleOfProject(read, ORG_ID, { id: uuid('0a00', 1) })
    expect(names(people)).toEqual(['Adam', 'Eddie', 'Olivia', 'Paula', 'Zoe'])
    expect(names(assignees)).toEqual(['Zoe'])
    expect(names(managersOf(gone, [adam]))).toEqual(['Zoe'])
  })

  test('for all items of a project, as a person of Jira is, whoever has a role on a part alone is no choice', async () => {
    expect(names(ofWholeProject((await loadPeopleOfProject(client('readable'), ORG_ID, { id: uuid('0a00', 1) })).assignees))).toEqual(['Adam', 'Eddie', 'Olivia'])
  })

  test('who manages it: the Owners and Admins of the project first, then those of the organisation, each once', () => {
    const inOrg = [member({ userId: uuid('0e00', 1), displayName: 'Olivia', role: 'owner' }), member({ userId: uuid('0e00', 8), displayName: 'Adam', role: 'admin' }), member({ userId: uuid('0e00', 9), displayName: 'Mia', role: 'editor' })]
    expect(names(managersOf([...MEMBERS, person(10, 'Zoe', 'admin'), person(11, 'Yan', 'admin', { countsAs: 'viewer' })], inOrg))).toEqual(['Olivia', 'Zoe', 'Adam'])
    expect(managersOf(MEMBERS.slice(1), [])).toEqual([])
  })

  test('without the list of the organisation the people of the project are there, and it says that somebody may be missing', async () => {
    const { assignees, isPart } = await loadPeopleOfProject(client('refused'), ORG_ID, { id: uuid('0a00', 1) })
    expect(names(assignees)).toEqual(['Eddie', 'Olivia', 'Paula'])
    expect(isPart).toBe(true)
    expect(await loadPeopleOfProject(client('readable'), ORG_ID, { id: uuid('0a00', 1) })).not.toHaveProperty('isPart')
  })

  test('a page of a guest does not ask for the people of the organisation: the project\'s own are the answer', async () => {
    const asked: string[] = []
    const { call } = client('refused')
    const watched = { call: ((id: string, input: unknown) => (asked.push(id), (call as (...args: unknown[]) => unknown)(id, input))) as never }
    expect(names((await loadPeopleOfProject(watched, ORG_ID, { id: uuid('0a00', 1), guest: true })).people)).toEqual(['Carl', 'Eddie', 'Gina (club.test)', 'Olivia', 'Paula', 'Vera', 'Victor'])
    expect(asked).toEqual(['specs.members.list', 'specs.members.list'])
  })
})
