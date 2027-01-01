/**
 * How the tools of an MCP server are joined with the seven calls of a memory service (REM-2, #2166): which tool does which call, what goes into its
 * fields, and where its answer has the entries. An administrator says it on the page "Where memories lie", and it is a part of the setting.
 *
 * What goes into a tool is a template: JSON with words in braces, such as `{ "user_id": "{owner}", "content": "{text}" }`. A field that is nothing but
 * one word gets the value as it is. When there is none, such as the place in a list before the first page, the field is left out.
 */
import type { CallToDoWithout, MemoryCall } from '@nexgile/agent-spec/memory-service'
import { z } from 'zod'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import { hideSecrets } from '../../../record/hide-secrets.ts'

/** What the Runtime can put into a field, with the calls that have it. The page says each of them in the language of the reader. */
export const JOIN_WORDS = {
  text: ['write', 'change'],
  owner: ['write', 'find', 'read', 'change', 'delete', 'list', 'forget'],
  share: ['write', 'find', 'read', 'change', 'delete', 'list'],
  area: ['write', 'find', 'read', 'change', 'delete', 'list', 'forget'],
  memory: ['write', 'find', 'read', 'change', 'delete', 'list'],
  name: ['write', 'read', 'change', 'delete'],
  id: ['read', 'change', 'delete'],
  question: ['find'],
  most: ['find', 'list'],
  next: ['list'],
  page: ['list'],
  offset: ['list'],
  at: ['write'],
  until: ['write', 'change'],
} as const satisfies Record<string, readonly MemoryCall[]>
export type JoinWord = keyof typeof JOIN_WORDS
export type JoinValues = Partial<Record<JoinWord, string | number>>
export const wordsFor = (call: MemoryCall): JoinWord[] => (Object.keys(JOIN_WORDS) as JoinWord[]).filter((word) => (JOIN_WORDS[word] as readonly MemoryCall[]).includes(call))

/** The Runtime needs these, and does something else instead of the others. */
export const CALLS_TO_JOIN = ['write', 'list', 'delete'] as const satisfies readonly MemoryCall[]

const MOST_BYTES = 8_000
const MOST_LEVELS = 6
/** Names of fields and places in a list, with dots between them: `results.0.id`. An empty one is the whole answer. */
const Path = z.string().max(300).regex(/^$|^[^.{}\s][^.{}]*(\.[^.{}]+)*$/, 'names fields with dots between them, such as result.entries')
const isJson = (value: unknown, levels = MOST_LEVELS): boolean =>
  value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (levels > 0 && typeof value === 'object' && Object.values(value as object).every((one) => isJson(one, levels - 1)))
const Give = z.custom<JsonObject>((value) => typeof value === 'object' && value !== null && !Array.isArray(value) && isJson(value) && JSON.stringify(value).length <= MOST_BYTES, `is an object with the fields of the tool, at most ${MOST_LEVELS} levels deep and ${MOST_BYTES / 1000} KB large`)
const tool = {
  tool: z.string().min(1, 'is missing').max(200),
  /** Of the tool as the administrator has seen it. With another one nothing goes there. */
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/, 'is not the digest of a tool'),
  give: Give,
}
/** Where the text of an entry, and its id, stand. Left out: the trial finds it out with a made-up entry. */
export const JoinSchema = z.strictObject({
  write: z.strictObject(tool),
  /** `entries`: the list in the answer. `id`, `text`: in one of them. `next`: what `{next}` gets for the page after it. `none`: the words of a tool that has no list when nothing is there. `from`: the number of its first page. */
  list: z.strictObject({ ...tool, entries: Path.optional(), id: Path.optional(), text: Path.optional(), next: Path.optional(), none: z.string().min(1).max(300).optional(), from: z.literal([0, 1]).optional() }),
  delete: z.strictObject(tool),
  change: z.strictObject(tool).optional(),
  read: z.strictObject({ ...tool, text: Path.optional() }).optional(),
  /** `text` or `id`: by one of them the Runtime knows which entry it is. `likeness`: how near it is, up to 1. Left out: the order says it. */
  find: z.strictObject({ ...tool, entries: Path.optional(), id: Path.optional(), text: Path.optional(), likeness: Path.optional() }).optional(),
  forget: z.strictObject(tool).optional(),
})
export type Join = z.output<typeof JoinSchema>
export type JoinedTool = Pick<Join['write'], 'tool' | 'digest' | 'give'>

