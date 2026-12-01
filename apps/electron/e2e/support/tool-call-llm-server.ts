/**
 * An OpenAI-compatible model server that answers with scripted tool calls, so
 * end-to-end tests can make the agent run a shell command or write a file and
 * then check what the app's permission layer did with it.
 *
 * For each streamed chat request:
 * - if the last message is a tool result, the reply is `TOOL RESULT: <text>`
 *   (so a test can read whether the call ran, was denied or was blocked);
 * - otherwise the first rule whose `match` is in the last user message, and
 *   whose tool the request offers, answers with its tool call;
 * - otherwise the reply is `fallbackReply`.
 * Non-streamed requests (connection test, titles) get `fallbackReply`.
 * With `autoModeReview`, Auto mode's reviewer gets that verdict instead (streamed or not).
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { autoModeVerdict, isAutoModeReview, lastUserText } from './fake-llm-server'

export interface ToolCallRule {
  /** Text the last user message must contain. */
  match: string
  /** Pi tool name: `bash`, `write`, `edit`, `read`, ... or a session tool such as `office_excel` */
  tool: string
  arguments: Record<string, unknown>
}

export interface ToolCallLlmServer {
  baseUrl: string
  /** Every chat request body received, in order. */
  requests: any[]
  /** Tool result texts the model was sent back, in order. */
  toolResults: string[]
  close(): Promise<void>
}

function messageText(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  return ''
}

export async function startToolCallLlmServer(options: {
  rules: ToolCallRule[]
  model?: string
  fallbackReply?: string
  /**
   * Answer Auto mode's reviewer (permission level Auto, the default for new chats) with this verdict.
   * Without it the reviewer gets `fallbackReply`, which is no verdict, so Auto asks the person
   * before each command ("could not be checked").
   */
  autoModeReview?: 'allow' | 'block'
}): Promise<ToolCallLlmServer> {
  const model = options.model ?? 'fake-model'
  const fallbackReply = options.fallbackReply ?? 'Done.'
  const requests: any[] = []
  const toolResults: string[] = []
  let callCounter = 0

  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      let body: any = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      const path = (req.url ?? '').split('?')[0] ?? ''

      if (req.method === 'GET' && path.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: model, object: 'model', owned_by: 'e2e' }] }))
        return
      }
      if (req.method !== 'POST' || !path.endsWith('/chat/completions')) {
        res.writeHead(404).end('not found')
        return
      }
      requests.push(body)
      const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }

      const review = options.autoModeReview && isAutoModeReview(body) ? autoModeVerdict(options.autoModeReview) : undefined
      if (!body?.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          id: 'chatcmpl-e2e', object: 'chat.completion', created: 1, model,
          choices: [{ index: 0, message: { role: 'assistant', content: review ?? fallbackReply }, finish_reason: 'stop' }], usage,
        }))
        return
      }

      const messages: any[] = Array.isArray(body.messages) ? body.messages : []
      const last = messages[messages.length - 1]
      let text: string | null = null
      let toolCall: { name: string; arguments: string } | null = null
      if (review) {
        text = review
      } else if (last?.role === 'tool') {
        const result = messageText(last)
        toolResults.push(result)
        text = `TOOL RESULT: ${result.replace(/\s+/g, ' ').slice(0, 400)}`
      } else {
        const userText = lastUserText(body)
        // Only a request that offers the tool gets the call (title and other side requests offer none).
        const offered: string[] = (Array.isArray(body.tools) ? body.tools : []).map((t: any) => t?.function?.name ?? t?.name)
        // A rule's tool matches the offered name exactly, or a prefixed session tool (`…__office_excel`).
        const offeredName = (tool: string) => offered.find(name => name === tool || name?.endsWith(`__${tool}`))
        const rule = options.rules.find(r => userText.includes(r.match) && offeredName(r.tool))
        if (rule) toolCall = { name: offeredName(rule.tool)!, arguments: JSON.stringify(rule.arguments) }
        else text = fallbackReply
      }

      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      const send = (delta: object, finishReason: string | null, extra: object = {}) => {
        res.write(`data: ${JSON.stringify({
          id: 'chatcmpl-e2e', object: 'chat.completion.chunk', created: 1, model,
          choices: [{ index: 0, delta, finish_reason: finishReason }], ...extra,
        })}\n\n`)
      }
      send({ role: 'assistant', content: '' }, null)
      if (toolCall) {
        callCounter++
        send({ tool_calls: [{ index: 0, id: `call_e2e_${callCounter}`, type: 'function', function: { name: toolCall.name, arguments: toolCall.arguments } }] }, null)
        send({}, 'tool_calls', { usage })
      } else {
        send({ content: text }, null)
        send({}, 'stop', { usage })
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    toolResults,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
