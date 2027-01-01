/**
 * HND-06 step 6: which refusals of an authorization request show the error page (the client or its redirect URI cannot
 * be trusted with the answer) and which go back to the client with `error`, `state` and `iss`.
 */
import { describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import type { OAuthAuthorizeQuery } from '@nexgile/platform-client'
import { isRegisteredRedirect } from '../../../http/bind-routes.ts'
import { createLogger } from '../../../observability/logger.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { authorizeRequest, STATE_MAX_LENGTH } from '../authorize.ts'
import { createOAuthMetrics } from '../metrics.ts'
import { s256 } from '../pkce.ts'
import type { ToolScopes } from '../tool-scopes.ts'

const URL_ = 'https://nexgile.example'
const CHALLENGE = s256('a'.repeat(43))
const CLIENT = {
  id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA',
  kind: 'registered',
  client_name: 'Inspector',
  client_uri: null,
  software_id: null,
  software_version: null,
  redirect_uris: ['http://localhost/callback', 'https://client.example.com/cb'],
  allowed_resources: ['/mcp'],
  metadata_expires_at: null,
  created_at: new Date('2026-12-01T00:00:00Z'),
  disabled_at: null as Date | null,
}

function setup(client: typeof CLIENT | null = CLIENT, turnedOn: ToolScopes = { cowork: false, map: [] }) {
  const stored: unknown[][] = []
  const tx = {
    named: (name: string) => async (_s: TemplateStringsArray, ...values: unknown[]) => {
      if (name === 'oauth.client.find') return client ? [client] : []
      if (name === 'oauth.request.create') stored.push(values)
      return []
    },
  } as unknown as Tx
  const db = { system: async (_task: string, fn: (t: Tx) => Promise<unknown>) => fn(tx) } as unknown as Db
  const metrics = createOAuthMetrics(new MetricsRegistry())
  const run = (q: OAuthAuthorizeQuery) =>
    authorizeRequest({ db, publicUrl: URL_, extraSchemes: [], registrationOpen: true, turnedOn, metrics, log: createLogger({ env: 'test', version: 't', format: 'json', level: 'error', write: () => {} }), now: new Date('2026-12-02T10:00:00Z') }, q)
  return { run, stored, metrics }
}

const ok: OAuthAuthorizeQuery = {
  response_type: 'code',
  client_id: CLIENT.id,
  redirect_uri: 'http://localhost:6477/callback',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'xyz',
  scope: 'specs:read specs:write',
  resource: `${URL_}/mcp`,
}

describe('authorize', () => {
  test('a good request is stored for 10 minutes and the browser goes to the consent page', async () => {
    const { run, stored } = setup()
    const out = await run(ok)
    expect(out.location).toMatch(/^\/oauth\/consent\?request=[0-9a-f-]{36}$/)
    expect(out.allowTarget).toBeUndefined()
    expect(stored).toHaveLength(1)
    const [id, clientId, redirectUri, scopes, resources, state, challenge, createdAt, expiresAt] = stored[0] as [string, string, string, string, string, string, string, Date, Date]
    expect(out.location).toBe(`/oauth/consent?request=${id}`)
    expect([clientId, redirectUri, scopes, resources, state, challenge]).toEqual([CLIENT.id, 'http://localhost:6477/callback', '{"specs:read","specs:write"}', '{"/mcp"}', 'xyz', CHALLENGE])
    expect(expiresAt.getTime() - createdAt.getTime()).toBe(600_000)
  })

  test('an unknown or turned-off client, or a redirect URI that is not registered, shows the error page and never redirects to it', async () => {
    expect((await setup(null).run(ok)).location).toBe('/oauth/error?code=unknown_client')
    expect((await setup({ ...CLIENT, disabled_at: new Date() }).run(ok)).location).toBe('/oauth/error?code=client_disabled')
    const { run, stored } = setup()
    expect((await run({ ...ok, client_id: undefined })).location).toBe('/oauth/error?code=invalid_request')
    for (const redirect_uri of [undefined, 'http://evil.example/cb', 'https://client.example.com/cb/other', 'https://client.example.com/cb?x=1', 'http://localhost:6477/callback#f', 'javascript:alert(1)']) {
      const out = await run({ ...ok, redirect_uri })
      expect([redirect_uri, out.location]).toEqual([redirect_uri, '/oauth/error?code=invalid_redirect_uri'])
      expect(out.allowTarget).toBeUndefined()
    }
    expect(stored).toEqual([])
  })

  const toClient: Array<[string, Partial<OAuthAuthorizeQuery>, string]> = [
    ['response_type other than code', { response_type: 'token' }, 'unsupported_response_type'],
    ['no PKCE', { code_challenge: undefined, code_challenge_method: undefined }, 'invalid_request'],
    ['PKCE plain', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['a challenge that is not 43 base64url characters', { code_challenge: `${CHALLENGE}=` }, 'invalid_request'],
    ['a state longer than 1,024 characters', { state: 's'.repeat(STATE_MAX_LENGTH + 1) }, 'invalid_request'],
    ['a registered client asking for /api', { resource: `${URL_}/api` }, 'invalid_target'],
    ['a resource of another server', { resource: 'https://other.example/mcp' }, 'invalid_target'],
    ['an unknown scope', { scope: 'specs:read admin' }, 'invalid_scope'],
  ]
  for (const [name, change, error] of toClient) {
    test(`${name}: ${error} back to the client with state and iss`, async () => {
      const { run, stored } = setup()
      const out = await run({ ...ok, ...change })
      const url = new URL(out.location)
      expect(`${url.origin}${url.pathname}`).toBe('http://localhost:6477/callback')
      expect(url.searchParams.get('error')).toBe(error)
      expect(url.searchParams.get('state')).toBe(change.state ?? 'xyz')
      expect(url.searchParams.get('iss')).toBe(URL_)
      expect(url.searchParams.get('code')).toBeNull()
      expect(out.allowTarget).toBe('http://localhost:6477/callback')
      expect(isRegisteredRedirect(out.location, out.allowTarget)).toBe(true)
      expect(stored).toEqual([])
    })
  }

  test('the scopes of Cowork (DOR-3) are asked for while they are there for anybody, and left out otherwise', async () => {
    const scopesFor = async (scope: string, cowork: boolean, map: ToolScopes['map'] = []) => {
      const { run, stored } = setup(CLIENT, { cowork, map })
      const { location } = await run({ ...ok, scope })
      return (stored[0] as string[] | undefined)?.[3] ?? new URL(location).searchParams.get('error')
    }
    const all = 'specs:read specs:write cowork:read cowork:write'
    expect(await scopesFor(all, true)).toBe('{"specs:read","specs:write","cowork:read","cowork:write"}')
    // a client that read of them an hour ago signs in all the same, without them
    expect(await scopesFor(all, false)).toBe('{"specs:read","specs:write"}')
    expect(await scopesFor('cowork:read', true)).toBe('{"cowork:read"}')
    expect(await scopesFor('cowork:read cowork:write', false)).toBe('invalid_scope')
    // CLI-2: the word to approve is for our own programs
    expect(await scopesFor('cowork:read cowork:approve', true)).toBe('invalid_scope')
    // who asks for nothing gets what they always got
    expect(await scopesFor('', true)).toBe('{"specs:read","specs:write"}')
    // USE-8: each scope of the company map counts for itself
    const withMap = 'specs:read company_map:read data:read company_map:write'
    expect(await scopesFor(withMap, false, ['company_map:read', 'company_map:write', 'data:read'])).toBe('{"specs:read","company_map:read","company_map:write","data:read"}')
    expect(await scopesFor(withMap, true, ['company_map:read', 'company_map:write'])).toBe('{"specs:read","company_map:read","company_map:write"}')
    expect(await scopesFor(withMap, true)).toBe('{"specs:read"}')
    expect(await scopesFor('company_map:read', true)).toBe('invalid_scope')
    expect(await scopesFor('', true, ['company_map:read'])).toBe('{"specs:read","specs:write"}')
  })

  test('without resource the request gets /mcp and is counted; without scope it gets both', async () => {
    const { run, stored, metrics } = setup()
    await run({ ...ok, resource: undefined, scope: undefined })
    expect((stored[0] as string[]).slice(3, 5)).toEqual(['{"specs:read","specs:write"}', '{"/mcp"}'])
    expect(metrics.resourceDefaulted.get({})).toBe(1)
  })
})
