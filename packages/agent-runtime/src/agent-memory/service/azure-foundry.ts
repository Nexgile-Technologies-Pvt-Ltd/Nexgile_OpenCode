/**
 * The memory of Azure AI Foundry as the memory of an area (REM-1), over the HTTP interface of its memory stores (preview). Read on 30 December 2026:
 * https://learn.microsoft.com/azure/foundry/agents/how-to/memory-usage, https://learn.microsoft.com/azure/foundry/agents/concepts/what-is-memory and
 * the reference of the memory stores there (items, items:list, :search_memories, :delete_scope).
 *
 * - `:update_memories` has a model draw facts out of a talk and join them with what is there. The Runtime never calls it: an item that is created
 *   directly stays as it is.
 * - An item has a text, a kind and a scope, and no metadata. So what this Runtime calls the entry, and a name for its owner that says nothing about
 *   them, stand in a last line of the text there. It is cut away before anybody reads it.
 * - A store takes 100 scopes, so the owners of an area share some of them. The service finds within one scope: a question about one person is asked
 *   there, and one about the whole area is answered by this database.
 * - What it finds has no number that says how near it is, only an order.
 */
import type { Fetch } from '../../http/index.ts'
import { forEachOf } from './forget.ts'
import { askCloud, isObject, type Json, notAsDescribed, objectsIn, problemOf, wordIn } from './http.ts'
import type { SignIn } from './identities.ts'
import { nameOfOwner } from './owners.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const API_VERSION = '2025-11-15-preview'
const PAGE = 100
/** Three areas have room in one store, and each of them 320,000 entries. */
export const SCOPES = 32
/** So many entries of one memory are asked for one by one. More of them stand in the list of the scope. */
const MOST_ALONE = 40
const SIDE_BY_SIDE = 8
const FORBIDDEN = 'It does not let the Runtime in: its identity needs the role that the guide names, in this project'

export interface FoundryOptions {
  /** Of the project, such as `https://acme.services.ai.azure.com/api/projects/agents`. */
  address: string
  store: string
  signIn: SignIn
  fetch: Fetch
}

