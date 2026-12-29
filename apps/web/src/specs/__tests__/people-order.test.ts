/** Two people of one name in the lists of people (`people-order.ts`), and the letters of their faces. */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecProjectMember } from '@nexgile/platform-client'
import { initialsOf } from '../../initials'
import { projectCommentPeople } from '../comments/people'
import { loadOrgPeople, matchPeople } from '../org-people'
import { namesToldApart, peopleToChoose, toldApart } from '../people-order'
import { loadPeopleOfProject } from '../project-people'
import { member, ORG_ID } from './fixtures'

setupI18n()

type Of = Partial<Pick<SpecProjectMember, 'role' | 'countsAs' | 'addedAt'>> & { joinedAt?: string }
const person = (userId: string, displayName: string | null, over: Of = {}) => ({ userId, displayName, ...over })
const names = (people: ReadonlyArray<{ displayName: string | null }>) => people.map((p) => p.displayName)
const MARCH = '2026-03-03T12:00:00.000Z'
const NOVEMBER = '2026-11-09T12:00:00.000Z'

describe('two people of one name', () => {
  test('are told apart by their role and since when they are here; nobody else is changed', () => {
    const people = [person('1', 'Ben Okafor', { role: 'editor', addedAt: MARCH }), person('2', 'Anna Berg', { role: 'editor', addedAt: MARCH }), person('3', 'Anna Berg', { role: 'viewer', addedAt: NOVEMBER })]
    expect(names(peopleToChoose(people))).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'Anna Berg (Viewer, since Nov 9, 2026)', 'Ben Okafor'])
    expect([...namesToldApart(people).keys()]).toEqual(['2', '3'])
    expect(names(people), 'the list that was given stays as it is').toEqual(['Ben Okafor', 'Anna Berg', 'Anna Berg'])
  })

  test('of the same role and day are told apart by the time; a third one of another day needs none', () => {
    const at = (hour: string) => `2026-03-03T${hour}:07:00.000Z`
    const told = names(toldApart([person('1', 'Anna Berg', { role: 'editor', addedAt: at('09') }), person('2', 'Anna Berg', { role: 'editor', addedAt: at('10') }), person('3', 'Anna Berg', { role: 'editor', addedAt: NOVEMBER })]))
    expect(new Set(told).size).toBe(3)
    expect(told[0]).toMatch(/^Anna Berg \(Editor, since Mar 3, 2026, \d+:07\sAM|PM\)$/)
    expect(told[2]).toBe('Anna Berg (Editor, since Nov 9, 2026)')
  })

  test('who were added in one go with one role are numbered, the same in each order of the list and beside others; another letter case tells nobody apart', () => {
    const inOneGo = ['7', '5', '6'].map((id) => person(id, id === '6' ? 'anna berg' : 'Anna Berg', { role: 'editor', addedAt: MARCH }))
    const others = [person('8', 'Anna Berg', { role: 'viewer', addedAt: MARCH }), person('9', 'Ben Okafor', { role: 'editor', addedAt: MARCH })]
    for (const people of [inOneGo, [...inOneGo].reverse(), [...others, ...inOneGo], [...inOneGo, ...inOneGo]]) {
      const told = namesToldApart(people)
      expect(told.get('5')).toMatch(/^Anna Berg \(Editor, since Mar 3, 2026, .+\) · 1$/)
      expect(told.get('6')).toMatch(/^anna berg \(Editor, since Mar 3, 2026, .+\) · 2$/)
      expect(told.get('7')).toMatch(/^Anna Berg \(Editor, since Mar 3, 2026, .+\) · 3$/)
      expect(told.get('8')).toBe(people === inOneGo || told.size === 3 ? undefined : 'Anna Berg (Viewer, since Mar 3, 2026)')
    }
  })

  test('a name is the same however it was typed: capitals, spaces, wide letters', () => {
    const told = toldApart([person('1', 'Anna Berg', { role: 'editor', addedAt: MARCH }), person('2', ' anna  berg ', { role: 'owner', addedAt: MARCH }), person('3', 'Ａnna Berg', { role: 'admin', addedAt: MARCH })])
    expect(names(told)).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'anna  berg (Owner, since Mar 3, 2026)', 'Ａnna Berg (Admin, since Mar 3, 2026)'])
    expect(namesToldApart([person('1', 'Ana', { role: 'editor' }), person('2', 'Anna', { role: 'editor' }), person('3', 'Aná', { role: 'editor' })]).size, 'another letter is another name').toBe(0)
  })

  test('the role is the one that counts; with a role on a part there is no day; without either the name stays', () => {
    const told = toldApart([person('1', 'Anna Berg', { role: 'editor', countsAs: 'viewer', addedAt: MARCH }), person('2', 'Anna Berg', { role: 'editor' }), person('3', 'Anna Berg'), person('4', 'Anna Berg', { role: 'owner', joinedAt: NOVEMBER })])
    expect(names(told)).toEqual(['Anna Berg (Viewer, since Mar 3, 2026)', 'Anna Berg (Editor)', 'Anna Berg', 'Anna Berg (Owner, since Nov 9, 2026)'])
  })

  test('one person who stands twice in what was read is one person; people without a name are left alone', () => {
    expect(namesToldApart([person('1', 'Anna Berg', { role: 'editor' }), person('1', 'Anna Berg', { role: 'owner' }), person('2', null), person('3', null), person('4', ' '), person('5', '')]).size).toBe(0)
  })

  test('a name written from right to left is set apart from the words behind it', () => {
    const told = names(toldApart([person('1', 'نور', { role: 'editor', addedAt: MARCH }), person('2', 'نور', { role: 'viewer', addedAt: MARCH })]))
    expect(told[0]).toBe('\u2068نور\u2069 (Editor, since Mar 3, 2026)')
    expect(initialsOf(told[0]!)).toBe('ن')
  })
})

