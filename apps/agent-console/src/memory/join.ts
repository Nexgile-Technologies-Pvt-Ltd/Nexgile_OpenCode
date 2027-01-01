/**
 * The tools of an MCP server as a memory service (REM-2, docs/agents/memory.md): what an administrator chooses for each of the seven calls, as a form has
 * it, and as the Runtime takes it. What goes into a field of a tool is JSON with words in braces, such as `{owner}`. In the form it is one line of text.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import type { MemoryCall } from '@nexgile/agent-spec/memory-service'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import type { Kept } from './service.ts'

export type Offered = Answer<'memory.service_tools'>
export type OfferedTool = Offered['tools'][number]
type ToolField = OfferedTool['fields'][number]
export type Join = NonNullable<Kept['join']>
type Json = NonNullable<Join['write']>['give'][string]

/** In the order of the form: first those without which there is no memory. */
export const JOIN_CALLS = ['write', 'list', 'delete', 'change', 'read', 'find', 'forget'] as const satisfies readonly MemoryCall[]
export type JoinCall = (typeof JOIN_CALLS)[number]
const NEEDED: readonly JoinCall[] = ['write', 'list', 'delete']
export const isNeeded = (call: JoinCall): boolean => NEEDED.includes(call)

/** Where the answer of a tool has what the Runtime looks for. */
export const PLACES = { list: ['entries', 'text', 'id', 'next', 'none', 'from'], read: ['text'], find: ['entries', 'text', 'id', 'likeness'] } as const
export type JoinPlace = (typeof PLACES)[keyof typeof PLACES][number]
export const placesOf = (call: JoinCall): readonly JoinPlace[] => (Object.hasOwn(PLACES, call) ? PLACES[call as keyof typeof PLACES] : [])

export interface CallDraft {
  /** Empty: none. */
  tool: string
  /** By the names of its fields. */
  give: Readonly<Record<string, string>>
  at: Readonly<Partial<Record<JoinPlace, string>>>
}
export type JoinDraft = Readonly<Record<JoinCall, CallDraft>>

const kindOf = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
/** What JSON says. Undefined: it is none. */
function jsonIn(text: string): Json | undefined {
  try {
    return parseJson(text)
  } catch {
    return undefined
  }
}
const mayBe = (value: Json, kinds: readonly string[]): boolean => kinds.length === 0 || kinds.includes(kindOf(value)) || (typeof value === 'number' && Number.isInteger(value) && kinds.includes('integer'))
/** A field that is nothing but one word gets its value as it is, such as a number. */
const isWord = (text: string): boolean => /^\{[a-z]+\}$/.test(text)

/** What somebody has typed for a field. Undefined: it takes nothing like that. */
export function valueIn(typed: string, kinds: readonly string[]): Json | undefined {
  const text = typed.trim()
  const isText = kinds.length === 0 || kinds.includes('string')
  if (isWord(text) || (isText && kinds.length === 1)) return text
  const json = jsonIn(text)
  if (json !== undefined && mayBe(json, kinds)) return json
  return isText ? text : undefined
}
/** The other way round. A text that would be read as something else, such as the text "12", stands in quotation marks. */
export function typedFor(value: Json, kinds: readonly string[]): string {
  return typeof value === 'string' && valueIn(value, kinds) === value ? value : JSON.stringify(value)
}

