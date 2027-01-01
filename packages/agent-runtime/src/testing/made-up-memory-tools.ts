/**
 * Made-up MCP servers with tools for a memory (REM-2), none of which was written for the Runtime: each one calls its tools, its fields and its answers
 * otherwise, and none of them knows areas, versions or whose an entry is. `ledger`: with everything, and pages by a mark. `notes`: nothing but writing,
 * listing and deleting, numbers as ids, and JSON in a text. `keys`: a name that the writer gives is the id. `facts`: always for one customer, one text
 * for each fact, and pages that begin with 0. `subjects`: names that nobody would guess, 20 on a page whatever anybody asks for, and what leads to the
 * next page stands in an answer only when there is one.
 */
import { createHash } from 'node:crypto'
import { type Json, type JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { Kept, type KeptThere, type MadeUpCloudMemory, noFaults } from './made-up-cloud-memories.ts'
import { leadsTo, serve, WithMore } from './made-up-cloud-sign-in.ts'
import type { Given, MadeUpTool } from './made-up-mcp-server.ts'
import { refuseUnless } from './made-up-sessions.ts'

export const MEMORY_TOOL_STYLES = ['ledger', 'notes', 'keys', 'facts', 'subjects'] as const
export type MemoryToolStyle = (typeof MEMORY_TOOL_STYLES)[number]
const KEY = 'made-up-key-of-a-server'
const HOST = 'tools.acme.example'
const MARK = /\n\[nexgile:[^\]\n]*\]$/

/** They are looked at with each request, so a test can change them in the middle. */
export interface MadeUpToolsOptions {
  now?: () => number
  style?: MemoryToolStyle
  /** The header that has the key. Left out: `Authorization: Bearer`. */
  header?: string
  /** It takes any key, or none: a mistake that the check has to find. */
  takesAnyKey?: boolean
  /** Whoever forgets one person forgets everybody: the same. */
  forgetsEverybody?: boolean
  /** It deletes everything when it is asked for one entry: the same. */
  deletesEverything?: boolean
  /** It lists so many at most, and says nothing of the others: the same. */
  listsAtMost?: number
  /** An answer calls its fields otherwise than it did. */
  isRenamed?: boolean
  /** These tools answer an error in words. */
  refuses?: { tools: readonly string[]; says: string }
}

const text = { type: 'string' }
const optional = { anyOf: [{ type: 'string' }, { type: 'null' }], default: null }
const count = (most: number, usual: number): JsonObject => ({ type: 'integer', minimum: 1, maximum: most, default: usual })
const tool = (name: string, description: string, properties: JsonObject, required: string[], hints: JsonObject = {}): MadeUpTool => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: hints })
const READS = { readOnlyHint: true }

