/** The texts and prompts of a server, on their way to an answer: the address with its values, what stands at it, and the prompt with its values. */
import { createHash } from 'node:crypto'
import { addressFields, addressWith, askedWith, type PinnedPrompt, type PromptAsk, promptAskOf, promptDigest, promptKey, promptParts, promptText, type ReadPrompt } from '@nexgile/agent-spec/mcp'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CameAlong, FoundDocument, Json, JsonObject, ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { readJson } from '../json.ts'
import { nothingThere } from './failures.ts'
import { fileAt, type FileInAnswer, UNREADABLE, wantedFiles, withFiles } from './files.ts'
import { isObject } from './wire.ts'

const bad = (message: string): CallFailure => new CallFailure('refused', 'bad_input', message)

/** The address with the values of the input. `{?page}` may lack a value; every other place may not, because the address would mean something else. */
export function addressOf(address: string, input: JsonObject): string {
  const optional = new Set([...address.matchAll(/\{[?&;]([^{}]*)\}/g)].flatMap(([, names]) => addressFields(`{${names!}}`)))
  for (const name of addressFields(address)) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined
    if (value === undefined || value === null || value === '') {
      if (optional.has(name)) continue
      throw bad(`"${name}" is empty, and it is a part of the address. Without it the address would mean something else.`)
    }
    if (typeof value === 'object') throw bad(`"${name}" is a list or an object, and it is a part of the address.`)
    const text = String(value)
    if (text.split(/[/\\]/).some((part) => /^\.{1,2}$/.test(part))) throw bad(`"${name}" has "." or ".." as a part, and it stands in the address.`)
    if (!text.isWellFormed()) throw bad(`"${name}" holds half of a sign, and it stands in the address.`)
  }
  return addressWith(address, input)
}

/** What stands at an address: one text that is JSON as its value, every other one as `{ text }`. What is no text is left out, and a note says so. */
export function textOf(result: JsonObject, address: string, system: string, schema: DataSchema | null = null): { value: Json; notes: string[]; documents: FoundDocument[]; files?: CameAlong[] } {
  const parts = Array.isArray(result.contents) ? result.contents.filter(isObject) : []
  if (wantedFiles(schema) && parts.length > 0) return filesAt(parts, address, system, schema)
  const texts = parts.flatMap(({ text }) => (typeof text === 'string' ? [text] : []))
  if (parts.length === 0) throw nothingThere(system)
  const others = parts.length - texts.length
  if (texts.length === 0) throw new CallFailure('unusable', 'no_text', `What ${system} has at this address is no text.`)
  const notes = others > 0 ? [`At this address ${others === 1 ? 'is also a file' : `are also ${others} files`} that no text can be taken from. ${others === 1 ? 'It is' : 'They are'} left out.`] : []
  const single = texts.length === 1 ? readJson(texts[0]!) : undefined
  const version = createHash('sha256').update(JSON.stringify(texts)).digest('hex').slice(0, 12)
  // a person can open it only when it is an address of the web
  const document: FoundDocument = { page: address, title: nameAt(address), address, version, changedAt: null, why: null, parts: [] }
  return { value: typeof single === 'object' && single !== null ? single : { text: texts.join('\n\n') }, notes, documents: [document] }
}

/** The package takes what stands there as a file, whether it is a text or not. */
function filesAt(parts: readonly JsonObject[], address: string, system: string, schema: DataSchema | null): ReturnType<typeof textOf> {
  const files = parts.map(fileAt)
  const readable = files.filter((file): file is FileInAnswer => file !== null && file !== 'unreadable')
  if (readable.length === 0) throw new CallFailure('unusable', 'bad_answer', `What ${system} has at this address is no file that can be read.`)
  const lost = files.length - readable.length
  const { value, notes, files: taken = [] } = withFiles(schema, {}, readable, system)
  const hash = createHash('sha256')
  for (const { bytes } of readable) hash.update(bytes)
  const document: FoundDocument = { page: address, title: nameAt(address), address, version: hash.digest('hex').slice(0, 12), changedAt: null, why: null, parts: [] }
  return { value, notes: [...notes, ...(lost > 0 ? [UNREADABLE(lost)] : [])], documents: [document], files: taken }
}

/** The last part of an address that says something: `docs://handbook/returns` is "returns". */
export function nameAt(address: string): string {
  const last = address.replace(/[?#].*$/s, '').split('/').findLast((part) => part !== '') ?? address
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** A prompt as its server gives it for this question, pinned. `problem`: why no package can use it. */
export interface SeenPrompt {
  pinned: PinnedPrompt
  title: string | null
  digest: string | null
  problem: string | null
}

export async function pinnedPrompt({ name, title, description, values }: ReadPrompt, { fixed, open }: PromptAsk, result: JsonObject): Promise<SeenPrompt> {
  const { parts, problem } = promptParts(result, open)
  const pinned: PinnedPrompt = { name, description, values, fixed, parts: parts ?? [] }
  return { pinned, title, digest: problem === null ? await promptDigest(pinned) : null, problem }
}

export interface PromptCall {
  prompt: string
  digest: string
  values?: Record<string, string>
}

/** What the server is asked, and under which name the prompt stands beside the tools. */
export function askOf(call: PromptCall, fields: readonly string[]): { ask: PromptAsk; key: string; asked: Record<string, string> } {
  const ask = promptAskOf(call, fields)
  return { ask, key: promptKey(ask), asked: askedWith(ask.fixed, ask.open) }
}

/** The approved text with the values of this case. A value that this case does not have leaves its place empty. */
export function filledPrompt({ pinned: { parts } }: SeenPrompt, { values }: PromptCall, { open }: PromptAsk, { input, person }: Pick<ToolCall, 'input' | 'person'>): string {
  const given = values === undefined ? { ok: true as const, value: input as Json } : fillFromInput(Object.fromEntries(open.map((name) => [name, values[name]!])), input, { person })
  if (!given.ok) throw bad(`A value of the prompt cannot be made from this input: ${given.message}`)
  return promptText(parts, Object.fromEntries(open.map((name) => [name, (given.value as JsonObject)[name] ?? ''])))
}
