/** WEB-16's source sign-in schemas and routes: the hosted callback, the source list and the runner's record route. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  CloudWorkspaceSource,
  CloudWorkspaceSources,
  RUNNER_MAX_BODY_BYTES,
  RUNNER_ROUTES,
  SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS,
  SourceSignInRecordRequest,
  SourceSignInRecordResponse,
} from '../src/internal/index.ts'
import { ROUTES } from '../src/routes.ts'
import {
  OAUTH_DONE_PATH,
  OAUTH_DONE_RESULTS,
  SOURCE_CALLBACK_PATH,
  SOURCE_NAME_MAX,
  SOURCE_SIGN_IN_ROUTES,
  SourceCallbackQuery,
  WORKSPACE_SOURCES_MAX,
  WorkspaceSource,
  WorkspaceSourcesResponse,
} from '../src/schemas/source-sign-ins.ts'

const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
const USER = '0195d8a4-6c1e-7a00-8000-000000000001'
const record = { stateHash: hash('state-1'), flowId: 'flow-1', sourceSlug: 'fake-docs', userId: USER, expiresAt: '2026-12-01T10:05:00.000Z' }

describe('routes', () => {
  test("besides the authorization server's (HND-06) only this callback and that of the systems the agent asks are under /api/v1/oauth/: a session 303 redirect (no session still redirects)", () => {
    const r = ROUTES['sourceSignIns.callback']
    expect(r).toBe(SOURCE_SIGN_IN_ROUTES['sourceSignIns.callback'])
    expect([r.method, r.path, r.status, r.auth, r.scope]).toEqual(['GET', '/api/v1/oauth/source-callback', 303, 'session', 'user'])
    expect(r.response).toEqual({ kind: 'redirect' })
    expect(SOURCE_CALLBACK_PATH).toBe(r.path)
    expect(OAUTH_DONE_PATH).toBe('/oauth/done')
    expect(Object.values(ROUTES).filter((x) => x.path.startsWith('/api/v1/oauth/') && !x.id.startsWith('oauth.')).map((x) => x.id).sort()).toEqual(['sourceSignIns.callback', 'specs.systems.callback'])
    const { method, status, auth, scope, response } = ROUTES['specs.systems.callback']
    expect([method, status, auth, scope, response]).toEqual([r.method, r.status, r.auth, r.scope, r.response])
  })

  test('the source list is an organisation route of a workspace for signed-in people', () => {
    const r = ROUTES['sourceSignIns.listSources']
    expect([r.method, r.path, r.auth, r.scope]).toEqual(['GET', '/api/v1/orgs/:orgId/workspaces/:workspaceId/sources', 'session', 'org'])
  })

  test('the runner records a sign-in on the internal listener with its session token', () => {
    const r = RUNNER_ROUTES['runner.sourceSignIns.create']
    expect(ROUTES['runner.sourceSignIns.create']).toBe(r)
    expect([r.method, r.path, r.status, r.auth, r.scope, r.idempotency, r.maxBodyBytes]).toEqual([
      'POST',
      '/internal/v1/runner/source-sign-ins',
      201,
      'runner',
      'none',
      'supported',
      RUNNER_MAX_BODY_BYTES,
    ])
  })

  test('results of /oauth/done, which the web app words (web.sourceOAuth.done.<result>)', () => {
    expect([...OAUTH_DONE_RESULTS]).toEqual(['ok', 'denied', 'error', 'expired', 'wrong_account', 'forbidden', 'signed_out', 'workspace_unavailable'])
  })
})

describe('the callback query', () => {
  test("keeps code, state and error, and drops a provider's own parameters instead of refusing them", () => {
    const q = SourceCallbackQuery.parse({ code: 'c', state: 's', scope: 'openid', session_state: 'x', iss: 'https://login.example', authuser: '0' })
    // the issuer is looked at for a person's own sign-in at a source (CTL-7, RFC 9207)
    expect(q).toEqual({ code: 'c', state: 's', iss: 'https://login.example' })
    expect(SourceCallbackQuery.parse({ error: 'access_denied', error_description: 'The user denied', state: 's' })).toEqual({ error: 'access_denied', error_description: 'The user denied', state: 's' })
    expect(SourceCallbackQuery.parse({})).toEqual({})
  })

  test('every field has a limit', () => {
    expect(SourceCallbackQuery.safeParse({ code: 'c'.repeat(4096) }).success).toBe(true)
    expect(SourceCallbackQuery.safeParse({ code: 'c'.repeat(4097) }).success).toBe(false)
    expect(SourceCallbackQuery.safeParse({ state: 's'.repeat(2049) }).success).toBe(false)
    expect(SourceCallbackQuery.safeParse({ error: 'e'.repeat(257) }).success).toBe(false)
    expect(SourceCallbackQuery.safeParse({ error_description: 'd'.repeat(2049) }).success).toBe(false)
    expect(SourceCallbackQuery.safeParse({ code: '' }).success).toBe(false)
  })
})

describe('the source list', () => {
  const source = { slug: 'fake-docs', name: 'Docs', type: 'mcp', enabled: true, connectionStatus: 'connected' } as const

  test('a list, or null with workspace_stopped', () => {
    expect(WorkspaceSourcesResponse.parse({ sources: [source] })).toEqual({ sources: [source] })
    expect(WorkspaceSourcesResponse.parse({ sources: [] })).toEqual({ sources: [] })
    expect(WorkspaceSourcesResponse.parse({ sources: null, reason: 'workspace_stopped' })).toEqual({ sources: null, reason: 'workspace_stopped' })
    expect(WorkspaceSourcesResponse.safeParse({ sources: null }).success).toBe(false)
    expect(WorkspaceSourcesResponse.safeParse({ sources: [source], reason: 'workspace_stopped' }).success).toBe(false)
  })

  test('a source carries no URL, header or credential: any other key is refused', () => {
    for (const extra of [{ url: 'https://mcp.example/mcp' }, { headers: { authorization: 'Bearer x' } }, { credential: 'x' }, { mcp: { url: 'https://x' } }]) {
      expect(WorkspaceSource.safeParse({ ...source, ...extra }).success).toBe(false)
    }
    expect(WorkspaceSource.safeParse({ ...source, connectionStatus: undefined }).success).toBe(true)
    expect(WorkspaceSource.safeParse({ ...source, connectionStatus: 'linked' }).success).toBe(false)
    expect(WorkspaceSource.safeParse({ ...source, type: 'stdio' }).success).toBe(false)
  })

  test('slugs as the engine names folders, names of at most 200 characters, at most 500 sources', () => {
    expect(WorkspaceSource.safeParse({ ...source, slug: 'Fake Docs' }).success).toBe(false)
    expect(WorkspaceSource.safeParse({ ...source, slug: '../x' }).success).toBe(false)
    expect(WorkspaceSource.safeParse({ ...source, name: 'n'.repeat(SOURCE_NAME_MAX) }).success).toBe(true)
    expect(WorkspaceSource.safeParse({ ...source, name: 'n'.repeat(SOURCE_NAME_MAX + 1) }).success).toBe(false)
    const many = Array.from({ length: WORKSPACE_SOURCES_MAX + 1 }, (_, i) => ({ ...source, slug: `s-${i}` }))
    expect(WorkspaceSourcesResponse.safeParse({ sources: many.slice(0, WORKSPACE_SOURCES_MAX) }).success).toBe(true)
    expect(WorkspaceSourcesResponse.safeParse({ sources: many }).success).toBe(false)
  })

  test("the runner's channel answers the same schema", () => {
    expect(CloudWorkspaceSource).toBe(WorkspaceSource)
    expect(CloudWorkspaceSources.parse({ sources: [source] })).toEqual({ sources: [source] })
    expect(CloudWorkspaceSources.safeParse({ sources: [source], extra: 1 }).success).toBe(false)
  })
})

describe("the runner's record", () => {
  test('the SHA-256 of the state (base64url, 43 characters), never the state', () => {
    expect(SourceSignInRecordRequest.parse(record)).toEqual(record)
    expect(SourceSignInRecordRequest.safeParse({ ...record, stateHash: 'state-1' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, stateHash: createHash('sha256').update('s').digest('hex') }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, stateHash: `${record.stateHash}=` }).success).toBe(false)
  })

  test('no other key (a raw state or a code), a person id and an expiry with its offset', () => {
    expect(SourceSignInRecordRequest.safeParse({ ...record, state: 'state-1' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, code: 'c' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, userId: 'person' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, expiresAt: '2026-12-01 10:05' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, expiresAt: '2026-12-01T15:35:00+05:30' }).success).toBe(true)
    expect(SourceSignInRecordRequest.safeParse({ ...record, flowId: 'flow/1' }).success).toBe(false)
    expect(SourceSignInRecordRequest.safeParse({ ...record, sourceSlug: 'Docs' }).success).toBe(false)
  })

  test('answers { recorded: true } only; a sign-in lives at most 10 minutes', () => {
    expect(SourceSignInRecordResponse.parse({ recorded: true })).toEqual({ recorded: true })
    expect(SourceSignInRecordResponse.safeParse({ recorded: true, stateHash: record.stateHash }).success).toBe(false)
    expect(SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS).toBe(600)
  })
})
