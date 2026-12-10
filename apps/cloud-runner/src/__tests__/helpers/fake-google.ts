/**
 * RUN-23 tests: stand-ins for Google's token endpoint and Vertex AI, for the parts the cloud calls.
 *
 * - `POST /token`: the service account JWT bearer grant. The assertion is checked the way Google documents it, with
 *   the service account's public key: RS256, `iss` the account, `aud` Google's token URI, the cloud-platform scope,
 *   issued within five minutes of now and valid for at most an hour. A key marked revoked gets Google's answer for a
 *   deleted key (400 `invalid_grant`, "Invalid JWT Signature."). Each access token it issues is random (`ya29.…`).
 * - Gemini: `POST /v1/projects/<p>/locations/<l>/publishers/google/models/<m>:streamGenerateContent?alt=sse`, with one
 *   of those access tokens as `Authorization: Bearer` (else 401 UNAUTHENTICATED), answered as server-sent events of
 *   `GenerateContentResponse` chunks; `hold` may keep it open after its first chunk.
 * - Claude: `…/publishers/anthropic/models/<m>:streamRawPredict` (and `count-tokens:rawPredict`), checked the same way,
 *   passed to a fake Anthropic Messages server, whose stream is Vertex's answer too.
 */
import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import type { FakeAnthropicServer } from '../../../../electron/e2e/support/fake-anthropic-server.ts'

export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'

export interface FakeGoogleRequest {
  path: string
  headers: Record<string, string>
  body: Record<string, unknown>
  accepted: boolean
}

export interface FakeGoogle {
  /** `http://127.0.0.1:<port>`: stands in for `oauth2.googleapis.com` and the Vertex AI host. */
  url: string
  /** Token requests: whether each was granted, and why not. */
  tokenRequests: Array<{ granted: boolean; reason?: string }>
  /** Access tokens issued, in order. */
  issued: string[]
  /** Model requests (Gemini and Claude). */
  requests: FakeGoogleRequest[]
  /** From now on the key is refused as deleted (Google's answer), and tokens issued before stop working. */
  revoke(): void
  close(): Promise<void>
}

export interface FakeGoogleOptions {
  clientEmail: string
  publicKeyPem: string
  projectId: string
  location: string
  /** The Gemini reply, split into chunks at spaces. */
  reply?: string
  /** A promise to wait on after the first Gemini chunk. */
  hold?: (req: FakeGoogleRequest) => Promise<void> | undefined
  /** Where Claude requests go (its Messages API). */
  anthropic?: FakeAnthropicServer
}

/** The text of the last user turn of a Gemini request. */
export function lastGeminiUserText(body: Record<string, unknown>): string {
  const contents = Array.isArray(body.contents) ? body.contents as Array<{ role?: string; parts?: Array<{ text?: string }> }> : []
  const user = [...contents].reverse().find(c => c.role === 'user' && (c.parts ?? []).some(p => typeof p.text === 'string'))
  return (user?.parts ?? []).map(p => p.text ?? '').join('\n')
}

