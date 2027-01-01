/**
 * Supermemory as the memory of an area (REM-2), over version 5 of its HTTP interface, on its platform or on a server of the company. Read on 31 December
 * 2026: https://supermemory.ai/docs/v5/api-reference/overview (document, list, search, namespaces), https://supermemory.ai/docs/migration/api-v5 and
 * https://supermemory.ai/docs/concepts/filtering.
 *
 * - `taskType: superrag`: the service keeps the text and finds it. With `memory`, its model would draw facts of its own out of it.
 * - An area is a namespace. Whom an entry is about and which memory it belongs to stand in the metadata, and are filters there. A name of its own
 *   fields, such as `version` or `id`, is not taken for one: a filter would mean the field of the service.
 * - A document that comes with an id which is there already is added to the one of before. So an entry whose answer was lost is looked for first.
 * - It reads a text after it has taken it. Until then it shows none, or the one of before, does not find it, and does not delete it.
 * - A text that is an address on the web would be fetched. It goes there in a frame, and so does one that begins or ends with a blank.
 */
import type { Fetch } from '../../http/index.ts'
import { askService, isObject, type Json, noRoom, notAsDescribed, objectsIn, problemOf } from './http.ts'
import { nameOfOwner } from './owners.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const PAGE = 100
/** So many are deleted with one request. */
const MOST_AT_ONCE = 100
/** So many it finds at the most. */
const MOST_FOUND = 100
/** A long text can be found in several places. */
const PLACES = 3

export interface SupermemoryOptions {
  address: string
  /** Read for each call, so that another one holds at once. Rejects when nobody can read it. */
  key(): Promise<string>
  fetch: Fetch
}