const TOOLS: Record<MemoryToolStyle, MadeUpTool[]> = {
  ledger: [
    tool('add_memory', 'Stores one memory.', { content: text, user_id: optional, namespace: { ...text, default: 'default' }, infer: { type: 'boolean', default: true }, tags: { type: 'array', items: text } }, ['content']),
    tool('search_memories', 'Finds memories by their meaning.', { query: text, user_id: optional, namespace: { ...text, default: 'default' }, limit: count(100, 10) }, ['query'], READS),
    tool('get_memories', 'Lists memories.', { user_id: optional, namespace: { ...text, default: 'default' }, limit: count(50, 20), cursor: optional }, [], READS),
    tool('get_memory', 'Reads one memory.', { memory_id: text }, ['memory_id'], READS),
    tool('update_memory', 'Replaces the text of a memory.', { memory_id: text, text }, ['memory_id', 'text']),
    tool('delete_memory', 'Deletes one memory.', { memory_id: text }, ['memory_id'], { destructiveHint: true }),
    tool('delete_all_memories', 'Deletes every memory of a user.', { user_id: text, namespace: { ...text, default: 'default' } }, ['user_id'], { destructiveHint: true }),
    tool('list_projects', 'Lists the projects of the account.', {}, [], READS),
  ],
  notes: [
    tool('createNote', 'Creates a note.', { title: text, body: text }, ['title', 'body']),
    tool('listNotes', 'Lists the notes, 40 on a page.', { page: { type: 'integer', minimum: 1, default: 1 } }, [], READS),
    tool('deleteNote', 'Deletes a note.', { noteId: { type: 'integer' } }, ['noteId']),
  ],
  keys: [
    tool('set_entry', 'Writes a value under a key. One that is there is replaced.', { space: text, key: { ...text, maxLength: 128 }, value: text }, ['space', 'key', 'value']),
    tool('get_entry', 'Reads the value of a key.', { space: text, key: text }, ['space', 'key'], READS),
    tool('list_entries', 'Lists the keys and values of a space.', { space: text, offset: { type: 'integer', minimum: 0, default: 0 }, limit: count(200, 50) }, ['space'], READS),
    tool('delete_entry', 'Deletes a key.', { space: text, key: text }, ['space', 'key']),
  ],
  facts: [
    tool('save_facts', 'Saves facts about a customer.', { customer_id: text, facts: { type: 'array', items: text, minItems: 1 } }, ['customer_id', 'facts']),
    tool('find_facts', 'Finds facts about a customer.', { customer_id: text, question: text, top_k: count(20, 5) }, ['customer_id', 'question'], READS),
    tool('list_facts', 'Lists the facts about a customer, 25 on a page.', { customer_id: text, page: { type: 'integer', minimum: 0, default: 0 } }, ['customer_id'], READS),
    tool('remove_facts', 'Removes facts.', { fact_ids: { type: 'array', items: text, minItems: 1 } }, ['fact_ids']),
    tool('clear_customer', 'Removes every fact about a customer.', { customer_id: text }, ['customer_id']),
  ],
  subjects: [
    tool('store_fact', 'Stores a fact about a subject.', { subject: text, fact: text, labels: { type: 'array', items: text } }, ['subject', 'fact']),
    tool('browse_facts', 'Lists the facts about a subject, the newest first, 20 on a page.', { subject: text, cursor: text }, [], READS),
    tool('look_up', 'Finds facts that fit a question.', { subject: text, query: text, top: count(50, 5) }, ['query'], READS),
    tool('edit_fact', 'Gives a fact another text.', { factId: { type: 'integer' }, fact: text }, ['factId', 'fact']),
    tool('drop_fact', 'Deletes a fact for good.', { factId: { type: 'integer' } }, ['factId'], { destructiveHint: true }),
    tool('drop_subject', 'Deletes every fact about a subject.', { subject: text }, ['subject'], { destructiveHint: true }),
    tool('count_facts', 'Says how many facts there are.', {}, [], READS),
  ],
}

