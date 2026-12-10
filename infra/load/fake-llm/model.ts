/**
 * The load fake model (OPS-08 step 2): OpenAI-compatible, scripted, and the same on every run, so runner load costs
 * nothing and behaves the same each time.
 *
 * Scripts are OPS-01's `--scripted` files (`infra/dev/fake-llm.ts`'s `parseScript`: steps `{ toolPattern, arguments }`
 * or `{ reply }`, with `finalReply`), one per file in `scripts/<name>.json`, chosen per request by the model id
 * `fake-<name>`; any other model id gets the default script (`fake-load`), so a local stack can reach it under the
 * `scripted-<8 hex>` id its fake model's front forwards (infra/dev/fake-llm-front.ts).
 *
 * Unlike the end-to-end tests' scripted server, which keeps one position for its one agent, the position here comes
 * from the conversation itself, so hundreds of runners share one server:
 * - a script is cut into turns at its `{ reply }` steps (the last turn ends with `finalReply`); a conversation's turn is
 *   the number of user messages before now, so its first message runs turn 1, the next turn 2, cycling;
 * - within a turn, the step is the number of assistant messages since the last user message: each request gets the
 *   turn's next tool call (to the first offered tool its pattern matches; a step whose tool is not offered is left
 *   out), and once they are done, the turn's reply;
 * - each answer waits `turnSeconds / (calls in the turn + 1)`, drawn between the bounds from a hash of the
 *   conversation's first message, its turn and step, so a turn takes 2 to 10 s by default and the same each run;
 * - a request from Auto mode's reviewer gets an allow verdict at once (`REVIEWER` in `served`): no script plays it.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { autoModeVerdict, isAutoModeReview } from '../../../apps/electron/e2e/support/fake-llm-server.ts'
import { parseScript } from '../../dev/fake-llm.ts'

export const SCRIPTS_DIR = join(import.meta.dir, 'scripts')
export const DEFAULT_SCRIPT = 'load'
export const MODEL_PREFIX = 'fake-'
/** `ServedRequest.script` of an answer to Auto mode's reviewer, which no script plays. */
export const REVIEWER = 'auto-mode-reviewer'

type Step = { toolPattern: RegExp; arguments: Record<string, unknown> }

export interface LoadScript {
  name: string
  /** The turns: each its tool calls, then its reply. */
  turns: Array<{ calls: Step[]; reply: string }>
}

/** Turns one parsed OPS-01 script into turns cut at its `{ reply }` steps. */
export function toTurns(name: string, parsed: ReturnType<typeof parseScript>): LoadScript {
  const turns: LoadScript['turns'] = []
  let calls: Step[] = []
  for (const step of parsed.script) {
    if ('reply' in step) {
      turns.push({ calls, reply: step.reply })
      calls = []
    } else calls.push({ toolPattern: step.toolPattern, arguments: step.arguments })
  }
  if (calls.length > 0 || turns.length === 0) turns.push({ calls, reply: parsed.finalReply ?? 'Done.' })
  return { name, turns }
}

/** Every `<name>.json` of `dir`, by name; a file that does not parse stops the server, naming the file. */
export function loadScripts(dir = SCRIPTS_DIR): Map<string, LoadScript> {
  const scripts = new Map<string, LoadScript>()
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const name = basename(file, '.json')
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new Error(`${file}: a script's name is lowercase letters, digits and dashes`)
    try {
      scripts.set(name, toTurns(name, parseScript(JSON.parse(readFileSync(join(dir, file), 'utf8')))))
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (!scripts.has(DEFAULT_SCRIPT)) throw new Error(`${dir} has no ${DEFAULT_SCRIPT}.json (the default script)`)
  return scripts
}

export function scriptFor(model: unknown, scripts: Map<string, LoadScript>): LoadScript {
  if (typeof model === 'string' && model.startsWith(MODEL_PREFIX)) {
    const found = scripts.get(model.slice(MODEL_PREFIX.length))
    if (found) return found
  }
  return scripts.get(DEFAULT_SCRIPT)!
}

interface ChatMessage {
  role?: string
  content?: unknown
  tool_calls?: unknown[]
}

/** The conversation's turn (0-based, user messages before the last one) and step (assistant messages since it). */
export function position(messages: readonly ChatMessage[]): { turn: number; step: number } {
  let users = 0
  let lastUser = -1
  messages.forEach((m, i) => {
    if (m?.role === 'user') {
      users++
      lastUser = i
    }
  })
  const step = messages.slice(lastUser + 1).filter((m) => m?.role === 'assistant').length
  return { turn: Math.max(0, users - 1), step }
}

const text = (content: unknown) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => (p as { text?: string })?.text ?? '').join('') : '')

