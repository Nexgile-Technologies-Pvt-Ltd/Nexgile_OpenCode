/**
 * A minimal Anthropic Messages API server for end-to-end tests of the Claude
 * Agent SDK backend. When the request offers the Bash tool it asks to run
 * `command`; when the tool result comes back it replies with that result and
 * records it. Anything else gets a short text reply. `toolUse` can pick another
 * tool call first (e.g. an MCP source's tool).
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeAnthropicServer {
  url: string
  /** Bash results the model was sent back, in order. */
  results: string[]
  /** Every /v1/messages request body, in order. */
  requests: any[]
  /** The path and headers of each of `requests`, in the same order. */
  requestMeta: Array<{ path: string; headers: IncomingHttpHeaders }>
  close(): Promise<void>
}

export interface FakeAnthropicOptions {
  /** A tool call to make instead of Bash (checked before it; never once a tool result came back). */
  toolUse?: (body: any) => { name: string; input: Record<string, unknown> } | undefined
  /** A tool call to make once a tool result came back (the result is still recorded), e.g. after a search loaded the tool. */
  nextToolUse?: (body: any) => { name: string; input: Record<string, unknown> } | undefined
  /** What the model says where it calls no tool, once it has thought about it; without an answer it does as without this. */
  say?: (body: any) => Promise<string | undefined> | string | undefined
  /** Whether the key of a request is refused, as Anthropic does it: 401 `invalid x-api-key`. */
  refuses?: (key: string) => boolean
}

export async function startFakeAnthropicServer(command: string, options: FakeAnthropicOptions = {}): Promise<FakeAnthropicServer> {
  const results: string[] = []
  const requests: any[] = []
  const requestMeta: FakeAnthropicServer['requestMeta'] = []
  let counter = 0
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', async () => {
      const body = raw ? JSON.parse(raw) : {}
      const path = (req.url ?? '').split('?')[0] ?? ''
      if (path.endsWith('/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }))
        return
      }
      if (!path.endsWith('/v1/messages')) {
        res.writeHead(404).end()
        return
      }
      if (options.refuses?.(String(req.headers['x-api-key'] ?? req.headers.authorization?.slice('Bearer '.length) ?? ''))) {
        res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }))
        return
      }
      requests.push(body)
      requestMeta.push({ path, headers: req.headers })
      const messages: any[] = Array.isArray(body.messages) ? body.messages : []
      // Newer models get the CLI's reminders as trailing `system` messages: the turn is the last other one
      const conversation = messages.filter((m: any) => m?.role !== 'system')
      const last = conversation[conversation.length - 1]
      const toolResult = Array.isArray(last?.content) ? last.content.find((c: any) => c?.type === 'tool_result') : undefined
      const offersBash = Array.isArray(body.tools) && body.tools.some((t: any) => t?.name === 'Bash')
      let block: any
      const picked = toolResult ? options.nextToolUse?.(body) : options.toolUse?.(body)
      const said = picked ? undefined : await options.say?.(body)
      if (toolResult) {
        const text = typeof toolResult.content === 'string'
          ? toolResult.content
          : (toolResult.content ?? []).map((c: any) => c?.text ?? '').join('')
        results.push(text)
        block = picked
          ? { type: 'tool_use', id: `toolu_e2e_${++counter}`, name: picked.name, input: picked.input }
          : { type: 'text', text: said ?? `Tool result: ${text}` }
      } else if (picked) {
        block = { type: 'tool_use', id: `toolu_e2e_${++counter}`, name: picked.name, input: picked.input }
      } else if (said !== undefined) {
        block = { type: 'text', text: said }
      } else if (offersBash) {
        block = { type: 'tool_use', id: `toolu_e2e_${++counter}`, name: 'Bash', input: { command, description: 'Sandbox probe' } }
      } else {
        block = { type: 'text', text: 'OK' }
      }
      const stopReason = block.type === 'tool_use' ? 'tool_use' : 'end_turn'
      const message = {
        id: `msg_e2e_${++counter}`, type: 'message', role: 'assistant', model: body.model,
        content: [block], stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
      }
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (type: string, data: Record<string, unknown>) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      send('message_start', { message: { ...message, content: [], stop_reason: null } })
      if (block.type === 'tool_use') {
        send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } })
        send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
      } else {
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
        send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: block.text } })
      }
      send('content_block_stop', { index: 0 })
      send('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 5 } })
      send('message_stop', {})
      res.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    results,
    requests,
    requestMeta,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
