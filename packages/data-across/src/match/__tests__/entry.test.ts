import { describe, expect, test } from 'bun:test'
import { readPart } from '@nexgile/agent-spec/schema'
import { bordersOf, gistOf, type MatchEntry, MatchEntrySchema } from '../entry.ts'

const ENTRY: MatchEntry = {
  id: 'support-clients-with-customers', title: 'Match clients of Support with Customer',
  from: { object: 'support-client', changed: 'updated_at' }, to: { object: 'crm-customer' },
  compare: [{ as: 'name', from: ['name'], to: ['first_name', 'last_name'] }, { as: 'mail', from: ['email'], to: ['email'] }],
  state: 'draft', source: { kind: 'person', ref: 'Adam Admin' }, owner: 'role:support-lead', valid: { from: '2027-01-01', until: null },
}
const wrong = (change: Partial<MatchEntry>) => { const read = readPart(MatchEntrySchema, { ...ENTRY, ...change }); return read.ok ? [] : read.problems.map(({ path, message }) => `${path}: ${message}`) }

describe('the entry of a match', () => {
  test('comes back as it was written, and says what holds when a field is left out', () => {
    expect(MatchEntrySchema.parse(ENTRY)).toEqual(ENTRY)
    expect(bordersOf(ENTRY)).toEqual({ sure: 0.92, look: 0.6 })
    expect(bordersOf({ sure: 0.97 })).toEqual({ sure: 0.97, look: 0.6 })
  })
  test('each mistake has a sentence and a place', () => {
    const name = ENTRY.compare[0]!
    expect(wrong({ to: { object: 'support-client' } })).toEqual([expect.stringContaining('Both sides are the same object.')])
    expect(wrong({ sure: 0.55 })).toEqual([expect.stringContaining('"look" (0.6) has to be less than "sure" (0.55).')])
    expect(wrong({ compare: [name, name] })).toEqual([expect.stringContaining('"name" stands here twice.')])
    expect(wrong({ compare: [{ ...name, from: ['a', 'a'] }] })).toEqual([expect.stringContaining('"a" stands here twice.')])
    expect(wrong({ compare: [{ as: 'town', from: ['town'], to: ['city'] }] })).toEqual([expect.stringContaining('None of these fields says who it is.')])
    expect(wrong({ compare: [] }).length).toBeGreaterThan(0)
    expect(wrong({ compare: [{ as: 'colour' as 'name', from: ['a'], to: ['b'] }] }).length).toBe(1)
    expect(wrong({ compare: [{ ...name, from: ['first', 'second', 'third', 'fourth', 'fifth'] }] }).length).toBe(1)
    for (const borders of [{ sure: 1 }, { sure: 0.2 }, { look: 0 }, { look: Number.NaN }]) expect(wrong(borders).length).toBeGreaterThan(0)
  })
  test('another order of the fields, another title or another owner is the same match; another field or border is not', () => {
    const gist = gistOf(ENTRY)
    expect(gistOf({ ...ENTRY, compare: ENTRY.compare.toReversed(), sure: 0.92 })).toBe(gist)
    expect(gistOf({ ...ENTRY, sure: 0.95 })).not.toBe(gist)
    expect(gistOf({ ...ENTRY, compare: [{ ...ENTRY.compare[0]!, to: ['last_name', 'first_name'] }, ENTRY.compare[1]!] })).not.toBe(gist)
  })
})