/** What the Runtime does itself with these tools. */
export const withoutOf = (join: Join): CallToDoWithout[] => (['find', 'forget'] as const).filter((call) => join[call] === undefined)

const WORD = /\{([a-z]+)\}/g
/** Every text of a template, with the fields that lead to it. */
function* textsIn(value: Json, path: string[] = []): Generator<{ path: string[]; text: string }> {
  if (typeof value === 'string') yield { path, text: value }
  else if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) yield* textsIn(one as Json, [...path, name])
}
const wordsIn = (give: JsonObject): Set<string> => new Set([...textsIn(give)].flatMap(({ text }) => [...text.matchAll(WORD)].map(([, word]) => word!)))
export const uses = ({ give }: Pick<JoinedTool, 'give'>, word: JoinWord): boolean => wordsIn(give).has(word)

/** The word that a field is nothing but. */
export const onlyWordIn = (value: Json | undefined): JoinWord | null => {
  const [, word] = typeof value === 'string' ? (/^\{([a-z]+)\}$/.exec(value) ?? []) : []
  return word !== undefined && Object.hasOwn(JOIN_WORDS, word) ? (word as JoinWord) : null
}

const looksSecret = (name: string, text: string): boolean => (hideSecrets({ [name]: text }) as JsonObject)[name] !== text

export interface JoinProblem {
  /** Below the join: `write`, `find.give.user_id`. */
  path: string[]
  message: string
}
/** What is wrong with a join by itself, before anybody asks the server. */
export function problemsOfJoin(join: Join): JoinProblem[] {
  const found: JoinProblem[] = []
  const calls = Object.entries(join) as Array<[MemoryCall, JoinedTool]>
  const has = (call: MemoryCall, ...words: JoinWord[]): boolean => words.some((word) => uses(join[call]!, word))
  const no = (call: MemoryCall, message: string): void => void found.push({ path: [call], message })
  for (const [call, { give }] of calls) {
    for (const { path, text } of textsIn(give)) {
      for (const [, word] of text.matchAll(WORD)) if (!(wordsFor(call) as string[]).includes(word!)) found.push({ path: [call, 'give', ...path], message: `has "{${word}}", which the Runtime does not have for this call. It has ${wordsFor(call).map((one) => `{${one}}`).join(', ')}` })
      // the settings of an area are no place for a key: what is given above is the only one
      if (!text.includes('{') && looksSecret(path.at(-1) ?? '', text)) found.push({ path: [call, 'give', ...path], message: 'looks like a key or a password. The key of the server is given with its address' })
    }
  }
  if (!has('write', 'text')) no('write', 'needs "{text}" in one of its fields: the text of the entry')
  for (const call of ['read', 'change', 'delete'] as const) if (join[call] && !has(call, 'id', 'name')) no(call, 'needs "{id}" in one of its fields, or "{name}" where the entry is written with it: which entry it is')
  if (join.change && !has('change', 'text')) no('change', 'needs "{text}" in one of its fields: the new text')
  if (calls.some(([call]) => call !== 'write' && has(call, 'name')) && !has('write', 'name')) no('write', 'needs "{name}" in one of its fields, because another tool asks for an entry by it')
  if (join.find && !has('find', 'question')) no('find', 'needs "{question}" in one of its fields')
  if (join.find && !has('find', 'owner', 'share')) no('find', 'needs "{owner}" or "{share}" in one of its fields. Without it the tool finds what is about everybody: leave it out, and the Runtime compares by itself')
  // a tool that forgets, and is not told whom, forgets everybody
  if (join.forget && !has('forget', 'owner')) no('forget', 'needs "{owner}" in one of its fields. Without it the tool would delete what is about everybody')
  for (const word of ['owner', 'share', 'area', 'memory'] as const) {
    if (!has('write', word)) for (const [call] of calls) if (call !== 'write' && has(call, word)) no(call, `asks with "{${word}}", and no entry is written with it: put it into a field of "write" too`)
  }
  if (['next', 'page', 'offset'].filter((word) => has('list', word as JoinWord)).length > 1) no('list', 'goes through its pages in one way: "{next}", "{page}" or "{offset}"')
  return found
}

