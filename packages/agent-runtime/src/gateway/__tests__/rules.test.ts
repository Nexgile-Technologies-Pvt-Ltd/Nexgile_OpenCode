/** Whether a rule may decide now: what the release says of it, what the area says since then, and the day where the area is. */
import { expect, test } from 'bun:test'
import type { RuleStanding } from '../../agent-step/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { type RulesInUseParts, StoredRulesInUse } from '../index.ts'

const SCOPE = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'd'.repeat(64) }
const RULE: RuleStanding = { id: 'refund-allowed', state: 'approved', valid: { from: '2027-01-01', until: '2027-03-31' }, approved: { by: 'person:mia', at: '2027-01-01T08:00:00Z', digest: 'a'.repeat(64), tested: true } }

/** `now`: how the entries stand in the area. `asked`: what was asked of the area and of the releases. */
function rulesInUse(at: string, { now = [], isKnown = true }: { now?: Awaited<ReturnType<RulesInUseParts['facts']['notUsable']>>; isKnown?: boolean } = {}) {
  const asked: unknown[] = []
  const parts = {
    clock: new ManualClock(at),
    facts: {
      run: async () => (isKnown ? { timeZone: 'Europe/Berlin' } : null),
      notUsable: async (...of: unknown[]) => {
        asked.push(of)
        return now
      },
    },
    releases: { open: async (...of: unknown[]) => (asked.push(of), { manifest: { name: 'refund' } }), active: async () => null },
  } as unknown as RulesInUseParts
  return { asked, whyNot: (rule: Partial<RuleStanding> = {}) => new StoredRulesInUse(parts).whyNot(SCOPE, { ...RULE, ...rule }) }
}

test('an approved rule decides from its first day to its last one, as the day is where the area is', async () => {
  const why = (at: string) => rulesInUse(at).whyNot()
  expect(await why('2027-02-01T12:00:00Z')).toBeNull()
  // half an hour before midnight in London it is the next day in Berlin
  expect(await why('2026-12-31T22:30:00Z')).toBe('It holds from 2027-01-01 on, and it is 2026-12-31.')
  expect(await why('2026-12-31T23:30:00Z')).toBeNull()
  expect(await why('2027-03-31T21:30:00Z')).toBeNull()
  expect(await why('2027-03-31T22:30:00Z')).toStartWith('It held until 2027-03-31, and it is 2027-04-01. Its owner has to name a later day')
})

test('a rule that the release calls not approved does not decide, whatever the area says', async () => {
  const { asked, whyNot } = rulesInUse('2027-02-01T12:00:00Z')
  expect(await whyNot({ state: 'draft' })).toBe('Nobody has approved it yet.')
  expect(asked).toEqual([])
})

test('a rule whose source has changed since the release does not decide', async () => {
  const { asked, whyNot } = rulesInUse('2027-02-01T12:00:00Z', { now: [{ entry: 'rule/refund-allowed', state: 'outdated', reason: null }] })
  expect(await whyNot()).toBe('Its source has changed since it was approved.')
  // the area knows the entry by its name, and by the text that was approved: another version of it can stand otherwise
  expect(asked).toEqual([['finance', SCOPE.releaseDigest], ['finance', 'refund', [{ entry: 'rule/refund-allowed', digest: 'a'.repeat(64) }]]])
})

test('nobody decides for a run that is not there', async () => {
  expect(rulesInUse('2027-02-01T12:00:00Z', { isKnown: false }).whyNot()).rejects.toThrow('The run run-1 is not known here.')
})
