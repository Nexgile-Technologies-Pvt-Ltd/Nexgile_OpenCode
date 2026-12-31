/**
 * The `git-credentials` route's shapes (PLT-15 step 2, RUN-03 step 1): what the runner sends and what it accepts.
 */
import { describe, expect, test } from 'bun:test'
import { GitCredentialsRequest, GitCredentialsResponse } from '../../src/internal/index.ts'

const entry = {
  provider: 'github',
  host: '127.0.0.1:4110',
  apiUrl: 'http://127.0.0.1:4110',
  username: 'x-access-token',
  token: 'ghs_0123456789abcdefghijABCDEFGHIJ012345', // gitleaks:allow: a test value, not a secret (OPS-05)
  expiresAt: '2026-11-29T12:00:00.000Z',
  repositories: ['acme-dev/hello-world'],
  botLogin: 'nexgile-dev[bot]',
  commitIdentity: { name: 'nexgile-dev[bot]', email: '1+nexgile-dev[bot]@users.noreply.github.com' },
}

describe('GitCredentialsRequest', () => {
  test('takes no fields, or repositoryIds, and nothing else', () => {
    expect(GitCredentialsRequest.parse({})).toEqual({})
    expect(GitCredentialsRequest.parse({ repositoryIds: ['r1'] })).toEqual({ repositoryIds: ['r1'] })
    expect(GitCredentialsRequest.parse({ use: 'talk' })).toEqual({ use: 'talk' })
    expect(() => GitCredentialsRequest.parse({ use: 'write' })).toThrow()
    expect(() => GitCredentialsRequest.parse({ workspaceId: 'x' })).toThrow()
    expect(() => GitCredentialsRequest.parse({ repositoryIds: [''] })).toThrow()
  })
})

describe('GitCredentialsResponse', () => {
  test('accepts a host with a port, github.com, and extra fields the platform adds later', () => {
    expect(GitCredentialsResponse.parse({ credentials: [entry] }).credentials[0]!.host).toBe('127.0.0.1:4110')
    expect(GitCredentialsResponse.parse({ credentials: [{ ...entry, host: 'github.com', apiUrl: 'https://api.github.com' }] }).credentials).toHaveLength(1)
    expect(GitCredentialsResponse.parse({ credentials: [{ ...entry, scope: 'later' }], more: 1 }).credentials).toHaveLength(1)
  })

  test('accepts a stateless ghs_<app id>_<JWT> token of any length', () => {
    const jwt = `eyJhbGciOiJSUzI1NiJ9.${'eyJpc3MiOjEyMzQ1Nn0'.repeat(20)}.${'c2lnbmF0dXJl'.repeat(30)}`
    const token = `ghs_123456_${jwt}`
    expect(token.length).toBeGreaterThan(500)
    expect(GitCredentialsResponse.parse({ credentials: [{ ...entry, token }] }).credentials[0]!.token).toBe(token)
  })

  test('refuses a host with a path, a scheme or a user, a token with spaces or a line break, and another username', () => {
    for (const host of ['github.com/evil', 'https://github.com', 'me@github.com', 'github.com:', 'a b']) {
      expect(() => GitCredentialsResponse.parse({ credentials: [{ ...entry, host }] })).toThrow()
    }
    for (const token of ['', 'ghs_a b', 'ghs_a\nquit=1', 'ghs_aé']) {
      expect(() => GitCredentialsResponse.parse({ credentials: [{ ...entry, token }] })).toThrow()
    }
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...entry, username: 'root' }] })).toThrow()
    // a GitHub entry relabelled: GitLab and generic entries carry no API URL or bot (PLT-06)
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...entry, provider: 'gitlab' }] })).toThrow()
  })

  test('PLT-06: GitLab and generic entries: any user name, a host with its port or an IPv6 address, no expiry; the same host rules', () => {
    const gitlab = { provider: 'gitlab', host: 'gitlab.example.com', username: 'nexgile', token: `glpat-${'ab'.repeat(10)}`, expiresAt: '2027-11-30T23:59:59.999Z', repositories: ['group/sub/app'] }
    const generic = { provider: 'generic', host: 'git.example.com:8443', username: 'ci-bot', token: 's3cret-token', expiresAt: null, repositories: ['team/app'] }
    const ipv6 = { ...generic, host: '[2001:db8::1]:8443' }
    expect(GitCredentialsResponse.parse({ credentials: [entry, gitlab, generic, ipv6] }).credentials.map((c) => c.provider)).toEqual(['github', 'gitlab', 'generic', 'generic'])
    for (const host of ['gitlab.example.com/evil', 'https://gitlab.example.com', 'me@gitlab.example.com', 'a b', '[::1']) {
      expect(() => GitCredentialsResponse.parse({ credentials: [{ ...gitlab, host }] })).toThrow()
    }
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...gitlab, token: 'glpat a' }] })).toThrow()
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...gitlab, provider: 'gitea' }] })).toThrow()
  })

  test("RUN-19: an entry's baseUrl (with a sub-path) and scopes; a connection PLT-06 marked invalid in unavailable", () => {
    const gitlab = { provider: 'gitlab', host: 'git.example.com', username: 'nexgile', token: 'gl-test-token', expiresAt: null, repositories: ['group/sub/app'], baseUrl: 'https://git.example.com/gitlab', scopes: ['api', 'write_repository'] }
    const unavailable = [{ provider: 'generic', host: 'git.example.org', repositories: ['team/app'], reason: 'credential_invalid', message: 'The access token of the Git connection to git.example.org is not valid: an owner or admin must replace it.' }]
    expect(GitCredentialsResponse.parse({ credentials: [entry, gitlab], unavailable })).toEqual({ credentials: [entry, gitlab], unavailable } as never)
    // Both are optional: a platform before RUN-19 sends neither
    expect(GitCredentialsResponse.parse({ credentials: [{ ...gitlab, baseUrl: undefined, scopes: undefined }] }).unavailable).toBeUndefined()
    for (const baseUrl of ['ftp://git.example.com', 'git.example.com/gitlab', 'javascript:alert(1)']) {
      expect(() => GitCredentialsResponse.parse({ credentials: [{ ...gitlab, baseUrl }] })).toThrow()
    }
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...gitlab, scopes: [''] }] })).toThrow()
    expect(() => GitCredentialsResponse.parse({ credentials: [], unavailable: [{ ...unavailable[0], provider: 'github' }] })).toThrow()
    expect(() => GitCredentialsResponse.parse({ credentials: [], unavailable: [{ ...unavailable[0], message: 'x'.repeat(501) }] })).toThrow()
  })
})
