/**
 * Mem0 as the memory of an area (#2083), over the HTTP interface of its platform. Read on 28 December 2026:
 * https://docs.mem0.ai/api-reference (add, get, update, delete, search) and https://docs.mem0.ai/platform/features/v2-memory-filters.
 *
 * - `infer: false`: the service keeps the text as it is. With `true` its model would write sentences of its own out of it, later, in the background.
 * - An area is an `app_id`, and whom an entry is about is a `user_id`. Entries with both are found with both in the filter. The agent stands in the
 *   metadata: the service does not find an entry by its user and its agent together.
 * - Filters of an entity must be there for a list and a search. A metadata filter compares one field on the first level.
 */
import type { Fetch } from '../../http/index.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const PAGE = 200
/** So many are deleted with one request. */
const MOST_AT_ONCE = 500
const MOST_BYTES = 8_000_000
/** The service forgets an entry by itself only when this Runtime had two days to do it. */
const GRACE_MS = 2 * 86_400_000

export interface Mem0Options {
  address: string
  /** Read for each call, so that another one holds at once. Rejects when nobody can read it. */
  key(): Promise<string>
  fetch: Fetch
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

export function mem0({ address, key, fetch }: Mem0Options): MemoryService {
  /** Null: 404. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null> {
    const headers = { authorization: `Token ${await key()}`, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) }
    let answer: Response
    let text: string
    try {
      // the key goes to this address and to no other one
      answer = await fetch(`${address}${path}`, { method, headers, redirect: 'error', signal, ...(body && { body: JSON.stringify(body) }) })
      text = await textOf(answer)
    } catch (error) {
      if (error instanceof ServiceProblem) throw error
      throw new ServiceProblem('away', signal.aborted ? 'It did not answer in time.' : 'It cannot be reached.')
    }
    const { status } = answer
    if (status === 404) return null
    if (status === 401 || status === 403) throw new ServiceProblem('key', `It does not take the key (${status}).`)
    if (status === 429) throw new ServiceProblem('busy', 'It asks for patience (429).', waitIn(answer.headers.get('retry-after')))
    if (status >= 500) throw new ServiceProblem('away', `It answers that something is wrong there (${status}).`, waitIn(answer.headers.get('retry-after')))
    if (!answer.ok) throw new ServiceProblem('refused', `It does not take this request (${status}).`)
    if (text === '') return {}
    const json = parsed(text)
    if (!isObject(json)) throw new ServiceProblem('away', 'Its answer is not JSON as its interface describes it.')
    return json
  }

  const metadataOf = ({ key: own, version, memory, package: name, agent }: OutsideEntry): Json => ({ entry: own, version, memory, package: name, agent, from: 'nexgile-runtime' })
  /** The last day of the entry there, in UTC. */
  const dayOf = (until: Date): string => new Date(until.getTime() + GRACE_MS).toISOString().slice(0, 10)
  const filterOf = ({ space, about, memory }: Within): Json => ({ AND: [{ app_id: space }, ...(about === undefined ? [] : [{ user_id: about }]), ...(memory === undefined ? [] : [{ metadata: { memory } }])] })

  const service: MemoryService = {
    async check(signal) {
      if ((await ask('GET', '/v1/ping/', null, signal)) === null) throw new ServiceProblem('refused', 'There is no memory service of this kind at the address (404).')
    },
    async write(space, entry, signal) {
      const answer = await ask('POST', '/v3/memories/add/', {
        messages: [{ role: 'user', content: entry.text }], user_id: entry.about, app_id: space, metadata: metadataOf(entry), infer: false, expiration_date: dayOf(entry.until), timestamp: Math.floor(entry.at.getTime() / 1000),
      }, signal)
      if (answer === null) throw new ServiceProblem('refused', 'There is no memory service of this kind at the address (404).')
      const [made, ...others] = Array.isArray(answer.results) ? answer.results.filter(isObject) : []
      if (others.length > 0) {
        await service.delete(space, [made!, ...others].flatMap(({ id }) => (typeof id === 'string' ? [id] : [])), signal)
        throw new ServiceProblem('refused', 'It has made several entries out of one.')
      }
      if (typeof made?.id !== 'string' || made.id === '') throw new ServiceProblem('away', 'It does not say which entry it has made.')
      return made.id
    },
    async read(space, id, signal) {
      const answer = await ask('GET', `/v1/memories/${encodeURIComponent(id)}/`, null, signal)
      // an id of another space is not ours to see
      return answer === null || answer.app_id !== space ? null : standing(answer)
    },
    async correct(_space, id, entry, signal) {
      return (await ask('PUT', `/v1/memories/${encodeURIComponent(id)}/`, { text: entry.text, metadata: metadataOf(entry), expiration_date: dayOf(entry.until) }, signal)) !== null
    },
    async delete(_space, ids, signal) {
      for (let at = 0; at < ids.length; at += MOST_AT_ONCE) {
        const some = ids.slice(at, at + MOST_AT_ONCE)
        if (some.length > 1 && (await isTaken(ask('DELETE', '/v1/batch/', { memories: some.map((id) => ({ memory_id: id })) }, signal)))) continue
        // one that is not there any more can make the service refuse the whole request
        for (const id of some) await ask('DELETE', `/v1/memories/${encodeURIComponent(id)}/`, null, signal)
      }
    },
    async list(within, page, signal) {
      const answer = await ask('POST', `/v3/memories/?page=${page}&page_size=${PAGE}`, { filters: filterOf(within) }, signal)
      const results = answer && Array.isArray(answer.results) ? answer.results.filter(isObject) : null
      if (!results) throw new ServiceProblem('away', 'Its list is not as its interface describes it.')
      return { entries: results.map(standing), all: typeof answer!.count === 'number' ? answer!.count : results.length, more: typeof answer!.next === 'string' }
    },
    async find(within, question, most, signal) {
      const answer = await ask('POST', '/v3/memories/search/', { query: question, filters: filterOf(within), top_k: most, threshold: 0 }, signal)
      const results = answer && Array.isArray(answer.results) ? answer.results.filter(isObject) : null
      if (!results) throw new ServiceProblem('away', 'What it finds is not as its interface describes it.')
      return results.flatMap(({ id, score }) => (typeof id === 'string' && typeof score === 'number' && Number.isFinite(score) ? [{ id, likeness: Math.min(1, Math.max(0, score)) }] : []))
    },
  }
  return service
}

function standing(found: Json): StandingEntry {
  const own = isObject(found.metadata) ? found.metadata.entry : null
  if (typeof found.id !== 'string' || typeof found.memory !== 'string') throw new ServiceProblem('away', 'An entry of its answer has no id or no text.')
  return { id: found.id, key: typeof own === 'string' ? own : null, text: found.memory }
}

/** False: it does not take the request. */
const isTaken = (asked: Promise<Json | null>): Promise<boolean> =>
  asked.then((answer) => answer !== null, (error: unknown) => {
    if (error instanceof ServiceProblem && error.code === 'refused') return false
    throw error
  })

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Seconds, or a time. At most an hour. */
function waitIn(header: string | null): number | null {
  if (header === null) return null
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 3_600_000) : null
}

async function textOf(answer: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (answer.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MOST_BYTES) throw new ServiceProblem('away', 'Its answer is larger than 8 MB.')
    parts.push(part)
  }
  return new TextDecoder().decode(Buffer.concat(parts))
}
