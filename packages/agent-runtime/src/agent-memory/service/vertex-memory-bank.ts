/**
 * Vertex AI Memory Bank as the memory of an area (REM-1), over its HTTP interface. Read on 30 December 2026 in the description of the interface itself,
 * https://aiplatform.googleapis.com/$discovery/rest?version=v1 (projects.locations.reasoningEngines.memories), and
 * https://docs.cloud.google.com/agent-builder/agent-engine/memory-bank/overview.
 *
 * - `memories:generate` and `memories:ingestEvents` have a model draw facts out of a talk and join them with what is there. The Runtime calls neither
 *   of them: a memory that is created directly stays as it is.
 * - A question finds only memories with exactly the same scope. So the scope is the area alone, and whom an entry is about and which memory it is of
 *   stand in the metadata, by which one can filter: then both one person and the whole area can be asked for.
 * - The id of a memory is ours, so an entry whose answer was lost is not there twice. No revisions are kept: they would hold a text after its deletion.
 * - Changes are answered with an operation, which is over only when the change is done.
 */
import { createHash } from 'node:crypto'
import type { Fetch } from '../../http/index.ts'
import { askCloud, isObject, type Json, notAsDescribed, objectsIn, problemOf, type ServiceAnswer, wordIn } from './http.ts'
import type { SignIn } from './identities.ts'
import { nameOfOwner } from './owners.ts'
import { entryOfKey, type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const PAGE = 100
/** The service forgets an entry by itself only when this Runtime had two days to do it. */
const GRACE_MS = 2 * 86_400_000
/** So long one question about an operation waits for its end there. */
const WAITS = '10s'
const FORBIDDEN = 'It does not let the Runtime in: its account needs the role that the guide names, in this project'

export interface VertexOptions {
  address: string
  project: string
  region: string
  /** The id of the instance of Agent Engine. */
  engine: string
  signIn: SignIn
  fetch: Fetch
}

export function vertexMemoryBank({ address, project, region, engine, signIn, fetch }: VertexOptions): MemoryService {
  const parent = `projects/${project}/locations/${region}/reasoningEngines/${engine}`
  const nameOf = (id: string): string => `${parent}/memories/${id}`

  const send = (method: string, path: string, body: Json | null, signal: AbortSignal): Promise<ServiceAnswer> => askCloud(fetch, signIn, { method, url: `${address}/v1/${path}`, body }, signal)
  const wordOf = ({ json }: ServiceAnswer): string => (isObject(json?.error) ? wordIn(json.error.status) : '')
  /** Null: 404. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null> {
    const answer = await send(method, path, body, signal)
    if (answer.status === 404) return null
    if (answer.status < 200 || answer.status > 299) throw problemOf(answer, wordOf(answer), FORBIDDEN)
    return answer.json ?? {}
  }
  const noEngine = (): ServiceProblem => new ServiceProblem('refused', 'There is no instance of Agent Engine with this id in this project and region (404).')

  /** Waits until the change is done. */
  async function done(operation: Json, signal: AbortSignal): Promise<void> {
    for (let now = operation; ; ) {
      if (isObject(now.error)) throw problemOf({ status: STATUS_OF[Number(now.error.code)] ?? 500, headers: new Headers() }, '', FORBIDDEN)
      if (now.done === true || typeof now.name !== 'string') return
      const next = await ask('POST', `${now.name}:wait?timeout=${WAITS}`, {}, signal)
      // it is not kept for ever, and whoever does not find it any more is not late
      if (next === null) return
      now = next
    }
  }

  const metadataOf = (space: string, { key, version, about, memory, package: name, agent }: OutsideEntry): Json =>
    Object.fromEntries(Object.entries({ entry: key, version: String(version), owner: nameOfOwner(space, about), memory, package: name, agent, from: 'nexgile-runtime' }).map(([field, stringValue]) => [field, { stringValue }]))
  const bodyOf = (space: string, entry: OutsideEntry): Json => ({ fact: entry.text, metadata: metadataOf(space, entry), expireTime: new Date(entry.until.getTime() + GRACE_MS).toISOString(), disableMemoryRevisions: true })
  const filtersOf = ({ space, about, memory }: Within): Json => {
    const filters = [...(about === undefined ? [] : [['owner', nameOfOwner(space, about)]]), ...(memory === undefined ? [] : [['memory', memory]])].map(([key, stringValue]) => ({ key, value: { stringValue }, op: 'EQUAL' }))
    return { scope: { area: space }, ...(filters.length > 0 && { filterGroups: [{ filters }] }) }
  }

  const service: MemoryService = {
    async check(signal) {
      if ((await ask('GET', `${parent}/memories?pageSize=1`, null, signal)) === null) throw noEngine()
    },
    async write(space, entry, signal) {
      const id = idOfEntry(entry.key)
      const body = { ...bodyOf(space, entry), scope: { area: space } }
      const answer = await send('POST', `${parent}/memories?memoryId=${id}`, body, signal)
      if (answer.status === 409) {
        // it was sent before, and the answer was lost
        if (!(await service.correct(space, id, entry, signal))) throw new ServiceProblem('busy', 'It says that an entry is there, and does not show it.')
        return id
      }
      if (answer.status === 404) throw noEngine()
      if (answer.status < 200 || answer.status > 299) throw problemOf(answer, wordOf(answer), FORBIDDEN)
      await done(answer.json ?? {}, signal)
      return id
    },
    async read(space, id, signal) {
      const answer = await ask('GET', nameOf(encodeURIComponent(id)), null, signal)
      // an id of another space is not ours to see
      return answer === null || !isObject(answer.scope) || answer.scope.area !== space ? null : standing(answer)
    },
    async correct(space, id, entry, signal) {
      const answer = await ask('PATCH', `${nameOf(encodeURIComponent(id))}?updateMask=fact,metadata,expireTime`, bodyOf(space, entry), signal)
      if (answer === null) return false
      await done(answer, signal)
      return true
    },
    async delete(_space, ids, signal) {
      // the service deletes one at a time, and does so in the background
      const operations = ids.values()
      await Promise.all(Array.from({ length: Math.min(SIDE_BY_SIDE, ids.length) }, async () => {
        for (const id of operations) {
          const answer = await ask('DELETE', nameOf(encodeURIComponent(id)), null, signal)
          if (answer !== null) await done(answer, signal)
        }
      }))
    },
    async list(within, after, signal) {
      const answer = await ask('POST', `${parent}/memories:retrieve`, { ...filtersOf(within), simpleRetrievalParams: { pageSize: PAGE, ...(after !== null && { pageToken: after }) } }, signal)
      if (answer === null) throw noEngine()
      return { entries: retrieved(answer).map(({ memory }) => standing(memory)), next: typeof answer.nextPageToken === 'string' && answer.nextPageToken !== '' ? answer.nextPageToken : null }
    },
    async find(within, question, most, signal) {
      const answer = await ask('POST', `${parent}/memories:retrieve`, { ...filtersOf(within), similaritySearchParams: { searchQuery: question, topK: Math.min(most, PAGE) } }, signal)
      if (answer === null) throw noEngine()
      return retrieved(answer).map(({ memory, distance }) => ({ id: standing(memory).id, likeness: likenessOf(distance) }))
    },
  }
  return service
}

/** So many entries are deleted at the same time. */
const SIDE_BY_SIDE = 8

/** Of two vectors with the length 1, the distance is 0 when they say the same, and 1.41 when they have nothing to do with each other. */
const likenessOf = (distance: number): number => Math.min(1, Math.max(0, 1 - distance ** 2 / 2))

/** At most 63 letters, digits and dashes, a letter first. */
export function idOfEntry(key: string): string {
  const entry = entryOfKey(key)
  if (!entry) throw new Error(`${key} is no key of an entry`)
  const id = `m-${entry.memory.replace(/^memory-/, '').replaceAll('-', '').toLowerCase()}-${entry.number}`
  return id.length <= 63 ? id : `m-${createHash('sha256').update(key).digest('hex').slice(0, 60)}`
}

/** An answer without anything in it has no list either. */
function retrieved({ retrievedMemories }: Json): Array<{ memory: Json; distance: number }> {
  if (retrievedMemories === undefined) return []
  const all = objectsIn(retrievedMemories)
  if (!all) throw notAsDescribed('Its list')
  // a number that is 0 is left out
  return all.flatMap(({ memory, distance }) => (isObject(memory) ? [{ memory, distance: typeof distance === 'number' ? distance : 0 }] : []))
}

function standing({ name, fact, metadata }: Json): StandingEntry {
  const own = isObject(metadata) && isObject(metadata.entry) ? metadata.entry.stringValue : null
  const id = typeof name === 'string' ? name.split('/').at(-1) : undefined
  if (!id || typeof fact !== 'string') throw new ServiceProblem('away', 'An entry of its answer has no id or no text.')
  return { id, key: typeof own === 'string' ? own : null, text: fact }
}

/** What the codes of an operation mean as a status. https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto */
const STATUS_OF: Readonly<Record<number, number>> = { 3: 400, 5: 404, 7: 403, 8: 429, 9: 400, 11: 400, 13: 500, 14: 503, 16: 401 }
