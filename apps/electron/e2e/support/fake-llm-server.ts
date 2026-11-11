/**
 * A tiny OpenAI-compatible model server for end-to-end tests, so a chat can
 * run through the whole app (UI, session manager, Pi agent subprocess, HTTP)
 * without a real provider, an API key or network access.
 *
 * It answers `POST <base>/chat/completions` (streaming and non-streaming) with
 * a fixed reply and `GET <base>/models` (one model, or the `models` given), and
 * records every request, so a test can check which model each request went to.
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

/** A tool call the fake model makes instead of (or before) answering. */
export interface FakeToolCall {
  name: string
  arguments: Record<string, unknown>
}

/** What the fake model answers to one chat request. */
export interface FakeTurn {
  /** Text reply (streamed word by word). */
  content?: string
  /** Same as `content`. */
  text?: string
  /** Hold the stream open this long before finishing (to observe "working" states). */
  delayMs?: number
  /** Hold the stream open until this settles: a test lets the turn finish once it has seen a state. */
  holdUntil?: Promise<unknown>
  /** Tool calls to make. The agent runs them and sends the results in its next request. */
  toolCalls?: FakeToolCall[]
  /** Fail the request with this HTTP status and error message instead of answering. */
  error?: { status: number; message: string }
}

export interface FakeLlmOptions {
  /** Default text reply. */
  reply: string
  model?: string
  /** Models `GET /models` lists (default: just `model`), e.g. a large and a small one. */
  models?: string[]
  /** `GET /models` answers an empty list (a server with no model loaded). */
  emptyModelList?: boolean
  /**
   * Decide the answer per request (streaming chat requests only). Return undefined to fall back
   * to `reply`. Use it to script tool calls: answer with `toolCalls` while the last message is the
   * user's, then with text once the tool result came back (see `lastMessageRole`).
   */
  respond?: FakeResponder
}

/** Decides the answer to a streamed chat request; return undefined for the fixed reply. */
export type FakeResponder = (body: any) => FakeTurn | undefined
export type FakeLlmServerOptions = FakeLlmOptions

export async function startFakeLlmServer(options: FakeLlmOptions): Promise<FakeLlmServer> {
  const requests: RecordedRequest[] = []
  const defaultModel = options.model ?? options.models?.[0] ?? 'fake-model'
  const advertised = options.emptyModelList ? [] : options.models?.length ? options.models : [defaultModel]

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
        res.end(JSON.stringify({ object: 'list', data: advertised.map(id => ({ id, object: 'model', owned_by: 'e2e' })) }))
        return
      }

      if (req.method === 'POST' && path.endsWith('/chat/completions')) {
        const model = body?.model ?? defaultModel
        const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        const scripted: FakeTurn | undefined = body?.stream ? options.respond?.(body) : undefined
        if (scripted?.error) {
          res.writeHead(scripted.error.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: scripted.error.message, type: 'invalid_request_error', code: null } }))
          return
        }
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
          const turn: FakeTurn = scripted ?? { content: options.reply }
          const text = turn.content ?? turn.text
          send({ role: 'assistant', content: '' }, null)
          // Stream word by word so the app's incremental rendering is exercised.
          if (text) for (const piece of text.split(/(?<= )/)) send({ content: piece }, null)
          const toolCalls = turn.toolCalls ?? []
          toolCalls.forEach((call, index) => {
            send({
              tool_calls: [{
                index,
                id: `call_e2e_${requests.length}_${index}`,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.arguments) },
              }],
            }, null)
          })
          const finish = () => {
            send({}, toolCalls.length > 0 ? 'tool_calls' : 'stop', { usage })
            res.write('data: [DONE]\n\n')
            res.end()
          }
          const after = () => (turn.delayMs ? setTimeout(finish, turn.delayMs) : finish())
          if (turn.holdUntil) void turn.holdUntil.then(after, after)
          else after()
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

/** Requests the agent made for a chat turn (they carry its tools; titles and connection tests do not). */
export function agentTurnRequests(requests: RecordedRequest[], prompt: string): RecordedRequest[] {
  return requests.filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(prompt))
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

/** Role of the last message in an OpenAI chat request ('user', 'assistant', 'tool', …). */
export function lastMessageRole(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages.length > 0 ? String(messages[messages.length - 1]?.role ?? '') : ''
}

/** Text of the whole system prompt of an OpenAI chat request. */
export function systemPromptText(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages
    .filter(m => m?.role === 'system' || m?.role === 'developer')
    .map(m => typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => p?.text ?? '').join('\n') : '')
    .join('\n')
}

/** Text of every message of an OpenAI chat request, joined (system, user, assistant and tool). */
export function allMessagesText(body: any): string {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages
    .map(m => typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p: any) => p?.text ?? '').join('\n') : '')
    .join('\n')
}

/** Text content of an OpenAI message (string or content parts). */
export function messageText(message: any): string {
  if (!message) return ''
  if (typeof message.content === 'string') return message.content
  if (Array.isArray(message.content)) {
    return message.content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  }
  return ''
}

/**
 * A responder for tool tests: when the latest user prompt contains a trigger,
 * the model makes that trigger's tool calls; once the tool results come back it
 * replies `Tool result: <output>` so the transcript (and the test) can see what
 * the agent was told. Any other prompt gets the fixed reply.
 */
export function toolCallsOnPrompt(triggers: Record<string, FakeToolCall[]>): FakeResponder {
  return (body) => {
    // Only the agent's own requests carry tools (title generation and other side queries do not).
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
    const last = messages[messages.length - 1]
    if (last?.role === 'tool') {
      const results: string[] = []
      for (let i = messages.length - 1; i >= 0 && messages[i]?.role === 'tool'; i--) results.unshift(messageText(messages[i]))
      return { content: `Tool result: ${results.join('\n')}` }
    }
    if (last?.role !== 'user') return undefined
    const text = messageText(last)
    for (const [trigger, calls] of Object.entries(triggers)) {
      if (text.includes(trigger)) return { toolCalls: calls }
    }
    return undefined
  }
}

/** Name of the offered tool whose name matches `pattern` (e.g. the agent's shell tool), if any. */
export function offeredToolName(body: any, pattern: RegExp): string | undefined {
  const tools: any[] = Array.isArray(body?.tools) ? body.tools : []
  return tools.map(t => t?.function?.name ?? t?.name).find((name): name is string => typeof name === 'string' && pattern.test(name))
}

/** Text of every tool result message in an OpenAI chat request. */
export function toolResultTexts(body: any): string[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  return messages.filter(m => m?.role === 'tool').map(m => messageText(m))
}