describe('the lists that offer people', () => {
  const inProject = (userId: string, displayName: string, role: SpecProjectMember['role'], addedAt: string): SpecProjectMember => ({ userId, displayName, role, addedBy: null, addedAt, updatedAt: addedAt })
  const [ONE, TWO, THREE] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'] as const
  /** One Anna on each page of the project's members, a third one who is an Admin of the organisation only. */
  const client = {
    call: (async (id: string, input: { query: { cursor?: string } }) => {
      if (id === 'orgs.members.list') return { items: [member({ userId: ONE, displayName: 'Anna Berg', email: 'a1@acme.test', role: 'editor', joinedAt: MARCH }), member({ userId: TWO, displayName: 'Anna Berg', email: 'a2@acme.test', role: 'editor', joinedAt: NOVEMBER }), member({ userId: THREE, displayName: 'Anna Berg', email: 'a3@acme.test', role: 'admin', joinedAt: MARCH })], nextCursor: null }
      return input.query.cursor ? { items: [inProject(TWO, 'Anna Berg', 'viewer', NOVEMBER)], nextCursor: null } : { items: [inProject(ONE, 'Anna Berg', 'editor', MARCH)], nextCursor: '2' }
    }) as never,
  }

  test('who a work item can be given to: twins on two pages, and one of the organisation', async () => {
    const { people, assignees } = await loadPeopleOfProject(client, ORG_ID, { id: ORG_ID })
    expect(names(people)).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'Anna Berg (Viewer, since Nov 9, 2026)', 'Anna Berg (Admin, since Mar 3, 2026)'])
    // the same words in both lists, also where the other one is not offered
    expect(names(assignees)).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'Anna Berg (Admin, since Mar 3, 2026)'])
  })

  test('no name holds an address: only who may see it finds it beside the name', async () => {
    const { people } = await loadOrgPeople(client, ORG_ID)
    expect(names(people).join()).not.toContain('@')
    expect(matchPeople(people, new Set(), 'anna').shown.map((p) => p.userId)).toEqual([THREE, ONE, TWO])
    expect(matchPeople(people, new Set(), 'a2@').shown.map((p) => p.userId)).toEqual([TWO])
  })

  test('who can be mentioned', async () => {
    const { mention } = await projectCommentPeople(client, ORG_ID, ORG_ID, null)
    expect(mention.map((p) => p.name)).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'Anna Berg (Viewer, since Nov 9, 2026)'])
  })
})

test('what stands in brackets behind a name gives no letter to the face', () => {
  expect(['Anna Berg (Editor, since Mar 3, 2026)', 'Anna Berg (Editor, since Mar 3, 2026, 12:00 PM) · 2', 'Anna Berg (Support)', 'Gina Lind (club.test)', '(Ada)', 'Ada (Ada)', '张敏（支持）', 'Mira (Mi) Okonkwo'].map(initialsOf)).toEqual(['AB', 'AB', 'AB', 'GL', 'A', 'A', '张', 'MO'])
})
