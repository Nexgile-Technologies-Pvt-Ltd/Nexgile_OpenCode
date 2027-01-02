/** What an action means, for people, and which numbers of an entry are looked up (named.ts). The names themselves: named.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { AuditEventItem } from '@nexgile/platform-client'
import { AUDIT_ACTIONS } from '../catalogue.ts'
import { forPeople, idsIn, meaningOf, NAMED_PER_ENTRY } from '../named.ts'

describe('what an action means', () => {
  test('every action says it in whole sentences that fit, and none names a task of our plans', () => {
    for (const action of Object.keys(AUDIT_ACTIONS)) {
      const means = meaningOf(action)!
      expect([action, means]).toEqual([action, expect.stringMatching(/^[A-Z`].{5,}[.)]$/s)])
      expect([action, means.match(/(?<![A-Z])(?!(?:SHA|UTF|AES|ISO)-)[A-Z]{2,5}-\d+|#\d{3,}|\(\s*\)| {2}/g)]).toEqual([action, null])
      expect(AuditEventItem.shape.means.safeParse(means).success).toBe(true)
    }
    expect(meaningOf('studio.nope')).toBeUndefined()
  })
  test('the task goes wherever it stands, and the sentence stays whole', () => {
    for (const [written, read] of [
      ['CTL-7: an Owner said so (EVR-1).', 'An Owner said so.'], ['It stopped (PLT-06, RPO-3.3, RPO-4; never the token).', 'It stopped (never the token).'],
      ['LST-5 (#2419): it was taken back. IMP-7: who relies on it was changed; RUL-4: the bug too.', 'It was taken back. Who relies on it was changed; the bug too.'],
      ['By a rule (actor system; PRQ-9), its SHA-256 (`digest`).', 'By a rule (actor system), its SHA-256 (`digest`).'],
    ] as const) expect(forPeople(written)).toBe(read)
  })
})

describe('the numbers that an entry names', () => {
  const ids = Array.from({ length: 80 }, (_, n) => `01a2d2cb-0582-707b-884d-${String(n).padStart(12, '0')}`)
  test('the target first, then those in the details at any depth, each once, and not more than the page shows', () => {
    expect(idsIn({ target_id: ids[0]!.toUpperCase(), details: { whoId: ids[1], was: null, count: 3, projects: [ids[2], ids[0]], more: { by: { id: ids[3] } }, name: 'not one' } })).toEqual(ids.slice(0, 4))
    expect(idsIn({ target_id: 'platform', details: null })).toEqual([])
    expect(idsIn({ target_id: null, details: { projects: ids } })).toEqual(ids.slice(0, NAMED_PER_ENTRY))
  })
})
