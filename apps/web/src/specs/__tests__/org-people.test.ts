/**
 * SPC-16 step 5: the Members tab's type-ahead. PLT-04's member list is read 100 a page, at most 2,000 people; names
 * (and emails, which only organisation owners and admins get) match without case or accents; the project's members
 * are left out; at most 50 are listed, past that it asks for more letters.
 */
import { describe, expect, test } from 'bun:test'
import type { Member } from '@nexgile/platform-client'
import { folded } from '../../shell/find-words'
import { loadOrgPeople, matchPeople, nobodyToChoose, personLabel } from '../org-people'
import { member, ORG_ID } from './fixtures'

function client(total: number, calls: unknown[] = [], repeatCursor = false) {
  return {
    call: (async (id: string, input: { params: { orgId: string }; query: { limit: number; cursor?: string } }) => {
      calls.push({ id, ...input })
      const start = input.query.cursor ? Number(input.query.cursor) : 0
      const items = Array.from({ length: Math.max(0, Math.min(100, total - start)) }, (_, i) => member({ displayName: `P${start + i}` }))
      const nextCursor = start + 100 < total ? (repeatCursor && start > 0 ? input.query.cursor! : String(start + 100)) : null
      return { items, nextCursor }
    }) as never,
  }
}

describe('loadOrgPeople', () => {
  test('reads pages of 100 until the last', async () => {
    const calls: Array<{ id: string; query: { limit: number; cursor?: string } }> = []
    const { people, truncated } = await loadOrgPeople(client(250, calls), ORG_ID)
    expect(people).toHaveLength(250)
    expect(truncated).toBe(false)
    expect(calls.map(c => [c.id, c.query.limit, c.query.cursor])).toEqual([
      ['orgs.members.list', 100, undefined],
      ['orgs.members.list', 100, '100'],
      ['orgs.members.list', 100, '200'],
    ])
  })

  test('stops at 2,000 people and says more exist', async () => {
    const calls: unknown[] = []
    const { people, truncated } = await loadOrgPeople(client(2_500, calls), ORG_ID)
    expect(people).toHaveLength(2_000)
    expect(truncated).toBe(true)
    expect(calls).toHaveLength(20)
  })

  test('exactly 2,000 is not cut; a cursor that does not move ends the read', async () => {
    expect((await loadOrgPeople(client(2_000), ORG_ID)).truncated).toBe(false)
    const calls: unknown[] = []
    const looping = await loadOrgPeople(client(1_000, calls, true), ORG_ID)
    expect(calls).toHaveLength(2)
    expect(looping.truncated).toBe(false)
  })
})

describe('matchPeople', () => {
  const elodie = member({ displayName: 'Élodie Martin', email: 'elodie@acme.test' })
  const eddie = member({ displayName: 'Eddie Editor', email: 'editor@acme.test' })
  const mia = member({ displayName: 'Mia Member', email: 'member@acme.test' })
  const nameless = member({ displayName: null, email: 'ghost@acme.test' })
  const people = [mia, eddie, elodie, nameless]

  test('why nobody can be chosen: one person alone, or everybody is left out; not while more people exist than were read', () => {
    const all = (list: Member[], truncated = false) => ({ people: list, truncated })
    const gone = member({ displayName: 'Mia Gone', accountDeleted: true })
    const ids = (...list: Member[]) => new Set(list.map((p) => p.userId))
    expect(nobodyToChoose(all([mia]), ids(mia))).toBe('alone')
    expect(nobodyToChoose(all([mia, gone]), ids(mia))).toBe('alone')
    expect(nobodyToChoose(all([mia]), new Set())).toBeNull()
    expect(nobodyToChoose(all([]), new Set())).toBe('alone')
    expect(nobodyToChoose(all([mia, eddie]), ids(mia))).toBeNull()
    expect(nobodyToChoose(all([mia, eddie]), ids(mia, eddie))).toBe('all')
    expect(nobodyToChoose(all([mia, eddie], true), ids(mia, eddie))).toBeNull()
  })

  test('somebody whose account is deleted is not offered, and is not said to be on the list already', () => {
    const gone = member({ displayName: 'Mia Gone', email: 'gone@acme.test', accountDeleted: true })
    expect(matchPeople([...people, gone], new Set(), 'mia').shown).toEqual([mia])
    expect(matchPeople([...people, gone], new Set([gone.userId]), 'gone')).toEqual({ shown: [], more: false })
  })

  test('by name, without case or accents, in name order', () => {
    expect(matchPeople(people, new Set(), 'ELO').shown).toEqual([elodie])
    // an apostrophe is written in many ways, and often left out
    const connor = member({ displayName: 'Inês O’Connor' })
    for (const typed of ["o'connor", 'OConnor', 'O`Connor', 'ines o´c']) expect(matchPeople([...people, connor], new Set(), typed).shown).toEqual([connor])
    expect(matchPeople(people, new Set(), 'ed').shown.map(p => p.displayName)).toEqual(['Eddie Editor'])
    expect(matchPeople(people, new Set(), 'e').shown.map(p => p.displayName ?? p.email)).toEqual(['Eddie Editor', 'Élodie Martin', 'ghost@acme.test', 'Mia Member'])
  })

  test('by email when the person may see emails', () => {
    expect(matchPeople(people, new Set(), 'member@').shown).toEqual([mia])
    expect(matchPeople(people, new Set(), 'ghost').shown).toEqual([nameless])
  })

  test("the project's members are left out", () => {
    expect(matchPeople(people, new Set([eddie.userId]), 'ed')).toEqual({ shown: [], more: false, leftOut: eddie })
    // somebody else can be offered, or nobody of that name is in the organisation: nothing to say about a member
    expect(matchPeople(people, new Set([eddie.userId]), 'e').leftOut).toBeUndefined()
    expect(matchPeople(people, new Set([eddie.userId]), 'zz')).toEqual({ shown: [], more: false })
  })

  test('an empty query lists no one', () => {
    expect(matchPeople(people, new Set(), '   ')).toEqual({ shown: [], more: false })
  })

  test('at most 50, then "type more letters"', () => {
    const many: Member[] = Array.from({ length: 60 }, (_, i) => member({ displayName: `Sam ${String(i).padStart(2, '0')}` }))
    const found = matchPeople(many, new Set(), 'sam')
    expect(found.shown).toHaveLength(50)
    expect(found.more).toBe(true)
    expect(found.shown[0]!.displayName).toBe('Sam 00')
    expect(matchPeople(many, new Set(), 'sam 5').more).toBe(false)
  })

  test('folded and personLabel', () => {
    expect(folded('ÉLODIE Ünter Ça')).toBe('elodie unter ca')
    expect(personLabel({ displayName: 'Mia', email: 'm@x' }, 'Unnamed')).toBe('Mia')
    expect(personLabel({ displayName: null, email: 'm@x' }, 'Unnamed')).toBe('m@x')
    expect(personLabel({ displayName: null }, 'Unnamed')).toBe('Unnamed')
  })
})
