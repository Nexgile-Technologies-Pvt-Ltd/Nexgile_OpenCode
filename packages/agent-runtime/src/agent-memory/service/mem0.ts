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
import { askService, isObject, type Json, notAsDescribed, objectsIn, problemOf } from './http.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const PAGE = 200
/** So many are deleted with one request. */
const MOST_AT_ONCE = 500
/** The service forgets an entry by itself only when this Runtime had two days to do it. */
const GRACE_MS = 2 * 86_400_000

export interface Mem0Options {
  address: string
  /** Read for each call, so that another one holds at once. Rejects when nobody can read it. */
  key(): Promise<string>
  fetch: Fetch
}

export function mem0({ address, key, fetch }: Mem0Options): MemoryService {
  /** Null: 404. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null> {
    const answer = await askService(fetch, { method, url: `${address}${path}`, headers: { authorization: `Token ${await key()}` }, body }, signal)
    if (answer.status === 404) return null
    if (answer.status < 200 || answer.status > 299) throw problemOf(answer)
    if (answer.isEmpty) return {}
    if (answer.json === null) throw new ServiceProblem('away', 'Its answer is not JSON as its interface describes it.')
    return answer.json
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
      const [made, ...others] = objectsIn(answer.results) ?? []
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
    async list(within, after, signal) {
      const page = Number(after ?? 1)
      const answer = await ask('POST', `/v3/memories/?page=${page}&page_size=${PAGE}`, { filters: filterOf(within) }, signal)
      const results = objectsIn(answer?.results)
      if (!results) throw notAsDescribed('Its list')
      return { entries: results.map(standing), next: typeof answer!.next === 'string' ? String(page + 1) : null }
    },
    async find(within, question, most, signal) {
      const answer = await ask('POST', '/v3/memories/search/', { query: question, filters: filterOf(within), top_k: most, threshold: 0 }, signal)
      const results = objectsIn(answer?.results)
      if (!results) throw notAsDescribed('What it finds')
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
