/** Another AI tool that connects to `/mcp`, as its maker builds it with the MCP SDK: it registers, keeps its tokens, and sends a person to the page on which they agree. For the tests of each sign-in. */
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { OAuthScope } from '@nexgile/platform-client'
import { expect } from 'bun:test'
import { approveConsentForTest } from './oauth.ts'
import { BASE, type Person } from './two-orgs.ts'

export const MCP_URL = `${BASE}/mcp`
export const CALLBACK = 'http://localhost:7777/callback'
type AppFetch = (url: string | URL, init?: RequestInit) => Promise<Response>

/** The other tool, as its maker builds it with the SDK: it keeps its tokens, and sends the person to a page. */
export function otherTool(appFetch: AppFetch) {
  const kept: { info?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier: string; page?: URL } = { verifier: '' }
  const provider: OAuthClientProvider = {
    redirectUrl: CALLBACK,
    clientMetadata: { client_name: 'Desk assistant', redirect_uris: [CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    clientInformation: () => kept.info,
    saveClientInformation: (info) => void (kept.info = info),
    tokens: () => kept.tokens,
    saveTokens: (tokens) => void (kept.tokens = tokens),
    redirectToAuthorization: (url) => void (kept.page = url),
    saveCodeVerifier: (verifier) => void (kept.verifier = verifier),
    codeVerifier: () => kept.verifier,
  }
  const allow = async (person: Person, page: URL, scopes?: OAuthScope[]) => {
    const { redirectTo } = await approveConsentForTest({ baseUrl: BASE, authorizeUrl: page.href, email: person.email, person, fetch: appFetch, ...(scopes ? { decision: { allow: true, scopes } } : {}) })
    expect(await auth(provider, { serverUrl: MCP_URL, authorizationCode: new URL(redirectTo).searchParams.get('code')!, fetchFn: appFetch })).toBe('AUTHORIZED')
  }
  return {
    kept,
    provider,
    scopes: () => kept.tokens?.scope?.split(' '),
    /** `scope`: what a tool asks for that wants no more than that. */
    signIn: async (person: Person, scope?: string, allowed?: OAuthScope[]) => {
      expect(await auth(provider, { serverUrl: MCP_URL, fetchFn: appFetch, ...(scope ? { scope } : {}) })).toBe('REDIRECT')
      await allow(person, kept.page!, allowed)
    },
    allow,
    open: async () => {
      const client = new Client({ name: 'desk-assistant', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { fetch: appFetch, authProvider: provider }))
      return client
    },
  }
}

interface Caller { call(person: Person | null, method: string, path: string, body?: unknown): Promise<{ status: number; headers: Headers; body: any }> }
export interface ConsentAsked { scopes: Array<{ scope: OAuthScope; granted: boolean }>; coworkIn?: string[]; mapIn?: string[] }
/** The consent page's request for these scopes, as the web app reads it. */
export async function askedOnPage(app: Caller, person: Person, clientId: string, scope: string) {
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', scope, state: 'st' })
  const location = (await app.call(null, 'GET', `/api/v1/oauth/authorize?${query}`)).headers.get('location')!
  const id = /^\/oauth\/consent\?request=(.+)$/.exec(location)?.[1]
  if (!id) return { error: new URL(location).searchParams.get('error') }
  const view = await app.call(person, 'GET', `/api/v1/oauth/requests/${id}`)
  return { id, view: view.body as ConsentAsked, decide: (body: object) => app.call(person, 'POST', `/api/v1/oauth/requests/${id}/decision`, body) }
}
