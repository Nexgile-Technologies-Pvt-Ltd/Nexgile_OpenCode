/**
 * PLT-05 step 5: the installation token service on an in-memory store and a scripted GitHub. What GitHub is asked
 * for (repository ids, permissions), the cache key (installation, sorted repository ids, permissions) and its renewal
 * five minutes before expiry, one call for concurrent requests, `forgetInstallation`, every refusal before GitHub,
 * the audit rows, and 1,000 cached hand-outs with a p95 under 1 ms. github-repositories.integration.ts repeats the
 * narrowing against the fake GitHub and PostgreSQL.
 */
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import type { AuditEventInput } from '../../../audit/sink.ts'
import { AppJwtSigner } from './app-jwt.ts'
import { GitHubClient, GitHubRequestError } from './client.ts'
import type { InstallationRow, RepositoryRow } from './store.ts'
import {
  GitHubInstallationUnavailableError,
  GitHubTokenRefusedError,
  InstallationTokenService,
  MAX_TOKEN_REPOSITORIES,
  TOKEN_CACHE_MAX,
  TOKEN_RENEW_BEFORE_MS,
  type InstallationTokenRequest,
  type TokenStore,
} from './tokens.ts'

const PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
const ORG = '0192f000-0000-7000-8000-000000000001'
const OTHER_ORG = '0192f000-0000-7000-8000-000000000002'
const INST = '0192f000-0000-7000-8000-0000000000a1'
const T0 = Date.UTC(2026, 10, 29, 12, 0, 0)
const HOUR = 3_600_000

const uuid = (n: number) => `0192f000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`

function world(opts: { repos?: number; granted?: Record<string, string>; expiresInMs?: number; answer?: (body: Record<string, unknown>) => Response | Promise<Response> } = {}) {
  let now = T0
  const installation: InstallationRow = {
    id: INST,
    orgId: ORG,
    provider: 'github',
    externalId: '42',
    accountLogin: 'octo-org',
    accountType: 'Organization',
    repositorySelection: 'selected',
    permissions: opts.granted ?? { metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', checks: 'write', statuses: 'read', actions: 'read' },
    suspendedAt: null,
    installedBy: null,
    createdAt: new Date(T0 - HOUR),
    removedAt: null,
  }
  const repos = new Map<string, RepositoryRow>()
  for (let i = 0; i < (opts.repos ?? 3); i++) {
    const id = uuid(0x100 + i)
    repos.set(id, {
      id,
      orgId: ORG,
      installationId: INST,
      provider: 'github',
      externalId: String(50_001 + i),
      fullName: `octo-org/repo-${i}`,
      defaultBranch: 'main',
      private: true,
      archived: false,
      htmlUrl: `https://github.test/octo-org/repo-${i}`,
      cloneUrl: `https://github.test/octo-org/repo-${i}.git`,
      pushedAt: null,
      syncedAt: new Date(T0),
      removedAt: null,
      canPush: null,
    })
  }
  // a repository of another organisation's installation
  const foreign = uuid(0x900)
  repos.set(foreign, { ...repos.values().next().value!, id: foreign, orgId: OTHER_ORG, installationId: uuid(0xb1), externalId: '60000', fullName: 'octo-big/repo-000' })
  const audits: Array<AuditEventInput<'git.token.issued'>> = []
  const lookups: string[] = []
  const store: TokenStore = {
    async lookup(orgId, installationId, repositoryIds) {
      lookups.push(orgId)
      // row-level security: only the organisation's own rows
      const inst = orgId === installation.orgId && installationId === installation.id ? installation : null
      return { installation: inst, repositories: repositoryIds.map((id) => repos.get(id)).filter((r): r is RepositoryRow => !!r && r.orgId === orgId) }
    },
    async audit(event) {
      audits.push(event)
    },
  }
  const calls: Array<{ path: string; body: Record<string, unknown>; auth: string }> = []
  let issued = 0
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ path: new URL(String(input)).pathname, body, auth: (init?.headers as Record<string, string>).authorization ?? '' })
    if (opts.answer) return opts.answer(body)
    issued += 1
    const ids = (body.repository_ids as number[] | undefined) ?? []
    return new Response(
      JSON.stringify({
        token: `ghs_unit${String(issued).padStart(32, '0')}`,
        expires_at: new Date(now + (opts.expiresInMs ?? HOUR)).toISOString(),
        permissions: body.permissions,
        repository_selection: ids.length ? 'selected' : 'all',
        repositories: ids.map((n) => ({ id: n, full_name: [...repos.values()].find((r) => r.externalId === String(n))!.fullName })),
      }),
      { status: 201, headers: { 'content-type': 'application/json' } },
    )
  }) as unknown as typeof fetch
  const client = new GitHubClient({ apiUrl: 'https://api.github.test', webUrl: 'https://github.test', fetch: fetchImpl, now: () => now })
  const signer = new AppJwtSigner(PEM, 'Iv1.unit', () => now)
  const service = new InstallationTokenService({ client, signer, store, now: () => now })
  const ids = [...repos.keys()].filter((id) => id !== foreign)
  return {
    service,
    calls,
    audits,
    lookups,
    installation,
    repos,
    ids,
    foreign,
    advance(ms: number) {
      now += ms
    },
    req: (r: Partial<InstallationTokenRequest> = {}): InstallationTokenRequest => ({ orgId: ORG, installationId: INST, permissionSet: 'runner', purpose: 'runner', ...r }),
  }
}

