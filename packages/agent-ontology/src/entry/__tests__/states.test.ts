import { describe, expect, test } from 'bun:test'
import { ENTRY_STATES, type EntryState } from '@nexgile/agent-spec/schema'
import { approve, changeContent, entryDigest, markOutdated, recordChecks, STATE_CHANGES, stateChange, type Changed, type MapEntry } from '../index.ts'
import { approved, AT, CHECKS, done, draft, FINDER, LATER, LENA, tested, TODAY, TOM } from './helpers.ts'

/** What the plan says, written once more by hand: a mistake in the table of the code shows here. */
const EXPECTED: Record<EntryState, Record<EntryState, 'anyone' | 'program' | 'owner' | 'owner_or_program' | 'no'>> = {
  draft: { draft: 'anyone', tested: 'program', approved: 'owner', outdated: 'no' },
  tested: { draft: 'anyone', tested: 'program', approved: 'owner', outdated: 'program' },
  approved: { draft: 'anyone', tested: 'no', approved: 'owner', outdated: 'owner_or_program' },
  outdated: { draft: 'anyone', tested: 'no', approved: 'owner', outdated: 'owner_or_program' },
}

const inState: Record<EntryState, () => Promise<MapEntry>> = {
  draft: async () => draft(),
  tested: async () => await tested(draft()),
  approved: async () => await approved(draft()),
  outdated: async () => done(markOutdated(await approved(draft()), { by: CHECKS, at: AT, reason: 'The column is gone.' })),
}
/** The one call that leads to each state. */
const towards: Record<EntryState, (entry: MapEntry, by: typeof LENA) => Promise<Changed>> = {
  draft: async (entry, by) => changeContent(entry, { ...entry.content, title: 'Another title' }, by, LATER),
  tested: async (entry, by) => await recordChecks(entry, { digest: await entryDigest(entry), by, at: LATER, results: [{ name: 'a', outcome: 'passed' }] }),
  approved: async (entry, by) => await approve(entry, { by, at: LATER, today: TODAY, seen: await entryDigest(entry) }),
  outdated: async (entry, by) => markOutdated(entry, { by, at: LATER, reason: 'Another reason.' }),
}

describe('the 16 ways from one state to another', () => {
  for (const from of ENTRY_STATES) for (const to of ENTRY_STATES) {
    const who = EXPECTED[from][to]
    test(`${from} to ${to}: ${who}`, async () => {
      const change = stateChange(from, to)
      expect(change).toBe(STATE_CHANGES[from][to])
      expect(change.allowed ? change.who : 'no').toBe(who)
      expect(change.allowed ? change.when : change.why).toMatch(/\w{3,}/)

      const entry = await inState[from]()
      expect(entry.state).toBe(from)
      const reached = async (by: typeof LENA) => { const result = await towards[to](entry, by); return result.ok && result.entry.state === to }
      expect(await reached(CHECKS)).toBe(who === 'anyone' || who === 'program' || who === 'owner_or_program')
      expect(await reached(LENA)).toBe(who === 'anyone' || who === 'owner' || who === 'owner_or_program')
      // Somebody who is not the owner may write, but not decide.
      if (to === 'approved' || to === 'outdated') expect(await reached(TOM)).toBe(false)
    })
  }

  test('no function changes the entry that it got', async () => {
    for (const from of ENTRY_STATES) for (const to of ENTRY_STATES) {
      const entry = await inState[from]()
      const before = structuredClone(entry)
      await towards[to](entry, LENA)
      expect(entry).toEqual(before)
    }
  })
})

test('a machine that calls itself a person is refused at an approval', async () => {
  const entry = await tested(draft())
  const seen = await entryDigest(entry)
  const answer = await approve(entry, { by: { kind: 'program', name: 'person:lena@acme.test' }, at: AT, today: TODAY, seen })
  expect(answer).toMatchObject({ ok: false, code: 'not_a_person' })
  // Not by its type alone: what arrives as JSON has no types.
  const smuggled = { ...FINDER, id: 'person:lena@acme.test', roles: ['role:finance-head'] } as typeof FINDER
  expect(await approve(entry, { by: smuggled, at: AT, today: TODAY, seen })).toMatchObject({ ok: false, code: 'not_a_person' })
})
