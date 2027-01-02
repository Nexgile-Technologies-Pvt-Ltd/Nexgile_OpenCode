/**
 * HND-03 step 3: `cloud-oauth.ts` against HND-06's OAuth 2.1 server, with a recorded `fetch`: discovery refuses another
 * issuer, the authorize address carries both `resource` parameters, the code exchange and the refresh send the asked
 * resource, the revocation call (RFC 7009), and the callback check (state in constant time, RFC 9207 `iss`).
 */
import { describe, expect, it } from 'bun:test'
import {
  buildCloudAuthorizationUrl,
  checkCloudCallback,
  CloudOAuthError,
  discoverCloud,
  discoverCloudParts,
  exchangeCloudCode,
  refreshCloudToken,
  revokeCloudToken,
  sameSecret,
  type CloudAuthorizationServer,
  type CloudPart,
} from '../cloud-oauth'

const ADDRESS = 'http://localhost:5180'

const METADATA: CloudAuthorizationServer = {
  issuer: ADDRESS,
  authorization_endpoint: `${ADDRESS}/api/v1/oauth/authorize`,
  token_endpoint: `${ADDRESS}/api/v1/oauth/token`,
  revocation_endpoint: `${ADDRESS}/api/v1/oauth/revoke`,
  authorization_response_iss_parameter_supported: true,
}

interface Call { url: string; method: string; form: URLSearchParams; headers: Headers }

/** A `fetch` that records each call and answers with `answer(call)`. */
function recordingFetch(answer: (call: Call) => Response) {
  const calls: Call[] = []
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      form: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
      headers: new Headers(init?.headers),
    }
    calls.push(call)
    return answer(call)
  }) as typeof fetch
  return { fn, calls }
}

const tokens = (extra: Record<string, unknown> = {}) => Response.json({ access_token: 'ngat_1', token_type: 'Bearer', expires_in: 3600, refresh_token: 'ngrt_1', scope: 'specs:read specs:write', ...extra })

describe('discoverCloud', () => {
  it('reads the authorization server metadata at the address', async () => {
    const { fn, calls } = recordingFetch(() => Response.json({ ...METADATA, registration_endpoint: `${ADDRESS}/api/v1/oauth/register`, scopes_supported: ['specs:read'] }))
    const doc = await discoverCloud(`${ADDRESS}/`, fn)
    expect(calls[0]!.url).toBe(`${ADDRESS}/.well-known/oauth-authorization-server`)
    expect(doc).toEqual({ ...METADATA, registration_endpoint: `${ADDRESS}/api/v1/oauth/register` })
  })

  it('refuses a document that names another issuer', async () => {
    const { fn } = recordingFetch(() => Response.json({ ...METADATA, issuer: 'https://evil.example' }))
    await expect(discoverCloud(ADDRESS, fn)).rejects.toThrow('different issuer')
  })

  it('refuses a document without a token endpoint, and an error answer with its status', async () => {
    const missing = recordingFetch(() => Response.json({ issuer: ADDRESS, authorization_endpoint: METADATA.authorization_endpoint }))
    await expect(discoverCloud(ADDRESS, missing.fn)).rejects.toThrow('missing token_endpoint')
    const down = recordingFetch(() => new Response('<html>bad gateway</html>', { status: 502 }))
    const error = await discoverCloud(ADDRESS, down.fn).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CloudOAuthError)
    expect((error as CloudOAuthError).status).toBe(502)
  })
})