describe('what GitHub is asked for', () => {
  test("1 of 3 repositories: GitHub's numeric repository id and the set's permissions, with the App JWT", async () => {
    const w = world()
    const t = await w.service.installationToken(w.req({ repositoryIds: [w.ids[1]!] }))
    expect(w.calls).toEqual([
      {
        path: '/app/installations/42/access_tokens',
        body: { repository_ids: [50_002], permissions: { contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' } },
        auth: expect.stringMatching(/^Bearer eyJ/),
      },
    ])
    expect(t.repositories).toEqual(['octo-org/repo-1'])
    expect(t.expiresAt).toBe(new Date(T0 + HOUR).toISOString())
  })

  test('without repositoryIds: no repository_ids (every repository of the installation), repositories []', async () => {
    const w = world()
    const t = await w.service.installationToken(w.req({ permissionSet: 'repository_sync', purpose: 'platform' }))
    expect(w.calls[0]!.body).toEqual({ permissions: { metadata: 'read' } })
    expect(t.repositories).toEqual([])
  })

  test('explicit permissions instead of a set', async () => {
    const w = world()
    await w.service.installationToken(w.req({ permissionSet: undefined, permissions: { contents: 'read', metadata: 'read' }, repositoryIds: w.ids }))
    expect(w.calls[0]!.body).toEqual({ repository_ids: [50_001, 50_002, 50_003], permissions: { contents: 'read', metadata: 'read' } })
  })
})

describe('the cache', () => {
  test('the same repositories in another order or case, and the same permissions, are one token', async () => {
    const w = world()
    const a = await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!, w.ids[2]!] }))
    const b = await w.service.installationToken(w.req({ repositoryIds: [w.ids[2]!.toUpperCase(), w.ids[0]!, w.ids[0]!] }))
    expect(b.token).toBe(a.token)
    // explicit permissions equal to the set, in another key order, are the same key too
    const c = await w.service.installationToken(w.req({ permissionSet: undefined, permissions: { metadata: 'read', actions: 'read', statuses: 'read', checks: 'read', issues: 'write', pull_requests: 'write', contents: 'write' }, repositoryIds: [w.ids[0]!, w.ids[2]!] }))
    expect(c.token).toBe(a.token)
    expect(w.calls.length).toBe(1)
    expect(w.audits.map((e) => e.details.cached)).toEqual([false, true, true])
    expect(w.audits[1]!.details).toEqual({ provider: 'github', external_id: '42', repositories: 2, permission_set: 'runner', purpose: 'runner', cached: true })
    expect(w.audits[2]!.details.permission_set).toBe('custom')
  })

  test('other repositories, other permissions or every repository are other tokens', async () => {
    const w = world()
    const tokens = new Set<string>()
    tokens.add((await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!] }))).token)
    tokens.add((await w.service.installationToken(w.req({ repositoryIds: [w.ids[1]!] }))).token)
    tokens.add((await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!], permissionSet: 'spec_link_check', purpose: 'platform' }))).token)
    tokens.add((await w.service.installationToken(w.req({}))).token)
    expect(tokens.size).toBe(4)
    expect(w.calls.length).toBe(4)
  })

  test('kept until 5 minutes before expiry, then renewed', async () => {
    const w = world()
    const first = await w.service.installationToken(w.req())
    w.advance(HOUR - TOKEN_RENEW_BEFORE_MS - 1)
    expect((await w.service.installationToken(w.req())).token).toBe(first.token)
    w.advance(1)
    const renewed = await w.service.installationToken(w.req())
    expect(renewed.token).not.toBe(first.token)
    expect(w.calls.length).toBe(2)
    expect(w.service.cachedCount).toBe(1)
  })

  test('a token GitHub gives with less than 5 minutes left is handed out but not cached', async () => {
    const w = world({ expiresInMs: TOKEN_RENEW_BEFORE_MS - 1000 })
    const a = await w.service.installationToken(w.req())
    const b = await w.service.installationToken(w.req())
    expect(b.token).not.toBe(a.token)
    expect(w.service.cachedCount).toBe(0)
  })

  test('concurrent requests for one key share one GitHub call', async () => {
    const w = world()
    const all = await Promise.all(Array.from({ length: 20 }, () => w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!] }))))
    expect(new Set(all.map((t) => t.token)).size).toBe(1)
    expect(w.calls.length).toBe(1)
    expect(w.audits.length).toBe(20)
  })

  test('forgetInstallation drops its tokens, and a call in flight at that moment does not cache its answer', async () => {
    const w = world()
    await w.service.installationToken(w.req())
    await w.service.installationToken(w.req({ permissionSet: 'repository_sync', purpose: 'platform' }))
    expect(w.service.cachedCount).toBe(2)
    w.service.forgetInstallation(INST)
    expect(w.service.cachedCount).toBe(0)

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = world({
      answer: async () => {
        await gate
        return new Response(JSON.stringify({ token: 'ghs_slow0000000000000000000000000001', expires_at: new Date(T0 + HOUR).toISOString() }), { status: 201 })
      },
    })
    const pending = slow.service.installationToken(slow.req())
    while (slow.calls.length === 0) await Bun.sleep(1)
    // GitHub has the request; the installation is detached before it answers
    slow.service.forgetInstallation(INST)
    release()
    expect((await pending).token).toBe('ghs_slow0000000000000000000000000001')
    expect(slow.service.cachedCount).toBe(0)
  })

  test('the answer is a copy: changing it changes nothing cached', async () => {
    const w = world()
    const a = await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!] }))
    a.repositories.push('octo-org/evil')
    a.permissions.workflows = 'write'
    const b = await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!] }))
    expect(b.repositories).toEqual(['octo-org/repo-0'])
    expect(b.permissions.workflows).toBeUndefined()
  })

  test(`at most ${TOKEN_CACHE_MAX} tokens are kept; the oldest go first`, async () => {
    const w = world()
    // the cache itself, filled past its bound (10,000 distinct repository sets would need as many rows)
    const svc = w.service as unknown as { store(key: string, entry: unknown): void; cache: Map<string, unknown> }
    for (let i = 0; i < TOKEN_CACHE_MAX + 50; i++) svc.store(`k${i}`, { installationId: INST, value: { token: `t${i}`, expiresAt: '', repositories: [], permissions: {} }, expiresAtMs: T0 + HOUR, storedAt: T0 })
    expect(svc.cache.size).toBe(TOKEN_CACHE_MAX)
    expect(svc.cache.has('k0')).toBe(false)
    expect(svc.cache.has(`k${TOKEN_CACHE_MAX + 49}`)).toBe(true)
  })

  test('1,000 cached hand-outs: p95 under 1 ms', async () => {
    const w = world()
    const req = w.req({ repositoryIds: [w.ids[0]!, w.ids[1]!] })
    await w.service.installationToken(req)
    const times: number[] = []
    for (let i = 0; i < 1000; i++) {
      const started = performance.now()
      await w.service.installationToken(req)
      times.push(performance.now() - started)
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]!
    console.info(`[tokens] 1000 cached hand-outs: p50 ${times[500]!.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${times.at(-1)!.toFixed(3)} ms`)
    expect(p95).toBeLessThan(1)
    expect(w.calls.length).toBe(1)
  })
})

