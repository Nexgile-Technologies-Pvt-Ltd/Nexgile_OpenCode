/** SCP-4.1: what the release schemas take and refuse, and the routes' rights. */
import { describe, expect, test } from 'bun:test'
import { CreateReleaseBody, DeleteReleaseBody, RELEASE_LIMITS, RELEASE_ROLES, ReleaseName, ReleaseNote, ReleaseRepositoryInput, ReleaseScope, SPECS_RELEASES_ROUTES, UpdateReleaseBody } from '../src/index.ts'

const id = '01a2273d-97a2-7000-9e62-918f72541c90'

describe('names, notes and reasons', () => {
  test('one line of 1 to 100 characters in any script, trimmed; no control or direction-changing characters', () => {
    for (const ok of ['June', ' June ', '東京 2.0', 'مرحلة ١', '😀', 'x'.repeat(RELEASE_LIMITS.nameChars)]) expect(ReleaseName.safeParse(ok).success).toBe(true)
    expect(ReleaseName.parse('  June  ')).toBe('June')
    for (const bad of ['', '   ', 'a\nb', 'a\u0000', 'a\u202eb', 'x'.repeat(RELEASE_LIMITS.nameChars + 1), 3, null]) expect(ReleaseName.safeParse(bad).success).toBe(false)
  })
  test('a note takes lines and may be empty; a reason may not', () => {
    expect(ReleaseNote.parse(' one\ntwo\t ')).toBe('one\ntwo')
    expect(ReleaseNote.parse('')).toBe('')
    expect(ReleaseNote.safeParse('a\u0007').success).toBe(false)
    expect(DeleteReleaseBody.safeParse({ reason: ' ' }).success).toBe(false)
    expect(DeleteReleaseBody.safeParse({ reason: 'Because' }).success).toBe(true)
    expect(DeleteReleaseBody.safeParse({}).success).toBe(false)
  })
})

describe('repositories and scopes', () => {
  const ref = (refType: string, value: string) => ReleaseRepositoryInput.safeParse({ repositoryId: id, refType, ref: value }).success
  test('a branch, a tag or a commit as git names them', () => {
    for (const [type, value] of [['branch', 'main'], ['branch', 'feature/ünï-1'], ['tag', 'v2.0.1+build'], ['commit', 'abcdef1'], ['commit', 'a'.repeat(64)]] as const) expect([value, ref(type, value)]).toEqual([value, true])
    for (const [type, value] of [['branch', ''], ['branch', 'a b'], ['branch', '-x'], ['tag', 'a..b'], ['tag', 'a:b'], ['tag', 'a?'], ['branch', 'a/'], ['branch', 'x'.repeat(256)], ['commit', 'main'], ['commit', 'abc'], ['commit', 'A'.repeat(40)], ['release', 'x']] as const)
      expect([value, ref(type, value)]).toEqual([value, false])
  })
  test('a scope names what it holds and nothing else', () => {
    expect(ReleaseScope.safeParse({ type: 'project' }).success).toBe(true)
    expect(ReleaseScope.safeParse({ type: 'specs', specIds: [id] }).success).toBe(true)
    for (const bad of [{ type: 'specs' }, { type: 'specs', specIds: [] }, { type: 'project', specIds: [id] }, { type: 'features', specIds: [id] }, { type: 'specs', specIds: Array(RELEASE_LIMITS.scopeIds + 1).fill(id) }]) expect(ReleaseScope.safeParse(bad).success).toBe(false)
  })
  test('dates are days', () => {
    const body = (date: unknown) => CreateReleaseBody.safeParse({ name: 'x', kind: 'release', date }).success
    expect([body('2028-02-29'), body(null), body(undefined), body('2027-02-29'), body('2027-02-01T00:00:00Z'), body('tomorrow')]).toEqual([true, true, true, false, false, false])
    expect(UpdateReleaseBody.safeParse({ name: 'x' }).success).toBe(false)
  })
})

test('reads take a token with specs:read, everything else a signed-in person; creates and freezes take an Idempotency-Key', () => {
  const routes = Object.values(SPECS_RELEASES_ROUTES) as Array<{ id: string; method: string; auth: string; scopes?: readonly string[]; idempotency?: unknown; path: string }>
  for (const r of routes) {
    expect(r.path.startsWith('/api/v1/orgs/:orgId/')).toBe(true)
    expect([r.id, r.auth, r.scopes ?? null]).toEqual(r.method === 'GET' ? [r.id, 'session_or_token', ['specs:read']] : [r.id, 'session', null])
  }
  expect(routes.filter((r) => r.idempotency === 'supported').map((r) => r.id)).toEqual(['specs.releases.create', 'specs.releases.freeze'])
  expect(RELEASE_ROLES['releases.delete']).toEqual(['owner'])
})