const digestOf = ({ name, description = null, inputSchema }: MadeUpTool): string => `sha256:${createHash('sha256').update(canonicalJson({ name, description, inputSchema, outputSchema: null } as Json)).digest('hex')}`
const joined = (style: MemoryToolStyle, name: string, give: JsonObject, more: JsonObject = {}): JsonObject => ({ tool: name, digest: digestOf(TOOLS[style].find((one) => one.name === name)!), give, ...more })
/** How each of them is joined, with everything that the trial finds out. */
const JOINS: Record<MemoryToolStyle, () => JsonObject> = {
  ledger: () => {
    const of = { user_id: '{owner}', namespace: '{area}' }
    return {
      write: joined('ledger', 'add_memory', { content: '{text}', ...of, infer: false }),
      list: joined('ledger', 'get_memories', { ...of, limit: '{most}', cursor: '{next}' }, { entries: 'results', text: 'memory', next: 'next_cursor', id: 'id' }),
      delete: joined('ledger', 'delete_memory', { memory_id: '{id}' }),
      find: joined('ledger', 'search_memories', { query: '{question}', ...of, limit: '{most}' }, { entries: 'results', text: 'memory', likeness: 'score' }),
      change: joined('ledger', 'update_memory', { memory_id: '{id}', text: '{text}' }),
      read: joined('ledger', 'get_memory', { memory_id: '{id}' }, { text: 'memory' }),
      forget: joined('ledger', 'delete_all_memories', of),
    }
  },
  notes: () => ({
    write: joined('notes', 'createNote', { title: '{name}', body: '{text}' }),
    list: joined('notes', 'listNotes', { page: '{page}' }, { entries: 'notes', text: 'body', none: 'There are no notes yet.', id: 'id' }),
    delete: joined('notes', 'deleteNote', { noteId: '{id}' }),
  }),
  keys: () => {
    const at = { space: '{area}', key: '{name}' }
    return {
      write: joined('keys', 'set_entry', { ...at, value: '{text}' }),
      list: joined('keys', 'list_entries', { space: '{area}', offset: '{offset}', limit: '{most}' }, { entries: 'entries', text: 'value.text', none: 'The space {area} is empty.' }),
      delete: joined('keys', 'delete_entry', at),
      read: joined('keys', 'get_entry', at, { text: 'value.text' }),
    }
  },
  facts: () => ({
    write: joined('facts', 'save_facts', { customer_id: '{share}', facts: ['{text}'] }),
    list: joined('facts', 'list_facts', { customer_id: '{share}', page: '{page}' }, { from: 0, entries: '', text: 'fact', none: 'Nothing is known about {share}.', id: 'fact_id' }),
    delete: joined('facts', 'remove_facts', { fact_ids: ['{id}'] }),
    find: joined('facts', 'find_facts', { customer_id: '{share}', question: '{question}', top_k: '{most}' }, { entries: '', text: 'fact', likeness: 'relevance' }),
  }),
  subjects: () => ({
    write: joined('subjects', 'store_fact', { subject: '{owner}', fact: '{text}' }),
    list: joined('subjects', 'browse_facts', { subject: '{owner}', cursor: '{next}' }, { entries: 'facts', text: 'body', id: 'factId' }),
    delete: joined('subjects', 'drop_fact', { factId: '{id}' }),
    find: joined('subjects', 'look_up', { subject: '{owner}', query: '{question}', top: '{most}' }, { entries: 'facts', text: 'body', likeness: 'relevance' }),
    change: joined('subjects', 'edit_fact', { factId: '{id}', fact: '{text}' }),
    forget: joined('subjects', 'drop_subject', { subject: '{owner}' }),
  }),
}

class SaysNo extends Error {}
export interface MemoryTools {
  tools: MadeUpTool[]
  run(name: string, input: JsonObject): Given
}