/** A number in [0, 1) from the conversation's first user message, its turn and step. */
export function unitHash(messages: readonly ChatMessage[], turn: number, step: number): number {
  const first = text(messages.find((m) => m?.role === 'user')?.content)
  const digest = createHash('sha256').update(`${first}\u0000${turn}\u0000${step}`).digest()
  return digest.readUInt32BE(0) / 2 ** 32
}

export type Answer = { kind: 'tool'; id: string; name: string; arguments: Record<string, unknown> } | { kind: 'reply'; text: string }

/** What the model answers to `messages` with `offered` tools, by the script. */
export function answerFor(script: LoadScript, messages: readonly ChatMessage[], offered: readonly string[]): { answer: Answer; turn: number; step: number; calls: number } {
  const { turn, step } = position(messages)
  const t = script.turns[turn % script.turns.length]!
  const calls = t.calls.map((c) => ({ ...c, tool: offered.find((name) => c.toolPattern.test(name)) })).filter((c): c is Step & { tool: string } => c.tool !== undefined)
  if (step < calls.length) {
    const c = calls[step]!
    return { answer: { kind: 'tool', id: `call_${script.name}_t${turn + 1}_s${step + 1}`, name: c.tool, arguments: c.arguments }, turn, step, calls: calls.length }
  }
  return { answer: { kind: 'reply', text: t.reply }, turn, step, calls: calls.length }
}

/** How long one answer waits: the turn's share of a time between `min` and `max` seconds, the same each run. */
export function delayMs(messages: readonly ChatMessage[], turn: number, step: number, calls: number, turnSeconds: readonly [number, number]): number {
  const [min, max] = turnSeconds
  if (max <= 0) return 0
  const seconds = min + (max - min) * unitHash(messages, turn, step)
  return Math.round((seconds * 1000) / (calls + 1))
}

export interface LoadModelOptions {
  scripts: Map<string, LoadScript>
  /** Bounds of one turn's total time (default 2 to 10 s); [0, 0] answers at once. */
  turnSeconds?: readonly [number, number]
  sleep?: (ms: number) => Promise<void>
}

export interface ServedRequest {
  at: number
  model: string
  script: string
  turn: number
  step: number
  answer: Answer['kind']
}

const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }

