/**
 * The calls a real model made in one answer of a nightly skill run, read from the requests its proxy forwarded
 * (`skill-runs.ts`'s `runSkillChat`). Pure, so `e2e/support/__tests__/run-calls.test.ts` runs it in `bun test`.
 */
import { SPECS_MCP_ERROR_CODES } from '@nexgile/platform-client/mcp-tools'
import type { SkillRunCall } from '@nexgile/spec-model/skills/rubric-checks'
import type { RecordedRequest } from '../../../../electron/e2e/support/fake-llm-server.ts'

/** What the proxy says of a request's response: the tool calls it streamed back (`RealModel['proxy']`). */
export interface ResponseCalls {
  responseToolCalls(request: RecordedRequest): Array<{ name: string; arguments: unknown }>
}

/** The tool's name without the runner's MCP prefix (`mcp__specs-chat-1a2b__ask_questions`). */
export const bareToolName = (name: string) => name.replace(/^mcp__.+?__/, '')

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((p: { text?: unknown }) => (typeof p?.text === 'string' ? p.text : '')).join('\n') : ''

const REFUSAL = new RegExp(`^\\s*(?:Error:\\s*)?(${SPECS_MCP_ERROR_CODES.join('|')}):`)
/**
 * The refusal of a call whose arguments do not fit the tool's schema, by the runner ("Validation failed for tool") or
 * by the MCP SDK ("Input validation error", a real run's card with one option): the call never reached the platform.
 */
const INVALID_CALL = /^\s*(?:Error:\s*)?(?:Validation failed for tool|(?:MCP error -32602: )?Input validation error)\b/
/** GRN-4.1: `comment_on_document`'s answer when an open thread already makes the finding (comment-on-document.ts). */
const EXISTING = /^\s*Nothing written: an open thread/
/**
 * REG-1.2: `propose_open_point`'s answer when there is such a point already (propose-open-point.ts): "OP-3 is about the
 * same oddity, and nothing was added.", or the same rule, passages, question or sentence.
 */
const EXISTING_POINT = /^\s*OP-\d+ (?:is about|asks|asks about) the same [a-z ]{1,60}, and nothing was added\./
/** DFT-2: `report_difference`'s answer when the difference is written down already; one that opens again is news (report-difference.ts). */
const KNOWN_DIFFERENCE = /^\s*Difference \d+ was known(?! and is open again)/
const EXISTING_BY: ReadonlyMap<string, RegExp> = new Map([['comment_on_document', EXISTING], ['propose_open_point', EXISTING_POINT], ['report_difference', KNOWN_DIFFERENCE]])

/** RUL-2: `get_code_coverage`'s line on the rules of the features (`rulesText`, get-code-coverage.ts). */
const RULES = /^Rules of \d+ feature documents?: (.+)\.$/m

type ChatMessage = { role?: string; content?: unknown; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>; tool_call_id?: string }
const messagesOf = (r: RecordedRequest): ChatMessage[] => (Array.isArray(r.body?.messages) ? r.body.messages : [])

/**
 * The calls the model made in one answer, in order: in each of its requests, the calls after the last message of the
 * person (earlier ones are the chat's history), each once by its id; then the calls that ended it (its last response).
 * BRN-1: every request counts, not the last alone: in a long answer the runner compacts the conversation, so the last
 * request no longer holds the first calls (a real run on 1,348 files recorded none of 85).
 */
export function callsOfAnswer(requests: readonly RecordedRequest[], proxy: ResponseCalls): SkillRunCall[] {
  const last = requests.at(-1)
  if (!last) return []
  const results = new Map<string, string>()
  const seen = new Set<string>()
  const made: NonNullable<ChatMessage['tool_calls']> = []
  for (const [i, request] of requests.entries()) {
    const messages = messagesOf(request)
    for (const m of messages) if (m?.role === 'tool' && m.tool_call_id) results.set(m.tool_call_id, textOf(m.content))
    const from = messages.map((m) => m?.role).lastIndexOf('user')
    for (const m of messages.slice(from + 1)) {
      for (const c of m?.role === 'assistant' && Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        // a call with no id is known only by its place: the last request's
        if (c.id ? seen.has(c.id) : i < requests.length - 1) continue
        if (c.id) seen.add(c.id)
        made.push(c)
      }
    }
  }
  const calls: SkillRunCall[] = []
  for (const c of made) {
    let args: unknown = c.function?.arguments
    try {
      args = JSON.parse(String(args))
    } catch {
      /* kept as text */
    }
    const result = c.id ? results.get(c.id) : undefined
    const code = result === undefined ? null : (REFUSAL.exec(result)?.[1] ?? (INVALID_CALL.test(result) ? 'invalid_input' : null))
    const name = bareToolName(c.function?.name ?? '')
    const existing = result !== undefined && (EXISTING_BY.get(name)?.test(result) ?? false)
    const rules = name === 'get_code_coverage' ? RULES.exec(result ?? '')?.[1] : undefined
    calls.push({ name, arguments: (args && typeof args === 'object' ? args : { text: args }) as Record<string, unknown>, accepted: result === undefined ? null : code === null, code, ...(existing ? { existing: true } : {}), ...(rules ? { rules } : {}) })
  }
  for (const c of proxy.responseToolCalls(last)) calls.push({ name: bareToolName(c.name ?? ''), arguments: (c.arguments && typeof c.arguments === 'object' ? c.arguments : {}) as Record<string, unknown>, accepted: null })
  return calls
}