describe('threads (CLI-2) and the company map (USE-2)', () => {
  const ALL = ['cowork:read', 'cowork:write', 'cowork:approve']
  it.each([
    ['all of them', () => Response.json({ resource: `${ADDRESS}/api`, scopes_supported: ['specs:read', ...ALL] }), ['threads']],
    ['the one of the map', () => Response.json({ scopes_supported: ['specs:read', 'data:read'] }), ['map']],
    ['both', () => Response.json({ scopes_supported: ['data:read', ...ALL] }), ['threads', 'map']],
    ['not the one for a yes', () => Response.json({ scopes_supported: ALL.slice(0, 2) }), []],
    ['none', () => Response.json({ resource: `${ADDRESS}/api` }), []],
    ['something that is no list', () => Response.json({ scopes_supported: ALL.join(' ') }), []],
    ['no such document', () => Response.json({ error: { code: 'not_found' } }, { status: 404 }), []],
    ['the page of the web app', () => new Response('<!doctype html>'), []],
  ] as const)('a cloud whose document of its API names %s', async (_, answer, is) => {
    const { fn, calls } = recordingFetch(answer)
    expect(await discoverCloudParts(`${ADDRESS}/`, fn)).toEqual([...is])
    expect(calls[0]!.url).toBe(`${ADDRESS}/.well-known/oauth-protected-resource/api`)
  })

  it('one that is away has not said no', async () => {
    await expect(discoverCloudParts(ADDRESS, recordingFetch(() => new Response('busy', { status: 503 })).fn)).rejects.toThrow('503')
  })

  it('the sign-in asks for their scopes only when it is told to', () => {
    const scopeOf = (parts?: readonly CloudPart[]) => new URL(buildCloudAuthorizationUrl({ metadata: METADATA, address: ADDRESS, redirectUri: 'http://localhost:6477/callback', state: 'st', codeChallenge: 'cc', parts })).searchParams.get('scope')
    expect(scopeOf(['threads'])).toBe(`${scopeOf()} ${ALL.join(' ')}`)
    expect(scopeOf(['map'])).toBe(`${scopeOf()} data:read`)
    expect(scopeOf(['threads', 'map'])).toBe(`${scopeOf()} ${ALL.join(' ')} data:read`)
    expect(scopeOf([])).toBe(scopeOf()!)
    expect(scopeOf()).not.toMatch(/cowork|data/)
  })
})

describe('buildCloudAuthorizationUrl', () => {
  it('asks for the three resources (HND-05 adds /gateway), the three scopes, PKCE S256 and the first-party client', () => {
    const url = new URL(buildCloudAuthorizationUrl({ metadata: METADATA, address: ADDRESS, redirectUri: 'http://localhost:6477/callback', state: 'st', codeChallenge: 'cc' }))
    expect(`${url.origin}${url.pathname}`).toBe(METADATA.authorization_endpoint)
    expect(url.searchParams.getAll('resource')).toEqual([`${ADDRESS}/api`, `${ADDRESS}/mcp`, `${ADDRESS}/gateway`])
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(url.searchParams.get('scope')).toBe('specs:read specs:write workspaces:connect skills:read skills:write')
    expect(url.searchParams.get('code_challenge')).toBe('cc')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe('st')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback')
  })
})

describe('checkCloudCallback', () => {
  const expected = { state: 'the-state', issuer: ADDRESS, issRequired: true }

  it('gives the code when the state and issuer match', () => {
    expect(checkCloudCallback({ code: 'c', state: 'the-state', iss: `${ADDRESS}/` }, expected)).toEqual({ ok: true, code: 'c' })
  })

  it('refuses another state, another issuer, and a missing issuer the server promised', () => {
    expect(checkCloudCallback({ code: 'c', state: 'other', iss: ADDRESS }, expected)).toEqual({ ok: false, problem: 'state' })
    expect(checkCloudCallback({ code: 'c', iss: ADDRESS }, expected)).toEqual({ ok: false, problem: 'state' })
    expect(checkCloudCallback({ code: 'c', state: 'the-state', iss: 'https://evil.example' }, expected)).toEqual({ ok: false, problem: 'issuer' })
    expect(checkCloudCallback({ code: 'c', state: 'the-state' }, expected)).toEqual({ ok: false, problem: 'issuer' })
    expect(checkCloudCallback({ code: 'c', state: 'the-state' }, { ...expected, issRequired: false })).toEqual({ ok: true, code: 'c' })
  })

  it('checks the state before reading an error, and words denial apart from other errors', () => {
    expect(checkCloudCallback({ error: 'access_denied', state: 'other' }, expected)).toEqual({ ok: false, problem: 'state' })
    expect(checkCloudCallback({ error: 'access_denied', state: 'the-state', iss: ADDRESS }, expected)).toEqual({ ok: false, problem: 'denied' })
    expect(checkCloudCallback({ error: 'invalid_scope', error_description: 'No such scope', state: 'the-state', iss: ADDRESS }, expected))
      .toEqual({ ok: false, problem: 'error', detail: 'No such scope' })
    expect(checkCloudCallback({ state: 'the-state', iss: ADDRESS }, expected)).toEqual({ ok: false, problem: 'no_code' })
  })

  it('compares secrets by their whole value', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('ab', 'abc')).toBe(false)
    expect(sameSecret(undefined, 'abc')).toBe(false)
  })
})

