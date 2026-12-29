/**
 * A real model in the place of the scripted one (harness.ts): the same chat, prompt, tools and checks, and a model of a
 * provider that decides what to call and what to say. So a test sees whether the prompt and the tools' answers are enough for
 * a model that nobody wrote for the case. It needs no runner, no database and no container; what a turn does beside the
 * model (the runner, the page) is for the nightly browser tests.
 *
 * It uses the variables of those (apps/web/e2e/README.md). Without the key the tests that need it skip, so `bun test` and
 * CI never ask a provider. The shell gives the key, nothing writes it down:
 *
 *   NEXGILE_E2E_MODEL_API_KEY="$DEEPSEEK_API_KEY" bun test test/skill-harness -t "with a real model"
 *
 * A model says things in its own words and not always the same: test what it did (its calls, suggestions, the card), and of
 * its words only what must be in every right answer. Every run prints a line with `[real-model]`: its requests and tokens.
 * `NEXGILE_E2E_MODEL_SHOW=1` prints what the model did too, and a folder in its place also gets the whole chats as JSON.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getToolDefsAsJsonSchema } from '../../../../packages/session-tools-core/src/tool-defs.ts'
import { principal } from '../../src/mcp/__tests__/helpers.ts'
import { newCallScope } from '../../src/mcp/audit.ts'
import { SPECS_AGENT_CLIENT_ID } from '../../src/mcp/client-tools.ts'
import type { McpToolContext, McpToolDeps } from '../../src/mcp/tools/define.ts'
import { registerSpecsMcpTools } from '../../src/mcp/tools/index.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { unusedText, type UnusedForAgent } from '../../src/specs/unused-code/agent.ts'
import { isGraphTool } from './code-graph.ts'
import type { SkillModel, SkillModelCall, SkillToolCall, SkillTurn } from './harness.ts'

/** As `REAL_MODEL_PROVIDERS` of the browser tests: OpenAI's protocol, and the model that costs least of those people pick today. */
const PROVIDERS: Readonly<Record<string, { baseUrl: string; model: string }>> = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
}
const env = (name: string) => process.env[name]?.trim() || null
const KEY = env('NEXGILE_E2E_MODEL_API_KEY')
/** Whether a key is there: `describe.skipIf(!hasRealModel)`. */
export const hasRealModel = KEY !== null
/** An answer takes some seconds for each of its steps. */
export const REAL_MODEL_TIMEOUT = 300_000
/** Tries of one request, for a provider that is busy or a connection that breaks. */
const TRIES = 4

interface ToolDefinition {
  type: 'function'
  function: { name: string; description: string; parameters: unknown }
}

/** The tools as the chat's own client lists them, and those of the code graph as a runner offers them. */
async function definitions(): Promise<Map<string, ToolDefinition>> {
  const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } })
  const ctx: McpToolContext = {
    principal: principal(undefined, SPECS_AGENT_CLIENT_ID),
    actor: { userId: 'u', source: 'mcp' },
    client: null,
    requestId: 'r',
    meta: {},
    log: createCapturingLogger().logger,
    signal: new AbortController().signal,
    scope: newCallScope(),
    agentTurn: { orgId: 'o', chatId: 'c', messageId: 'm' },
  }
  registerSpecsMcpTools(server, { app: { flags: { isEnabled: () => true } } } as unknown as McpToolDeps, ctx)
  const handlers = (server.server as unknown as { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>> })._requestHandlers
  const { tools } = (await handlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})) as { tools: Array<{ name: string; description: string; inputSchema: unknown }> }
  const all = [
    ...tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema })),
    ...getToolDefsAsJsonSchema().filter((t) => isGraphTool(t.name)).map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema })),
  ]
  return new Map(all.map((t) => [t.name, { type: 'function', function: t }]))
}

interface Reply {
  role: 'assistant'
  content: string | null
  /** What a model that thinks first has thought: the provider wants it back within the answer. */
  reasoning_content?: string
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
}
type Message = { role: 'user'; content: string } | Reply | { role: 'tool'; tool_call_id: string; content: string }

/** Words of the platform's answers that say more than their data does: what an agent has to do with it. */
const WORDS: Readonly<Record<string, (result: Record<string, unknown>) => string | null>> = {
  get_code_coverage: ({ unused }) => (unused ? unusedText(unused as UnusedForAgent) : null),
}

/** What a call said, as the server puts it: a refusal's reason, or the text and the data of the answer. */
const said = (call: SkillToolCall): string => {
  if (!call.accepted) return `${call.code}: ${call.message}`
  if (typeof call.result === 'string') return call.result
  const words = call.result === null ? null : WORDS[call.name]?.(call.result as Record<string, unknown>)
  return [call.message, words, call.result === null ? '' : JSON.stringify(call.result)].filter(Boolean).join('\n\n')
}

