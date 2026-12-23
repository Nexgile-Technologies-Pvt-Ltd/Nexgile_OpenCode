/**
 * The pure rules of workspace access (PLT-07 step 1, D11): the role that applies, the caller's access level, the
 * registered `workspace` resolver and activity rule, and PLT-04's member-removed hook registry. The routes, the
 * resolver against PostgreSQL and the hooks are in test/workspaces.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { activityVisibilityTypes } from '../../audit/activity.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { defaultResourceGrants } from '../../authz/authorize.ts'
import { registerOnMemberRemoved, runMemberRemovedHooks, type MemberRemoved } from '../orgs/hooks.ts'
import { effectiveRole, WORKSPACE_ACCESS_CHANNEL, workspaceGrantResolver } from './access.ts'
import { accessLevel } from './store.ts'

describe('effectiveRole', () => {
  test('an editor who is an organisation viewer counts as a viewer; owners and viewers keep their role', () => {
    expect(effectiveRole('editor', 'viewer')).toBe('viewer')
    for (const orgRole of ['owner', 'admin', 'editor'] as const) expect(effectiveRole('editor', orgRole)).toBe('editor')
    for (const orgRole of ['owner', 'admin', 'editor', 'viewer'] as const) {
      expect(effectiveRole('owner', orgRole)).toBe('owner')
      expect(effectiveRole('viewer', orgRole)).toBe('viewer')
    }
  })

  test('no row or no membership is no role', () => {
    expect(effectiveRole(null, 'owner')).toBeNull()
    expect(effectiveRole('owner', null)).toBeNull()
    expect(effectiveRole(null, null)).toBeNull()
  })
})

describe('accessLevel', () => {
  test('the workspace role first (capped), else manage for organisation owners and admins, else nothing', () => {
    expect(accessLevel('editor', 'viewer')).toBe('viewer')
    expect(accessLevel('editor', 'admin')).toBe('editor')
    expect(accessLevel(null, 'owner')).toBe('manage')
    expect(accessLevel(null, 'admin')).toBe('manage')
    expect(accessLevel(null, 'editor')).toBeNull()
    expect(accessLevel(null, 'viewer')).toBeNull()
  })
})

describe('registrations', () => {
  test('the workspace resolver and activity rule are registered once, at import', () => {
    expect(defaultResourceGrants.get('workspace')).toBe(workspaceGrantResolver)
    expect(activityVisibilityTypes()).toContain('workspace')
    expect(WORKSPACE_ACCESS_CHANNEL).toMatch(/^[a-z][a-z0-9_]{0,62}$/)
  })

  test('the resolver answers 404 (null) for an id that is not a UUID without asking the database', async () => {
    const tx = { named: () => () => Promise.reject(new Error('no query expected')) } as unknown as OrgTx
    expect(await workspaceGrantResolver.resolve(tx, { kind: 'user', userId: '01a2273d-97a2-7000-9e62-918f72541c81', sessionId: 's' }, { type: 'workspace', id: "x' or 1=1", orgId: 'o' })).toBeNull()
  })
})

describe('onMemberRemoved hooks (PLT-04)', () => {
  const event: MemberRemoved = {
    orgId: 'o',
    userId: 'u',
    name: null,
    role: 'editor',
    reason: 'left',
    actor: { userId: 'u', requestId: 'r', ip: '127.0.0.1', userAgent: null },
    at: new Date(0),
    audit: {} as AuditSink,
  }
  const tx = {} as OrgTx

  test('run in registration order in the given transaction; a name is registered once; the remover removes it', async () => {
    const calls: string[] = []
    const removeA = registerOnMemberRemoved('unit.a', async (t, e) => {
      expect(t).toBe(tx)
      calls.push(`a:${e.userId}`)
    })
    const removeB = registerOnMemberRemoved('unit.b', async () => {
      calls.push('b')
    })
    try {
      expect(() => registerOnMemberRemoved('unit.a', async () => {})).toThrow('already registered')
      await runMemberRemovedHooks(tx, event)
      expect(calls.filter((c) => c === 'a:u' || c === 'b')).toEqual(['a:u', 'b'])
    } finally {
      removeA()
      removeB()
    }
    calls.length = 0
    await runMemberRemovedHooks(tx, event)
    expect(calls).toEqual([])
  })

  test('a hook that throws fails the removal, naming the hook', async () => {
    const remove = registerOnMemberRemoved('unit.broken', async () => {
      throw new Error('boom')
    })
    try {
      await expect(runMemberRemovedHooks(tx, event)).rejects.toThrow('onMemberRemoved hook "unit.broken" failed: boom')
    } finally {
      remove()
    }
  })
})
