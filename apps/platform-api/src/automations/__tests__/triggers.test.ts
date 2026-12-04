/**
 * SAG-04 step 4 without a database: the branch globs and push payloads of the code-push trigger, the table of activity
 * verbs, the job keys, and which automations wait for a time.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_TRIGGER_TYPES } from '@nexgile/platform-client'
import { AUDIT_ACTIONS } from '../../audit/catalogue.ts'
import { AUTOMATION_ACTIVITY_EVENTS, AUTOMATION_ACTIVITY_VERBS } from '../triggers/activity.ts'
import { branchMatches, pushedBranch } from '../triggers/code-push.ts'
import { debounceAfterRunKey, debounceDue, debounceKey, eventKey, pushKey, scheduleKey, waitsForTime } from '../triggers/queue.ts'

const SHA = '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c'

describe('branch globs', () => {
  test('exact names, * within a segment, ** across segments, ? one character', () => {
    const cases: Array<[string, string, boolean]> = [
      ['main', 'main', true],
      ['main', 'main2', false],
      ['main', 'feature/main', false],
      ['release/*', 'release/1.2', true],
      ['release/*', 'release/1.2/hotfix', false],
      ['release/**', 'release/1.2/hotfix', true],
      ['feature/*', 'feature/x', true],
      ['feature/*', 'main', false],
      ['v?.x', 'v1.x', true],
      ['v?.x', 'v10.x', false],
      ['v?.x', 'v1-x', false],
      ['*', 'main', true],
      ['*', 'feature/x', false],
      ['**', 'feature/x', true],
      ['a.b', 'axb', false],
      ['hot-fix', 'hot-fix', true],
    ]
    expect(cases.map(([g, b]) => [g, b, branchMatches(g, b)])).toEqual(cases)
  })
})

describe('push payloads', () => {
  test('a branch push: its name, commit and the default branch GitHub names', () => {
    expect(pushedBranch({ ref: 'refs/heads/feature/x', after: SHA, repository: { default_branch: 'main' } })).toEqual({ branch: 'feature/x', commit: SHA, defaultBranch: 'main' })
  })

  test('a tag, a deleted branch and anything else are not pushes to a branch', () => {
    expect(pushedBranch({ ref: 'refs/tags/v1', after: SHA })).toBeNull()
    expect(pushedBranch({ ref: 'refs/heads/main', after: '0'.repeat(40), deleted: true })).toBeNull()
    expect(pushedBranch(null)).toBeNull()
    expect(pushedBranch('push')).toBeNull()
    expect(pushedBranch({ ref: 42 })).toBeNull()
  })

  test('a commit that is not 40 hex characters is not kept', () => {
    expect(pushedBranch({ ref: 'refs/heads/main', after: 'not-a-sha' })?.commit).toBeNull()
    expect(pushedBranch({ ref: 'refs/heads/main', after: SHA.toUpperCase() })?.commit).toBeNull()
  })
})

describe('activity verbs', () => {
  test('every event trigger reads at least one verb; schedule, once and code push read none', () => {
    const covered = new Set(Object.values(AUTOMATION_ACTIVITY_EVENTS))
    expect(AUTOMATION_TRIGGER_TYPES.filter((t) => !covered.has(t))).toEqual(['schedule', 'once', 'code_push'])
  })

  test('every verb is a specs event of the audit catalogue', () => {
    expect(AUTOMATION_ACTIVITY_VERBS.filter((v) => !(v in AUDIT_ACTIONS))).toEqual([])
  })
})

describe('job keys', () => {
  test('one key per automation and due time, activity row, delivery, and document minute', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c99'
    expect(scheduleKey(id, new Date('2026-12-07T03:30:00Z'))).toBe(`automation-schedule:${id}:2026-12-07T03:30:00.000Z`)
    expect(eventKey(id, '1042')).toBe(`automation-event:${id}:1042`)
    expect(pushKey(id, 'd-1')).toBe(`automation-push:${id}:d-1`)
    expect(debounceAfterRunKey(id, id, new Date('2026-12-07T03:30:00Z'))).toBe(`automation-debounce:${id}:${id}:after:${Date.parse('2026-12-07T03:30:00Z')}`)
    for (const k of [scheduleKey(id, new Date()), eventKey(id, '9'.repeat(19)), debounceKey(id, id, new Date()), debounceAfterRunKey(id, id, new Date())]) expect(k.length).toBeLessThanOrEqual(300)
  })

  test('a quiet period ending within a minute is one job at the end of that minute, which finds it over', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c99'
    const at = (s: string) => new Date(`2026-12-07T03:${s}Z`)
    expect(debounceDue(at('30:05')).toISOString()).toBe(at('31:00').toISOString())
    expect(debounceDue(at('30:55')).toISOString()).toBe(at('31:00').toISOString())
    expect(debounceDue(at('31:00')).toISOString()).toBe(at('31:00').toISOString())
    expect(debounceDue(at('31:00.001')).toISOString()).toBe(at('32:00').toISOString())
    expect(debounceKey(id, id, debounceDue(at('30:05')))).toBe(debounceKey(id, id, debounceDue(at('30:55'))))
    expect(debounceKey(id, id, debounceDue(at('31:01')))).not.toBe(debounceKey(id, id, debounceDue(at('30:55'))))
  })
})

describe('waitsForTime', () => {
  const base = { enabled: true, pausedReason: null, nextRunAt: new Date(), trigger: { type: 'schedule' as const, cron: '0 9 * * *', timezone: 'UTC' } }
  test('on, not paused, a schedule or once with a time', () => {
    expect(waitsForTime(base)).toBe(true)
    expect(waitsForTime({ ...base, trigger: { type: 'once', runAt: '2026-12-07T03:30:00Z' } })).toBe(true)
    expect(waitsForTime({ ...base, enabled: false })).toBe(false)
    expect(waitsForTime({ ...base, pausedReason: 'failing' })).toBe(false)
    expect(waitsForTime({ ...base, nextRunAt: null })).toBe(false)
    expect(waitsForTime({ ...base, trigger: { type: 'knowledge_file_added' } })).toBe(false)
  })
})