const EMPTY: CallDraft = { tool: '', give: {}, at: {} }
/** As a tool is joined by the proposal or in the setting. With another tool, nothing of it holds. */
export function draftOfTool(call: JoinCall, name: string, { tools, proposal }: Pick<Offered, 'tools' | 'proposal'>, known: Join | null): CallDraft {
  const tool = tools.find((one) => one.name === name)
  if (!tool) return EMPTY
  const joined = [known?.[call], proposal[call]].find((one) => one?.tool === name && one.digest === tool.digest)
  if (!joined) return { tool: name, give: {}, at: {} }
  const kindsOf = (field: string): readonly string[] => tool.fields.find((one) => one.name === field)?.kinds ?? []
  return {
    tool: name,
    give: Object.fromEntries(Object.entries(joined.give).map(([field, value]) => [field, typedFor(value, kindsOf(field))])),
    at: Object.fromEntries(placesOf(call).flatMap((place) => {
      const said = (joined as Partial<Record<JoinPlace, string | number>>)[place]
      return said === undefined ? [] : [[place, String(said)]]
    })),
  }
}
/** `known`: how the tools are joined already. A tool that is not there any more, or is described in another way now, is chosen anew. */
export const draftOf = (offered: Pick<Offered, 'tools' | 'proposal'>, known: Join | null): JoinDraft =>
  Object.fromEntries(JOIN_CALLS.map((call) => {
    const before = known?.[call]
    const isThere = before !== undefined && offered.tools.some(({ name, digest }) => name === before.tool && digest === before.digest)
    // whoever has left a tool out on purpose does not get it back by surprise
    const name = isThere ? before.tool : known && !before ? '' : (offered.proposal[call]?.tool ?? '')
    return [call, draftOfTool(call, name, offered, known)]
  })) as unknown as JoinDraft

/** Fields that the tool does not have any more, or has never had, stay to be seen as long as something stands in them. */
export const fieldsOfTool = (tool: OfferedTool, { give }: CallDraft): ToolField[] => [
  ...tool.fields,
  ...Object.keys(give).filter((name) => give[name]!.trim() !== '' && !tool.fields.some((one) => one.name === name)).map((name) => ({ name, description: null, isRequired: false, kinds: [], choices: null })),
]

/** Its name in the form, such as `write.tool`, `list.give.limit`, `list.at.entries`. */
export type JoinWrong = ReadonlyMap<string, TextKey>
/** As the Runtime takes it, or what is missing or cannot be read. */
export function joinOf(draft: JoinDraft, tools: readonly OfferedTool[]): { join: Join; wrong: JoinWrong } {
  const wrong = new Map<string, TextKey>()
  const join: Record<string, unknown> = {}
  for (const call of JOIN_CALLS) {
    const one = draft[call]
    const tool = tools.find(({ name }) => name === one.tool)
    if (!tool) {
      if (isNeeded(call)) wrong.set(`${call}.tool`, 'memoryService.join.tool.missing')
      continue
    }
    const give: Record<string, Json> = {}
    for (const { name, kinds, isRequired } of fieldsOfTool(tool, one)) {
      const typed = one.give[name] ?? ''
      if (typed.trim() === '') {
        if (isRequired) wrong.set(`${call}.give.${name}`, 'memoryService.join.field.missing')
        continue
      }
      const value = valueIn(typed, kinds)
      if (value === undefined) wrong.set(`${call}.give.${name}`, 'memoryService.join.field.otherKind')
      else give[name] = value
    }
    const at = placesOf(call).flatMap((place): Array<[string, string | number]> => {
      const said = one.at[place]?.trim() ?? ''
      if (said === '') return []
      if (place !== 'from') return [[place, said]]
      if (said !== '0' && said !== '1') wrong.set(`${call}.at.from`, 'memoryService.join.from.wrong')
      return [[place, Number(said)]]
    })
    join[call] = { tool: tool.name, digest: tool.digest, give, ...Object.fromEntries(at) }
  }
  return { join: join as Join, wrong }
}

/** Where in the form stands what the Runtime names (`join.write.give.user_id`, `value.join.list`). Null: it is about something else. */
export function placeInForm(field: string, draft: JoinDraft): string | null {
  const [, call, ...rest] = /^(?:value\.)?join\.([a-z]+)(?:\.(.+))?$/.exec(field) ?? []
  if (call === undefined || !(JOIN_CALLS as readonly string[]).includes(call)) return null
  const path = rest[0] ?? ''
  if (path.startsWith('give.')) {
    // a name can have dots in it, and what is wrong can lie deeper
    const inside = path.slice('give.'.length)
    const name = Object.keys(draft[call as JoinCall].give).filter((one) => inside === one || inside.startsWith(`${one}.`)).toSorted((one, other) => other.length - one.length)[0]
    return `${call}.give.${name ?? inside}`
  }
  return (placesOf(call as JoinCall) as readonly string[]).includes(path) ? `${call}.at.${path}` : `${call}.tool`
}