/** What the tools do. Whoever carries the calls is another part, so that the strict servers of `made-up-mcp-server.ts` can have them too. */
export function memoryTools(kept: Kept, options: MadeUpToolsOptions): MemoryTools {
  const { style = 'ledger' } = options
  let last = 100
  const idWith = (number: number): string => (style === 'notes' || style === 'subjects' ? String(number) : `${style}-${number}`)
  const add = (place: string, owner: string | null, given: string, name: string | null = null): KeptThere => {
    if (kept.does.isFull) throw new SaysNo('No space is left.')
    do last += 1
    while (kept.all.has(idWith(last)))
    return kept.add(idWith(last), { text: given, place, metadata: { owner, name } })
  }
  const one = (id: string): KeptThere => {
    const found = kept.one(id)
    if (!found) throw new SaysNo(`There is nothing with the id ${id}.`)
    return found
  }
  const remove = (found: KeptThere): void => (options.deletesEverything ? [...kept.all.values()] : [found]).forEach((some) => kept.remove(some))
  const listed = (is: (one: KeptThere) => boolean): KeptThere[] => kept.listed(is).slice(0, options.listsAtMost ?? Infinity)
  const iso = (at: number): string => new Date(at).toISOString()
  const said = (value: unknown): JsonObject => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] })
  const field = options.isRenamed ? 'content' : 'memory'

  const asMemory = (some: KeptThere): Record<string, unknown> => ({ id: some.id, [field]: kept.textOf(some), user_id: some.metadata.owner, created_at: iso(some.at) })
  const asFact = (some: KeptThere): Record<string, unknown> => ({ fact_id: some.id, customer: some.place, fact: kept.textOf(some) })
  const asEntry = (some: KeptThere): Record<string, unknown> => ({ key: some.metadata.name, value: { text: kept.textOf(some), bytes: kept.textOf(some).length } })
  const asBody = (some: KeptThere): Record<string, unknown> => ({ factId: Number(some.id), subject: some.place, body: kept.textOf(some), storedAt: iso(some.at) })
  const ofSubject = (subject: unknown) => (some: KeptThere): boolean => subject === undefined || some.place === subject
  /** One text for each. */
  const texts = (all: Array<Record<string, unknown>>, none: string): JsonObject => ({ content: (all.length === 0 ? [none] : all.map((some) => JSON.stringify(some))).map((some) => ({ type: 'text', text: some })) })
  const ofUser = ({ user_id: user = null, namespace = 'default' }: JsonObject) => (some: KeptThere): boolean => some.place === namespace && (user === null || some.metadata.owner === user)

  const does: Record<string, (input: JsonObject) => JsonObject> = {
    add_memory: ({ content, user_id: user = null, namespace = 'default', infer = true }) => {
      const some = add(namespace as string, user as string | null, infer === false ? (content as string) : `The user said: ${String(content).slice(0, 40)}`)
      return structured({ id: some.id, status: 'stored' })
    },
    get_memories: (input) => {
      const all = listed(ofUser(input))
      const from = input.cursor == null ? 0 : Number(Buffer.from(String(input.cursor), 'base64url').toString())
      const until = from + ((input.limit as number | undefined) ?? 20)
      return structured({ results: all.slice(from, until).map(asMemory), next_cursor: until < all.length ? Buffer.from(String(until)).toString('base64url') : null, total: all.length })
    },
    search_memories: (input) => structured({ results: kept.near(ofUser(input), input.query as string).slice(0, (input.limit as number | undefined) ?? 10).map(({ one: some, likeness }) => ({ ...asMemory(some), score: Math.round(likeness * 1e6) / 1e6 })) }),
    get_memory: ({ memory_id: id }) => structured(asMemory(one(id as string))),
    update_memory: ({ memory_id: id, text: other }) => {
      kept.change(one(id as string), other as string)
      return structured({ id: id!, status: 'updated' })
    },
    delete_memory: ({ memory_id: id }) => {
      remove(one(id as string))
      return structured({ id: id!, status: 'deleted' })
    },
    delete_all_memories: (input) => {
      const all = [...kept.all.values()].filter(options.forgetsEverybody ? () => true : ofUser(input))
      all.forEach((some) => kept.remove(some))
      return structured({ deleted: all.length })
    },
    list_projects: () => structured({ projects: [{ id: 'p-1', name: 'default' }] }),

    createNote: ({ title, body }) => said({ note: { id: Number(add('notes', null, body as string, title as string).id) } }),
    listNotes: ({ page = 1 }) => {
      const all = listed(() => true).slice(((page as number) - 1) * 40, (page as number) * 40)
      return said(all.length === 0 ? (page === 1 ? 'There are no notes yet.' : { notes: [] }) : { notes: all.map((some) => ({ id: Number(some.id), title: some.metadata.name, body: kept.textOf(some), changed: some.at })) })
    },
    deleteNote: ({ noteId }) => {
      remove(one(String(noteId)))
      return said('Deleted.')
    },

    set_entry: ({ space, key, value }) => {
      const there = kept.listed((some) => some.place === space && some.metadata.name === key)[0]
      if (there) kept.change(there, value as string)
      else add(space as string, null, value as string, key as string)
      return said('OK')
    },
    get_entry: ({ space, key }) => {
      const there = kept.listed((some) => some.place === space && some.metadata.name === key)[0]
      if (!there) throw new SaysNo(`${String(space)} has no key ${String(key)}.`)
      return said(asEntry(there))
    },
    list_entries: ({ space, offset = 0, limit = 50 }) => {
      const all = listed((some) => some.place === space)
      return said(all.length === 0 ? `The space ${String(space)} is empty.` : { entries: all.slice(offset as number, (offset as number) + (limit as number)).map(asEntry), count: all.length })
    },
    delete_entry: ({ space, key }) => {
      const there = kept.listed((some) => some.place === space && some.metadata.name === key)[0]
      if (there) remove(there)
      return said(there ? 'Deleted 1 key.' : 'Deleted 0 keys.')
    },

    save_facts: ({ customer_id: customer, facts }) => said(`Saved ${(facts as string[]).map((some) => add(customer as string, null, some).id).join(', ')}.`),
    find_facts: ({ customer_id: customer, question, top_k: most = 5 }) => texts(kept.near((some) => some.place === customer, question as string).slice(0, most as number).map(({ one: some, likeness }) => ({ ...asFact(some), relevance: Math.max(0, Math.min(1, likeness)) })), 'Nothing fits.'),
    list_facts: ({ customer_id: customer, page = 0 }) => texts(listed((some) => some.place === customer).slice((page as number) * 25, ((page as number) + 1) * 25).map(asFact), `Nothing is known about ${String(customer)}.`),
    remove_facts: ({ fact_ids: ids }) => {
      ;(ids as string[]).map(one).forEach(remove)
      return said('Removed.')
    },
    clear_customer: ({ customer_id: customer }) => {
      ;[...kept.all.values()].filter((some) => some.place === customer).forEach((some) => kept.remove(some))
      return said('Cleared.')
    },

    store_fact: ({ subject, fact }) => structured({ factId: Number(add(subject as string, null, fact as string).id) }),
    browse_facts: ({ subject, cursor }) => {
      const all = listed(ofSubject(subject)).toReversed()
      const until = Number(cursor ?? 0) + 20
      return structured({ facts: all.slice(until - 20, until).map(asBody), ...(until < all.length && { nextCursor: String(until) }) })
    },
    look_up: ({ subject, query, top = 5 }) => structured({ facts: kept.near(ofSubject(subject), query as string).slice(0, top as number).map(({ one: some, likeness }) => ({ ...asBody(some), relevance: Math.max(0, Math.min(1, likeness)) })) }),
    edit_fact: ({ factId, fact }) => {
      kept.change(one(String(factId)), fact as string)
      return structured({ factId: factId! })
    },
    drop_fact: ({ factId }) => {
      remove(one(String(factId)))
      return structured({ dropped: true })
    },
    drop_subject: ({ subject }) => {
      const all = [...kept.all.values()].filter(ofSubject(subject))
      all.forEach((some) => kept.remove(some))
      return structured({ dropped: all.length })
    },
    count_facts: () => structured({ count: kept.all.size }),
  }

  return {
    tools: TOOLS[style],
    run(name, input) {
      const { inputSchema } = TOOLS[style].find((some) => some.name === name)!
      const problem = wrongIn(input, inputSchema as JsonObject)
      if (problem !== null) return { result: { ...said(`Input validation error: ${problem}`), isError: true } }
      try {
        if (options.refuses?.tools.includes(name)) throw new SaysNo(options.refuses.says)
        return { result: does[name]!(input) }
      } catch (error) {
        if (!(error instanceof SaysNo)) throw error
        return { result: { ...said(error.message), isError: true } }
      }
    },
  }
}
const structured = (value: Record<string, unknown>): JsonObject => ({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value as JsonObject })

