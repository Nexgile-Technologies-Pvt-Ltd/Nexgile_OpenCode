/**
 * What a vendor keeps of a question, so that the next one that begins the same way costs a tenth of the price or less, and is answered sooner.
 *
 * Claude keeps what stands before a mark, and OpenAI does since GPT-5.6. Pi marks the tools, the instructions and the newest message for Claude, and nothing
 * for OpenAI, which then keeps a question only for one that goes on behind its last word. Two places are missing, and this file marks them:
 * - the end of what every question to this agent begins with (`ModelRequest.shared`), where the words of a question choose what stands behind it
 * - the end of the question before this one. Claude looks only 20 parts back from a mark for what it has kept, and ten calls with their answers are more. And what
 *   stands beside the newest message of a conversation alone, such as its open files, is not there any more with the next one.
 *
 * Read on 2 January 2027: https://platform.claude.com/docs/en/build-with-claude/prompt-caching (at most 4 marks),
 * https://developers.openai.com/api/docs/guides/prompt-caching (at most 4 places, the newest message is one without a mark),
 * https://learn.microsoft.com/en-my/Azure/foundry/openai/how-to/prompt-caching (the same. A model without it refuses the mark, and GPT-5.6 on reserved machines is one),
 * https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html (`cachePoint`, at most 4).
 */
import { makerAt } from '@nexgile/agent-spec/model-makers'
import type { ModelChoice, WritingConnection } from './settings.ts'

type Part = Record<string, unknown>
interface Message { role?: unknown; type?: unknown; content?: unknown }
interface Payload { system?: unknown; tools?: unknown; messages?: unknown; input?: unknown }

/** Whether this model takes OpenAI's mark. An older one refuses the whole question because of it, and so do the servers of others. */
export function takesBreakpoints(connection: WritingConnection, { model, knownAs = model }: Pick<ModelChoice, 'model' | 'knownAs'>): boolean {
  const version = /^gpt-(\d+)(?:\.(\d+))?(?:-|$)/.exec(knownAs)
  if (version === null) return false
  const number = Number(version[1]) * 1_000 + Number(version[2] ?? 0)
  if (connection.kind === 'azure-openai') return connection.api !== 'messages' && number >= 6_000
  return connection.kind === 'openai-compatible' && makerAt(connection.address)?.maker === 'openai' && number >= 5_006
}

/** `shared`: what the instructions of every question of this kind begin with. `breakpoints`: the vendor takes OpenAI's mark. */
export function withMarks(payload: unknown, { shared, breakpoints }: { shared: string; breakpoints: boolean }): unknown {
  const { system, messages, input, tools } = payload as Payload
  if (breakpoints) {
    const [key, type] = Array.isArray(input) ? ['input', 'input_text'] : ['messages', 'text']
    return { ...(payload as object), [key]: marked((Array.isArray(input) ? input : messages) as Message[], shared, type, { prompt_cache_breakpoint: { mode: 'explicit' } }, ['user']) }
  }
  if (!Array.isArray(messages)) return payload
  // Pi marks the instructions wherever the model has such a mark
  if (Array.isArray(system)) {
    const point = (system as Part[]).find((part) => part.cachePoint !== undefined)
    if (point !== undefined) {
      const behind = (parts: readonly Part[]): Part[] => [...parts, point]
      return { ...(payload as object), system: split(system as Part[], shared, behind), messages: asked(messages as Message[], ({ content }) => behind(content as Part[])) }
    }
    const control = controlIn(system as Part[])
    if (control === null) return payload
    const now = { system: split(system as Part[], shared, (parts) => onLast(parts, control)), messages: asked(messages as Message[], ({ content }) => onLast(inParts(content, 'text'), control)) }
    return { ...(payload as object), ...now, ...withinFour(tools, now.system.length > system.length) }
  }
  const control = controlIn(inParts((messages[0] as Message | undefined)?.content, 'text'))
  if (control === null) return payload
  const now = marked(messages as Message[], shared, 'text', control, ['user', 'tool'])
  return { ...(payload as object), messages: now, ...withinFour(tools, (now[0]!.content as Part[]).length > 1) }
}

/** In the forms where the instructions are the first message. */
function marked(messages: readonly Message[], shared: string, type: string, mark: Part, roles: readonly string[]): Message[] {
  const [first, ...rest] = asked(messages, ({ content }) => onLast(inParts(content, type), mark), roles)
  if (first === undefined) return []
  return first.role === 'system' || first.role === 'developer' ? [{ ...first, content: split(inParts(first.content, type), shared, (parts) => onLast(parts, mark)) }, ...rest] : [first, ...rest]
}

/** The instructions, with a mark behind what is the same for every question. What stands behind that keeps the mark that it has. */
function split(parts: readonly Part[], shared: string, mark: (parts: readonly Part[]) => Part[]): Part[] {
  const [first, ...rest] = parts
  const text = typeof first?.text === 'string' ? first.text : ''
  if (shared === '' || !text.startsWith(shared)) return [...parts]
  const { cache_control: _own, ...plain } = first!
  return text.length === shared.length ? mark([first!]).concat(rest.filter((part) => part.cachePoint === undefined)) : [...mark([{ ...plain, text: shared }]), { ...first, text: text.slice(shared.length) }, ...rest]
}

/** Where the question before this one ended: the last message of a person, or of the tools, that the model has answered already. */
function asked(messages: readonly Message[], mark: (message: Message) => Part[], roles: readonly string[] = ['user']): Message[] {
  const ofModel = ({ role, type }: Message): boolean => role === 'assistant' || type === 'function_call' || type === 'reasoning'
  const end = messages.findLastIndex(ofModel)
  const at = messages.slice(0, Math.max(end, 0)).findLastIndex(({ role }) => roles.includes(role as string))
  return messages.map((one, index) => (index === at ? { ...one, content: mark(one) } : one))
}

const inParts = (content: unknown, type: string): Part[] => (typeof content === 'string' ? [{ type, text: content }] : Array.isArray(content) ? (content as Part[]) : [])
const onLast = (parts: readonly Part[], mark: Part): Part[] => parts.map((part, index) => (index === parts.length - 1 ? { ...part, ...mark } : part))

function controlIn(parts: readonly Part[]): Part | null {
  const control = parts.find((part) => part.cache_control !== undefined)?.cache_control
  return control === undefined ? null : { cache_control: control }
}

/** Claude takes four marks. The tools stand before the instructions, so a mark in those keeps them too. */
function withinFour(tools: unknown, isSplit: boolean): { tools?: Part[] } {
  return isSplit && Array.isArray(tools) ? { tools: (tools as Part[]).map(({ cache_control: _mark, ...tool }) => tool) } : {}
}
