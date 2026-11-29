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
  token: 'ghs_0123456789abcdefghijABCDEFGHIJ012345',
  expiresAt: '2026-11-29T12:00:00.000Z',
  repositories: ['acme-dev/hello-world'],
  botLogin: 'nexgile-dev[bot]',
  commitIdentity: { name: 'nexgile-dev[bot]', email: '1+nexgile-dev[bot]@users.noreply.github.com' },
}

describe('GitCredentialsRequest', () => {
  test('takes no fields, or repositoryIds, and nothing else', () => {
    expect(GitCredentialsRequest.parse({})).toEqual({})
    expect(GitCredentialsRequest.parse({ repositoryIds: ['r1'] })).toEqual({ repositoryIds: ['r1'] })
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
    expect(() => GitCredentialsResponse.parse({ credentials: [{ ...entry, provider: 'gitlab' }] })).toThrow()
  })
})
