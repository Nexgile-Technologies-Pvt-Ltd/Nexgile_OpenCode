/**
 * A made-up Mem0 over HTTP. It refuses what the real one refuses, by its documentation as it was on 28 December 2026
 * (https://docs.mem0.ai/api-reference and https://docs.mem0.ai/platform/features/v2-memory-filters), and it can do what such a service may do one
 * day: show entries late, change their texts, join them, or keep what it was told to delete.
 */
import { MadeUpService } from './key-services.ts'
import { madeUpMeaning } from './made-up-vectors.ts'

export interface MadeUpMemory {
  id: string
  memory: string
  user_id: string | null
  agent_id: string | null
  app_id: string | null
  run_id: string | null
  metadata: Record<string, unknown> | null
  expiration_date: string | null
  created_at: string
  updated_at: string
}
interface Kept extends MadeUpMemory {
  project: string
  /** Nobody sees it before. */
  shownAt: number
  /** Until then it is shown still, although somebody has deleted it. */
  goneAt: number | null
  /** The text of before, which it shows until then. */
  before: { memory: string; until: number } | null
}

const ENTITIES = ['user_id', 'agent_id', 'app_id', 'run_id'] as const
const ADD_FIELDS = new Set<string>([...ENTITIES, 'messages', 'metadata', 'infer', 'expiration_date', 'immutable', 'timestamp', 'custom_categories', 'custom_instructions', 'structured_data_schema'])
const FILTER_FIELDS = new Set<string>([...ENTITIES, 'created_at', 'updated_at', 'timestamp', 'expiration_date', 'categories', 'metadata', 'keywords', 'memory_ids'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export function madeUpMem0({ keys = { 'm0-first': 'first' }, now = () => Date.now() }: { /** By the key: the project that it opens. */ keys?: Record<string, string>; now?: () => number } = {}) {
  const memories = new Map<string, Kept>()
  /** What it does otherwise than somebody would wish. */
  const does = {
    /** So long nobody sees a new entry. */
    showsLateMs: 0,
    /** So long a new entry opens by its id alone, and is in no list and in nothing that is found. */
    listsLateMs: 0,
    /** So long it still shows the text of before a correction. */
    changesLateMs: 0,
    /** So long it still shows what was deleted. Infinity: it only says that it has deleted it. */
    deletesLateMs: 0,
    /** It writes this in place of a text. */
    changes: null as ((text: string) => string) | null,
    /** An entry about the same subject takes the new one in, and no new one is made. */
    joins: false,
    /** So long what was deleted stands in its lists, although no id opens it any more. */
    listsDeletedMs: 0,
    /** It answers each question with an empty list. */
    findsNothing: false,
    /** The next so many requests are answered with this. */
    next: [] as Array<{ status: number; headers?: Record<string, string> }>,
  }

  const isListed = (one: Kept): boolean => isShown(one) || (one.goneAt !== null && one.goneAt + does.listsDeletedMs > now())
  const isShown = (one: Kept): boolean => one.shownAt <= now() && (one.goneAt === null || one.goneAt > now())
  const shown = ({ project: _, shownAt: _shown, goneAt: _gone, before, ...memory }: Kept) => ({ ...memory, ...(before && before.until > now() && { memory: before.memory }), categories: null, structured_attributes: null })
  const deleteOne = (one: Kept): void => {
    // whoever asks once more changes nothing
    one.goneAt ??= now() + does.deletesLateMs
    if (one.goneAt + does.listsDeletedMs <= now()) memories.delete(one.id)
  }

  /** https://docs.mem0.ai/platform/features/v2-memory-filters */
  function fits(one: Kept, filter: unknown): boolean {
    if (!isObject(filter)) throw new Refused(400, 'filters must be an object')
    return Object.entries(filter).every(([name, value]) => {
      if (name === 'AND' || name === 'OR') {
        if (!Array.isArray(value)) throw new Refused(400, `${name} must be a list`)
        const all = value.map((inner) => fits(one, inner))
        return name === 'AND' ? all.every(Boolean) : all.some(Boolean)
      }
      if (name === 'NOT') return !fits(one, value)
      if (!FILTER_FIELDS.has(name)) throw new Refused(400, `Unknown filter: ${name}`)
      if (name === 'memory_ids') return isObject(value) && Array.isArray(value.in) && value.in.includes(one.id)
      if (name === 'metadata') {
        if (!isObject(value)) throw new Refused(400, 'metadata must be an object')
        return Object.entries(value).every(([field, wanted]) => {
          if (isObject(wanted)) throw new Refused(400, 'FilterValidationError')
          return one.metadata?.[field] === wanted
        })
      }
      const own = (one as unknown as Record<string, unknown>)[name]
      if (value === '*') return own !== null && own !== undefined
      if (isObject(value)) throw new Refused(400, 'This made-up service knows bare values alone')
      return own === value
    })
  }
  const entitiesIn = (filter: unknown): string[] => (Array.isArray(filter) ? filter.flatMap(entitiesIn) : isObject(filter) ? Object.entries(filter).flatMap(([name, value]) => ((ENTITIES as readonly string[]).includes(name) ? [name] : entitiesIn(value))) : [])
  function chosen(project: string, body: Record<string, unknown>): Kept[] {
    if (ENTITIES.some((name) => name in body)) throw new Refused(400, 'Entity ids belong into filters')
    const entities = entitiesIn(body.filters)
    if (entities.length === 0) throw new Refused(400, 'filters needs at least one of user_id, agent_id, app_id, run_id')
    // an entry is kept for its user or for its agent: a filter with both finds nothing
    if (entities.includes('user_id') && entities.includes('agent_id')) return []
    return [...memories.values()].filter((one) => one.project === project && isListed(one) && Date.parse(one.created_at) + does.listsLateMs <= now() && fits(one, body.filters))
  }

  const service = new MadeUpService(({ method, path, headers, body: sent }) => {
    const fault = does.next.shift()
    if (fault) return { ...fault, body: { detail: 'Made up' } }
    const project = keys[/^Token (\S+)$/.exec(headers.authorization ?? '')?.[1] ?? '']
    if (project === undefined) return { status: 401, body: { detail: 'Invalid API key' } }
    const url = new URL(path, 'http://mem0.test')
    if (!url.pathname.endsWith('/')) return { status: 404, body: { detail: 'Not found.' } }
    let body: Record<string, unknown> = {}
    if (sent !== '') {
      if (headers['content-type'] !== 'application/json') return { status: 415, body: { detail: 'Unsupported media type' } }
      const read: unknown = JSON.parse(sent)
      if (!isObject(read)) return { status: 400, body: { detail: 'Not an object' } }
      body = read
    }
    try {
      return { status: 200, body: answer(project, method, url, body) }
    } catch (error) {
      if (error instanceof Refused) return { status: error.status, body: { detail: error.message } }
      throw error
    }
  })

  function answer(project: string, method: string, url: URL, body: Record<string, unknown>): unknown {
    const at = `${method} ${url.pathname}`
    if (at === 'GET /v1/ping/') return { status: 'ok', org_id: 'org-made-up', project_id: project, user_email: 'made-up@example.test' }
    if (at === 'POST /v3/memories/add/') return add(project, body)
    if (at === 'POST /v3/memories/') {
      const [page, size] = [Number(url.searchParams.get('page') ?? 1), Number(url.searchParams.get('page_size') ?? 100)]
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > 200) throw new Refused(400, 'page or page_size')
      const all = chosen(project, body).toSorted((one, other) => (one.created_at < other.created_at ? 1 : one.created_at > other.created_at ? -1 : one.id < other.id ? -1 : 1))
      const hasMore = all.length > page * size
      return { count: all.length, next: hasMore ? `${url.origin}${url.pathname}?page=${page + 1}&page_size=${size}` : null, previous: page > 1 ? `${url.origin}${url.pathname}?page=${page - 1}` : null, results: all.slice((page - 1) * size, page * size).map(shown) }
    }
    if (at === 'POST /v3/memories/search/') {
      const { query, top_k: top = 10, threshold = 0.1 } = body
      if (typeof query !== 'string' || query.trim() === '') throw new Refused(400, 'query is required')
      if (!Number.isInteger(top) || (top as number) < 1 || (top as number) > 1000 || typeof threshold !== 'number') throw new Refused(400, 'top_k or threshold')
      const asked = madeUpMeaning(query)
      const results = chosen(project, body).map((one) => ({ ...shown(one), score: Math.max(0, madeUpMeaning(one.memory).reduce((sum, value, index) => sum + value * asked[index]!, 0)) }))
      return { results: does.findsNothing ? [] : results.filter(({ score }) => score >= threshold).toSorted((one, other) => other.score - one.score).slice(0, top as number) }
    }
    if (at === 'DELETE /v1/batch/') {
      const asked = body.memories
      if (!Array.isArray(asked) || asked.length === 0 || asked.length > 1000 || !asked.every((one) => isObject(one) && typeof one.memory_id === 'string')) throw new Refused(400, 'memories')
      const found = asked.map(({ memory_id: id }: { memory_id: string }) => oneOf(project, id))
      for (const one of found) deleteOne(one)
      return { message: `Successfully deleted ${found.length} memories` }
    }
    const id = /^\/v1\/memories\/([^/]+)\/$/.exec(url.pathname)?.[1]
    if (id === undefined) throw new Refused(404, 'Not found.')
    const one = oneOf(project, decodeURIComponent(id))
    if (method === 'GET') return shown(one)
    if (method === 'DELETE') {
      deleteOne(one)
      return { message: 'Memory deleted successfully!' }
    }
    if (method !== 'PUT') throw new Refused(405, 'Method not allowed')
    if (body.text === undefined && body.metadata === undefined) throw new Refused(400, 'text or metadata')
    if (does.changesLateMs > 0) one.before = { memory: one.memory, until: now() + does.changesLateMs }
    if (typeof body.text === 'string') one.memory = does.changes?.(body.text) ?? body.text
    if (isObject(body.metadata)) one.metadata = body.metadata
    if (body.expiration_date !== undefined) one.expiration_date = dayIn(body.expiration_date)
    one.updated_at = new Date(now()).toISOString()
    return shown(one)
  }

  function oneOf(project: string, id: string): Kept {
    if (!UUID.test(id)) throw new Refused(400, 'Invalid memory id')
    const one = memories.get(id)
    if (!one || one.project !== project || !isShown(one)) throw new Refused(404, 'Memory not found!')
    return one
  }

  function dayIn(value: unknown): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Date.parse(value) < now() - 86_400_000) throw new Refused(400, 'expiration_date must be YYYY-MM-DD, and not in the past')
    return value
  }

  function add(project: string, body: Record<string, unknown>): unknown {
    for (const name of Object.keys(body)) if (!ADD_FIELDS.has(name)) throw new Refused(400, `Unknown field: ${name}`)
    const { messages, metadata = null, infer = true } = body
    if (!Array.isArray(messages) || messages.length === 0 || !messages.every((one) => isObject(one) && ['user', 'assistant'].includes(String(one.role)) && typeof one.content === 'string' && one.content !== '')) throw new Refused(400, 'messages')
    if (!ENTITIES.some((name) => typeof body[name] === 'string' && body[name] !== '')) throw new Refused(400, 'At least one of user_id, agent_id, app_id, run_id is required')
    if (metadata !== null && !isObject(metadata)) throw new Refused(400, 'metadata')
    // its model reads the messages later and writes sentences of its own
    if (infer !== false) return { message: 'Memory processing has been queued for background execution', status: 'PENDING', event_id: crypto.randomUUID() }
    const text = (messages as Array<{ content: string }>).map(({ content }) => content).join('\n')
    const [entity, at] = [(name: (typeof ENTITIES)[number]) => (typeof body[name] === 'string' ? (body[name] as string) : null), new Date(now()).toISOString()]
    const before = does.joins ? [...memories.values()].find((one) => one.project === project && one.user_id === entity('user_id') && one.app_id === entity('app_id')) : undefined
    if (before) {
      before.memory = `${before.memory} ${text}`
      return { message: 'Memory added', results: [{ id: before.id, memory: before.memory, event: 'UPDATE' }] }
    }
    const one: Kept = {
      id: crypto.randomUUID(), memory: does.changes?.(text) ?? text, user_id: entity('user_id'), agent_id: entity('agent_id'), app_id: entity('app_id'), run_id: entity('run_id'), metadata: metadata as Kept['metadata'],
      expiration_date: body.expiration_date === undefined ? null : dayIn(body.expiration_date), created_at: at, updated_at: at, project, shownAt: now() + does.showsLateMs, goneAt: null, before: null,
    }
    memories.set(one.id, one)
    return { message: 'Memory added', results: [{ id: one.id, memory: one.memory, event: 'ADD' }] }
  }

  return {
    service,
    does,
    keys,
    /** What stands there, also what nobody is shown. */
    memories,
    /** What it shows of one area, or of all. */
    shown: (space?: string): MadeUpMemory[] => [...memories.values()].filter((one) => isShown(one) && (space === undefined || one.app_id === space)).map((one) => ({ ...one, memory: shown(one).memory })),
  }
}