describe('exchangeCloudCode and refreshCloudToken', () => {
  it('exchanges the code with the verifier, the redirect and resource=/api', async () => {
    const { fn, calls } = recordingFetch(() => tokens())
    const answer = await exchangeCloudCode({ metadata: METADATA, address: ADDRESS, code: 'ngac_1', redirectUri: 'http://localhost:6477/callback', codeVerifier: 'v' }, fn)
    expect(answer).toEqual({ access_token: 'ngat_1', token_type: 'Bearer', expires_in: 3600, refresh_token: 'ngrt_1', scope: 'specs:read specs:write' })
    const call = calls[0]!
    expect(call.url).toBe(METADATA.token_endpoint)
    expect(call.method).toBe('POST')
    expect(call.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(Object.fromEntries(call.form)).toEqual({
      grant_type: 'authorization_code',
      code: 'ngac_1',
      client_id: 'nexgile-desktop-cloud',
      redirect_uri: 'http://localhost:6477/callback',
      code_verifier: 'v',
      resource: `${ADDRESS}/api`,
    })
  })

  it('refreshes for the resource asked', async () => {
    const { fn, calls } = recordingFetch(() => tokens({ access_token: 'ngat_mcp', refresh_token: 'ngrt_2' }))
    const answer = await refreshCloudToken({ metadata: METADATA, refreshToken: 'ngrt_1', resource: `${ADDRESS}/mcp` }, fn)
    expect(answer.access_token).toBe('ngat_mcp')
    expect(answer.refresh_token).toBe('ngrt_2')
    expect(Object.fromEntries(calls[0]!.form)).toEqual({ grant_type: 'refresh_token', refresh_token: 'ngrt_1', client_id: 'nexgile-desktop-cloud', resource: `${ADDRESS}/mcp` })
  })

  it('gives an OAuth error its code and status, and refuses an answer without an access token', async () => {
    const refused = recordingFetch(() => Response.json({ error: 'invalid_grant', error_description: 'The refresh token was revoked.' }, { status: 400 }))
    const error = await refreshCloudToken({ metadata: METADATA, refreshToken: 'ngrt_old', resource: `${ADDRESS}/api` }, refused.fn).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CloudOAuthError)
    expect((error as CloudOAuthError).code).toBe('invalid_grant')
    expect((error as CloudOAuthError).status).toBe(400)
    expect((error as Error).message).toContain('The refresh token was revoked.')

    const empty = recordingFetch(() => Response.json({ token_type: 'Bearer' }))
    await expect(exchangeCloudCode({ metadata: METADATA, address: ADDRESS, code: 'c', redirectUri: 'r', codeVerifier: 'v' }, empty.fn)).rejects.toThrow('no access token')
  })
})

describe('revokeCloudToken', () => {
  it('posts the token with its hint and the client id (RFC 7009)', async () => {
    const { fn, calls } = recordingFetch(() => new Response(null, { status: 200 }))
    expect(await revokeCloudToken({ metadata: METADATA, token: 'ngrt_1', tokenTypeHint: 'refresh_token' }, fn)).toBe(true)
    expect(calls[0]!.url).toBe(METADATA.revocation_endpoint!)
    expect(Object.fromEntries(calls[0]!.form)).toEqual({ token: 'ngrt_1', client_id: 'nexgile-desktop-cloud', token_type_hint: 'refresh_token' })
  })

  it('skips a server without a revocation endpoint, and throws on an error answer', async () => {
    const none = recordingFetch(() => new Response(null))
    expect(await revokeCloudToken({ metadata: {}, token: 't' }, none.fn)).toBe(false)
    expect(none.calls).toHaveLength(0)
    const refused = recordingFetch(() => Response.json({ error: 'invalid_client' }, { status: 401 }))
    await expect(revokeCloudToken({ metadata: METADATA, token: 't' }, refused.fn)).rejects.toThrow('invalid_client')
  })
})