function checkAssertion(assertion: string, key: KeyObject, clientEmail: string, now: number): string | null {
  const parts = assertion.split('.')
  if (parts.length !== 3) return 'not a JWT'
  const [head, claims, signature] = parts as [string, string, string]
  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString()) as Record<string, unknown>
    payload = JSON.parse(Buffer.from(claims, 'base64url').toString()) as Record<string, unknown>
  } catch {
    return 'unreadable JWT'
  }
  if (header.alg !== 'RS256') return 'not RS256'
  if (!verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), key, Buffer.from(signature, 'base64url'))) return 'Invalid JWT Signature.'
  if (payload.iss !== clientEmail) return 'another issuer'
  if (payload.aud !== GOOGLE_TOKEN_URI) return 'another audience'
  if (typeof payload.scope !== 'string' || !payload.scope.split(' ').includes('https://www.googleapis.com/auth/cloud-platform')) return 'no cloud-platform scope'
  const iat = Number(payload.iat)
  const exp = Number(payload.exp)
  if (!Number.isFinite(iat) || Math.abs(iat * 1000 - now) > 5 * 60_000) return 'Invalid JWT: Token must be a short-lived token and in a reasonable timeframe.'
  if (!Number.isFinite(exp) || exp <= iat || exp - iat > 3600) return 'Invalid JWT: expiry more than an hour after issue.'
  return null
}

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\r\n\r\n`

export async function startFakeGoogle(opts: FakeGoogleOptions): Promise<FakeGoogle> {
  const key = createPublicKey(opts.publicKeyPem)
  const tokenRequests: FakeGoogle['tokenRequests'] = []
  const issued: string[] = []
  const live = new Set<string>()
  const requests: FakeGoogleRequest[] = []
  let revoked = false
  const location = `/v1/projects/${opts.projectId}/locations/${opts.location}/publishers/`
  const unauthenticated = () => Response.json({ error: { code: 401, message: 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.', status: 'UNAUTHENTICATED' } }, { status: 401 })

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = new URLSearchParams(await req.text())
        const reason = form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer'
          ? 'unsupported_grant_type'
          : revoked ? 'Invalid JWT Signature.' : checkAssertion(form.get('assertion') ?? '', key, opts.clientEmail, Date.now())
        tokenRequests.push({ granted: !reason, ...(reason ? { reason } : {}) })
        if (reason) return Response.json({ error: 'invalid_grant', error_description: reason }, { status: 400 })
        const token = `ya29.${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`
        issued.push(token)
        live.add(token)
        return Response.json({ access_token: token, expires_in: 3599, token_type: 'Bearer' })
      }
      if (req.method !== 'POST' || !url.pathname.startsWith(location)) return Response.json({ error: { code: 404, message: 'Not found', status: 'NOT_FOUND' } }, { status: 404 })
      const raw = await req.text()
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(raw) as Record<string, unknown>
      } catch { /* an empty body */ }
      const headers = Object.fromEntries([...req.headers].map(([k, v]) => [k.toLowerCase(), v]))
      const bearer = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1]
      const record: FakeGoogleRequest = { path: `${url.pathname}${url.search}`, headers, body, accepted: !!bearer && live.has(bearer) }
      requests.push(record)
      if (!record.accepted) return unauthenticated()
      const rest = url.pathname.slice(location.length)

      const claude = /^anthropic\/models\/([^/:]+):(streamRawPredict|rawPredict)$/.exec(rest)
      if (claude && opts.anthropic) {
        const model = decodeURIComponent(claude[1]!)
        const path = model === 'count-tokens' ? '/v1/messages/count_tokens' : '/v1/messages'
        const { anthropic_version: _version, ...messages } = body
        const upstream = await fetch(`${opts.anthropic.url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ ...messages, ...(model === 'count-tokens' ? {} : { model }) }),
        })
        return new Response(upstream.body, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' } })
      }

      const gemini = /^google\/models\/([^/:]+):streamGenerateContent$/.exec(rest)
      if (!gemini || url.searchParams.get('alt') !== 'sse') return Response.json({ error: { code: 404, message: 'Not found', status: 'NOT_FOUND' } }, { status: 404 })
      const model = gemini[1]!
      const words = (opts.reply ?? 'stand-in reply').split(/(?<= )/)
      const held = opts.hold?.(record)
      const encoder = new TextEncoder()
      const chunk = (text: string, last: boolean) => sse({
        candidates: [{ content: { role: 'model', parts: [{ text }] }, index: 0, ...(last ? { finishReason: 'STOP' } : {}) }],
        ...(last ? { usageMetadata: { promptTokenCount: 12, candidatesTokenCount: words.length, totalTokenCount: 12 + words.length } } : {}),
        modelVersion: model,
      })
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunk(words[0] ?? '', words.length <= 1)))
          if (held) await held
          words.slice(1).forEach((word, i) => controller.enqueue(encoder.encode(chunk(word, i === words.length - 2))))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    tokenRequests,
    issued,
    requests,
    revoke() {
      revoked = true
      live.clear()
    },
    close: async () => { await server.stop(true) },
  }
}