/** As strict as the schema of the tool says. */
function wrongIn(input: JsonObject, { properties, required }: JsonObject): string | null {
  const fields = properties as Record<string, JsonObject>
  for (const name of required as string[]) if (input[name] === undefined) return `"${name}" is a required property`
  for (const [name, value] of Object.entries(input)) {
    const schema = fields[name]
    if (!schema) return `"${name}" was unexpected`
    const types = [schema.type, ...((schema.anyOf as JsonObject[] | undefined) ?? []).map(({ type }) => type)]
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value
    if (!types.includes(type)) return `"${name}" is a ${type}`
    if (typeof value === 'number' && ((schema.minimum as number | undefined) ?? -Infinity) > value) return `"${name}" is less than its minimum`
    if (typeof value === 'number' && ((schema.maximum as number | undefined) ?? Infinity) < value) return `"${name}" is greater than its maximum`
    if (typeof value === 'string' && value.length > ((schema.maxLength as number | undefined) ?? Infinity)) return `"${name}" is too long`
  }
  return null
}

export interface MadeUpToolsMemory extends MadeUpCloudMemory {
  /** With nothing but the tools and their fields: what an administrator chooses, before the trial has found out the rest. */
  chosen(): JsonObject
  joined(): JsonObject
  /** As the server describes them now. */
  tools: MadeUpTool[]
}

