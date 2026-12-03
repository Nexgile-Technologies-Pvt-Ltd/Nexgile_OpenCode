/**
 * The Specs MCP endpoint against PostgreSQL (HND-01, docs/specs/mcp.md), with HND-06's real token verifier and grants
 * made by `issueTestGrant`. M1: the SDK `Client` over `StreamableHTTPClientTransport` with a bearer token completes
 * `initialize` and keeps the client's name and version on the grant, `whoami` reads the person and their
 * organisations, a token refresh keeps that name (HND-06 merges its User-Agent into the same object), an expired token
 * answers the `invalid_token` challenge, and the bearer token never reaches the log. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FIRST_PARTY_CLIENT_ID } from '@nexgile/platform-client'
import { SPECS_MCP_SERVER_NAME } from '@nexgile/platform-client/mcp-tools'
import { issueTestGrant } from './helpers/oauth.ts'
import { BASE, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let dana: Person
let acme: { id: string; slug: string; name: string }

beforeAll(async () => {
  w = await orgsWorld()
  dana = await w.signIn(uniqueEmail('dana'))
  const slug = `acme-mcp-${Date.now().toString(36)}`
  acme = await createOrg(w, dana, 'Acme MCP', slug)
})
afterAll(async () => {
  await w?.close()
})

/** An SDK client of the world's app with `token`. */
async function connect(token: string, name = 'Integration client', version = '3.4.5'): Promise<Client> {
  const client = new Client({ name, version })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => w.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}

const clientInfo = async (grantId: string) => {
  const [row] = (await w.t.admin`select last_client_info as info from oauth_grants where id = ${grantId}`) as Array<{ info: Record<string, unknown> | null }>
  return row?.info ?? null
}

describe('POST /mcp with a real grant', () => {
  test('initialize keeps the client on the grant; whoami reads the person and their organisations', async () => {
    const grant = await issueTestGrant({ db: w.t.db, userId: dana.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connect(grant.accessToken)
    try {
      expect(client.getServerVersion()?.name).toBe(SPECS_MCP_SERVER_NAME)
      expect(await clientInfo(grant.grantId)).toEqual({ mcpClient: { name: 'Integration client', version: '3.4.5' } })
      const result = await client.callTool({ name: 'whoami', arguments: {} })
      expect(result.isError).toBeUndefined()
      const out = result.structuredContent as { user: { id: string; email: string }; organisations: Array<{ id: string; slug: string; name: string }>; client: { name: string } }
      expect(out.user).toMatchObject({ id: dana.userId, email: dana.email })
      expect(out.organisations).toContainEqual({ id: acme.id, slug: acme.slug, name: 'Acme MCP' })
      expect(out.client.name.length).toBeGreaterThan(0)
    } finally {
      await client.close()
    }
  })

  test('a token refresh records the User-Agent beside the MCP client, not over it', async () => {
    const grant = await issueTestGrant({ db: w.t.db, userId: dana.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connect(grant.accessToken, 'Refreshing client', '1.0.0')
    await client.close()
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: grant.refreshToken, client_id: FIRST_PARTY_CLIENT_ID, resource: `${BASE}/mcp` })
    const res = await w.fetch(`${BASE}/api/v1/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'refresh-agent/1.0' },
      body: body.toString(),
    })
    expect(res.status).toBe(200)
    expect(await clientInfo(grant.grantId)).toEqual({ userAgent: 'refresh-agent/1.0', mcpClient: { name: 'Refreshing client', version: '1.0.0' } })
  })

  test('an expired token answers 401 with error="invalid_token" and the resource metadata', async () => {
    const grant = await issueTestGrant({ db: w.t.db, userId: dana.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now - 2 * 3_600_000) })
    const res = await w.fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${grant.accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`)
  })

  test('no log line holds a bearer token', async () => {
    const grant = await issueTestGrant({ db: w.t.db, userId: dana.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connect(grant.accessToken)
    await client.callTool({ name: 'whoami', arguments: {} })
    await client.close()
    const text = w.lines.join('\n')
    expect(text).not.toContain(grant.accessToken)
    expect(text).not.toMatch(/ngat_[A-Za-z0-9_-]{20,}/)
  })
})
