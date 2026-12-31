/**
 * Which tools of an MCP server could be the calls of a memory service, and what goes into their fields (REM-2): a proposal by their names, for an
 * administrator who changes what is not right. Whether it works is not decided here: the trial does that.
 */
import type { MemoryCall } from '@nexgile/agent-spec/memory-service'
import type { ReadTool } from '@nexgile/agent-spec/mcp'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import { CALLS_TO_JOIN, type Join, type JoinedTool, type JoinProblem, onlyWordIn, uses, wordsFor } from './join.ts'

export type JoinProposal = Partial<Record<MemoryCall, JoinedTool>>

const isGroup = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
export interface ToolField {
  name: string
  isRequired: boolean
  schema: JsonObject
}
export function fieldsOf(tool: Pick<ReadTool, 'definition'>): ToolField[] {
  const { inputSchema } = tool.definition
  if (!isGroup(inputSchema) || !isGroup(inputSchema.properties)) return []
  const required = Array.isArray(inputSchema.required) ? inputSchema.required : []
  return Object.entries(inputSchema.properties).map(([name, schema]) => ({ name, isRequired: required.includes(name), schema: isGroup(schema as Json) ? (schema as JsonObject) : {} }))
}

/** What is wrong with a join at the tools that are there now, before anything is written. */
export function problemsAtTools(join: Join, tools: ReadonlyMap<string, ReadTool>): JoinProblem[] {
  const found: JoinProblem[] = []
  for (const [call, { tool: name, digest, give }] of Object.entries(join) as Array<[MemoryCall, JoinedTool]>) {
    const no = (path: string[], message: string): void => void found.push({ path: [call, ...path], message })
    const tool = tools.get(name)
    if (!tool) { no(['tool'], `names "${name}", and the server has no such tool`); continue }
    if (tool.problem !== null) { no(['tool'], `names "${name}", which cannot be used. ${tool.problem}`); continue }
    if (tool.digest !== digest) { no(['tool'], `names "${name}", which is described in another way now. Look at the tools of the server again`); continue }
    const fields = fieldsOf(tool)
    for (const { name: field, isRequired } of fields) {
      if (!isRequired) continue
      if (!Object.hasOwn(give, field)) no(['give', field], 'is missing: the tool wants this field always')
      const word = onlyWordIn(give[field])
      if (call === 'list' && (word === 'owner' || word === 'memory')) no(['give', field], `has "{${word}}", and the tool wants this field always. The Runtime also lists what is about everybody: use "{share}"`)
      if (word === 'next') no(['give', field], 'has "{next}", which the first page does not have, and the tool wants this field always')
    }
    const { inputSchema } = tool.definition
    if (isGroup(inputSchema) && inputSchema.additionalProperties === false) for (const field of Object.keys(give)) if (!fields.some((one) => one.name === field)) no(['give', field], 'is no field of the tool')
  }
  return found
}

const wordsOf = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
/** The same, and each two that stand side by side as one: `look_up` is "lookup". */
const verbsIn = (name: string): string[] => wordsOf(name).flatMap((word, at, all) => (at === 0 ? [word] : [word, `${all[at - 1]}${word}`]))
const named = (name: string, ...names: string[]): boolean => names.includes(wordsOf(name).join(''))

const OWNER = ['userid', 'user', 'owner', 'ownerid', 'customer', 'customerid', 'personid', 'subject', 'subjectid', 'actorid', 'entityid', 'username', 'containertag', 'groupid']
const FREE_AREA = ['namespace', 'space', 'collection', 'scope', 'appid', 'app', 'bucket', 'partition']
const TEXT = ['text', 'content', 'memory', 'fact', 'note', 'data', 'value', 'body', 'observation', 'message', 'statement', 'information', 'contents', 'newcontent', 'newtext', 'newvalue', 'memorytext', 'memorycontent']
const TEXTS = ['messages', 'observations', 'facts', 'texts', 'memories', 'contents', 'notes', 'content', 'data']
const NAME = ['key', 'name', 'slug', 'title']
const ID = /(^|[^a-z])(id|uuid)$/
const QUESTION = ['query', 'question', 'q', 'search', 'searchquery', 'text', 'prompt', 'searchterm']
const MOST = ['limit', 'topk', 'top', 'k', 'count', 'max', 'maxresults', 'pagesize', 'size', 'n', 'numresults', 'perpage', 'first', 'maxitems', 'numberofresults']
const NEXT = ['cursor', 'after', 'pagetoken', 'nexttoken', 'nextcursor', 'startingafter', 'nextpagetoken', 'continuationtoken']
const PAGE = ['page', 'pagenumber', 'pageindex', 'pageno']
const OFFSET = ['offset', 'skip', 'start', 'from', 'startindex']
/** Fields that make the server write something of its own out of a text. */
const OWN_FACTS = ['infer', 'extract', 'autoextract', 'summarize', 'enrich', 'consolidate', 'rewrite']
const SURE = ['confirm', 'confirmed', 'force', 'sure', 'yes']