const LEFT_OUT = Symbol('left out')
/** The input of a tool. `schema`: its own, which says whether it wants a number or a text, and how large one may be. */
export function filled(give: JsonObject, values: JoinValues, schema: Json): JsonObject {
  const fill = (value: Json, at: Json | undefined): Json | typeof LEFT_OUT => {
    if (typeof value === 'string') {
      const [, only] = /^\{([a-z]+)\}$/.exec(value) ?? []
      if (only === undefined) return value.replace(WORD, (_, word: string) => String(values[word as JoinWord] ?? ''))
      const one = values[only as JoinWord]
      return one === undefined ? LEFT_OUT : asWanted(one, at)
    }
    if (Array.isArray(value)) return value.map((one, index) => fill(one, itemOf(at, index))).filter((one) => one !== LEFT_OUT) as Json[]
    if (typeof value !== 'object' || value === null) return value
    const { properties } = isGroup(at) ? at : {}
    return Object.fromEntries(Object.entries(value).flatMap(([name, one]) => {
      const got = fill(one as Json, isGroup(properties) ? properties[name] : undefined)
      return got === LEFT_OUT ? [] : [[name, got]]
    }))
  }
  return fill(give, schema) as JsonObject
}

/** So many a tool was asked for with `{most}`. Infinity: with no word of it. */
export function mostIn(give: JsonObject, input: JsonObject): number {
  const field = [...textsIn(give)].find(({ text }) => text === '{most}')
  const most = field === undefined ? undefined : Number(at(input, field.path.join('.')))
  return most === undefined || Number.isNaN(most) ? Infinity : most
}

const isGroup = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const itemOf = (schema: Json | undefined, index: number): Json | undefined => {
  if (!isGroup(schema)) return undefined
  return Array.isArray(schema.prefixItems) && index < schema.prefixItems.length ? schema.prefixItems[index] : schema.items
}
/** The kinds of value that a schema takes: also those of a field that may be null. */
export function kindsOf(schema: Json | undefined): string[] {
  if (!isGroup(schema)) return []
  const own = Array.isArray(schema.type) ? schema.type : [schema.type]
  const others = [schema.anyOf, schema.oneOf].flatMap((all) => (Array.isArray(all) ? all.flatMap(kindsOf) : []))
  return [...own, ...others].filter((one): one is string => typeof one === 'string')
}
const limitOf = (schema: Json | undefined, name: 'maximum' | 'minimum'): number | null => {
  if (!isGroup(schema)) return null
  if (typeof schema[name] === 'number') return schema[name]
  for (const all of [schema.anyOf, schema.oneOf]) for (const one of Array.isArray(all) ? all : []) if (limitOf(one, name) !== null) return limitOf(one, name)
  return null
}
function asWanted(value: string | number, schema: Json | undefined): Json {
  const types = kindsOf(schema)
  const isNumber = types.includes('integer') || types.includes('number')
  if (typeof value === 'string') return isNumber && !types.includes('string') && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : value
  if (types.length > 0 && !isNumber && types.includes('string')) return String(value)
  return Math.max(limitOf(schema, 'minimum') ?? -Infinity, Math.min(limitOf(schema, 'maximum') ?? Infinity, value))
}

/** What stands at a place of an answer. Many servers write JSON into a text of it: that is read as well. Undefined: nothing. */
export function at(value: unknown, path: string): unknown {
  let now = value
  for (const name of path === '' ? [] : path.split('.')) {
    now = opened(now)
    now = typeof now === 'object' && now !== null && Object.hasOwn(now, name) ? (now as Record<string, unknown>)[name] : undefined
  }
  return now
}
/** A text that holds an object or a list, as this one. */
export function opened(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return value
  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

/** The answer of a tool: its structured part, the JSON in its text, one JSON for each of its texts, or `{ text }`. */
export function answerOf(result: JsonObject): unknown {
  if (result.structuredContent !== undefined && result.structuredContent !== null) return result.structuredContent
  const texts = (Array.isArray(result.content) ? result.content : []).flatMap((part) => (isGroup(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : []))
  const read = texts.map(opened)
  if (read.length > 0 && read.every((one) => typeof one === 'object')) return read.length === 1 ? read[0] : read
  return { text: texts.join('\n') }
}
