/**
 * RUN-23 tests: a stand-in for Amazon Bedrock's runtime, for the parts Pi calls. LocalStack's Bedrock needs its paid
 * plan and has no ConverseStream, so this answers `POST /model/<id>/converse-stream` itself:
 *
 * - it checks each request the way AWS does: a SigV4 signature with the expected access keys (`helpers/sigv4-verify.ts`,
 *   AWS's algorithm written out, not the library the key proxy signs with), or the expected Bedrock API key as
 *   `Authorization: Bearer`; anything else is a 403 with AWS's error type, as Bedrock answers;
 * - it answers in AWS's event-stream encoding (each message: lengths, CRC32s, `:event-type` headers, a JSON payload):
 *   messageStart, the reply as text deltas, contentBlockStop, messageStop, metadata;
 * - `hold(body)` may keep a reply open after its first delta until a promise settles (a turn held while a test looks
 *   at the agent).
 */
import { crc32 } from 'node:zlib'
import { receivedRequest, verifySigV4, type SigV4Expectation, type SigV4Verdict } from './sigv4-verify.ts'

export interface FakeBedrockRequest {
  modelId: string
  headers: Record<string, string>
  body: { messages?: Array<{ role: string; content: Array<{ text?: string }> }>; system?: unknown; toolConfig?: unknown }
  /** The signature check (null for a bearer request). */
  verdict: SigV4Verdict | null
  accepted: boolean
}

export interface FakeBedrock {
  /** `http://127.0.0.1:<port>`: the connection's VPC endpoint. */
  url: string
  requests: FakeBedrockRequest[]
  close(): Promise<void>
}

export interface FakeBedrockOptions {
  reply: string
  /** Access keys a signed request must be signed with (region and service included). */
  keys?: SigV4Expectation
  /** The Bedrock API key a bearer request must carry. */
  apiKey?: string
  /** A promise to wait on after the first delta (undefined: answer at once). */
  hold?: (req: FakeBedrockRequest) => Promise<void> | undefined
}

const encoder = new TextEncoder()

/** One event-stream message with string headers (type 7) and a JSON payload. */
export function eventStreamMessage(headers: Record<string, string>, payload: unknown): Uint8Array {
  const headerParts: Uint8Array[] = []
  for (const [name, value] of Object.entries(headers)) {
    const n = encoder.encode(name)
    const v = encoder.encode(value)
    const part = new Uint8Array(1 + n.length + 1 + 2 + v.length)
    const view = new DataView(part.buffer)
    part[0] = n.length
    part.set(n, 1)
    part[1 + n.length] = 7
    view.setUint16(2 + n.length, v.length)
    part.set(v, 4 + n.length)
    headerParts.push(part)
  }
  const headerBytes = Buffer.concat(headerParts)
  const body = encoder.encode(JSON.stringify(payload))
  const total = 12 + headerBytes.length + body.length + 4
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, total)
  view.setUint32(4, headerBytes.length)
  view.setUint32(8, crc32(out.subarray(0, 8)))
  out.set(headerBytes, 12)
  out.set(body, 12 + headerBytes.length)
  view.setUint32(total - 4, crc32(out.subarray(0, total - 4)))
  return out
}

const event = (type: string, payload: unknown) => eventStreamMessage({ ':event-type': type, ':content-type': 'application/json', ':message-type': 'event' }, payload)

/** The text of the last user message of a ConverseStream body. */
export function lastBedrockUserText(body: FakeBedrockRequest['body']): string {
  const user = [...(body.messages ?? [])].reverse().find(m => m.role === 'user')
  return (user?.content ?? []).map(c => c.text ?? '').join('\n')
}

export async function startFakeBedrock(opts: FakeBedrockOptions): Promise<FakeBedrock> {
  const requests: FakeBedrockRequest[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const received = await receivedRequest(req)
      const match = /^\/model\/([^/]+)\/converse-stream$/.exec(received.rawPath)
      if (req.method !== 'POST' || !match) return Response.json({ message: 'Unknown operation' }, { status: 404, headers: { 'x-amzn-errortype': 'UnknownOperationException' } })
      let body: FakeBedrockRequest['body'] = {}
      try {
        body = JSON.parse(new TextDecoder().decode(received.body)) as FakeBedrockRequest['body']
      } catch { /* checked below */ }
      const auth = received.headers.authorization ?? ''
      let verdict: SigV4Verdict | null = null
      let accepted = false
      if (auth.startsWith('AWS4-HMAC-SHA256 ')) {
        verdict = opts.keys ? verifySigV4(received, opts.keys) : { ok: false, reason: 'no access keys expected' }
        accepted = verdict.ok
      } else if (opts.apiKey && auth === `Bearer ${opts.apiKey}`) {
        accepted = true
      }
      const record: FakeBedrockRequest = { modelId: decodeURIComponent(match[1]!), headers: received.headers, body, verdict, accepted }
      requests.push(record)
      if (!accepted) {
        const type = verdict ? 'InvalidSignatureException' : 'UnrecognizedClientException'
        const message = verdict && !verdict.ok ? `The request signature we calculated does not match the signature you provided (${verdict.reason}).` : 'The security token included in the request is invalid.'
        return Response.json({ message }, { status: 403, headers: { 'x-amzn-errortype': type, 'x-amzn-requestid': crypto.randomUUID() } })
      }
      const held = opts.hold?.(record)
      const words = opts.reply.split(/(?<= )/)
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(event('messageStart', { role: 'assistant' }))
          controller.enqueue(event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: words[0] ?? '' } }))
          if (held) await held
          for (const word of words.slice(1)) controller.enqueue(event('contentBlockDelta', { contentBlockIndex: 0, delta: { text: word } }))
          controller.enqueue(event('contentBlockStop', { contentBlockIndex: 0 }))
          controller.enqueue(event('messageStop', { stopReason: 'end_turn' }))
          controller.enqueue(event('metadata', { usage: { inputTokens: 12, outputTokens: words.length, totalTokens: 12 + words.length }, metrics: { latencyMs: 5 } }))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'content-type': 'application/vnd.amazon.eventstream', 'x-amzn-requestid': crypto.randomUUID() } })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    close: async () => { await server.stop(true) },
  }
}
