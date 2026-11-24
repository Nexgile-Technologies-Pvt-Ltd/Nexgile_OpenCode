/**
 * A recording proxy in front of a real OpenAI-compatible model (DeepSeek by default), for
 * end-to-end checks with a real model: the app is pointed at the proxy like at the fake model
 * server (`completeOnboardingWithFakeLlm(window, proxy, model)`), the proxy adds the real key and
 * forwards each request, and every request body is recorded, so a test can read what the agent
 * was offered and told, and which tools the model called.
 *
 * Used only when the key is in the environment (tests skip otherwise).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FakeLlmServer, RecordedRequest } from './fake-llm-server'

export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/v1'
export const DEEPSEEK_MODEL = 'deepseek-chat'

export interface RealModelProxy extends FakeLlmServer {
  /** The tool calls the real model made, in order (name and parsed arguments), read from the requests that followed them. */
  toolCalls(): Array<{ name: string; arguments: any }>
}

export async function startRealModelProxy(options: { apiKey: string; target?: string }): Promise<RealModelProxy> {
  const target = (options.target ?? DEEPSEEK_BASE_URL).replace(/\/$/, '')
  const requests: RecordedRequest[] = []
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    let body: any
    try { body = raw.length ? JSON.parse(raw.toString('utf8')) : undefined } catch { body = undefined }
    requests.push({ method: req.method ?? 'GET', url: req.url ?? '', headers: req.headers, body })
    const path = (req.url ?? '').replace(/^\/v1/, '')
    try {
      const upstream = await fetch(`${target}${path}`, {
        method: req.method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : raw,
      })
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' })
      if (upstream.body) {
        for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk)
      }
      res.end()
    } catch (error) {
      // The model's stream broke after it began: end the reply as a dropped connection, as a provider would
      if (res.headersSent) { res.destroy(); return }
      res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: String(error) } }))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    toolCalls() {
      const seen = new Map<string, { name: string; arguments: any }>()
      for (const request of requests) {
        for (const message of Array.isArray(request.body?.messages) ? request.body.messages : []) {
          for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
            if (!call?.id || seen.has(call.id)) continue
            let args: any = call.function?.arguments
            try { args = JSON.parse(args) } catch { /* kept as text */ }
            seen.set(call.id, { name: call.function?.name, arguments: args })
          }
        }
      }
      return [...seen.values()]
    },
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
