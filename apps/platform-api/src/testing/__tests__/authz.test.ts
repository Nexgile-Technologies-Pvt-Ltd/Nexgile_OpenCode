/**
 * TST-1 step 2: the rights of the Tests module per project role, and what a token's scopes leave of them.
 */
import { describe, expect, test } from 'bun:test'
import { TESTS_ACTIONS } from '@nexgile/platform-client'
import { RESOURCE_ONLY_ACTION_NAMES } from '../../authz/actions.ts'
import { scopesCover } from '../../authz/scopes.ts'
import type { Principal } from '../../http/context.ts'
import type { SpecsRole } from '../../specs/authz.ts'
import { narrowedTestsActions, testsActionsOf } from '../authz.ts'

const USER = '01a2273d-97a2-7000-9e62-918f72541c01'

/** The table of the story (docs/specs/roles.md#tests). */
const TABLE: Record<SpecsRole, string[]> = {
  owner: ['tests.read', 'tests.comment', 'tests.write', 'tests.manage'],
  admin: ['tests.read', 'tests.comment', 'tests.write', 'tests.manage'],
  editor: ['tests.read', 'tests.comment', 'tests.write'],
  commenter: ['tests.read', 'tests.comment'],
  viewer: ['tests.read'],
}

const session: Principal = { kind: 'user', userId: USER, sessionId: 's1' }
const token = (scopes: string[]): Principal => ({ kind: 'api_token', tokenId: 't1', orgId: 'o1', tokenKind: 'personal', userId: USER, scopes, serviceRole: null })
const oauth = (scopes: string[]): Principal => ({ kind: 'oauth', userId: USER, clientId: 'c', clientName: 'Claude Code', grantId: 'g', scopes, resource: 'https://x/mcp', expiresAt: 0 })

describe('testsActionsOf', () => {
  for (const [role, actions] of Object.entries(TABLE) as Array<[SpecsRole, string[]]>) {
    test(`${role}: ${actions.join(', ')}`, () => {
      expect([...(testsActionsOf(role) ?? [])].sort() as string[]).toEqual([...actions].sort())
    })
  }

  test('no role on the project: nothing (the resolver answers 404)', () => {
    expect(testsActionsOf(null)).toBeNull()
  })

  test('the four actions are resource-only actions of PLT-04', () => {
    for (const a of TESTS_ACTIONS) expect(RESOURCE_ONLY_ACTION_NAMES as readonly string[]).toContain(a)
  })
})

describe('narrowedTestsActions', () => {
  const owner = testsActionsOf('owner')

  test('a session keeps every action of its role', () => {
    expect([...(narrowedTestsActions(session, owner) ?? [])].sort() as string[]).toEqual([...TABLE.owner].sort())
  })

  test('specs:read keeps reading only', () => {
    expect([...(narrowedTestsActions(token(['specs:read']), owner) ?? [])]).toEqual(['tests.read'])
  })

  test('specs:write keeps writing and commenting, never deleting', () => {
    expect([...(narrowedTestsActions(token(['specs:write']), owner) ?? [])].sort()).toEqual(['tests.comment', 'tests.write'])
    expect([...(narrowedTestsActions(token(['specs:read', 'specs:write']), owner) ?? [])].sort()).toEqual(['tests.comment', 'tests.read', 'tests.write'])
  })

  test('OAuth scopes narrow the same way', () => {
    expect([...(narrowedTestsActions(oauth(['specs:read']), owner) ?? [])]).toEqual(['tests.read'])
  })

  test('a token without a specs scope keeps nothing', () => {
    expect([...(narrowedTestsActions(token(['org:read', 'members:write']), owner) ?? [])]).toEqual([])
  })

  test('a scope never adds what the role lacks', () => {
    expect([...(narrowedTestsActions(token(['specs:read', 'specs:write']), testsActionsOf('viewer')) ?? [])]).toEqual(['tests.read'])
  })

  test('no role stays no role', () => {
    expect(narrowedTestsActions(token(['specs:read']), null)).toBeNull()
  })

  test('no scope covers tests.manage', () => {
    for (const scope of ['specs:read', 'specs:write', 'org:read', 'members:write', 'feedback:write']) expect(scopesCover([scope], 'tests.manage')).toBe(false)
  })
})