/** The arguments as the model wrote them; text that is no JSON stays text, which the tool refuses. */
function argumentsOf(name: string, text: string): unknown {
  let args: unknown
  try {
    args = JSON.parse(text || '{}')
  } catch {
    return text
  }
  if (args === null || typeof args !== 'object') return args
  // the prompt speaks of the two fields by which a page shows a call: a runner asks for them, and takes them out before the tool is called.
  // It also leaves out what a call of the graph has as null
  return Object.fromEntries(Object.entries(args).filter(([key, v]) => key !== '_displayName' && key !== '_intent' && !(isGraphTool(name) && v === null)))
}

export interface RealSkillModel {
  /** For `chat.ask` and `chat.answer`; one for a chat. */
  model: SkillModel
  /** Prints what the chat cost, and what it did when `turns` are given: never the key, and only made-up projects. */
  report(label: string, turns?: readonly SkillTurn[]): void
}

export function realSkillModel(): RealSkillModel {
  const provider = env('NEXGILE_E2E_MODEL_PROVIDER')?.toLowerCase() ?? 'deepseek'
  const known = PROVIDERS[provider]
  if (!known || !KEY) throw new Error(known ? 'NEXGILE_E2E_MODEL_API_KEY is not set' : `NEXGILE_E2E_MODEL_PROVIDER is ${JSON.stringify(provider)}: one of ${Object.keys(PROVIDERS).join(', ')}`)
  const name = env('NEXGILE_E2E_MODEL_ID') ?? known.model
  const numbers = { requests: 0, input: 0, cached: 0, output: 0 }
  let listed: Promise<Map<string, ToolDefinition>> | null = null
  let turn = -1
  let messages: Message[] = []

  async function request(body: object): Promise<Reply> {
    for (let i = 1; ; i++) {
      let problem: string
      try {
        const res = await fetch(`${known!.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(180_000) })
        if (res.ok) {
          const { choices, usage } = (await res.json()) as { choices: Array<{ message: Reply }>; usage?: { prompt_tokens: number; completion_tokens: number; prompt_cache_hit_tokens?: number } }
          numbers.requests++
          numbers.input += usage?.prompt_tokens ?? 0
          numbers.cached += usage?.prompt_cache_hit_tokens ?? 0
          numbers.output += usage?.completion_tokens ?? 0
          return choices[0]!.message
        }
        problem = `${res.status} ${(await res.text()).slice(0, 300)}`
        if (res.status < 500 && res.status !== 429) throw new Error(`${provider} refused the request: ${problem}`)
      } catch (err) {
        if ((err as Error).message.startsWith(`${provider} refused`)) throw err
        problem = (err as Error).message
      }
      if (i === TRIES) throw new Error(`${provider} did not answer: ${problem}`)
      await Bun.sleep(2_000 * i)
    }
  }

  return {
    model: async (view) => {
      if (view.turn !== turn) {
        turn = view.turn
        messages = [{ role: 'user', content: view.prompt }]
      } else {
        const asked = (messages.at(-1) as Reply).tool_calls ?? []
        const answered = view.calls.slice(-asked.length)
        messages.push(...asked.map((call, i) => ({ role: 'tool' as const, tool_call_id: call.id, content: said(answered[i]!) })))
      }
      const all = await (listed ??= definitions())
      const reply = await request({ model: name, messages, tools: view.tools.flatMap((t) => all.get(t) ?? []) })
      messages.push({ ...reply, content: reply.content ?? '' })
      const calls = (reply.tool_calls ?? []).map((c): SkillModelCall => ({ name: c.function.name, arguments: argumentsOf(c.function.name, c.function.arguments) }))
      return { ...(reply.content ? { text: reply.content } : {}), ...(calls.length > 0 ? { calls } : {}) }
    },
    report(label, turns = []) {
      console.info(`[real-model] ${label}: ${provider} ${name}, ${numbers.requests} requests, ${numbers.input} tokens in (${numbers.cached} from its cache), ${numbers.output} out`)
      const show = env('NEXGILE_E2E_MODEL_SHOW')
      if (!show) return
      if (show.includes('/')) writeFileSync(join(show, `${label.replace(/[^\w]+/g, '-').slice(0, 60)}-${Date.now()}.json`), JSON.stringify(turns, null, 1))
      for (const t of turns) {
        console.info(`[real-model]   asked: ${t.message.slice(0, 300)}`)
        for (const c of t.calls) console.info(`[real-model]   ${c.accepted ? 'called' : `REFUSED (${c.code}: ${c.message.slice(0, 300)})`} ${c.name} ${JSON.stringify(c.arguments).slice(0, 700)}`)
        if (t.card) console.info(`[real-model]   card: ${JSON.stringify(t.card.map((q) => [q.text, q.kind === 'choice' ? q.options.map((o) => o.label) : 'text'])).slice(0, 1500)}`)
        console.info(`[real-model]   answered (${t.endedBy}): ${t.answer.slice(0, 2500)}`)
      }
    },
  }
}
