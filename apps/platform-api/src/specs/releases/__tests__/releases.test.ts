/** SCP-4.1 without a database: rights per role, the policy, the phases a freeze warns about, and retention's rule for held versions. */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_RELEASE_POLICY } from '@nexgile/platform-client'
import { createWorkflowState } from '@nexgile/spec-model/flows'
import { SPECS_ROLES } from '../../authz.ts'
import { prunableVersions, type VersionFacts } from '../../versions/prune.ts'
import { registerReleaseGuard } from '../store.ts'
import { releasesActionsOf } from '../authz.ts'
import { blockedBy, cleanScope, phasesOf, refuseBlocked, releasePolicyOf } from '../scope.ts'

describe('rights', () => {
  test('every role reads, Owners and Admins write, only an Owner deletes, nobody without a role', () => {
    const of = Object.fromEntries(SPECS_ROLES.map((r) => [r, [...releasesActionsOf(r)!]]))
    expect(of).toEqual({
      owner: ['releases.read', 'releases.write', 'releases.delete'],
      admin: ['releases.read', 'releases.write'],
      editor: ['releases.read'],
      commenter: ['releases.read'],
      viewer: ['releases.read'],
    })
    expect(releasesActionsOf(null)).toBeNull()
  })
})

describe('the policy', () => {
  test('a stored policy reads key by key; anything it does not say, or says wrong, warns', () => {
    expect(releasePolicyOf({})).toEqual(DEFAULT_RELEASE_POLICY)
    for (const raw of [null, 'stop', [], 3, { openPoints: 'halt', other: 'stop' }]) expect(releasePolicyOf(raw)).toEqual(DEFAULT_RELEASE_POLICY)
    expect(releasePolicyOf({ openPoints: 'stop' })).toEqual({ pendingSuggestions: 'warn', openPoints: 'stop', unapprovedPhases: 'warn' })
  })

  test('only a warning that is a stop and has something to count blocks', () => {
    const policy = { pendingSuggestions: 'stop', openPoints: 'warn', unapprovedPhases: 'stop' } as const
    expect(blockedBy(policy, { pendingSuggestions: 0, openPoints: 9, unapprovedPhases: 0 })).toEqual([])
    expect(blockedBy(policy, { pendingSuggestions: 2, openPoints: 9, unapprovedPhases: 1 })).toEqual(['pendingSuggestions', 'unapprovedPhases'])
    expect(() => refuseBlocked(policy, { pendingSuggestions: 0, openPoints: 9, unapprovedPhases: 0 })).not.toThrow()
    let thrown: unknown
    try {
      refuseBlocked(policy, { pendingSuggestions: 2, openPoints: 9, unapprovedPhases: 0 })
    } catch (err) {
      thrown = err
    }
    expect(thrown).toMatchObject({ code: 'release_blocked', details: { blockedBy: ['pendingSuggestions'], pendingSuggestions: 2 } })
  })
})

describe('scope and phases', () => {
  test('a scope is stored with each id once, in its order', () => {
    expect(cleanScope({ type: 'specs', specIds: ['b', 'a', 'b'] })).toEqual({ type: 'specs', specIds: ['b', 'a'] })
    expect(cleanScope({ type: 'features', featureIds: ['b', 'b'] })).toEqual({ type: 'features', featureIds: ['b'] })
    expect(cleanScope({ type: 'project' })).toEqual({ type: 'project' })
  })

  test('the phases of each flow with their approvals; a Quick spec and a state that does not read have none', () => {
    const state = createWorkflowState('design-first')
    state.approvals.design = { approvedAt: new Date().toISOString() }
    expect(phasesOf(state)).toEqual([{ phase: 'design', approved: true }, { phase: 'requirements', approved: false }, { phase: 'tasks', approved: false }])
    expect(phasesOf(createWorkflowState('bugfix')).map((p) => p.phase)).toEqual(['bugfix', 'design', 'tasks'])
    expect(phasesOf(createWorkflowState('quick'))).toEqual([])
    for (const broken of [null, {}, 'x', { flow: 'unknown' }]) expect(phasesOf(broken)).toEqual([])
  })
})

test('retention: a held version is never taken, and does not count as the last one of its hour', () => {
  const now = new Date('2026-12-22T12:00:00Z')
  const hour = new Date('2026-11-01T10:00:00Z').getTime()
  const v = (id: string, minute: number, held = false): VersionFacts => ({ id, documentId: 'd', kind: 'auto', named: false, createdAt: new Date(hour + minute * 60_000), restoredFromVersionId: null, held })
  // the last of its hour is held: the hour still keeps its last one that is not
  expect([...prunableVersions([v('a', 1), v('b', 2), v('c', 3, true)], now)]).toEqual(['a'])
  expect([...prunableVersions([v('a', 1), v('b', 2), v('c', 3)], now)].sort()).toEqual(['a', 'b'])
  // over the cap per document as well
  const cfg = { keepAllDays: 365, keepHourlyDays: 730, maxPerDocument: 1 }
  expect([...prunableVersions([v('a', 1, true), v('b', 2), v('c', 3)], now, cfg)]).toEqual(['b'])
})

test('a guard is registered once under its name, and taken off by its own function', () => {
  const off = registerReleaseGuard('test.once', async () => {})
  expect(() => registerReleaseGuard('test.once', async () => {})).toThrow('registered twice')
  off()
  registerReleaseGuard('test.once', async () => {})()
})
