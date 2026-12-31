/** What a tool answers, under the rules for messages (CTL-13), before it goes to the model and before it is kept. */
import type { MessagePlace } from '@nexgile/platform-client'
import { answersWithFileText } from '../agent/secret-output.ts'
import { askAboutText, type LookedAt, messageRulesOf, sayRules, whomToAsk } from './in-force.ts'

/** Fields of an answer that a program reads and that hold nothing of the work. */
const NO_TEXT = new Set(['type', 'mimeType', 'media_type', 'mime_type', 'data', 'backgroundTaskId', 'taskId', 'task_id', 'agentId', 'tool_use_id', 'toolUseId', 'subtype', 'status', 'mode'])
const COMMANDS = new Set(['Bash', 'PowerShell', 'BashOutput', 'TaskOutput', 'KillShell', 'Monitor'])

export interface ToolCall {
  tool: string
  /** The id of the call. */
  id: string
  input?: Record<string, unknown>
}

/** An `mcp__` tool of the app itself, not of a source that somebody connected. */
const isOwnTool = (tool: string): boolean => /^mcp__(?:session|craft-agents-docs)__/.test(tool)
/** Whether a tool reaches something outside of the workspace that somebody connected. */
export const isSourceTool = (tool: string): boolean => (tool.startsWith('mcp__') && !isOwnTool(tool)) || tool.startsWith('api_')

export function placeOfTool(tool: string): MessagePlace {
  if (answersWithFileText(tool)) return 'file'
  if (COMMANDS.has(tool)) return 'command'
  return isSourceTool(tool) || tool === 'WebFetch' || tool === 'WebSearch' ? 'source' : 'other'
}

/** What a card says that somebody is asked about: the command, the file or the tool. It passed the rules itself, as every word of a model does. */
export function aboutCall({ tool, input }: ToolCall): string {
  for (const key of ['command', 'file_path', 'path', 'url', 'query']) if (typeof input?.[key] === 'string') return (input[key] as string).slice(0, 300)
  return tool.replace(/^mcp__/, '').replace('__', ' · ')
}

/** Every text in a value, however deep, in order; and the value with others in their place, the same object when nothing changed. */
export function textsOf(value: unknown): string[] {
  const texts: string[] = []
  walk(value, (text) => (texts.push(text), text))
  return texts
}
export function withTexts<T>(value: T, next: readonly string[]): T {
  let at = 0
  return walk(value, (text) => next[at++] ?? text) as T
}
function walk(value: unknown, each: (text: string) => string): unknown {
  if (typeof value === 'string') return /[\p{L}\p{N}]/u.test(value) ? each(value) : value
  if (Array.isArray(value)) {
    const made = value.map((item) => walk(item, each))
    return made.some((item, i) => item !== value[i]) ? made : value
  }
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  const entries = Object.entries(value)
  const made = entries.map(([key, item]) => [key, typeof item === 'string' && NO_TEXT.has(key) ? item : walk(item, each)] as const)
  return made.some(([, item], i) => item !== entries[i]![1]) ? Object.fromEntries(made) : value
}

const rulesThat = (all: readonly LookedAt[], then: LookedAt['then']) => all.flatMap((one) => one.rules.filter((rule) => rule.then === then))
const isRefused = ({ then, problem }: LookedAt): boolean => then === 'refuse' || problem !== undefined

/**
 * The answer of a tool as it may go on; the same object when nothing in it is held back. `asks`: whether somebody may be asked about it now. Without that, what a
 * rule asks about is hidden. Where a rule refuses, one sentence stands for the whole text.
 */
export async function resultUnderRules<T>(sessionId: string | null | undefined, call: ToolCall, value: T, { asks = false, signal }: { asks?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const rules = messageRulesOf(sessionId)
  if (!rules || !sessionId) return value
  const texts = textsOf(value)
  if (texts.length === 0) return value
  const from = { place: placeOfTool(call.tool), of: call.id }
  let looked = await rules.look(sessionId, texts, from, signal)
  const asked = looked.flatMap((one) => one.asked)
  if (asks && asked.length > 0 && !looked.some(isRefused)) {
    const names = [...new Set(rulesThat(looked, 'ask').map(({ name }) => name))]
    if (await askAboutText(sessionId, { rules: names, place: from.place, about: aboutCall(call) }, signal)) {
      rules.letThrough(sessionId, from.of, asked)
      looked = await rules.look(sessionId, texts, from, signal)
    }
  }
  const problem = looked.find((one) => one.problem !== undefined)?.problem
  const refusing = rulesThat(looked, 'refuse')
  const why = refusing.length > 0 && refusing.every(({ isUnchecked }) => isUnchecked) ? 'could not be checked, so this did not go to a model' : 'did not let this go to a model'
  const refused = problem ?? `[left out: ${sayRules(refusing).replace(/^The/, 'the')} ${why}.${whomToAsk(rules.contact(sessionId))}]`
  let isSaid = false
  return withTexts(value, looked.map((one) => {
    if (!isRefused(one)) return one.text
    // once is enough for an answer of several texts
    const text = isSaid ? '' : refused
    isSaid = true
    return text
  }))
}

/** The same for what is kept and shown of a call. What the agent got was looked at before; where that could not be (a failed command of the Claude engine), it is now. */
export async function keptUnderRules(sessionId: string, call: ToolCall, text: string): Promise<string> {
  const rules = messageRulesOf(sessionId)
  return !rules || rules.isDone(sessionId, call.id) ? text : resultUnderRules(sessionId, call, text)
}