const isKind = ({ type }: JsonObject, kind: string): boolean => type === kind || (Array.isArray(type) && type.includes(kind))
/** A list with the text in it, or messages of which the text is one. */
function textIn(schema: JsonObject): Json | null {
  const items = isGroup(schema.items) ? schema.items : {}
  if (!isKind(schema, 'array')) return isKind(schema, 'object') ? null : '{text}'
  if (!isKind(items, 'object')) return ['{text}']
  const fields = isGroup(items.properties) ? Object.entries(items.properties) : []
  const text = fields.find(([name]) => named(name, ...TEXT))
  if (!text) return null
  const role = fields.find(([name]) => named(name, 'role'))
  return [{ ...(role && { [role[0]]: 'user' }), [text[0]]: '{text}' }]
}

type Who = 'owner' | 'share'
/** What goes into a field. Undefined: nothing, because the tool can do without, or because nobody here knows. */
function valueFor(call: MemoryCall, { name, isRequired, schema }: ToolField, all: readonly ToolField[], { who, names }: { who: Who; names: readonly string[] }): Json | undefined {
  const has = (...some: string[]): boolean => all.some((one) => one.name !== name && named(one.name, ...some))
  const isText = !['integer', 'number', 'boolean', 'array', 'object'].some((kind) => isKind(schema, kind)) || isKind(schema, 'string')
  if (named(name, ...OWNER) && isText) return `{${call === 'forget' ? 'owner' : who}}`
  if (named(name, ...FREE_AREA) && isText) return '{area}'
  if (call === 'write' || call === 'change') {
    // the better name wins: "content" before "memory", and only one field gets the text
    const texts = all.filter((one) => named(one.name, ...TEXT, ...TEXTS) && textIn(one.schema) !== null)
    if (texts.toSorted((one, other) => rank(one.name) - rank(other.name))[0]?.name === name) return textIn(schema)!
    if (isKind(schema, 'boolean') && named(name, ...OWN_FACTS)) return false
  }
  if (call === 'write' && names.includes(name) && isText) return '{name}'
  if (call === 'read' || call === 'change' || call === 'delete') {
    if (names.includes(name)) return '{name}'
    const isId = ID.test(name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase())
    if (isId || (named(name, ...NAME) && !all.some((one) => one.name !== name && ID.test(one.name.toLowerCase())))) return isKind(schema, 'array') ? ['{id}'] : '{id}'
    if (isKind(schema, 'array') && /ids$/i.test(name)) return ['{id}']
  }
  if (call === 'find' && named(name, ...QUESTION) && (named(name, 'query', 'question') || !has('query', 'question'))) return '{question}'
  if ((call === 'find' || call === 'list') && named(name, ...MOST) && !isKind(schema, 'boolean')) return '{most}'
  if (call === 'list') {
    if (named(name, ...NEXT)) return '{next}'
    if (named(name, ...OFFSET) && !has(...NEXT)) return '{offset}'
    if (named(name, ...PAGE) && !has(...NEXT, ...OFFSET)) return '{page}'
  }
  if (!isRequired || schema.default !== undefined) return undefined
  if (schema.const !== undefined) return schema.const
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0]
  if (isKind(schema, 'boolean') && named(name, ...SURE)) return true
  if (named(name, 'sessionid', 'runid', 'threadid', 'conversationid') && call !== 'list') return '{memory}'
  if (named(name, 'agentid', 'agent', 'source', 'author')) return 'nexgile'
  if (call === 'write' && named(name, ...NAME, 'id') && isText) return '{name}'
  if (call === 'write' && /time|date|(^|_)at$/i.test(name) && isText) return '{at}'
  return undefined
}
const rank = (name: string): number => {
  const at = [...TEXT, ...TEXTS].findIndex((one) => named(name, one))
  return at < 0 ? Infinity : at
}

const VERBS: Record<MemoryCall, readonly string[]> = {
  write: ['add', 'save', 'store', 'create', 'remember', 'write', 'insert', 'put', 'record', 'upsert', 'retain', 'append', 'set'],
  find: ['search', 'find', 'recall', 'query', 'retrieve', 'lookup', 'similar'],
  read: ['get', 'read', 'fetch', 'show', 'open'],
  change: ['update', 'edit', 'modify', 'change', 'replace', 'correct', 'patch', 'set'],
  delete: ['delete', 'remove', 'forget', 'erase', 'drop'],
  list: ['list', 'all', 'browse', 'get', 'export', 'read'],
  forget: ['delete', 'remove', 'forget', 'erase', 'drop', 'clear', 'purge', 'reset', 'wipe'],
}
const ONE = ['memory', 'fact', 'note', 'entry', 'item', 'record', 'observation', 'knowledge', 'document']
const MANY = ['memories', 'facts', 'notes', 'entries', 'items', 'records', 'observations', 'documents']
const EVERYTHING = ['all', 'everything', 'user', 'owner', 'customer', 'person', 'entity', 'subject']

