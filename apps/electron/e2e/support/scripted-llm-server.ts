/**
 * An OpenAI-compatible model server for end-to-end tests that makes the agent call tools in a
 * fixed order: each streamed chat request gets the next scripted tool call (to the first offered
 * tool whose name matches the step's pattern); once the script is done, requests get
 * `finalReply`. A `{ reply }` step ends the turn with that text instead, so the next steps run in
 * the next turn; only a request that offers tools (the agent's turn) takes it. A tool step's `before` is awaited first, so the test can act in the app mid-turn.
 * Every request is recorded, so a test can read the tool results the app sent back.
 *
 * (support/fake-llm-server.ts only ever replies with text.)
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { urlHost } from './fake-llm-server'

export type ScriptedToolCall = {
  /** Matches the tool's name as offered in the request (e.g. /browser_tool$/). */
  toolPattern: RegExp
  arguments: Record<string, unknown>
  /** Awaited before the call is sent, so a test can act in the app while the turn is running. */
  before?: () => Promise<void>
} | {
  /** Ends the turn with this reply; the script goes on with the user's next message. Requests without tools skip it. */
  reply: string
  /** Milliseconds between its words, as a real model writes them; else it comes whole. */
  wordEvery?: number
}

export interface ScriptedLlmServer {
  /** Base URL to enter in the app, e.g. http://127.0.0.1:12345/v1 */
  baseUrl: string
  /** Bodies of every POST /chat/completions request. */
  chatRequests: any[]
  /** Text of the tool result the app sent back for script step `step` (0-based), once it has. */
  toolResult(step: number): string | undefined
  close(): Promise<void>
}

export async function startScriptedLlmServer(options: {
  model: string
  script: ScriptedToolCall[]
  finalReply: string
  /** Port to listen on (default 0: a free port). The local cloud stack's fake model uses 4120 (infra/dev/fake-llm.ts). */
  port?: number
  /** Address to listen on (default 127.0.0.1). */
  host?: string
  /**
   * Names this server's tool call ids (`call_<prefix>_<n>`, default `e2e`). A chat refuses a call id it already saw,
   * so a test that starts a server again for each turn of one chat gives each its own prefix.
   */
  callIdPrefix?: string
}): Promise<ScriptedLlmServer> {
  const chatRequests: any[] = []
  let nextStep = 0
  const callId = (step: number) => `call_${options.callIdPrefix ?? 'e2e'}_${step + 1}`

  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', async () => {
      let body: any = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
      const path = (req.url ?? '').split('?')[0] ?? ''

      if (req.method === 'GET' && path.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: options.model, object: 'model', owned_by: 'e2e' }] }))
        return
      }
      if (req.method !== 'POST' || !path.endsWith('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
        return
      }

      chatRequests.push(body)
      const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }

      if (!body?.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'chatcmpl-e2e', object: 'chat.completion', created: 1, model: options.model,
          choices: [{ index: 0, message: { role: 'assistant', content: options.finalReply }, finish_reason: 'stop' }],
          usage,
        }))
        return
      }

      const offered: string[] = (Array.isArray(body?.tools) ? body.tools : [])
        .map((t: any) => t?.function?.name)
        .filter((name: unknown): name is string => typeof name === 'string')
      // A reply step is for the agent's turn, whose requests carry its tools. The requests made beside the turn
      // (the chat's title, the agent's emoji reaction once the prompt has passed the hooks) offer none: they get
      // the final reply and leave the step to the turn, whichever reaches this server first
      const step = options.script[nextStep]
      const tool = step && 'toolPattern' in step ? offered.find(name => step.toolPattern.test(name)) : undefined
      const reply = step && 'reply' in step && offered.length > 0 ? step.reply : undefined
      if (step && 'toolPattern' in step && tool && step.before) await step.before()

      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      const send = (delta: object, finishReason: string | null, extra: object = {}) => {
        res.write(`data: ${JSON.stringify({
          id: 'chatcmpl-e2e', object: 'chat.completion.chunk', created: 1, model: options.model,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
          ...extra,
        })}\n\n`)
      }
      send({ role: 'assistant', content: '' }, null)
      if (reply !== undefined) {
        const pause = step && 'reply' in step ? step.wordEvery : undefined
        for (const word of pause === undefined ? [reply] : reply.split(/(?<= )/)) {
          send({ content: word }, null)
          if (pause !== undefined) await new Promise(done => setTimeout(done, pause))
        }
        send({}, 'stop', { usage })
        nextStep++
      } else if (step && 'toolPattern' in step && tool) {
        send({
          tool_calls: [{ index: 0, id: callId(nextStep), type: 'function', function: { name: tool, arguments: JSON.stringify(step.arguments) } }],
        }, null)
        send({}, 'tool_calls', { usage })
        nextStep++
      } else {
        send({ content: options.finalReply }, null)
        send({}, 'stop', { usage })
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })

  const host = options.host ?? '127.0.0.1'
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, resolve)
  })
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://${urlHost(host)}:${port}/v1`,
    chatRequests,
    toolResult(step: number) {
      for (const request of [...chatRequests].reverse()) {
        const messages: any[] = Array.isArray(request?.messages) ? request.messages : []
        const result = messages.find(m => m?.role === 'tool' && m?.tool_call_id === callId(step))
        if (result) {
          if (typeof result.content === 'string') return result.content
          if (Array.isArray(result.content)) return result.content.map((p: any) => p?.text ?? '').join('\n')
        }
      }
      return undefined
    },
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