export function azureFoundry({ address, store, signIn, fetch }: FoundryOptions): MemoryService {
  const root = `/memory_stores/${encodeURIComponent(store)}`

  /** Null: 404. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal, query = ''): Promise<Json | null> {
    const request = { method, url: `${address}${root}${path}?api-version=${API_VERSION}${query}`, headers: { 'foundry-features': 'MemoryStores=V1Preview' }, body }
    const answer = await askCloud(fetch, signIn, request, signal)
    if (answer.status === 404) return null
    if (answer.status < 200 || answer.status > 299) throw problemOf(answer, isObject(answer.json?.error) ? wordIn(answer.json.error.code) : '', FORBIDDEN)
    return answer.json ?? {}
  }
  const noStore = (): ServiceProblem => new ServiceProblem('refused', 'There is no memory store with this name in this project (404).')

  const scopeOf = (space: string, at: number): string => `${space}-${String(at).padStart(2, '0')}`
  const scopesOf = ({ space, about }: Within): string[] => (about === undefined ? Array.from({ length: SCOPES }, (_, at) => scopeOf(space, at)) : [scopeOf(space, placeOfOwner(nameOfOwner(space, about)))])
  const isWithin = ({ space, about, memory }: Within): ((one: Read) => boolean) => {
    const owner = about === undefined ? null : nameOfOwner(space, about)
    return (one) => (owner === null || one.owner === owner) && (memory === undefined || one.key?.startsWith(`${memory}/`) === true)
  }
  /** A page of one scope. The place of the next one is the last id. */
  async function pageOf(scope: string, after: string, signal: AbortSignal): Promise<{ found: Read[]; last: string | null }> {
    // a scope without anything in it is not there for some versions of the service
    const answer = (await ask('POST', '/items:list', { scope }, signal, `&limit=${PAGE}&order=asc${after === '' ? '' : `&after=${encodeURIComponent(after)}`}`)) ?? { data: [], has_more: false }
    const items = objectsIn(answer.data)
    if (!items) throw notAsDescribed('Its list')
    const found = items.map(readItem)
    return { found, last: answer.has_more === true ? (typeof answer.last_id === 'string' ? answer.last_id : (found.at(-1)?.id ?? null)) : null }
  }

  const service: MemoryService = {
    async check(signal) {
      const answer = await ask('GET', '', null, signal)
      if (answer === null) throw noStore()
      const options = isObject(answer.definition) && isObject(answer.definition.options) ? answer.definition.options : {}
      if (typeof options.default_ttl_seconds === 'number' && options.default_ttl_seconds > 0) {
        throw new ServiceProblem('refused', `This memory store forgets everything by itself after ${Math.round(options.default_ttl_seconds / 86_400)} days. Take one that has no such time (default_ttl_seconds is 0): the Runtime deletes each entry when its time is over.`)
      }
    },
    async write(space, entry, signal) {
      const [scope] = scopesOf({ space, about: entry.about })
      const answer = await ask('POST', '/items', { scope, content: contentOf(space, entry), kind: 'chat_summary' }, signal)
      if (answer === null) throw noStore()
      if (typeof answer.memory_id !== 'string' || answer.memory_id === '') throw new ServiceProblem('away', 'It does not say which entry it has made.')
      return answer.memory_id
    },
    async read(space, id, signal) {
      const answer = await ask('GET', `/items/${encodeURIComponent(id)}`, null, signal)
      // an id of another space is not ours to see
      return answer === null || typeof answer.scope !== 'string' || !answer.scope.startsWith(`${space}-`) ? null : standing(readItem(answer))
    },
    async correct(space, id, entry, signal) {
      return (await ask('POST', `/items/${encodeURIComponent(id)}`, { content: contentOf(space, entry) }, signal)) !== null
    },
    async delete(_space, ids, signal) {
      await forEachOf(ids, async (id) => void (await ask('DELETE', `/items/${encodeURIComponent(id)}`, null, signal)), SIDE_BY_SIDE)
    },
    async list(within, after, signal) {
      const scopes = scopesOf(within)
      // the number of the scope, and the last id of the page before
      const [, at = '0', last = ''] = /^(\d+):(.*)$/.exec(after ?? '') ?? []
      const { found, last: more } = await pageOf(scopes[Number(at)]!, last, signal)
      const next = more !== null ? `${at}:${more}` : Number(at) + 1 < scopes.length ? `${Number(at) + 1}:` : null
      return { entries: found.filter(isWithin(within)).map(standing), next }
    },
    async standing(within, ids, signal) {
      if (ids.length > MOST_ALONE) {
        const [scope, all, found] = [scopesOf(within)[0]!, new Set(ids), [] as StandingEntry[]]
        for (let after: string | null = ''; after !== null && found.length < all.size; ) {
          const page: Awaited<ReturnType<typeof pageOf>> = await pageOf(scope, after, signal)
          found.push(...page.found.filter(({ id }) => all.has(id)).map(standing))
          after = page.last
        }
        return found
      }
      const found: StandingEntry[] = []
      await forEachOf(ids, async (id) => {
        const one = await service.read(within.space, id, signal)
        if (one) found.push(one)
      }, 2 * SIDE_BY_SIDE)
      return found
    },
    async close(space, signal) {
      await forEachOf(scopesOf({ space }), async (scope) => void (await ask('POST', ':delete_scope', { scope }, signal)), SIDE_BY_SIDE)
    },
    async find(within, question, most, signal) {
      if (within.about === undefined) throw new ServiceProblem('refused', 'It finds entries about one person alone.')
      const [scope] = scopesOf(within)
      // others stand in the same scope, so more are asked for than one memory has
      const asked = { scope, items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: question }] }], options: { max_memories: Math.max(most, 2 * PAGE) } }
      const answer = await ask('POST', ':search_memories', asked, signal)
      if (answer === null) throw noStore()
      const items = objectsIn(answer.memories)
      if (!items) throw notAsDescribed('What it finds')
      const found = items.flatMap(({ memory_item: item }) => (isObject(item) ? [readItem(item)] : [])).filter(isWithin(within)).slice(0, most)
      return found.map(({ id }, at) => ({ id, likeness: 1 - at / (2 * found.length) }))
    },
  }
  return service
}

/** In which of the scopes of the area the entries about somebody stand. */
export const placeOfOwner = (owner: string): number => Number.parseInt(owner.slice(0, 4), 16) % SCOPES

const LAST_LINE = /\n\[nexgile:(memory-[A-Za-z0-9-]{1,80}\/\d{1,9}):([0-9a-f]{40})\]$/
const contentOf = (space: string, { key, text, about }: OutsideEntry): string => `${text}\n[nexgile:${key}:${nameOfOwner(space, about)}]`

interface Read extends StandingEntry {
  owner: string | null
}
function readItem({ memory_id: id, content }: Json): Read {
  if (typeof id !== 'string' || typeof content !== 'string') throw new ServiceProblem('away', 'An entry of its answer has no id or no text.')
  const [line, key, owner] = LAST_LINE.exec(content) ?? []
  return line === undefined ? { id, key: null, text: content, owner: null } : { id, key: key!, text: content.slice(0, -line.length), owner: owner! }
}
const standing = ({ id, key, text }: Read): StandingEntry => ({ id, key, text })