/** How well a tool fits a call. Null: not at all. */
function fits(call: MemoryCall, { definition: { name, hints } }: ReadTool, give: JsonObject, left: readonly string[]): number | null {
  const words = wordsOf(name)
  const verb = VERBS[call].findIndex((one) => verbsIn(name).includes(one))
  if (verb < 0) return null
  const has = (...some: Parameters<typeof uses>[1][]): boolean => some.some((word) => uses({ give }, word))
  const isWide = words.some((word) => EVERYTHING.includes(word))
  if (call === 'write' && !has('text')) return null
  if (call === 'find' && (!has('question') || !has('owner', 'share'))) return null
  if (call === 'change' && !(has('text') && has('id', 'name'))) return null
  if ((call === 'read' || call === 'delete') && !has('id', 'name')) return null
  if (call === 'forget' && (!has('owner') || !(isWide || words.some((word) => MANY.includes(word))))) return null
  // a list is asked for nothing that only one entry has
  if (call === 'list' && (left.length > 0 || words.some((word) => VERBS.find.includes(word)) || !(isWide || words.includes('list') || words.some((word) => MANY.includes(word))))) return null
  if (hints.readOnlyHint === true && ['write', 'change', 'delete', 'forget'].includes(call)) return null
  const isAbout = words.some((word) => ONE.includes(word) || MANY.includes(word))
  return (words[0] === VERBS[call][verb] ? 4 : 2) + (isAbout ? 3 : 0) + (call === 'list' && words.includes('list') ? 2 : 0) - left.length * 2 - Math.max(0, words.length - 2) * 0.5 - verb * 0.1
}

/** What a tool of a call is given, and which fields are left for a person: the tool wants them always, and nobody here knows what belongs there. */
function filledFor(call: MemoryCall, tool: ReadTool, how: { who: Who; names: readonly string[] }): { give: JsonObject; left: string[] } {
  const fields = fieldsOf(tool)
  const give = Object.fromEntries(fields.flatMap((field) => {
    const value = valueFor(call, field, fields, how)
    const word = onlyWordIn(value)
    return value === undefined || (word !== null && !wordsFor(call).includes(word)) ? [] : [[field.name, value]]
  }))
  return { give, left: fields.filter(({ name, isRequired, schema }) => isRequired && schema.default === undefined && !Object.hasOwn(give, name)).map(({ name }) => name) }
}

export function proposeJoin(tools: readonly ReadTool[]): JoinProposal {
  const usable = tools.filter(({ problem }) => problem === null)
  const best = (call: MemoryCall, how: { who: Who; names: readonly string[] }, not: readonly string[] = []): JoinedTool | null => {
    const rated = usable.flatMap((tool) => {
      const { give, left } = filledFor(call, tool, how)
      const fit = not.includes(tool.definition.name) ? null : fits(call, tool, give, left)
      return fit === null || tool.digest === null ? [] : [{ tool: tool.definition.name, digest: tool.digest, give, fit }]
    }).toSorted((one, other) => other.fit - one.fit)
    const [first] = rated
    return first ? { tool: first.tool, digest: first.digest, give: first.give } : null
  }
  // a list that has to be told whom it is about is asked for one share after the other
  const listing = best('list', { who: 'owner', names: [] })
  const wanted = listing ? fieldsOf(usable.find(({ definition }) => definition.name === listing.tool)!).some(({ name, isRequired }) => isRequired && onlyWordIn(listing.give[name]) === 'owner') : false
  const who: Who = wanted ? 'share' : 'owner'
  // where a tool asks for an entry by a name that the one who writes it gives, it is ours
  const writing = best('write', { who, names: [] })
  const taking = best('delete', { who, names: [] })
  const fieldsAt = (one: JoinedTool | null): ToolField[] => (one ? fieldsOf(usable.find(({ definition }) => definition.name === one.tool)!) : [])
  const names = fieldsAt(taking).filter(({ name }) => named(name, 'key', 'name', 'slug') && fieldsAt(writing).some((one) => one.name === name)).map(({ name }) => name)
  const how = { who, names }

  const proposal: JoinProposal = {}
  const taken: string[] = []
  // each tool does one thing, and the calls that the Runtime needs choose first
  for (const call of [...CALLS_TO_JOIN, 'find', 'change', 'read', 'forget'] as const) {
    const one = best(call, how, taken)
    if (!one) continue
    proposal[call] = one
    taken.push(one.tool)
  }
  // forgetting by a share would take others along
  if (who === 'share') delete proposal.forget
  return proposal
}