export function supermemory({ address, key, fetch }: SupermemoryOptions): MemoryService {
  const send = async (method: string, path: string, body: Json | null, signal: AbortSignal) => {
    const answer = await askService(fetch, { method, url: `${address}${path}`, headers: { authorization: `Bearer ${await key()}` }, body }, signal)
    if (answer.status === 402) throw noRoom('402')
    // two namespaces are being joined there
    if (answer.status === 409) throw new ServiceProblem('busy', 'It is busy with this namespace (409).')
    return answer
  }
  /** Null: 404. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null> {
    const answer = await send(method, path, body, signal)
    if (answer.status === 404) return null
    if (answer.status < 200 || answer.status > 299) throw problemOf(answer)
    if (answer.json === null) throw new ServiceProblem('away', 'Its answer is not JSON as its interface describes it.')
    return answer.json
  }
  const at = (space: string, path = ''): string => `/ns/${encodeURIComponent(space)}${path}`

  const service: MemoryService = {
    async check(signal) {
      if ((await ask('GET', '/namespaces?limit=1', null, signal)) === null) throw noneHere()
    },
    async write(space, entry, signal) {
      const answer = await ask('POST', at(space, '/document'), { ...sent(space, entry), id: idFor(entry), taskType: 'superrag' }, signal)
      if (answer === null) throw noneHere()
      return idIn(answer)
    },
    async read(space, id, signal) {
      const answer = await ask('GET', at(space, `/document/${encodeURIComponent(id)}`), null, signal)
      return answer && standing(answer)
    },
    async correct(space, id, entry, signal) {
      return (await ask('PATCH', at(space, `/document/${encodeURIComponent(id)}`), sent(space, entry), signal)) !== null
    },
    async delete(space, ids, signal) {
      // it says for each one whether that was possible. Whoever calls asks again whether it is gone
      for (let from = 0; from < ids.length; from += MOST_AT_ONCE) await ask('DELETE', at(space, '/document'), { ids: ids.slice(from, from + MOST_AT_ONCE) }, signal)
    },
    async list(within, after, signal) {
      const isAll = after?.startsWith(ALL) ?? false
      const cursor = isAll ? after!.slice(ALL.length) : (after ?? '')
      const filter = isAll ? null : filterOf(within)
      const answer = await send('POST', at(within.space, `/list/documents?limit=${PAGE}&order=asc${cursor === '' ? '' : `&cursor=${encodeURIComponent(cursor)}`}`), { ...(filter && { filter }), include: { content: true, memoryCount: false } }, signal)
      // there are too many in this namespace for a filter: then this Runtime looks through all of them
      if (answer.status === 422 && filter && after === null) return service.list!(within, ALL, signal)
      if (answer.status === 404) return { entries: [], next: null }
      if (answer.status < 200 || answer.status > 299) throw problemOf(answer)
      const documents = objectsIn(answer.json?.documents)
      if (!documents || !isObject(answer.json!.pagination)) throw notAsDescribed('Its list')
      const { nextCursor } = answer.json!.pagination
      return { entries: documents.filter(isWithin(isAll ? within : { space: within.space })).map(standing), next: typeof nextCursor === 'string' && nextCursor !== '' ? `${isAll ? ALL : ''}${nextCursor}` : null }
    },
    async idOf(space, entry, signal) {
      const answer = await ask('GET', at(space, `/document/${encodeURIComponent(idFor(entry))}`), null, signal)
      return answer && idIn(answer)
    },
    async find(within, question, most, signal) {
      const filter = filterOf(within)
      const answer = await ask('POST', at(within.space, '/search'), { query: question, searchMode: 'chunks', limit: Math.min(MOST_FOUND, most * PLACES), threshold: 0, include: { documents: true }, ...(filter && { filter }) }, signal)
      if (answer === null) return []
      const results = objectsIn(answer.results)
      if (!results) throw notAsDescribed('What it finds')
      const found = new Map<string, number>()
      for (const { similarity, included } of results) {
        const id = isObject(included) && isObject(included.document) ? included.document.id : null
        if (typeof id !== 'string' || typeof similarity !== 'number' || !Number.isFinite(similarity)) continue
        found.set(id, Math.max(found.get(id) ?? 0, Math.min(1, similarity)))
      }
      return [...found].map(([id, likeness]) => ({ id, likeness })).toSorted((one, other) => other.likeness - one.likeness).slice(0, most)
    },
    async close(space, signal) {
      const answer = await send('DELETE', at(space), null, signal)
      // a key may be allowed to write, and not to take a namespace away: an empty one says nothing about anybody
      if (![403, 404].includes(answer.status) && (answer.status < 200 || answer.status > 299)) throw problemOf(answer)
    },
  }
  return service
}

const noneHere = (): ServiceProblem => new ServiceProblem('refused', 'There is no memory service of this kind at the address (404).')
/** Before the place in a list without a filter. */
const ALL = 'all:'

/** Its name there, which this Runtime can find again. */
const idFor = ({ key }: OutsideEntry): string => key.replace('/', '_')
function idIn({ id }: Json): string {
  if (typeof id !== 'string' || id === '') throw new ServiceProblem('away', 'It does not say which entry it has made.')
  return id
}

const sent = (space: string, { key, version, text, about, memory, package: name, agent, at }: OutsideEntry): Json => ({
  content: framed(text), date: at.toISOString(),
  metadata: { entry: key, entryVersion: version, owner: nameOfOwner(space, about), memory, ...(name !== '' && { package: name, agent }), from: 'nexgile-runtime' },
})
function filterOf({ space, about, memory }: Within): Json | null {
  const operands = [...(about === undefined ? [] : [{ field: 'owner', operator: 'eq', value: nameOfOwner(space, about) }]), ...(memory === undefined ? [] : [{ field: 'memory', operator: 'eq', value: memory }])]
  return operands.length > 1 ? { operator: 'and', operands } : (operands[0] ?? null)
}
function isWithin({ space, about, memory }: Within): (document: Json) => boolean {
  const owner = about === undefined ? null : nameOfOwner(space, about)
  return ({ metadata }) => (owner === null || (isObject(metadata) && metadata.owner === owner)) && (memory === undefined || (isObject(metadata) && metadata.memory === memory))
}

const FRAME = /^\[text\]([\s\S]*)\[\/text\]$/
/** Every other text goes there as it is. */
const framed = (text: string): string => (text !== text.trim() || !/\s/.test(text) || /^([a-z][\w+.-]*:\/\/|data:|www\.|\[text\])/i.test(text) ? `[text]${text}[/text]` : text)
const unframed = (content: string): string => FRAME.exec(content)?.[1] ?? content

function standing({ id, content, metadata, system }: Json): StandingEntry {
  if (typeof id !== 'string' || !isObject(system)) throw new ServiceProblem('away', 'An entry of its answer has no id or no state.')
  const own = isObject(metadata) ? metadata.entry : null
  const still = system.status === 'done' ? null : system.status === 'failed' ? 'failed' : 'coming'
  return { id, key: typeof own === 'string' ? own : null, text: typeof content === 'string' ? unframed(content) : '', ...(still && { still }) }
}
