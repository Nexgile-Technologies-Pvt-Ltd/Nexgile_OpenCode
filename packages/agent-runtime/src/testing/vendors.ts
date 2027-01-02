/**
 * Made-up vendors of models: one server that answers in the shapes of OpenAI (chat and responses), Anthropic, Azure
 * OpenAI, Amazon Bedrock and Google Vertex, and that fails as they do. For the tests of everything that calls a model
 * through a real connection (RTM-5). It listens on this machine only.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { crc32 } from 'node:zlib'
import { placeRefuses, vendorRefuses } from './vendor-rules.ts'

export type VendorShape = 'chat' | 'responses' | 'anthropic' | 'bedrock' | 'vertex'

/** What the next answer is. Without a plan the server answers `text`. */
export type VendorPlan =
  /** `thinks`: what the model thinks before its answer, where the vendor shows it. `beforeMs`: how long it is silent before its first word. */
  | { kind: 'text'; text?: string[]; usage?: MadeUpUsage | null; ended?: 'stop' | 'length'; pauseMs?: number; thinks?: string; beforeMs?: number }
  | { kind: 'tool'; name: string; input: string; id?: string; usage?: MadeUpUsage }
  /**
   * Anything that a model can write: a text, calls of tools, or both, with an end that need not fit. `change` gets each value before it is
   * written, with its place, and `spoil` the pieces before they leave.
   */
  | { kind: 'said'; text: string[]; calls: SaidCall[]; ended: 'stop' | 'length' | 'tools'; usage?: Partial<MadeUpUsage> | null; version?: string; change?: (value: object, at: number) => object; spoil?: (pieces: Array<string | Uint8Array>) => Array<string | Uint8Array> }
  /** An error with a status, in the shape of the vendor, or with the text as it is. */
  /** `after`: it goes out when this has happened, such as when other questions are here too. */
  | { kind: 'error'; status: number; code?: string; message?: string; headers?: Record<string, string>; body?: string; after?: Promise<unknown> }
  /** Writes half an answer and closes the connection. */
  | { kind: 'broken' }
  /** Says in the stream that it cannot go on. */
  | { kind: 'error_in_stream'; code: string; message: string }
  | { kind: 'filtered' }
  /** Claude says no before it has written anything, and names the subject or none. Only for the form of Claude. */
  | { kind: 'refused'; category: string | null }
  /** Gemini does not take the question, and says so with numbers and without an answer. Only for the form of Google. */
  | { kind: 'blocked' }
  /** Closes the connection without an answer. */
  | { kind: 'hang_up' }
  /** Takes the request and says nothing. `afterHeaders`: after it said that an answer begins. */
  | { kind: 'silent'; afterHeaders?: boolean }
  /** Begins a piece and never ends it: up to 300 MB, as fast as somebody reads. Not for Bedrock. */
  | { kind: 'endless' }
  /** One piece that is no JSON, and then a proper end. Not for Bedrock. */
  | { kind: 'no_json'; text: string }

export interface SaidCall {
  id?: string
  name?: string
  /** As the model wrote it, which need not be JSON. Google sends a value and no text: there it is one of the text then. */
  input: string
}

export interface MadeUpUsage {
  /** Without the cached ones. */
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  /** A part of `output`. Without it, a vendor that need not say it says nothing. */
  thinking?: number
  /** As the servers of some makers count: the thinking stands beside `output`, and only the sum of all has both. For the form `chat`. */
  isThinkingApart?: boolean
}

/** Stands where the vendor is silent for `beforeMs`. */
const SILENCE = ''

export interface SeenRequest {
  method: string
  path: string
  headers: http.IncomingHttpHeaders
  body: Record<string, unknown>
}

