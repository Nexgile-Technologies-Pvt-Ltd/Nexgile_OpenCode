/**
 * A tiny OpenAI-compatible model server for end-to-end tests, so a chat can
 * run through the whole app (UI, session manager, Pi agent subprocess, HTTP)
 * without a real provider, an API key or network access.
 *
 * It answers `POST <base>/chat/completions` (streaming and non-streaming) with
 * a fixed reply, `GET <base>/models` (one model, or the `models` given) and, when
 * `transcription` is set, `POST <base>/audio/transcriptions` (voice input), and
 * records every request, so a test can check which model each request went to.
 *
 * The Claude program asks it as it asks Anthropic (`POST <base>/messages`): the same script answers, and the request is
 * recorded in OpenAI's shape (anthropic-shape.ts).
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { anthropicStream, anthropicUsage, asOpenAiRequest, isOfClaudeProgram, justAnswered, LOOK_UP, toLookUp } from './anthropic-shape.ts'

export interface RecordedRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: any
  /** The recording of a voice-input request (`POST /audio/transcriptions`). */
  audio?: Buffer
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
  /** Let so much time pass after each word, as a real model does. Left out: all of them come at once. */
  everyMs?: number
  /** Hold the stream open this long before finishing (to observe "working" states). */
  delayMs?: number
  /** Hold the stream open until this settles: a test lets the turn finish once it has seen a state. */
  holdUntil?: Promise<unknown>
  /** Tool calls to make. The agent runs them and sends the results in its next request. */
  toolCalls?: FakeToolCall[]
  /** Fail the request with this HTTP status and error message instead of answering. */
  error?: { status: number; message: string }
  /** Drop the connection without answering, as a network failure does (TLS handshake, reset). */
  drop?: boolean
  /** Drop the connection in the middle, once the words of `content` are out: the answer has no end. */
  cutOff?: boolean
  /** The usage the answer reports (default 10 prompt and 5 completion tokens), e.g. to check metering (RUN-12). */
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens: number } }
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
  /**
   * Answer `POST /audio/transcriptions` (voice input) with this text, or with what the function
   * returns for the uploaded audio (e.g. a real local speech-to-text server). Without it the
   * endpoint is missing (404), as on a server that has none.
   */
  transcription?: string | ((upload: TranscriptionUpload) => Promise<string> | string)
  /**
   * Answer Auto mode's reviewer (permission level Auto, the default for new chats) with this verdict.
   * Without it the reviewer gets the fixed reply, which is no verdict, so every action Auto sends it
   * asks the person ("could not be checked").
   */
  autoModeReview?: 'allow' | 'block'
  /** Port to listen on (default 0: a free port). The local cloud stack's fake model uses 4120 (infra/dev/fake-llm.ts). */
  port?: number
  /** Address to listen on (default 127.0.0.1). */
  host?: string
}

/** A voice recording the app sent to `POST /audio/transcriptions` (multipart). */
export interface TranscriptionUpload {
  fields: Record<string, string>
  fileName: string
  fileType: string
  audio: Buffer
}