describe('refused before GitHub', () => {
  const cases: Array<[string, (w: ReturnType<typeof world>) => Partial<InstallationTokenRequest>, string, RegExp?]> = [
    ['workflows', () => ({ permissionSet: undefined, permissions: { workflows: 'write' } as never, purpose: 'platform' }), 'permission_not_allowed', /workflows/],
    ['statuses write (more than the App)', () => ({ permissionSet: undefined, permissions: { statuses: 'write' }, purpose: 'platform' }), 'permission_not_allowed', /registration/],
    ['a runner asking for checks write', () => ({ permissionSet: undefined, permissions: { checks: 'write' } }), 'permission_not_allowed', /runner/],
    ['the drift_check set for a runner', () => ({ permissionSet: 'drift_check' }), 'permission_not_allowed', /cannot be handed to a runner/],
    ['an unknown set', () => ({ permissionSet: 'everything' as never }), 'permission_not_allowed', /unknown permission set/],
    ['a prototype key as the set', () => ({ permissionSet: 'toString' as never }), 'permission_not_allowed', /unknown permission set/],
    ['a set and permissions', () => ({ permissions: { metadata: 'read' } }), 'permission_not_allowed', /not both/],
    ['no permission', () => ({ permissionSet: undefined, permissions: {} }), 'permission_not_allowed', /no permission/],
    ['an empty repository list', () => ({ repositoryIds: [] }), 'no_repositories'],
    [`${MAX_TOKEN_REPOSITORIES + 1} repositories`, () => ({ repositoryIds: Array.from({ length: MAX_TOKEN_REPOSITORIES + 1 }, (_, i) => uuid(0x10000 + i)) }), 'too_many_repositories'],
    ['a repository id that is not an id', () => ({ repositoryIds: ["1' or '1'='1"] }), 'repository_not_in_installation'],
    ["another organisation's repository", (w) => ({ repositoryIds: [w.foreign] }), 'repository_not_in_installation'],
    ['an unknown repository', () => ({ repositoryIds: [uuid(0xdead)] }), 'repository_not_in_installation'],
    ["another organisation's installation", () => ({ installationId: uuid(0xb1) }), 'installation_not_found'],
    ['the installation asked for by another organisation', () => ({ orgId: OTHER_ORG }), 'installation_not_found'],
    ['an installation id that is not an id', () => ({ installationId: '42' }), 'installation_not_found'],
  ]
  for (const [name, make, reason, message] of cases) {
    test(name, async () => {
      const w = world()
      const err = await w.service.installationToken(w.req(make(w))).catch((e) => e)
      expect(err).toBeInstanceOf(GitHubTokenRefusedError)
      expect(err.reason).toBe(reason)
      if (message) expect(err.message).toMatch(message)
      expect(w.calls).toEqual([])
      expect(w.audits).toEqual([])
    })
  }

  test('exactly 500 repositories are allowed (refused only as not the installation’s, here)', async () => {
    const w = world()
    const err = await w.service.installationToken(w.req({ repositoryIds: Array.from({ length: MAX_TOKEN_REPOSITORIES }, (_, i) => uuid(0x10000 + i)) })).catch((e) => e)
    expect(err.reason).toBe('repository_not_in_installation')
  })

  test('more than the installation was granted (the person accepted fewer permissions)', async () => {
    const w = world({ granted: { metadata: 'read', contents: 'read' } })
    const err = await w.service.installationToken(w.req({ permissionSet: 'spec_export', purpose: 'platform' })).catch((e) => e)
    expect(err.reason).toBe('permission_not_allowed')
    expect(err.message).toContain('more than the installation was granted')
    expect(w.calls).toEqual([])
  })

  test('a suspended or removed installation, and a removed repository', async () => {
    const w = world()
    w.installation.suspendedAt = new Date(T0)
    const s = await w.service.installationToken(w.req()).catch((e) => e)
    expect(s).toBeInstanceOf(GitHubInstallationUnavailableError)
    expect(s.reason).toBe('suspended')
    w.installation.suspendedAt = null
    w.installation.removedAt = new Date(T0)
    expect((await w.service.installationToken(w.req()).catch((e) => e)).reason).toBe('removed')
    w.installation.removedAt = null
    w.repos.get(w.ids[0]!)!.removedAt = new Date(T0)
    expect((await w.service.installationToken(w.req({ repositoryIds: [w.ids[0]!] })).catch((e) => e)).reason).toBe('repository_not_in_installation')
    expect(w.calls).toEqual([])
  })

  test('a cached token is not handed out once the installation is suspended (checked on every call)', async () => {
    const w = world()
    await w.service.installationToken(w.req())
    w.installation.suspendedAt = new Date(T0)
    expect(await w.service.installationToken(w.req()).catch((e) => e)).toBeInstanceOf(GitHubInstallationUnavailableError)
    expect(w.lookups.length).toBe(2)
  })
})

describe("GitHub's answers", () => {
  test('a 422 (a permission the installation lacks on GitHub) is a request error, nothing cached or audited', async () => {
    const w = world({ answer: () => new Response(JSON.stringify({ message: 'The permissions requested are not granted to this installation.' }), { status: 422 }) })
    const err = await w.service.installationToken(w.req()).catch((e) => e)
    expect(err).toBeInstanceOf(GitHubRequestError)
    expect(err.status).toBe(422)
    expect(w.service.cachedCount).toBe(0)
    expect(w.audits).toEqual([])
  })

  test('an answer without a token or expiry is an error', async () => {
    const w = world({ answer: () => new Response(JSON.stringify({ expires_at: 'never' }), { status: 201 }) })
    expect((await w.service.installationToken(w.req()).catch((e) => e)).message).toContain('without a token or expiry')
  })

  test('no audit row or error carries the token', async () => {
    const w = world()
    const t = await w.service.installationToken(w.req())
    await w.service.installationToken(w.req())
    expect(JSON.stringify(w.audits)).not.toContain(t.token)
    expect(w.audits.every((a) => a.action === 'git.token.issued' && a.target?.id === INST && a.orgId === ORG)).toBe(true)
  })
})