/** The model's request handler (`/v1/models`, `/v1/chat/completions`); `served` records each chat answer. */
export function loadModelHandler(options: LoadModelOptions, served: ServedRequest[] = []) {
  const turnSeconds = options.turnSeconds ?? [2, 10]
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  return async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname
    if (req.method === 'GET' && /\/models$/.test(path)) {
      const data = [...options.scripts.keys()].map((name) => ({ id: `${MODEL_PREFIX}${name}`, object: 'model', owned_by: 'nexgile-load' }))
      return Response.json({ object: 'list', data })
    }
    if (req.method === 'GET' && path === '/healthz') return new Response('ok')
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(path)) return new Response('not found', { status: 404 })
    let body: { model?: unknown; messages?: ChatMessage[]; tools?: Array<{ function?: { name?: unknown } }>; stream?: boolean }
    try {
      body = (await req.json()) as typeof body
    } catch {
      return Response.json({ error: { message: 'the body is not JSON' } }, { status: 400 })
    }
    const model = typeof body.model === 'string' ? body.model : `${MODEL_PREFIX}${DEFAULT_SCRIPT}`
    const script = scriptFor(model, options.scripts)
    const messages = Array.isArray(body.messages) ? body.messages : []
    const offered = (Array.isArray(body.tools) ? body.tools : []).map((t) => t?.function?.name).filter((n): n is string => typeof n === 'string')
    // Auto mode's reviewer (packages/shared auto-mode/classifier-prompt.ts) wants a JSON verdict, which no script's
    // steps give: without one it leaves the action with the person, and a thread in auto mode (the Phase 4 journey's
    // cloud run, SPC-18) waits for a click nobody makes. Every action is allowed at once, as the person who started the
    // scripted run would; load runs use allow-all and never ask.
    const review = isAutoModeReview(body)
    const { answer, turn, step, calls } = review ? { answer: { kind: 'reply', text: autoModeVerdict('allow') } as Answer, turn: 0, step: 0, calls: 0 } : answerFor(script, messages, offered)
    served.push({ at: Date.now(), model, script: review ? REVIEWER : script.name, turn, step, answer: answer.kind })
    const wait = review ? 0 : delayMs(messages, turn, step, calls, turnSeconds)

    if (!body.stream) {
      await sleep(wait)
      const message = answer.kind === 'reply' ? { role: 'assistant', content: answer.text } : { role: 'assistant', content: null, tool_calls: [{ id: answer.id, type: 'function', function: { name: answer.name, arguments: JSON.stringify(answer.arguments) } }] }
      return Response.json({ id: 'chatcmpl-load', object: 'chat.completion', created: 1, model, choices: [{ index: 0, message, finish_reason: answer.kind === 'reply' ? 'stop' : 'tool_calls' }], usage })
    }

    const encoder = new TextEncoder()
    const chunk = (delta: object, finish: string | null, extra: object = {}) => encoder.encode(`data: ${JSON.stringify({ id: 'chatcmpl-load', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`)
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(chunk({ role: 'assistant', content: '' }, null))
        if (answer.kind === 'reply') {
          // The reply streams in four parts over the wait
          const parts = splitInto(answer.text, 4)
          for (const part of parts) {
            await sleep(wait / parts.length)
            controller.enqueue(chunk({ content: part }, null))
          }
          controller.enqueue(chunk({}, 'stop', { usage }))
        } else {
          await sleep(wait)
          controller.enqueue(chunk({ tool_calls: [{ index: 0, id: answer.id, type: 'function', function: { name: answer.name, arguments: JSON.stringify(answer.arguments) } }] }, null))
          controller.enqueue(chunk({}, 'tool_calls', { usage }))
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } })
  }
}

/** `text` in at most `n` non-empty parts. */
export function splitInto(text: string, n: number): string[] {
  if (text.length <= n) return text.length ? [text] : ['']
  const size = Math.ceil(text.length / n)
  const parts: string[] = []
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size))
  return parts
}

export interface LoadModel {
  /** `http://<host>:<port>/v1` */
  baseUrl: string
  port: number
  served: ServedRequest[]
  close(): Promise<void>
}

export function startLoadModel(options: LoadModelOptions & { port?: number; host?: string }): LoadModel {
  const served: ServedRequest[] = []
  const server = Bun.serve({ port: options.port ?? 0, hostname: options.host ?? '127.0.0.1', idleTimeout: 120, fetch: loadModelHandler(options, served) })
  const host = (options.host ?? '127.0.0.1').includes(':') ? `[${options.host}]` : (options.host ?? '127.0.0.1')
  return { baseUrl: `http://${host}:${server.port}/v1`, port: server.port!, served, close: async () => void server.stop(true) }
}