/** The parts of a `multipart/form-data` body. */
export function parseMultipart(body: Buffer, contentType: string): TranscriptionUpload {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType)
  const upload: TranscriptionUpload = { fields: {}, fileName: '', fileType: '', audio: Buffer.alloc(0) }
  if (!boundary) return upload
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`)
  let start = body.indexOf(delimiter)
  while (start !== -1) {
    const next = body.indexOf(delimiter, start + delimiter.length)
    if (next === -1) break
    const part = body.subarray(start + delimiter.length + 2, next - 2) // skip CRLF after the delimiter, before the next
    const split = part.indexOf('\r\n\r\n')
    if (split !== -1) {
      const headers = part.subarray(0, split).toString('utf8')
      const content = part.subarray(split + 4)
      const name = /name="([^"]*)"/.exec(headers)?.[1] ?? ''
      const fileName = /filename="([^"]*)"/.exec(headers)?.[1]
      if (fileName !== undefined) {
        upload.fileName = fileName
        upload.fileType = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? ''
        upload.audio = Buffer.from(content)
      } else {
        upload.fields[name] = content.toString('utf8')
      }
    }
    start = next
  }
  return upload
}

/** Decides the answer to a streamed chat request; return undefined for the fixed reply. */
export type FakeResponder = (body: any) => FakeTurn | undefined
export type FakeLlmServerOptions = FakeLlmOptions

export async function startFakeLlmServer(options: FakeLlmOptions): Promise<FakeLlmServer> {
  const requests: RecordedRequest[] = []
  /** Of the Claude program: answers that wait until their tools are looked up, by the call that looks them up. Their second request is not recorded: a script was asked once. */
  const waiting = new Map<string, FakeTurn>()
  let asked = 0
  // A chat can outlive this server: a second one must not give out the same ids of tool calls again
  const started = Date.now().toString(36)
  const defaultModel = options.model ?? options.models?.[0] ?? 'fake-model'
  const advertised = options.emptyModelList ? [] : options.models?.length ? options.models : [defaultModel]

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      const bytes = Buffer.concat(chunks)
      const raw = bytes.toString('utf8')
      const path = (req.url ?? '').split('?')[0] ?? ''

      // Voice input: OpenAI-style `/audio/transcriptions`, or DeepSeek's `/v1/tools/asr`
      const deepseekAsr = path.endsWith('/tools/asr')
      if (req.method === 'POST' && (path.endsWith('/audio/transcriptions') || deepseekAsr)) {
        const upload = parseMultipart(bytes, String(req.headers['content-type'] ?? ''))
        requests.push({ method: req.method, url: req.url ?? '', headers: req.headers, body: { ...upload.fields, fileName: upload.fileName, fileType: upload.fileType, audioBytes: upload.audio.length }, audio: upload.audio })
        const answer = options.transcription
        if (answer === undefined) {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'Not found' } }))
          return
        }
        void Promise.resolve(typeof answer === 'function' ? answer(upload) : answer).then(
          text => {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify(deepseekAsr ? { request_id: 'fake-asr', text, duration_ms: 1000 } : { text }))
          },
          (error: unknown) => {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : String(error) } }))
          },
        )
        return
      }

      let body: any = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
      const asClaude = req.method === 'POST' && path.endsWith('/messages')
      const ofProgram = asClaude && isOfClaudeProgram(body)
      const nth = ++asked
      const ofMessages = body
      const waited = ofProgram ? justAnswered(ofMessages).map((id) => waiting.get(id)).find(Boolean) : undefined
      if (asClaude) body = asOpenAiRequest(body)
      if (!waited) requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })

      if (req.method === 'GET' && path.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: advertised.map(id => ({ id, object: 'model', owned_by: 'e2e' })) }))
        return
      }

      if (req.method === 'POST' && path.endsWith('/messages/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ input_tokens: 10 }))
        return
      }

      if (asClaude || (req.method === 'POST' && path.endsWith('/chat/completions'))) {
        const model = body?.model ?? defaultModel
        const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        const review = options.autoModeReview && isAutoModeReview(body) ? autoModeVerdict(options.autoModeReview) : undefined
        const scripted: FakeTurn | undefined = review ? { content: review } : body?.stream ? waited ?? options.respond?.(body) : undefined
        if (scripted?.drop) {
          req.socket.destroy()
          return
        }
        if (scripted?.error) {
          res.writeHead(scripted.error.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ...(asClaude && { type: 'error' }), error: { message: scripted.error.message, type: 'invalid_request_error', code: null } }))
          return
        }
        if (body?.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
          const claude = asClaude ? anthropicStream((text) => res.write(text), { id: `msg_e2e${started}x${nth}`, model, ofProgram }) : undefined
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
          const answer: FakeTurn = scripted ?? { content: options.reply }
          const unknown = ofProgram && !waited ? toLookUp(ofMessages, answer.toolCalls ?? []) : []
          if (unknown.length > 0) waiting.set(`call_e2e_${started}_${nth}_0`, answer)
          const turn: FakeTurn = unknown.length > 0
            ? { toolCalls: [{ name: LOOK_UP, arguments: { query: `select:${unknown.join(',')}`, max_results: unknown.length } }], usage: { prompt_tokens: 0, completion_tokens: 0 } }
            : answer
          const text = turn.content ?? turn.text
          const reported = turn.usage ? { total_tokens: turn.usage.prompt_tokens + turn.usage.completion_tokens, ...turn.usage } : usage
          if (claude) claude.start(anthropicUsage(reported))
          else send({ role: 'assistant', content: '' }, null)
          const say = (piece: string) => (claude ? claude.text(piece) : send({ content: piece }, null))
          // Stream word by word so the app's incremental rendering is exercised.
          const pieces = text ? text.split(/(?<= )/) : []
          const toolCalls = turn.toolCalls ?? []
          const sendCalls = () => toolCalls.forEach((call, index) => {
            const id = `call_e2e_${started}_${nth}_${index}`
            if (claude) return claude.call(id, call.name, call.arguments)
            send({
              tool_calls: [{
                index,
                id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.arguments) },
              }],
            }, null)
          })
          const finish = () => {
            if (claude) claude.end(toolCalls.length > 0 ? 'tool_use' : 'end_turn', anthropicUsage(reported))
            else {
              send({}, toolCalls.length > 0 ? 'tool_calls' : 'stop', { usage: reported })
              res.write('data: [DONE]\n\n')
            }
            res.end()
          }
          const after = () => (turn.delayMs ? setTimeout(finish, turn.delayMs) : finish())
          const end = () => {
            if (turn.cutOff) return void res.write('', () => res.destroy())
            sendCalls()
            if (turn.holdUntil) void turn.holdUntil.then(after, after)
            else after()
          }
          if (turn.everyMs) {
            const timer = setInterval(() => {
              const piece = pieces.shift()
              if (piece !== undefined && !res.destroyed) return say(piece)
              clearInterval(timer)
              if (!res.destroyed) end()
            }, turn.everyMs)
            return
          }
          for (const piece of pieces) say(piece)
          end()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        if (asClaude) {
          res.end(JSON.stringify({ id: `msg_e2e${started}x${nth}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: review ?? options.reply }], stop_reason: 'end_turn', stop_sequence: null, usage: anthropicUsage(usage) }))
          return
        }
        res.end(JSON.stringify({
          id: 'chatcmpl-e2e',
          object: 'chat.completion',
          created: 1,
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: review ?? options.reply }, finish_reason: 'stop' }],
          usage,
        }))
        return
      }

      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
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
    requests,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

/** The host part of a URL for a listen address (a wildcard address is reached on 127.0.0.1). */
export function urlHost(host: string): string {
  if (host === '0.0.0.0' || host === '::') return '127.0.0.1'
  return host.includes(':') ? `[${host}]` : host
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

/** A request from Auto mode's reviewer: its system prompt (packages/shared auto-mode/classifier-prompt.ts) opens this way. */
export function isAutoModeReview(body: any): boolean {
  return systemPromptText(body).startsWith('You review one action an AI coding agent wants to take')
}

/** The reviewer's answer (JSON text) for a verdict. */
export function autoModeVerdict(decision: 'allow' | 'block'): string {
  return JSON.stringify(decision === 'allow'
    ? { decision, category: null, reason: 'The person asked for this.' }
    : { decision, category: 'scope_escalation', reason: 'The person did not ask for this.' })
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
