/**
 * The prompts of an MCP server: texts that say how something is to be done, with values in them.
 *
 * A prompt becomes a part of the instructions of an agent, so it is pinned as a whole: its definition, and its text with a sign in place of
 * each value that comes later. The server never sees such a value, and gets no chance to answer it with another text than the approved one.
 */
import { bytesOf } from '../release/bytes.ts'
import { canonical, digestOf, isObject, type JsonObject } from './canonical.ts'

export interface PromptValue {
  name: string
  description: string | null
  isRequired: boolean
}

/** A prompt as its server lists it. */
export interface ReadPrompt {
  name: string
  title: string | null
  description: string | null
  values: PromptValue[]
}

export interface PromptPart {
  role: 'user' | 'assistant'
  text: string
}

/** What is pinned of a prompt. `values`: the fixed ones, which the server gets as they are. */
export interface PinnedPrompt {
  name: string
  description: string | null
  values: PromptValue[]
  fixed: Readonly<Record<string, string>>
  parts: PromptPart[]
}

/** Longer instructions than a person reads before they approve them. */
export const MAX_PROMPT_BYTES = 64 * 1024
const MOST_VALUES = 50

/** One item of `prompts/list`, or null when it has no name to get it by. */
export function readPrompt(item: unknown): ReadPrompt | null {
  if (!isObject(item) || typeof item.name !== 'string' || item.name === '') return null
  const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
  const values = (Array.isArray(item.arguments) ? item.arguments : []).flatMap((one) => (isObject(one) && typeof one.name === 'string' ? [{ name: one.name, description: text(one.description), isRequired: one.required === true }] : []))
  return { name: item.name, title: text(item.title), description: text(item.description), values: values.slice(0, MOST_VALUES) }
}

/** What a package asks a prompt with. `fixed` goes to the server, `open` are the names of the values that come later. */
export interface PromptAsk {
  name: string
  fixed: Record<string, string>
  open: string[]
}

/** From what stands in a package (`PromptReadCallSchema`). `fields`: those of the input, for a call without `values`. */
export function promptAskOf({ prompt: name, values }: { prompt: string; values?: Readonly<Record<string, string>> }, fields: readonly string[]): PromptAsk {
  if (values === undefined) return { name, fixed: {}, open: [...fields] }
  const isOpen = (text: string): boolean => text.includes('${')
  const all = Object.entries(values)
  return { name, fixed: Object.fromEntries(all.filter(([, text]) => !isOpen(text))), open: all.filter(([, text]) => isOpen(text)).map(([one]) => one) }
}

/**
 * Under this name a prompt stands beside the tools of its server, for whoever watches both. The same prompt with other fixed values is another
 * text, so they stand in it.
 */
export function promptKey({ name, fixed, open }: PromptAsk): string {
  const asked = new URLSearchParams(Object.entries(askedWith(fixed, open)).sort(([a], [b]) => (a < b ? -1 : 1)))
  return `prompt:${name}${asked.size === 0 ? '' : `?${decodeURIComponent(asked.toString().replaceAll('+', ' '))}`}`
}

/** What stands in the text in place of a value that comes later. */
export const placeOf = (name: string): string => `{{${name}}}`

/** What the server is asked with: the fixed values, and a sign for each other one that the package fills. */
export const askedWith = (fixed: Readonly<Record<string, string>>, open: readonly string[]): Record<string, string> => ({ ...fixed, ...Object.fromEntries(open.map((name) => [name, placeOf(name)])) })

/** The parts of an answer to `prompts/get`, or why nobody can use it. Only text can be a part of instructions. */
export function promptParts(result: JsonObject, open: readonly string[]): { parts: PromptPart[]; problem: null } | { parts: null; problem: string } {
  const no = (problem: string) => ({ parts: null, problem })
  const parts: PromptPart[] = []
  for (const message of Array.isArray(result.messages) ? result.messages : []) {
    if (!isObject(message) || (message.role !== 'user' && message.role !== 'assistant')) return no('It has a part of an unknown kind.')
    for (const content of Array.isArray(message.content) ? message.content : [message.content]) {
      const text = isObject(content) ? (content.type === 'text' ? content.text : content.type === 'resource' && isObject(content.resource) ? content.resource.text : undefined) : undefined
      if (typeof text !== 'string') return no('It holds something else than text, such as a picture or a link.')
      parts.push({ role: message.role, text })
    }
  }
  if (parts.length === 0) return no('It has no text.')
  if (bytesOf(canonical(parts.map((part) => ({ ...part })))).length > MAX_PROMPT_BYTES) return no(`It has more than ${MAX_PROMPT_BYTES / 1024} KB.`)
  const missing = open.find((name) => !parts.some(({ text }) => text.includes(placeOf(name))))
  if (missing !== undefined) return no(`The server does not write the value "${missing}" into the text as it gets it. Give it a fixed value.`)
  return { parts, problem: null }
}

/** `sha256:…`, as `call.digest` of a package holds it. */
export const promptDigest = ({ name, description, values, fixed, parts }: PinnedPrompt): Promise<string> =>
  digestOf({ name, description, arguments: values.map(({ name, description, isRequired }) => ({ name, description, required: isRequired })), fixed: { ...fixed }, messages: parts.map(({ role, text }) => ({ role, text })) })

/** The text for the instructions, with the values in place of their signs. With several speakers, it says who says what. */
export function promptText(parts: readonly PromptPart[], values: Readonly<Record<string, unknown>>): string {
  // each sign once: a value that looks like one is not filled in turn
  const filled = parts.map(({ role, text }) => ({ role, text: text.replace(/\{\{([^{}]+)\}\}/g, (sign, name: string) => (Object.hasOwn(values, name) ? wordsOf(values[name]) : sign)) }))
  return filled.every(({ role }) => role === 'user') ? filled.map(({ text }) => text).join('\n\n') : filled.map(({ role, text }) => `${role === 'user' ? 'Question' : 'Answer'}:\n${text}`).join('\n\n')
}

const wordsOf = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))
