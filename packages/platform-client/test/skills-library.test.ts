/**
 * SAG-03 (#439): the Skills Library routes through the client, as the desktop app calls them. A publish sends the tar
 * as bytes in the route's content type and may take the route's 60 seconds; the bundle route's redirect is handed
 * back as an address, never followed (so the token never goes to the storage origin); what a desktop loads parses.
 */
import { describe, expect, test } from 'bun:test'
import { createPlatformClient, LIBRARY_BUNDLE_CONTENT_TYPE, LibrarySkillList, PlatformApiError } from '@nexgile/platform-client'
import { apiError, json, ORG } from './helpers.ts'

const BASE = 'https://api.example.test'
const SKILL = '01934f5e-7a1b-7c3d-8e9f-0a1b2c3d4e70'
const SHA = 'a'.repeat(64)

interface Seen {
  url: string
  method: string
  headers: Headers
  body: unknown
  redirect: RequestRedirect | undefined
  signal: AbortSignal | undefined
}

/** An answer after `ms`, or the abort of the request's signal, as the real fetch does. */
const after = (ms: number, res: () => Response) => (s: Seen) =>
  new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(res()), ms)
    s.signal?.addEventListener('abort', () => (clearTimeout(timer), reject(s.signal?.reason)), { once: true })
  })

function client(answer: (seen: Seen, n: number) => Response | Promise<Response>, timeoutMs?: number) {
  const seen: Seen[] = []
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const s: Seen = { url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body, redirect: init.redirect, signal: init.signal ?? undefined }
    seen.push(s)
    return answer(s, seen.length - 1)
  }) as typeof globalThis.fetch
  const c = createPlatformClient({ baseUrl: BASE, auth: { type: 'token', token: 'nxa_test_token' }, fetch, retryDelaysMs: [1, 1], ...(timeoutMs ? { timeoutMs } : {}) })
  return { c, seen }
}

const published = {
  skill: { id: SKILL, orgId: ORG, name: 'release-notes', description: null, state: 'active', forEveryone: false, createdBy: ORG, createdAt: '2026-12-10T00:00:00.000Z', latestVersion: 1, approvedVersion: null, pendingVersions: 1, installedForMe: false, workspaceInstalls: 0 },
  version: {
    skillId: SKILL,
    version: 1,
    sha256: SHA,
    sizeBytes: 3,
    fileCount: 1,
    scan: { files: 1, bytes: 3, counts: { high: 0, medium: 0, low: 0 }, findings: [], truncated: false, level: 'block-high' },
    review: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    publishedBy: ORG,
    publishedFrom: { kind: 'desktop', source: 'workspace' },
    publishedAt: '2026-12-10T00:00:00.000Z',
  },
}

describe('publishing a tar', () => {
  test('sends the bytes in the route content type with the token and the Idempotency-Key, and parses the answer', async () => {
    const tar = new Uint8Array([1, 2, 3])
    const { c, seen } = client(() => json(published, 201))
    const out = await c.call('skills.library.publish', { params: { orgId: ORG }, query: { source: 'workspace' } }, { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: tar }, idempotencyKey: 'publish-1' })
    expect(out.version.review).toBe('pending')
    expect(seen.length).toBe(1)
    expect([seen[0]!.method, seen[0]!.url]).toEqual(['POST', `${BASE}/api/v1/orgs/${ORG}/skills?source=workspace`])
    expect(seen[0]!.body).toBe(tar)
    expect([seen[0]!.headers.get('content-type'), seen[0]!.headers.get('authorization'), seen[0]!.headers.get('idempotency-key')]).toEqual([LIBRARY_BUNDLE_CONTENT_TYPE, 'Bearer nxa_test_token', 'publish-1'])
  })

  test('another content type is refused before any request', async () => {
    const { c, seen } = client(() => json(published, 201))
    await expect(c.call('skills.library.publish', { params: { orgId: ORG }, query: { source: 'global' } }, { rawBody: { contentType: 'application/zip', bytes: new Uint8Array([1]) } })).rejects.toThrow('rawBody does not fit the route')
    expect(seen.length).toBe(0)
  })

  test("a raw-body route may take its own time to answer (the route's 60 s), longer than the client's limit", async () => {
    const { c } = client(after(120, () => json(published, 201)), 50)
    const out = await c.call('skills.library.publish', { params: { orgId: ORG }, query: { source: 'project' } }, { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: new Uint8Array([1]) } })
    expect(out.skill.id).toBe(SKILL)
    // a JSON route keeps the client's limit
    const { c: other } = client(after(120, () => json({ skills: [] })), 50)
    const err = await other.call('skills.library.list', { params: { orgId: ORG }, query: {} }).catch((e: unknown) => e)
    expect([err instanceof PlatformApiError, (err as PlatformApiError).code]).toEqual([true, 'timeout'])
  })

  test('a refusal keeps its code and details (422 bundle_invalid with the rule)', async () => {
    const { c } = client(() => apiError('bundle_invalid', 422, { details: { rule: 'secret', file: 'config/.env', line: 3, secretRule: 'secret.aws-access-key' } }))
    const err = (await c.call('skills.library.publish', { params: { orgId: ORG }, query: { source: 'global' } }, { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: new Uint8Array([1]) } }).catch((e: unknown) => e)) as PlatformApiError
    expect([err.status, err.code, err.details]).toEqual([422, 'bundle_invalid', { rule: 'secret', file: 'config/.env', line: 3, secretRule: 'secret.aws-access-key' }])
  })
})