/** One of them behind an address, with the newer version of the protocol and no session. */
export function madeUpToolsMemory(options: MadeUpToolsOptions = {}): MadeUpToolsMemory {
  const { style = 'ledger', now = () => Date.now(), header } = options
  const does = noFaults()
  const kept = new Kept(does, now)
  const { tools: described, run } = memoryTools(kept, options)
  const tools = structuredClone(described)
  const service = serve(does, ({ method, headers }, url, body) => {
    refuseUnless(options.takesAnyKey === true || (header === undefined ? headers.authorization === `Bearer ${KEY}` : headers[header.toLowerCase()] === KEY), 401, 'key', 'Another key')
    refuseUnless(url.pathname === '/mcp', 404, 'path', 'There is nothing')
    refuseUnless(method === 'POST', 405, 'method', 'No such method')
    const { id, method: asked, params = {} } = body as { id: number; method: string; params?: JsonObject }
    const result = (value: object) => ({ jsonrpc: '2.0', id, result: { resultType: 'complete', ...value } })
    if (asked === 'server/discover') return result({ supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: `made-up-${style}`, version: '1' } } })
    if (asked === 'tools/list') return result({ tools })
    if (asked !== 'tools/call' || !tools.some(({ name }) => name === params.name)) return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${String(params.name)}` } }
    const given = run(params.name as string, (params.arguments ?? {}) as JsonObject)
    return 'result' in given ? result(given.result) : new WithMore({ body: { jsonrpc: '2.0', id, error: given.error } })
  }, ({ word, message }) => ({ body: { error: { code: word, message } } }))

  const join = (): JsonObject => JOINS[style]()
  const chosen = (): JsonObject => Object.fromEntries(Object.entries(join()).map(([call, one]) => [call, Object.fromEntries(Object.entries(one as JsonObject).filter(([name]) => ['tool', 'digest', 'give'].includes(name)))]))
  return {
    service, does, kept: kept.all, key: KEY, fetch: leadsTo(service, new Set([HOST])), env: {}, tools, joined: join, chosen,
    shown: (space) => [...kept.all.values()].filter((some) => kept.isShown(some) && (space === undefined || some.text.includes(`[nexgile:${space}:`))).map((some) => ({ ...some, text: kept.textOf(some).replace(MARK, '') })),
    setting: ({ isDirect = false } = {}) => ({ address: `${isDirect ? service.url : `https://${HOST}`}/mcp`, ...(header !== undefined && { place: { header } }), join: join(), textsLeaveTheNetwork: true }),
    takeBack() {},
  }
}