/** A line of the bill that a made-up maker writes by its own rules, whatever it has said of a request. */
export interface OnTheBill {
  path: string
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

export interface MadeUpVendors {
  /** `http://127.0.0.1:<port>`. */
  address: string
  seen: SeenRequest[]
  /** Why the real vendors would not have taken requests that came here. Each of them was answered with 400, whatever the plan was. */
  refused: string[]
  /** What each of them wants money for. A question that nobody answered is on it when its maker has read it. */
  bill: OnTheBill[]
  /** The bytes of an endless answer that somebody has read, or that wait in between. */
  endlessBytes: number
  /** The answers to the next requests, in their order. A function looks at the request first: for requests that come side by side. */
  plan(...plans: Array<VendorPlan | ((request: SeenRequest) => VendorPlan)>): void
  /** What a request gets that has no plan. Without it: a text. */
  otherwise?: (request: SeenRequest) => VendorPlan
  /** Forgets the plans that nobody used and the requests so far. */
  reset(): void
  close(): Promise<void>
}

/** What a model that can do everything answers to the questions of the test of a model (`models/questions.ts`). Null: this is another question. */
export function goodAtTheTest({ body }: Pick<SeenRequest, 'body'>): VendorPlan | null {
  const asked = JSON.stringify(body)
  if (asked.includes('Call the tool \\"note\\"')) return { kind: 'tool', name: 'note', input: '{"word":"ready"}' }
  if (asked.includes('The order A-17 has 3 items')) return { kind: 'text', text: ['{"order":"A-17",', '"items":3,', '"paid":true}'] }
  return asked.includes('Which number stands in the picture?') ? { kind: 'text', text: ['47'] } : null
}

export const MADE_UP_USAGE: MadeUpUsage = { input: 600, output: 25, cacheRead: 400, cacheWrite: 0 }
export const MADE_UP_VERSION = 'made-up-1-20260930'

export async function startVendors(tls?: { key: string; cert: string }): Promise<MadeUpVendors> {
  const plans: Array<VendorPlan | ((request: SeenRequest) => VendorPlan)> = []
  const seen: SeenRequest[] = []
  const refused: string[] = []
  const bill: OnTheBill[] = []
  const answer = (request: http.IncomingMessage, response: http.ServerResponse): void => {
    const pieces: Buffer[] = []
    request.on('data', piece => pieces.push(piece as Buffer))
    request.on('end', () => {
      const text = Buffer.concat(pieces).toString('utf8')
      const path = request.url ?? '/'
      if (path.startsWith('/token') || path.endsWith('/oauth2/v2.0/token')) {
        seen.push({ method: request.method ?? '', path, headers: request.headers, body: Object.fromEntries(new URLSearchParams(text)) })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ access_token: path === '/token' ? 'made-up-google-token' : 'made-up-azure-token', expires_in: 3600, token_type: 'Bearer' }))
        return
      }
      const asked: SeenRequest = { method: request.method ?? '', path, headers: request.headers, body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>) }
      seen.push(asked)
      const next = plans.shift() ?? vendors.otherwise ?? { kind: 'text' }
      const plan = typeof next === 'function' ? next(asked) : next
      const [fault, ...more] = [...placeRefuses(asked), ...vendorRefuses(shapeOf(path), asked.body, { isAzure: path.startsWith('/openai/'), ...modelIn(path) })]
      if (fault !== undefined) {
        refused.push(fault, ...more)
        return void write(shapeOf(path), refusalOf(shapeOf(path), fault), response)
      }
      let isOnBill = false
      const onBill = (usage: MadeUpUsage | null): void => {
        if (usage && !isOnBill) bill.push({ path, input: usage.input, cacheRead: usage.cacheRead ?? 0, cacheWrite: usage.cacheWrite ?? 0, output: usage.output })
        isOnBill = true
      }
      if (plan.kind === 'broken' || plan.kind === 'hang_up') onBill(wantedFor(path, plan))
      // it stands there before the last piece goes out, so that nobody has to wait for it
      const end = response.end.bind(response) as (...pieces: unknown[]) => http.ServerResponse
      response.end = (...pieces: unknown[]) => {
        onBill(wantedFor(path, plan))
        return end(...pieces)
      }
      // who goes away in the middle pays for what was done by then
      response.on('close', () => onBill(wantedWhenCut(path, response.headersSent)))
      if (plan.kind === 'endless') return void writeEndless(response, vendors)
      void write(shapeOf(path), plan, response)
    })
  }
  const server = tls ? (await import('node:https')).createServer(tls, answer) : http.createServer(answer)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const vendors: MadeUpVendors = {
    address: `${tls ? 'https' : 'http'}://127.0.0.1:${port}`,
    seen,
    refused,
    bill,
    endlessBytes: 0,
    plan: (...next) => void plans.push(...next),
    reset: () => {
      plans.length = 0
      seen.length = 0
      refused.length = 0
      bill.length = 0
      vendors.endlessBytes = 0
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
  return vendors
}

const isGeminiApi = (path: string): boolean => path.startsWith('/v1beta/')

/** By the rules that `../models/billed.ts` names, written a second time. */
function wantedFor(path: string, plan: VendorPlan): MadeUpUsage | null {
  const all = { ...MADE_UP_USAGE, ...('usage' in plan && plan.usage) }
  switch (plan.kind) {
    case 'error': {
      const isAzure = path.startsWith('/openai/') || path.includes('api-version=')
      return isAzure && (plan.status === 408 || (plan.status === 400 && plan.code === 'content_filter')) ? { ...all, output: 0 } : null
    }
    case 'hang_up':
    case 'no_json':
      return null
    case 'broken':
      return { ...all, output: 4 }
    case 'refused':
      return plan.category === null || ['cyber', 'cryptanalysis', 'general_harms'].includes(plan.category) ? null : { ...all, output: 0 }
    case 'blocked':
      return isGeminiApi(path) ? null : { ...all, output: 0 }
    case 'text':
      // a model that answers with nothing has written nothing
      return plan.text?.every((text) => text === '') ? { ...all, output: 0 } : all
    default:
      return all
  }
}
const wantedWhenCut = (path: string, hasBegun: boolean): MadeUpUsage | null => (isGeminiApi(path) && !hasBegun ? null : { ...MADE_UP_USAGE, output: hasBegun ? 4 : 0 })

async function writeEndless(response: http.ServerResponse, vendors: MadeUpVendors): Promise<void> {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write('data: {"text":"')
  const piece = Buffer.alloc(100_000, 'a')
  let goOn = () => {}
  response.on('drain', () => goOn()).on('close', () => goOn())
  while (!response.destroyed && vendors.endlessBytes < 300_000_000) {
    vendors.endlessBytes += piece.length
    if (!response.write(piece) && !response.destroyed) await new Promise<void>(resolve => (goOn = resolve))
  }
  response.end()
}

/** Bedrock and Google have the name of the model in the address. */
const modelIn = (path: string): { model?: string } => {
  const found = /\/models?\/([^/:]+(?::\d+)?)/.exec(decodeURIComponent(path))
  return found ? { model: found[1]! } : {}
}

function shapeOf(path: string): VendorShape {
  if (path.includes('/chat/completions')) return 'chat'
  if (path.includes('/responses')) return 'responses'
  if (path.includes('/messages') || path.includes('/publishers/anthropic/')) return 'anthropic'
  if (path.endsWith(':streamRawPredict')) return 'chat'
  if (path.includes('converse-stream')) return 'bedrock'
  return 'vertex'
}

async function write(shape: VendorShape, plan: Exclude<VendorPlan, { kind: 'endless' }>, response: http.ServerResponse): Promise<void> {
  if (plan.kind === 'hang_up') return void response.destroy()
  if (plan.kind === 'silent') {
    if (plan.afterHeaders) {
      response.writeHead(200, { 'content-type': contentType(shape) })
      response.flushHeaders()
    }
    return
  }
  if (plan.kind === 'error') {
    const body = plan.body ?? errorBody(shape, plan)
    await plan.after
    response.writeHead(plan.status, {
      'content-type': body.startsWith('{') ? 'application/json' : 'text/html',
      ...(shape === 'bedrock' && plan.code && { 'x-amzn-errortype': plan.code }),
      ...plan.headers,
    })
    response.end(body)
    return
  }
  if (plan.kind === 'no_json') {
    response.writeHead(200, { 'content-type': contentType(shape) })
    // The name of an event that each of the vendors has, so that its library reads the piece
    response.end(`${shape === 'anthropic' ? 'event: message_start\n' : ''}data: {"text": ${plan.text}\n\n`)
    return
  }
  response.writeHead(200, { 'content-type': contentType(shape), ...(shape === 'bedrock' && { 'x-amzn-requestid': 'made-up' }) })
  const frames = framesOf(shape, plan)
  for (const [index, frame] of frames.entries()) {
    if (frame === SILENCE) {
      response.flushHeaders()
      await new Promise(resolve => setTimeout(resolve, (plan as { beforeMs: number }).beforeMs))
      continue
    }
    if (plan.kind === 'text' && plan.pauseMs && index > 0) await new Promise(resolve => setTimeout(resolve, plan.pauseMs))
    response.write(frame)
  }
  if (plan.kind === 'broken') {
    // The pieces have to arrive before the connection ends, on a busy machine too
    setTimeout(() => response.destroy(), 150)
    return
  }
  response.end()
}

function refusalOf(shape: VendorShape, message: string): Extract<VendorPlan, { kind: 'error' }> {
  const code = { chat: 'invalid_request_error', responses: 'invalid_request_error', anthropic: 'invalid_request_error', bedrock: 'ValidationException', vertex: 'INVALID_ARGUMENT' }[shape]
  return { kind: 'error', status: 400, code, message }
}

const contentType = (shape: VendorShape): string => (shape === 'bedrock' ? 'application/vnd.amazon.eventstream' : 'text/event-stream')

function errorBody(shape: VendorShape, plan: { status: number; code?: string; message?: string }): string {
  const message = plan.message ?? `made-up error ${plan.status}`
  switch (shape) {
    case 'anthropic':
      return JSON.stringify({ type: 'error', error: { type: plan.code ?? 'api_error', message } })
    case 'bedrock':
      return JSON.stringify({ message })
    case 'vertex':
      return JSON.stringify({ error: { code: plan.status, message, status: plan.code ?? 'UNKNOWN' } })
    default:
      return JSON.stringify({ error: { message, type: 'made_up_error', code: plan.code ?? null } })
  }
}

/** An answer without a word, that says why. https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback and https://ai.google.dev/api/generate-content */
function nothingSaid(shape: VendorShape, plan: Extract<VendorPlan, { kind: 'refused' | 'blocked' }>): string[] {
  const { input, cacheRead = 0 } = MADE_UP_USAGE
  if (plan.kind === 'blocked') {
    if (shape !== 'vertex') throw new Error('only Google blocks a question like this')
    return [`data: ${JSON.stringify({ responseId: 'g1', modelVersion: MADE_UP_VERSION, promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: { promptTokenCount: input + cacheRead, cachedContentTokenCount: cacheRead, totalTokenCount: input + cacheRead } })}\n\n`]
  }
  if (shape !== 'anthropic') throw new Error('only Claude says no like this')
  const event = (type: string, value: object): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`
  return [
    event('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: MADE_UP_VERSION, content: [], stop_reason: null, usage: { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 1 } } }),
    event('message_delta', { delta: { stop_reason: 'refusal', stop_sequence: null, stop_details: { type: 'refusal', category: plan.category, explanation: 'made up' } }, usage: { output_tokens: 1 } }),
    event('message_stop', {}),
  ]
}

type Streamed = Exclude<VendorPlan, { kind: 'error' | 'hang_up' | 'silent' | 'endless' | 'no_json' }>

function framesOf(shape: VendorShape, plan: Streamed): Array<string | Uint8Array> {
  if (plan.kind === 'said') return (plan.spoil ?? (pieces => pieces))(saidBy(shape, plan))
  const usage = (plan.kind === 'text' || plan.kind === 'tool' ? plan.usage : undefined) === null ? null : ({ ...(plan.kind === 'text' || plan.kind === 'tool' ? plan.usage : undefined) } as Partial<MadeUpUsage>)
  const count = usage === null ? null : { ...MADE_UP_USAGE, ...usage }
  const texts = plan.kind === 'text' ? (plan.text ?? ['Hello ', 'from the vendor.']) : plan.kind === 'tool' ? [] : ['Half an ans']
  const ended = plan.kind === 'text' ? (plan.ended ?? 'stop') : 'stop'
  const tool = plan.kind === 'tool' ? { id: plan.id ?? 'call_1', name: plan.name, input: plan.input } : null
  const complete = plan.kind === 'text' || plan.kind === 'tool'
  if (plan.kind === 'refused' || plan.kind === 'blocked') return nothingSaid(shape, plan)
  const thinks = plan.kind === 'text' ? plan.thinks : undefined
  const silence = plan.kind === 'text' && plan.beforeMs ? [SILENCE] : []
  const data = (value: unknown, event?: string): string => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(value)}\n\n`

  switch (shape) {
    case 'chat': {
      const chunk = (delta: object, finish: string | null) => data({ id: 'c1', object: 'chat.completion.chunk', model: MADE_UP_VERSION, choices: [{ index: 0, delta, finish_reason: finish }] })
      const frames = [...(thinks === undefined ? [] : [chunk({ role: 'assistant', reasoning_content: thinks }, null)]), ...silence, ...texts.map(text => chunk({ role: 'assistant', content: text }, null))]
      if (plan.kind === 'error_in_stream') frames.push(data({ error: { message: plan.message, code: plan.code } }))
      if (plan.kind === 'filtered') frames.push(chunk({}, 'content_filter'), 'data: [DONE]\n\n')
      if (tool) {
        const half = Math.ceil(tool.input.length / 2)
        frames.push(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: tool.id, type: 'function', function: { name: tool.name, arguments: tool.input.slice(0, half) } }] }, null))
        frames.push(chunk({ tool_calls: [{ index: 0, function: { arguments: tool.input.slice(half) } }] }, null))
      }
      if (complete) {
        frames.push(chunk({}, tool ? 'tool_calls' : ended))
        if (count) {
          const prompt = count.input + (count.cacheRead ?? 0)
          frames.push(data({ id: 'c1', model: MADE_UP_VERSION, choices: [], usage: { prompt_tokens: prompt, completion_tokens: count.output, total_tokens: prompt + count.output + (count.isThinkingApart ? (count.thinking ?? 0) : 0), prompt_tokens_details: { cached_tokens: count.cacheRead ?? 0 }, ...(count.thinking !== undefined && { completion_tokens_details: { reasoning_tokens: count.thinking } }) } }))
        }
        frames.push('data: [DONE]\n\n')
      }
      return frames
    }
    case 'responses': {
      const event = (type: string, rest: object) => data({ type, ...rest }, type)
      const frames = [event('response.created', { response: { id: 'r1', model: MADE_UP_VERSION, status: 'in_progress' } })]
      const item = tool
        ? { type: 'function_call', id: 'fc_1', call_id: tool.id, name: tool.name, arguments: tool.input, status: 'completed' }
        : { type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: texts.join(''), annotations: [] }] }
      if (tool) {
        frames.push(event('response.output_item.added', { output_index: 0, item: { ...item, arguments: '', status: 'in_progress' } }))
        frames.push(event('response.function_call_arguments.delta', { output_index: 0, item_id: 'fc_1', delta: tool.input }))
        frames.push(event('response.function_call_arguments.done', { output_index: 0, item_id: 'fc_1', arguments: tool.input }))
      } else {
        if (thinks !== undefined) {
          const thought = { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: thinks }] }
          frames.push(event('response.output_item.added', { output_index: 1, item: { ...thought, summary: [] } }))
          frames.push(event('response.reasoning_summary_text.delta', { output_index: 1, summary_index: 0, item_id: 'rs_1', delta: thinks }))
          frames.push(event('response.output_item.done', { output_index: 1, item: thought }))
        }
        frames.push(...silence)
        frames.push(event('response.output_item.added', { output_index: 0, item: { ...item, content: [], status: 'in_progress' } }))
        frames.push(event('response.content_part.added', { output_index: 0, content_index: 0, item_id: 'm1', part: { type: 'output_text', text: '', annotations: [] } }))
        for (const text of texts) frames.push(event('response.output_text.delta', { output_index: 0, content_index: 0, item_id: 'm1', delta: text }))
      }
      if (plan.kind === 'error_in_stream') frames.push(event('error', { code: plan.code, message: plan.message }))
      if (plan.kind === 'filtered') frames.push(event('response.incomplete', { response: { id: 'r1', model: MADE_UP_VERSION, status: 'incomplete', incomplete_details: { reason: 'content_filter' } } }))
      if (complete) {
        frames.push(event('response.output_item.done', { output_index: 0, item }))
        const cut = ended === 'length'
        const read = count ? count.input + (count.cacheRead ?? 0) : 0
        frames.push(
          event(cut ? 'response.incomplete' : 'response.completed', {
            response: {
              id: 'r1',
              model: MADE_UP_VERSION,
              status: cut ? 'incomplete' : 'completed',
              ...(cut && { incomplete_details: { reason: 'max_output_tokens' } }),
              output: [item],
              ...(count && { usage: { input_tokens: read, output_tokens: count.output, total_tokens: read + count.output, input_tokens_details: { cached_tokens: count.cacheRead ?? 0 }, output_tokens_details: { reasoning_tokens: count.thinking ?? 0 } } }),
            },
          }),
        )
      }
      return frames
    }
    case 'anthropic': {
      const event = (type: string, rest: object) => data({ type, ...rest }, type)
      const before = { input_tokens: count?.input ?? 0, output_tokens: 1, cache_read_input_tokens: count?.cacheRead ?? 0, cache_creation_input_tokens: count?.cacheWrite ?? 0 }
      const frames = [event('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: MADE_UP_VERSION, content: [], stop_reason: null, stop_sequence: null, usage: count ? before : { input_tokens: 0, output_tokens: 0 } } })]
      if (tool) {
        frames.push(event('content_block_start', { index: 0, content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} } }))
        frames.push(event('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: tool.input } }))
      } else {
        if (thinks !== undefined) {
          frames.push(event('content_block_start', { index: 1, content_block: { type: 'thinking', thinking: '', signature: '' } }))
          frames.push(event('content_block_delta', { index: 1, delta: { type: 'thinking_delta', thinking: thinks } }))
          frames.push(event('content_block_delta', { index: 1, delta: { type: 'signature_delta', signature: 'made-up' } }))
          frames.push(event('content_block_stop', { index: 1 }))
        }
        frames.push(...silence)
        frames.push(event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }))
        for (const text of texts) frames.push(event('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }))
      }
      if (plan.kind === 'error_in_stream') frames.push(event('error', { error: { type: plan.code, message: plan.message } }))
      if (complete || plan.kind === 'filtered') {
        frames.push(event('content_block_stop', { index: 0 }))
        const reason = plan.kind === 'filtered' ? 'refusal' : tool ? 'tool_use' : ended === 'length' ? 'max_tokens' : 'end_turn'
        frames.push(event('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, ...(count && { usage: { output_tokens: count.output, ...(count.thinking !== undefined && { output_tokens_details: { thinking_tokens: count.thinking } }) } }) }))
        frames.push(event('message_stop', {}))
      }
      return frames
    }
    case 'bedrock': {
      const frames: Array<string | Uint8Array> = [awsFrame('messageStart', { role: 'assistant' })]
      if (tool) {
        frames.push(awsFrame('contentBlockStart', { contentBlockIndex: 0, start: { toolUse: { toolUseId: tool.id, name: tool.name } } }))
        frames.push(awsFrame('contentBlockDelta', { contentBlockIndex: 0, delta: { toolUse: { input: tool.input } } }))
      } else {
        if (thinks !== undefined) {
          frames.push(awsFrame('contentBlockDelta', { contentBlockIndex: 1, delta: { reasoningContent: { text: thinks } } }))
          frames.push(awsFrame('contentBlockStop', { contentBlockIndex: 1 }))
        }
        frames.push(...silence)
        for (const text of texts) frames.push(awsFrame('contentBlockDelta', { contentBlockIndex: 0, delta: { text } }))
      }
      if (plan.kind === 'error_in_stream') frames.push(awsFrame(plan.code, { message: plan.message }, 'exception'))
      if (complete || plan.kind === 'filtered') {
        frames.push(awsFrame('contentBlockStop', { contentBlockIndex: 0 }))
        const reason = plan.kind === 'filtered' ? 'guardrail_intervened' : tool ? 'tool_use' : ended === 'length' ? 'max_tokens' : 'end_turn'
        frames.push(awsFrame('messageStop', { stopReason: reason }))
        if (count) {
          const total = count.input + count.output + (count.cacheRead ?? 0) + (count.cacheWrite ?? 0)
          frames.push(awsFrame('metadata', { usage: { inputTokens: count.input, outputTokens: count.output, totalTokens: total, cacheReadInputTokens: count.cacheRead ?? 0, cacheWriteInputTokens: count.cacheWrite ?? 0 }, metrics: { latencyMs: 5 } }))
        }
      }
      return frames
    }
    case 'vertex': {
      const numbers = count && { promptTokenCount: count.input + (count.cacheRead ?? 0), cachedContentTokenCount: count.cacheRead ?? 0, candidatesTokenCount: count.output - (count.thinking ?? 0), ...(count.thinking !== undefined && { thoughtsTokenCount: count.thinking }), totalTokenCount: count.input + (count.cacheRead ?? 0) + count.output }
      const chunk = (parts: object[], finish?: string) => data({ responseId: 'g1', modelVersion: MADE_UP_VERSION, candidates: [{ index: 0, content: { role: 'model', parts }, ...(finish && { finishReason: finish }) }], ...(finish && numbers && { usageMetadata: numbers }) })
      const frames = [...(thinks === undefined ? [] : [chunk([{ text: thinks, thought: true }])]), ...silence, ...texts.map(text => chunk([{ text }]))]
      if (plan.kind === 'error_in_stream') frames.push(data({ error: { code: 503, message: plan.message, status: plan.code } }))
      if (plan.kind === 'filtered') frames.push(chunk([], 'SAFETY'))
      if (complete) frames.push(tool ? chunk([{ functionCall: { id: tool.id, name: tool.name, args: JSON.parse(tool.input) as object } }], 'STOP') : chunk([{ text: '' }], ended === 'length' ? 'MAX_TOKENS' : 'STOP'))
      return frames
    }
  }
}

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** An answer of any kind in the pieces of each vendor. */
function saidBy(shape: VendorShape, { text, calls, ended, usage, version = MADE_UP_VERSION, change = (value) => value }: Extract<VendorPlan, { kind: 'said' }>): Array<string | Uint8Array> {
  const count = usage === null ? null : { ...MADE_UP_USAGE, ...usage }
  let made = 0
  const data = (value: object, event?: string): string => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(change(value, made++))}\n\n`
  const aws = (type: string, value: object): Uint8Array => awsFrame(type, change(value, made++))
  const halves = (input: string): string[] => [input.slice(0, Math.ceil(input.length / 2)), input.slice(Math.ceil(input.length / 2))]
  const all = count ? Number(count.input) + (count.cacheRead ?? 0) : 0
  // a vendor that counts in texts does so here as well
  const read = typeof count?.input === 'string' ? (String(all) as unknown as number) : all

  switch (shape) {
    case 'chat': {
      const chunk = (delta: object, finish: string | null) => data({ id: 'c1', object: 'chat.completion.chunk', model: version, choices: [{ index: 0, delta, finish_reason: finish }] })
      return [
        ...text.map(content => chunk({ role: 'assistant', content }, null)),
        ...calls.flatMap(({ id, name, input }, index) => {
          const [first, second] = halves(input)
          return [chunk({ role: 'assistant', tool_calls: [{ index, id, type: 'function', function: { name, arguments: first } }] }, null), chunk({ tool_calls: [{ index, function: { arguments: second } }] }, null)]
        }),
        chunk({}, { stop: 'stop', length: 'length', tools: 'tool_calls' }[ended]),
        ...(count ? [data({ id: 'c1', model: version, choices: [], usage: { prompt_tokens: read, completion_tokens: count.output, total_tokens: read + count.output, prompt_tokens_details: { cached_tokens: count.cacheRead ?? 0 } } })] : []),
        'data: [DONE]\n\n',
      ]
    }
    case 'responses': {
      const event = (type: string, rest: object) => data({ type, ...rest }, type)
      const items: object[] = []
      const frames = [event('response.created', { response: { id: 'r1', model: version, status: 'in_progress' } })]
      if (text.length > 0) {
        const item = { type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: text.join(''), annotations: [] }] }
        frames.push(event('response.output_item.added', { output_index: 0, item: { ...item, content: [], status: 'in_progress' } }))
        frames.push(event('response.content_part.added', { output_index: 0, content_index: 0, item_id: 'm1', part: { type: 'output_text', text: '', annotations: [] } }))
        for (const delta of text) frames.push(event('response.output_text.delta', { output_index: 0, content_index: 0, item_id: 'm1', delta }))
        frames.push(event('response.output_item.done', { output_index: 0, item }))
        items.push(item)
      }
      for (const { id, name, input } of calls) {
        const at = { output_index: items.length }
        const item = { type: 'function_call', id: `fc_${items.length}`, call_id: id, name, arguments: input, status: 'completed' }
        frames.push(event('response.output_item.added', { ...at, item: { ...item, arguments: '', status: 'in_progress' } }))
        for (const delta of halves(input)) frames.push(event('response.function_call_arguments.delta', { ...at, item_id: item.id, delta }))
        frames.push(event('response.function_call_arguments.done', { ...at, item_id: item.id, arguments: input }), event('response.output_item.done', { ...at, item }))
        items.push(item)
      }
      const isCut = ended === 'length'
      frames.push(
        event(isCut ? 'response.incomplete' : 'response.completed', {
          response: {
            id: 'r1', model: version, status: isCut ? 'incomplete' : 'completed', ...(isCut && { incomplete_details: { reason: 'max_output_tokens' } }), output: items,
            ...(count && { usage: { input_tokens: read, output_tokens: count.output, total_tokens: read + count.output, input_tokens_details: { cached_tokens: count.cacheRead ?? 0 }, output_tokens_details: { reasoning_tokens: 0 } } }),
          },
        }),
      )
      return frames
    }
    case 'anthropic': {
      const event = (type: string, rest: object) => data({ type, ...rest }, type)
      const before = { input_tokens: count?.input ?? 0, output_tokens: 1, cache_read_input_tokens: count?.cacheRead ?? 0, cache_creation_input_tokens: count?.cacheWrite ?? 0 }
      const blocks = [
        ...(text.length > 0 ? [{ start: { type: 'text', text: '' } as object, deltas: text.map((one): object => ({ type: 'text_delta', text: one })) }] : []),
        ...calls.map(({ id, name, input }) => ({ start: { type: 'tool_use', id, name, input: {} } as object, deltas: halves(input).map((one): object => ({ type: 'input_json_delta', partial_json: one })) })),
      ]
      return [
        event('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: version, content: [], stop_reason: null, stop_sequence: null, usage: count ? before : { input_tokens: 0, output_tokens: 0 } } }),
        ...blocks.flatMap(({ start, deltas }, index) => [event('content_block_start', { index, content_block: start }), ...deltas.map(delta => event('content_block_delta', { index, delta })), event('content_block_stop', { index })]),
        event('message_delta', { delta: { stop_reason: { stop: 'end_turn', length: 'max_tokens', tools: 'tool_use' }[ended], stop_sequence: null }, ...(count && { usage: { output_tokens: count.output } }) }),
        event('message_stop', {}),
      ]
    }
    case 'bedrock': {
      const blocks = [
        ...(text.length > 0 ? [{ start: null, deltas: text.map((one): object => ({ text: one })) }] : []),
        ...calls.map(({ id, name, input }) => ({ start: { toolUse: { toolUseId: id, name } }, deltas: halves(input).map((one): object => ({ toolUse: { input: one } })) })),
      ]
      const total = count ? read + count.output + (count.cacheWrite ?? 0) : 0
      return [
        aws('messageStart', { role: 'assistant' }),
        ...blocks.flatMap(({ start, deltas }, contentBlockIndex) => [...(start ? [aws('contentBlockStart', { contentBlockIndex, start })] : []), ...deltas.map(delta => aws('contentBlockDelta', { contentBlockIndex, delta })), aws('contentBlockStop', { contentBlockIndex })]),
        aws('messageStop', { stopReason: { stop: 'end_turn', length: 'max_tokens', tools: 'tool_use' }[ended] }),
        ...(count ? [aws('metadata', { usage: { inputTokens: count.input, outputTokens: count.output, totalTokens: total, cacheReadInputTokens: count.cacheRead ?? 0, cacheWriteInputTokens: count.cacheWrite ?? 0 }, metrics: { latencyMs: 5 } })] : []),
      ]
    }
    case 'vertex': {
      const numbers = count && { promptTokenCount: read, cachedContentTokenCount: count.cacheRead ?? 0, candidatesTokenCount: count.output, totalTokenCount: read + count.output }
      const chunk = (parts: object[], finish?: string) => data({ responseId: 'g1', modelVersion: version, candidates: [{ index: 0, content: { role: 'model', parts }, ...(finish && { finishReason: finish }) }], ...(finish && numbers && { usageMetadata: numbers }) })
      return [...text.map(one => chunk([{ text: one }])), ...calls.map(({ id, name, input }) => chunk([{ functionCall: { id, name, args: jsonOf(input) } }])), chunk([{ text: '' }], ended === 'length' ? 'MAX_TOKENS' : 'STOP')]
    }
  }
}

/** One frame of AWS's event stream: lengths, headers, a JSON text, and two checksums. */
function awsFrame(type: string, value: object, messageType: 'event' | 'exception' = 'event'): Uint8Array {
  const header = (name: string, text: string): Buffer => {
    const length = Buffer.alloc(2)
    length.writeUInt16BE(Buffer.byteLength(text))
    return Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([7]), length, Buffer.from(text)])
  }
  const headers = Buffer.concat([
    header(messageType === 'event' ? ':event-type' : ':exception-type', type),
    header(':content-type', 'application/json'),
    header(':message-type', messageType),
  ])
  const body = Buffer.from(JSON.stringify(value))
  const frame = Buffer.alloc(12 + headers.length + body.length + 4)
  frame.writeUInt32BE(frame.length, 0)
  frame.writeUInt32BE(headers.length, 4)
  frame.writeUInt32BE(crc32(frame.subarray(0, 8)), 8)
  headers.copy(frame, 12)
  body.copy(frame, 12 + headers.length)
  frame.writeUInt32BE(crc32(frame.subarray(0, frame.length - 4)), frame.length - 4)
  return frame
}
