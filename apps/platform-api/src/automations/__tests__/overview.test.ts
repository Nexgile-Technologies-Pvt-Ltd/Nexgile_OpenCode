/**
 * LRN-1 without a database: the months the figures and the lists use, what is left of a month's limit, which automations are a line's
 * and in which order, and the first thing a line misses.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_BAR_DAYS, AUTOMATION_LINE_NEEDS, AUTOMATION_LINES, AutomationRestrictions, narrowestRestrictions } from '@nexgile/platform-client'
import { IDEA_TO_CODE_LINES, LINE_NEEDS } from '@nexgile/spec-model/automations/lines'
import { isApiError } from '../../http/errors.ts'
import { automationsOf, missingOf } from '../lines.ts'
import { askedMonth, firstBarDay, monthsOf } from '../overview.ts'
import { monthRoom, startOfUtcMonth } from '../rules.ts'
import type { AutomationRow } from '../store.ts'

const at = (iso: string) => Date.parse(iso)

test('the lists of the client are those of the lines', () => {
  expect([...AUTOMATION_LINES]).toEqual([...IDEA_TO_CODE_LINES])
  expect([...AUTOMATION_LINE_NEEDS]).toEqual([...LINE_NEEDS])
})

describe('months are calendar months in UTC', () => {
  test('this one, the one before and the start of the next, over the turn of a year', () => {
    expect(monthsOf(at('2027-01-01T00:00:00.000Z'))).toEqual({
      month: '2027-01',
      before: '2026-12',
      start: new Date('2027-01-01T00:00:00Z'),
      startBefore: new Date('2026-12-01T00:00:00Z'),
      next: new Date('2027-02-01T00:00:00Z'),
    })
    expect(monthsOf(at('2026-12-31T23:59:59.999Z'))).toMatchObject({ month: '2026-12', before: '2026-11', next: new Date('2027-01-01T00:00:00Z') })
    // the 31st: the month before has fewer days
    expect(monthsOf(at('2027-03-31T12:00:00Z')).before).toBe('2027-02')
    expect(startOfUtcMonth(new Date('2027-03-31T12:00:00Z'), -1)).toEqual(new Date('2027-02-01T00:00:00Z'))
  })

  test('a list takes this month and the twelve before it, no other', () => {
    const now = at('2026-12-28T10:00:00Z')
    expect(askedMonth(undefined, now)).toEqual({ month: '2026-12', start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') })
    expect(askedMonth('2025-12', now).month).toBe('2025-12')
    for (const month of ['2025-11', '2027-01', '2020-01']) {
      let refused: unknown
      try {
        askedMonth(month, now)
      } catch (err) {
        refused = err
      }
      expect(isApiError(refused) && refused.code).toBe('validation_failed')
    }
  })

  test('the bars end with today', () => {
    expect(firstBarDay(at('2026-12-28T23:59:00Z'))).toEqual(new Date('2026-12-15T00:00:00Z'))
    expect((at('2026-12-28T00:00:00Z') - firstBarDay(at('2026-12-28T00:00:00Z')).getTime()) / 86_400_000).toBe(AUTOMATION_BAR_DAYS - 1)
  })
})

describe('what is left of a month', () => {
  test('a run may cost what one run may, and no more than what is left', () => {
    expect(monthRoom(20, 0, 1)).toBe(1)
    expect(monthRoom(20, 19.4, 1)).toBe(0.6)
    expect(monthRoom(1, 0, 1)).toBe(1)
    // no cent is lost to the numbers of the machine
    expect(monthRoom(0.3, 0.1, 1)).toBe(0.2)
  })

  test('less than a tenth of a run is nothing: a run that starts with it is stopped halfway', () => {
    expect(monthRoom(20, 19.9, 1)).toBe(0.1)
    expect(monthRoom(20, 19.91, 1)).toBeNull()
    expect(monthRoom(20, 20, 1)).toBeNull()
    expect(monthRoom(20, 31, 1)).toBeNull()
    expect(monthRoom(0.05, 0.045, 0.05)).toBeNull()
  })

  test('narrowing the restrictions keeps the limit of the month, and a taken-away one is gone', () => {
    const r = (n?: number) => AutomationRestrictions.parse(n === undefined ? {} : { maxCostUsdPerMonth: n })
    expect(narrowestRestrictions(r(), r(20)).maxCostUsdPerMonth).toBe(20)
    expect(narrowestRestrictions(r(20), r(50)).maxCostUsdPerMonth).toBe(50)
    expect('maxCostUsdPerMonth' in narrowestRestrictions(r(20), r())).toBe(false)
    for (const wrong of [0, -1, 100_001, Number.NaN, '20', null]) expect(AutomationRestrictions.safeParse({ maxCostUsdPerMonth: wrong }).success).toBe(false)
  })
})

describe('the automations of a line', () => {
  const row = (id: string, o: Partial<AutomationRow> = {}): AutomationRow =>
    ({
      id,
      enabled: true,
      pausedReason: null,
      recommendedId: null,
      triggers: [{ type: 'feedback_created' }],
      action: { type: 'agent_prompt', instructions: 'x', tools: {}, skill: 'triage-feedback' },
      restrictions: AutomationRestrictions.parse({}),
      ...o,
    }) as AutomationRow

  test('those that are on first, then the Recommended one, then the oldest; a paused one is not on', () => {
    const rows = [
      row('own-off', { enabled: false }),
      row('recommended-off', { enabled: false, recommendedId: 'triage-feedback' }),
      row('own-paused', { pausedReason: 'failing' }),
      row('own-on'),
      row('other', { triggers: [{ type: 'release_frozen' }] }),
    ]
    expect(automationsOf('sort', rows).map((a) => a.id)).toEqual(['own-on', 'recommended-off', 'own-off', 'own-paused'])
    expect(automationsOf('weekly', rows)).toEqual([])
  })
})

describe('the first thing a line misses', () => {
  const repository = { repositoryId: 'r', fullName: 'acme/shop', pushes: true }
  const all = { connected: [repository], workspace: true, ai: true }

  test('nothing when all is there', () => {
    for (const line of IDEA_TO_CODE_LINES) expect(missingOf(line, all)).toBeNull()
  })

  test('a new project has nothing yet: each line names one thing', () => {
    const none = { connected: [], workspace: false, ai: false }
    expect(IDEA_TO_CODE_LINES.map((line) => missingOf(line, none))).toEqual(['ai', 'ai', 'repository', 'repository', 'ai', 'ai'])
  })

  test('with a repository: Build it needs a workspace, comparing needs pushes and then the agent', () => {
    expect(missingOf('build', { ...all, workspace: false })).toBe('workspace')
    // it works on the workspace's own connection, not the project agent's
    expect(missingOf('build', { ...all, ai: false })).toBeNull()
    expect(missingOf('compare', { ...all, connected: [{ ...repository, pushes: false }], ai: false })).toBe('pushes')
    expect(missingOf('compare', { ...all, ai: false })).toBe('ai')
  })
})
