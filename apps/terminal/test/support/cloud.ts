import type { MadeUpThreads } from './cloud-threads'
import type { MadeUpMap } from './company-map'

/** A made-up Nexgile Cloud: the parts that a sign-in with a code asks for, and a person who allows or refuses it. */
export interface MadeUpCloud {
  url: string
  isOffered: boolean
  /** What the person did in the browser */
  answer: 'nothing' | 'allowed' | 'refused'
  begun: Array<{ agent: string | null; scope: string | null }>
  revoked: string[]
  /** Its API for threads, when it has one */
  threads: MadeUpThreads | null
  /** Its company map, when it has one */
  map: MadeUpMap | null
  close(): Promise<void>
}

export const USER_CODE = 'WDJB-MJHT'
export const PERSON = { id: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1', email: 'editor@acme.test', name: 'Eddie Editor' }

/** The only tool that the account itself asks: who is signed in. */
async function mcp(request: Request, cloud: MadeUpCloud): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  if (cloud.answer !== 'allowed') return Response.json({ error: 'invalid_token' }, { status: 401 })
  const { id, method, params } = await request.json() as { id?: number; method: string; params?: { protocolVersion?: string } }
  if (id === undefined) return new Response(null, { status: 202 })
  const result = method === 'initialize'
    ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'made-up', version: '1' } }
    : method === 'tools/list' ? { tools: [{ name: 'whoami', inputSchema: { type: 'object' } }] }
    : { content: [], structuredContent: { user: PERSON, organisations: [], client: { name: 'nexgile' } } }
  return Response.json({ jsonrpc: '2.0', id, result })
}

export function startMadeUpCloud(): MadeUpCloud {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    // A call that waits for a change gets its answer after up to 50 seconds
    idleTimeout: 120,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const { url } = cloud
      if (pathname === '/.well-known/oauth-authorization-server') {
        return Response.json({
          issuer: url, authorization_endpoint: `${url}/authorize`, token_endpoint: `${url}/token`, revocation_endpoint: `${url}/revoke`,
          ...(cloud.isOffered ? { device_authorization_endpoint: `${url}/device` } : {}),
        })
      }
      if (pathname === '/mcp') return mcp(request, cloud)
      if (pathname === '/.well-known/oauth-protected-resource/api') return cloud.threads || cloud.map ? Response.json({ resource: `${url}/api`, scopes_supported: [...(cloud.threads ? ['cowork:read', 'cowork:write', 'cowork:approve'] : []), ...(cloud.map ? ['data:read'] : [])] }) : new Response('not found', { status: 404 })
      const ofMap = await cloud.map?.answer(request)
      if (ofMap) return ofMap
      if (pathname.startsWith('/api/v1/') && cloud.threads) return cloud.threads.answer(request)
      const form = new URLSearchParams(await request.text())
      if (pathname === '/device') {
        cloud.begun.push({ agent: request.headers.get('user-agent'), scope: form.get('scope') })
        cloud.answer = 'nothing'
        const page = `${url}/oauth/device`
        return Response.json({ device_code: 'ngdc_made-up', user_code: USER_CODE, verification_uri: page, verification_uri_complete: `${page}?code=${USER_CODE}`, expires_in: 600, interval: 1 })
      }
      if (pathname === '/token') {
        if (cloud.answer === 'nothing') return Response.json({ error: 'authorization_pending' }, { status: 400 })
        if (cloud.answer === 'refused') return Response.json({ error: 'access_denied' }, { status: 400 })
        return Response.json({ access_token: 'ngat_made-up', token_type: 'Bearer', expires_in: 3600, refresh_token: 'ngrt_made-up', scope: ['specs:read', ...(cloud.map ? ['data:read'] : [])].join(' ') })
      }
      if (pathname === '/revoke') { cloud.revoked.push(form.get('token') ?? ''); return new Response(null) }
      return new Response('not found', { status: 404 })
    },
  })
  const cloud: MadeUpCloud = { url: `http://127.0.0.1:${server.port}`, isOffered: true, answer: 'nothing', begun: [], revoked: [], threads: null, map: null, close: () => server.stop(true) }
  return cloud
}
