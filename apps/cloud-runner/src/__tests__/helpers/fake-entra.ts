/**
 * RUN-23 tests: stand-ins for Microsoft Entra ID's token endpoint and a Microsoft Foundry resource's Claude endpoint,
 * for the parts the cloud calls.
 *
 * - `POST /<tenant>/oauth2/v2.0/token`: the client credentials grant, as Entra ID documents it for a service principal
 *   with a client secret: the tenant, the application (client) id and the secret must be the principal's, and the scope
 *   Azure AI services' (`https://cognitiveservices.azure.com/.default`). An expired secret gets Entra ID's answer for
 *   one (400 `invalid_client`, AADSTS7000222), a deleted one its answer for a wrong secret (401 `invalid_client`,
 *   AADSTS7000215), both with the trace lines Entra ID adds. Each access token it issues is random.
 * - `POST /anthropic/v1/messages` (and `/anthropic/v1/messages/count_tokens`): with one of those access tokens as
 *   `Authorization: Bearer`, or the resource key as `api-key` or `x-api-key` (else 401, Azure's answer), passed to a
 *   fake Anthropic Messages server, whose answer is the resource's.
 */
import { randomBytes } from 'node:crypto'
import type { FakeAnthropicServer } from '../../../../electron/e2e/support/fake-anthropic-server.ts'

export const AZURE_AI_SCOPE = 'https://cognitiveservices.azure.com/.default'

export interface FakeEntraPrincipal {
  tenantId: string
  clientId: string
  clientSecret: string
}

export interface FakeFoundryRequest {
  path: string
  headers: Record<string, string>
  /** How the request signed in: an access token Entra ID issued, the resource key, or not at all. */
  auth: 'token' | 'key' | 'none'
}

export interface FakeEntra {
  /** `http://127.0.0.1:<port>`: stands in for `login.microsoftonline.com` and the Foundry resource's host. */
  url: string
  /** Token requests: whether each was granted, and why not. */
  tokenRequests: Array<{ granted: boolean; reason?: string }>
  /** Access tokens issued, in order. */
  issued: string[]
  /** Requests to the Foundry resource. */
  requests: FakeFoundryRequest[]
  /** From now on the secret is expired (or, with `deleted`, removed from the app); tokens issued before stop working. */
  refuse(how: 'expired' | 'deleted'): void
  close(): Promise<void>
}

export interface FakeEntraOptions {
  principal: FakeEntraPrincipal
  /** The resource key `api-key` requests must carry, if any. */
  resourceKey?: string
  /** Where the resource's Claude requests go (its Messages API). */
  anthropic: FakeAnthropicServer
}

/** What Entra ID appends to an error description. */
const trace = () => ` Trace ID: ${crypto.randomUUID()} Correlation ID: ${crypto.randomUUID()} Timestamp: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}Z`

export async function startFakeEntra(opts: FakeEntraOptions): Promise<FakeEntra> {
  const { principal } = opts
  const tokenRequests: FakeEntra['tokenRequests'] = []
  const issued: string[] = []
  const live = new Set<string>()
  const requests: FakeFoundryRequest[] = []
  let refused: 'expired' | 'deleted' | null = null
  const tokenPath = `/${principal.tenantId}/oauth2/v2.0/token`

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname.endsWith('/oauth2/v2.0/token')) {
        const form = new URLSearchParams(await req.text())
        let answer: { status: number; error: string; description: string } | null = null
        if (url.pathname !== tokenPath) {
          answer = { status: 400, error: 'invalid_request', description: `AADSTS90002: Tenant '${url.pathname.split('/')[1]}' not found. Check to make sure you have the correct tenant ID and are signing into the correct cloud.` }
        } else if (form.get('grant_type') !== 'client_credentials') {
          answer = { status: 400, error: 'unsupported_grant_type', description: 'AADSTS70003: The app requested an unsupported grant type.' }
        } else if (form.get('client_id') !== principal.clientId) {
          answer = { status: 400, error: 'unauthorized_client', description: `AADSTS700016: Application with identifier '${form.get('client_id')}' was not found in the directory.` }
        } else if (refused === 'expired') {
          answer = { status: 400, error: 'invalid_client', description: `AADSTS7000222: The provided client secret keys for app '${principal.clientId}' are expired. Visit the Azure portal to create new keys for your app: https://aka.ms/NewClientSecret, or consider using certificate credentials for added security: https://aka.ms/certCreds.` }
        } else if (refused === 'deleted' || form.get('client_secret') !== principal.clientSecret) {
          answer = { status: 401, error: 'invalid_client', description: `AADSTS7000215: Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID, for a secret added to app '${principal.clientId}'.` }
        } else if (form.get('scope') !== AZURE_AI_SCOPE) {
          answer = { status: 400, error: 'invalid_scope', description: `AADSTS70011: The provided request must include a 'scope' input parameter.` }
        }
        tokenRequests.push({ granted: !answer, ...(answer ? { reason: answer.description.split(':')[0] } : {}) })
        if (answer) {
          return Response.json({ error: answer.error, error_description: `${answer.description}${trace()}`, error_codes: [Number(/AADSTS(\d+)/.exec(answer.description)?.[1])], trace_id: crypto.randomUUID() }, { status: answer.status })
        }
        const token = `eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.${randomBytes(48).toString('base64url')}.${randomBytes(32).toString('base64url')}`
        issued.push(token)
        live.add(token)
        return Response.json({ token_type: 'Bearer', expires_in: 3599, ext_expires_in: 3599, access_token: token })
      }

      if (req.method !== 'POST' || !url.pathname.startsWith('/anthropic/v1/messages')) {
        return Response.json({ error: { code: '404', message: 'Resource not found' } }, { status: 404 })
      }
      const headers = Object.fromEntries([...req.headers].map(([k, v]) => [k.toLowerCase(), v]))
      const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1]
      const key = headers['api-key'] ?? headers['x-api-key']
      const auth: FakeFoundryRequest['auth'] = bearer && live.has(bearer) ? 'token' : opts.resourceKey && key === opts.resourceKey ? 'key' : 'none'
      requests.push({ path: `${url.pathname}${url.search}`, headers, auth })
      if (auth === 'none') {
        return Response.json({ error: { code: '401', message: 'Access denied due to invalid subscription key or wrong API endpoint. Make sure to provide a valid key for an active subscription and use a correct regional API endpoint for your resource.' } }, { status: 401 })
      }
      const upstream = await fetch(`${opts.anthropic.url}${url.pathname.slice('/anthropic'.length)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'anthropic-version': headers['anthropic-version'] ?? '2023-06-01' },
        body: await req.text(),
      })
      return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' } })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    tokenRequests,
    issued,
    requests,
    refuse(how) {
      refused = how
      live.clear()
    },
    close: async () => { await server.stop(true) },
  }
}
