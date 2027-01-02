/**
 * HND-06 step 3 (acceptance criterion 1): the discovery documents parse with the MCP SDK's own schemas and hold the
 * values of the issue; through the app they are public, cacheable for an hour and readable from every origin.
 */
import { describe, expect, test } from 'bun:test'
import { OAuthMetadataSchema, OAuthProtectedResourceMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { buildTestApp } from '../../../../test/helpers/test-app.ts'
import { authorizationServerMetadata, protectedResourceMetadata } from '../metadata.ts'

const PUBLIC = 'http://localhost:5180'

describe('the documents', () => {
  test('protected resource metadata for /mcp and /api (RFC 9728)', () => {
    for (const path of ['/mcp', '/api'] as const) {
      const doc = protectedResourceMetadata(`${PUBLIC}/`, path)
      expect(OAuthProtectedResourceMetadataSchema.parse(doc)).toEqual(doc)
      expect(doc).toEqual({
        resource: `${PUBLIC}${path}`,
        authorization_servers: [PUBLIC],
        scopes_supported: ['specs:read', 'specs:write'],
        bearer_methods_supported: ['header'],
        resource_name: 'Nexgile Specs',
      })
    }
  })

  test('authorization server metadata (RFC 8414): public clients, PKCE S256, metadata documents, iss in the response', () => {
    const doc = authorizationServerMetadata(PUBLIC)
    expect(OAuthMetadataSchema.parse(doc)).toEqual(doc)
    expect(doc).toEqual({
      issuer: PUBLIC,
      authorization_endpoint: `${PUBLIC}/api/v1/oauth/authorize`,
      token_endpoint: `${PUBLIC}/api/v1/oauth/token`,
      registration_endpoint: `${PUBLIC}/api/v1/oauth/register`,
      revocation_endpoint: `${PUBLIC}/api/v1/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['specs:read', 'specs:write'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    })
  })
})

test('the scopes of Cowork (DOR-3) are named for /mcp and by the server while they are on for anybody, and for nothing else', () => {
  const all = ['specs:read', 'specs:write', 'cowork:read', 'cowork:write'] as const
  expect(protectedResourceMetadata(PUBLIC, '/mcp', true).scopes_supported).toEqual([...all])
  expect(authorizationServerMetadata(PUBLIC, true).scopes_supported).toEqual([...all])
  expect(protectedResourceMetadata(PUBLIC, '/api', true)).toEqual(protectedResourceMetadata(PUBLIC, '/api'))
  expect(protectedResourceMetadata(PUBLIC, '/gateway', true)).toEqual(protectedResourceMetadata(PUBLIC, '/gateway'))
  // CLI-2: for our own programs those of the terminal, while it is on too; the word to approve is named nowhere else
  expect(protectedResourceMetadata(PUBLIC, '/api', true, true).scopes_supported).toEqual([...all, 'cowork:approve'])
  expect(protectedResourceMetadata(PUBLIC, '/api', false, true)).toEqual(protectedResourceMetadata(PUBLIC, '/api'))
  expect(protectedResourceMetadata(PUBLIC, '/mcp', true, true).scopes_supported).toEqual([...all])
  expect(protectedResourceMetadata(PUBLIC, '/gateway', true, true)).toEqual(protectedResourceMetadata(PUBLIC, '/gateway'))
})

test('the right to ask the company map (USE-2) is named for our own programs while questions to it are on for anybody, and the others of the map for no program of ours', () => {
  const map = ['company_map:read', 'company_map:write', 'data:read'] as const
  const usual = protectedResourceMetadata(PUBLIC, '/api').scopes_supported
  expect(protectedResourceMetadata(PUBLIC, '/api', false, false, map).scopes_supported).toEqual([...usual, 'data:read'])
  expect(protectedResourceMetadata(PUBLIC, '/api', true, true, map).scopes_supported).toEqual([...usual, 'cowork:read', 'cowork:write', 'cowork:approve', 'data:read'])
  // without questions to databases there is nothing to ask
  expect(protectedResourceMetadata(PUBLIC, '/api', false, false, ['company_map:read', 'company_map:write']).scopes_supported).toEqual(usual)
})

describe('through the app', () => {
  const app = buildTestApp({ config: { publicUrl: PUBLIC, publicOrigin: PUBLIC } })

  test('each document: 200, JSON, Cache-Control one hour, Access-Control-Allow-Origin * without credentials', async () => {
    const paths = {
      '/.well-known/oauth-authorization-server': OAuthMetadataSchema,
      '/.well-known/oauth-protected-resource/mcp': OAuthProtectedResourceMetadataSchema,
      '/.well-known/oauth-protected-resource/api': OAuthProtectedResourceMetadataSchema,
    }
    for (const [path, schema] of Object.entries(paths)) {
      const res = await app.request(path, { headers: { origin: 'https://inspector.example', 'mcp-protocol-version': '2025-11-25' } })
      expect([path, res.status]).toEqual([path, 200])
      expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      expect(res.headers.get('access-control-allow-credentials')).toBeNull()
      expect(res.headers.get('content-type')).toContain('application/json')
      schema.parse(await res.json())
    }
    const issuer = (await (await app.request('/.well-known/oauth-authorization-server')).json()) as { issuer: string }
    expect(issuer.issuer).toBe(PUBLIC)
  })

  test('the preflight answers any origin for these routes, with the MCP protocol header, and no credentials', async () => {
    const res = await app.request('/.well-known/oauth-protected-resource/mcp', {
      method: 'OPTIONS',
      headers: { origin: 'https://inspector.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'mcp-protocol-version' },
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toBe('GET')
    expect(res.headers.get('access-control-allow-headers')).toContain('MCP-Protocol-Version')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    const reg = await app.request('/api/v1/oauth/register', { method: 'OPTIONS', headers: { origin: 'https://inspector.example', 'access-control-request-method': 'POST' } })
    expect([reg.status, reg.headers.get('access-control-allow-origin'), reg.headers.get('access-control-allow-methods')]).toEqual([204, '*', 'POST'])
  })

  test('other routes still answer CORS only to the allowed origins', async () => {
    const res = await app.request('/healthz', { headers: { origin: 'https://inspector.example' } })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    const pre = await app.request('/api/v1/me', { method: 'OPTIONS', headers: { origin: 'https://inspector.example', 'access-control-request-method': 'GET' } })
    expect(pre.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('a refusal on a cors any route (429) is still readable from another origin', async () => {
    const limited = buildTestApp({ config: { publicUrl: PUBLIC, publicOrigin: PUBLIC } })
    let last: Response | undefined
    for (let i = 0; i < 61; i++) last = await limited.request('/.well-known/oauth-authorization-server', { headers: { origin: 'https://inspector.example' } })
    expect(last?.status).toBe(429)
    expect(last?.headers.get('access-control-allow-origin')).toBe('*')
    expect(last?.headers.get('retry-after')).not.toBeNull()
  })
})
