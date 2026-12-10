/**
 * WEB-16 step 2: the cloud's hosted callback goes to the provider directly when it equals
 * NEXGILE_OAUTH_DIRECT_CALLBACK_URL; without the variable (or with it empty, the relay fallback) the relay page wraps it
 * as before, and the desktop's loopback flows never change (oauth-relay.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import { decodeOAuthRelayState, getOAuthRelayCallbackUrl, isOAuthRelayState } from '../../auth/oauth-relay.ts'
import { SourceCredentialManager, isDirectCallbackUrl } from '../credential-manager.ts'
import type { FolderSourceConfig, LoadedSource } from '../types.ts'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'

function source(config: Partial<FolderSourceConfig>): LoadedSource {
  return {
    config: { id: 'id', slug: config.slug ?? 'src', name: 'Source', enabled: true, ...config } as FolderSourceConfig,
    guide: null,
    folderPath: '/tmp/test/sources/src',
    workspaceRootPath: '/tmp/test',
    workspaceId: 'test-workspace',
  }
}

const mcpSource = () => source({ slug: 'docs', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.example.com/mcp' } } as Partial<FolderSourceConfig>)
const googleSource = () => source({
  slug: 'gmail',
  type: 'api',
  provider: 'google',
  api: { baseUrl: 'https://gmail.googleapis.com/', authType: 'bearer', googleService: 'gmail', googleOAuthClientId: 'cid', googleOAuthClientSecret: 'secret' },
} as Partial<FolderSourceConfig>)

describe('prepareOAuth with the hosted callback (WEB-16)', () => {
  const manager = new SourceCredentialManager()
  const originalFetch = globalThis.fetch
  const original = process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL

  beforeEach(() => {
    globalThis.fetch = mock((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://mcp.example.com/.well-known/oauth-authorization-server') {
        return Promise.resolve(Response.json({
          authorization_endpoint: 'https://mcp.example.com/authorize',
          token_endpoint: 'https://mcp.example.com/token',
          registration_endpoint: 'https://mcp.example.com/register',
        }))
      }
      if (url === 'https://mcp.example.com/register') return Promise.resolve(Response.json({ client_id: 'fake-client' }, { status: 201 }))
      return Promise.resolve(new Response('Not Found', { status: 404 }))
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (original === undefined) delete process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL
    else process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL = original
  })

  it('an MCP sign-in sends the hosted callback as redirect_uri, with a state that has no relay envelope', async () => {
    process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL = HOSTED
    const prepared = await manager.prepareOAuth(mcpSource(), { callbackUrl: HOSTED })
    const authUrl = new URL(prepared.authUrl)
    expect(prepared.redirectUri).toBe(HOSTED)
    expect(authUrl.searchParams.get('redirect_uri')).toBe(HOSTED)
    expect(authUrl.searchParams.get('state')).toBe(prepared.state)
    expect(prepared.state.startsWith('ca1.')).toBe(false)
    expect(isOAuthRelayState(authUrl.searchParams.get('state')!)).toBe(false)
  })

  it('a Google sign-in does the same', async () => {
    process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL = HOSTED
    const prepared = await manager.prepareOAuth(googleSource(), { callbackUrl: HOSTED })
    const authUrl = new URL(prepared.authUrl)
    expect(authUrl.searchParams.get('redirect_uri')).toBe(HOSTED)
    expect(authUrl.searchParams.get('state')!.startsWith('ca1.')).toBe(false)
  })

  it('without the variable the hosted callback goes through the relay page, as before', async () => {
    delete process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL
    const prepared = await manager.prepareOAuth(mcpSource(), { callbackUrl: HOSTED })
    const authUrl = new URL(prepared.authUrl)
    expect(authUrl.searchParams.get('redirect_uri')).toBe(getOAuthRelayCallbackUrl())
    const outer = authUrl.searchParams.get('state')!
    expect(outer.startsWith('ca1.')).toBe(true)
    expect(decodeOAuthRelayState(outer)).toEqual({ returnTo: HOSTED, innerState: prepared.state })
  })

  it('an empty variable (the relay fallback) and another address are wrapped too', async () => {
    process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL = ''
    const empty = await manager.prepareOAuth(mcpSource(), { callbackUrl: HOSTED })
    expect(new URL(empty.authUrl).searchParams.get('state')!.startsWith('ca1.')).toBe(true)

    process.env.NEXGILE_OAUTH_DIRECT_CALLBACK_URL = HOSTED
    const other = await manager.prepareOAuth(mcpSource(), { callbackUrl: 'https://elsewhere.example/cb' })
    expect(new URL(other.authUrl).searchParams.get('redirect_uri')).toBe(getOAuthRelayCallbackUrl())
  })

  it('isDirectCallbackUrl matches the whole address only', () => {
    const env = { NEXGILE_OAUTH_DIRECT_CALLBACK_URL: HOSTED }
    expect(isDirectCallbackUrl(HOSTED, env)).toBe(true)
    expect(isDirectCallbackUrl(`${HOSTED}/x`, env)).toBe(false)
    expect(isDirectCallbackUrl(HOSTED.toUpperCase(), env)).toBe(false)
    expect(isDirectCallbackUrl(undefined, env)).toBe(false)
    expect(isDirectCallbackUrl(HOSTED, {})).toBe(false)
    expect(isDirectCallbackUrl('', { NEXGILE_OAUTH_DIRECT_CALLBACK_URL: '' })).toBe(false)
  })
})