describe('the bundle download address', () => {
  test('answers the Location of the 302 without following it; a relative one is resolved against the base', async () => {
    const signed = 'https://objects.example.test/skill_bundle/abc?sig=xyz'
    const { c, seen } = client(() => new Response(null, { status: 302, headers: { location: signed } }))
    expect(await c.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 2 } })).toBe(signed)
    expect(seen.map((s) => [s.method, s.url, s.redirect, s.headers.get('authorization')])).toEqual([['GET', `${BASE}/api/v1/orgs/${ORG}/skills/${SKILL}/versions/2/bundle`, 'manual', 'Bearer nxa_test_token']])
    const { c: rel } = client(() => new Response(null, { status: 302, headers: { location: '/dev/objects/abc?sig=1' } }))
    expect(await rel.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 1 } })).toBe(`${BASE}/dev/objects/abc?sig=1`)
  })

  test('an error is thrown as for call (404), a 503 is retried, and a 200 or a non-http location is invalid', async () => {
    const { c } = client(() => apiError('not_found', 404))
    expect(((await c.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 1 } }).catch((e: unknown) => e)) as PlatformApiError).code).toBe('not_found')
    const { c: flaky, seen } = client((_s, n) => (n === 0 ? apiError('unavailable', 503) : new Response(null, { status: 302, headers: { location: 'https://objects.example.test/x' } })))
    expect(await flaky.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 1 } })).toBe('https://objects.example.test/x')
    expect(seen.length).toBe(2)
    const { c: ok } = client(() => json({}))
    expect(((await ok.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 1 } }).catch((e: unknown) => e)) as PlatformApiError).code).toBe('invalid_response')
    const { c: odd } = client(() => new Response(null, { status: 302, headers: { location: 'file:///etc/passwd' } }))
    expect(((await odd.redirectUrl('skills.library.bundle', { params: { orgId: ORG, skillId: SKILL, version: 1 } }).catch((e: unknown) => e)) as PlatformApiError).code).toBe('invalid_response')
  })

  test('a route that is not a GET redirect is refused', async () => {
    const { c, seen } = client(() => json({}))
    // @ts-expect-error a JSON route is not a redirect route
    await expect(c.redirectUrl('skills.library.list', { params: { orgId: ORG }, query: {} })).rejects.toThrow('redirectUrl() serves GET redirect routes only')
    expect(seen.length).toBe(0)
  })
})

describe('what a desktop app loads', () => {
  test('each skill names its id, version and SHA-256; the kill switch answers revision disabled', () => {
    expect(LibrarySkillList.parse({ revision: SHA, skills: [{ skillId: SKILL, name: 'release-notes', version: 2, sha256: SHA, sizeBytes: 3072 }] }).skills[0]!.skillId).toBe(SKILL)
    expect(LibrarySkillList.safeParse({ revision: SHA, skills: [{ name: 'release-notes', version: 2, sha256: SHA, sizeBytes: 3072 }] }).success).toBe(false)
    expect(LibrarySkillList.parse({ revision: 'disabled', skills: [] })).toEqual({ revision: 'disabled', skills: [] })
  })
})
