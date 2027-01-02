/**
 * The pure rules of workspace access (PLT-07 step 1, D11): the caller's access level (what a place opens: `placeIn`
 * of the client and its tests), the registered `workspace` resolver and activity rule, and PLT-04's member-removed hook registry. The routes, the
 * resolver against PostgreSQL and the hooks are in test/workspaces.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { placeIn } from '@nexgile/platform-client'
import { activityVisibilityTypes } from '../../audit/activity.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { defaultResourceGrants } from '../../authz/authorize.ts'
import { registerOnMemberRemoved, runMemberRemovedHooks, type MemberRemoved } from '../orgs/hooks.ts'
import { mayNotThere, WORKSPACE_ACCESS_CHANNEL, workspaceGrantResolver } from './access.ts'
import { accessLevel } from './store.ts'

describe('accessLevel', () => {
  test('the workspace role first (capped), else manage for organisation owners and admins, else nothing', () => {
    expect(accessLevel('editor', { role: 'viewer' })).toBe('viewer')
    expect(accessLevel('editor', { role: 'admin' })).toBe('editor')
    expect(accessLevel(null, { role: 'owner' })).toBe('manage')
    expect(accessLevel(null, { role: 'admin' })).toBe('manage')
    expect(accessLevel(null, { role: 'editor' })).toBeNull()
    expect(accessLevel(null, { role: 'viewer' })).toBeNull()
  })
})

describe('mayNotThere', () => {
  const ASK = "Only the workspace's owner and its editors can start work in it."
  const said = (...[role, who]: Parameters<typeof placeIn>) => {
    const { code, message, details } = mayNotThere(placeIn(role, who), 'cowork.threads.start', ASK)
    return { code, message, details }
  }
  const noRight = { code: 'forbidden', message: 'Your roles in the organisation do not have a right that this needs (cowork.threads.start).', details: { right: 'cowork.threads.start' } } as const

  test('whoever works there and lacks the right hears which one, the owner of the workspace too', () => {
    const merges = { role: 'viewer', rights: ['cowork.comment', 'cowork.merge'], roles: 1 } as never
    for (const role of ['editor', 'owner'] as const) expect([role, said(role, merges)]).toEqual([role, noRight])
  })
  test('whoever only looks on there, or has no place, hears who works there', () => {
    expect(said('viewer', { role: 'editor' } as never)).toEqual({ code: 'forbidden', message: ASK, details: { workspaceRole: 'viewer' } })
    expect(said(null, { role: 'editor' } as never)).toEqual({ code: 'forbidden', message: ASK, details: { workspaceRole: null } })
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
