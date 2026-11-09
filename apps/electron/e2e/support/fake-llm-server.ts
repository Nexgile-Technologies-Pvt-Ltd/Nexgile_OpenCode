/**
 * A tiny OpenAI-compatible model server for end-to-end tests, so a chat can
 * run through the whole app (UI, session manager, Pi agent subprocess, HTTP)
 * without a real provider, an API key or network access.
 *
 * It answers `POST <base>/chat/completions` (streaming and non-streaming) with
 * a fixed reply and `GET <base>/models`, and records every request.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface RecordedRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: any
}

export interface FakeLlmServer {
  /** Base URL to enter in the app, e.g. http://127.0.0.1:12345/v1 */
  baseUrl: string
  requests: RecordedRequest[]
  close(): Promise<void>
}

export async function startFakeLlmServer(options: { reply: string; model?: string }): Promise<FakeLlmServer> {
  const requests: RecordedRequest[] = []
  const defaultModel = options.model ?? 'fake-model'

  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      let body: any = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
      requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })

      const path = (req.url ?? '').split('?')[0] ?? ''
      if (req.method === 'GET' && path.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: defaultModel, object: 'model', owned_by: 'e2e' }] }))
        return
      }

      if (req.method === 'POST' && path.endsWith('/chat/completions')) {
        const model = body?.model ?? defaultModel
        const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        if (body?.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
          const send = (delta: object, finishReason: string | null, extra: object = {}) => {
            res.write(`data: ${JSON.stringify({
              id: 'chatcmpl-e2e',
              object: 'chat.completion.chunk',
              created: 1,
              model,
              choices: [{ index: 0, delta, finish_reason: finishReason }],
              ...extra,
            })}\n\n`)
          }
          send({ role: 'assistant', content: '' }, null)
          // Stream word by word so the app's incremental rendering is exercised.
          for (const piece of options.reply.split(/(?<= )/)) send({ content: piece }, null)
          send({}, 'stop', { usage })
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'chatcmpl-e2e',
          object: 'chat.completion',
          created: 1,
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: options.reply }, finish_reason: 'stop' }],
          usage,
        }))
        return
      }

      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

/** Text of the last user message in an OpenAI chat request (string or content parts). */
export function lastUserText(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const lastUser = [...messages].reverse().find(m => m?.role === 'user')
  if (!lastUser) return ''
  if (typeof lastUser.content === 'string') return lastUser.content
  if (Array.isArray(lastUser.content)) {
    return lastUser.content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  }
  return ''
}
