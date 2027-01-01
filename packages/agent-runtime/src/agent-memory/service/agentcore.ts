/**
 * Amazon Bedrock AgentCore Memory as the memory of an area (REM-1), over the HTTP interface of its data plane. Read on 30 December 2026:
 * https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference (BatchCreateMemoryRecords, BatchUpdateMemoryRecords, BatchDeleteMemoryRecords,
 * GetMemoryRecord, ListMemoryRecords, RetrieveMemoryRecords), and for its limits https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/bedrock-agentcore-limits.html
 *
 * - Its strategies draw longer facts out of the events of a talk. Records that are written directly go past them: the service keeps the text as it is.
 *   The Runtime writes no events, so they have nothing to draw from.
 * - A record has one namespace. It is the area, whom the entry is about, and the memory, in this order: `namespacePath` finds everything below a place,
 *   and `namespace` one place exactly.
 * - A record that has an end disappears some days after it, and has to have 31 days at least. The Runtime deletes at the end of the entry itself.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Fetch } from '../../http/index.ts'
import { encoded } from '../../http/aws.ts'
import { askCloud, isObject, type Json, noRoom, notAsDescribed, objectsIn, problemOf, wordIn } from './http.ts'
import type { SignIn } from './identities.ts'
import { nameOfOwner } from './owners.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'

const PAGE = 100
const MOST_AT_ONCE = 100
const MOST_QUESTION = 10_000
const DAY_MS = 86_400_000
const LEAST_DAYS = 31
/** The Runtime has two days to delete an entry before the service begins to do it. */
const GRACE_DAYS = 2

export interface AgentCoreOptions {
  address: string
  /** The id of the memory, or its whole name in AWS. */
  memory: string
  signIn: SignIn
  fetch: Fetch
}

const FORBIDDEN = 'It does not let the Runtime in: the role or the key needs the rights that the guide names, for this memory'

export function agentCore({ address, memory, signIn, fetch }: AgentCoreOptions): MemoryService {
  const root = `${address}/memories/${encoded(memory)}`

  /** Null: there is no such record, or no such memory. */
  async function ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null> {
    const answer = await askCloud(fetch, signIn, { method, url: `${root}${path}`, body }, signal)
    const said = wordIn(answer.headers.get('x-amzn-errortype') ?? answer.json?.__type)
    if (answer.status === 404) return null
    if (answer.status === 402) throw noRoom(`402${said && `, ${said}`}`)
    if (answer.status < 200 || answer.status > 299) throw problemOf(answer, said, FORBIDDEN)
    if (answer.json === null) throw notAsDescribed('Its answer')
    return answer.json
  }
  const noMemory = (): ServiceProblem => new ServiceProblem('refused', 'There is no memory with this id in this region (404).')

  const placeOf = ({ space, about, memory: one }: Within): string => `/${space}/${about === undefined ? '' : `${nameOfOwner(space, about)}/`}${one === undefined ? '' : `${one}/`}`
  /** One memory is asked for by its exact name, everything else by what stands below it. */
  const inside = (within: Within): Json => (within.memory === undefined || within.about === undefined ? { namespacePath: placeOf(within) } : { namespace: placeOf(within) })
  const recordOf = (space: string, { key, version, text, about, memory: of, package: name, agent, at }: OutsideEntry): Json => ({
    content: { text }, namespaces: [placeOf({ space, about, memory: of })], timestamp: at.getTime() / 1000,
    metadata: { entry: { stringValue: key }, version: { stringValue: String(version) }, package: { stringValue: inMetadata(name) }, agent: { stringValue: inMetadata(agent) }, from: { stringValue: 'nexgile-runtime' } },
  })
  const expiryOf = ({ until }: OutsideEntry, now: number): Json => ({ recordExpirySpecification: { recordExpiryDurationDays: Math.max(LEAST_DAYS, Math.ceil((until.getTime() - now) / DAY_MS) + GRACE_DAYS) } })

  /** What has become of the one record of a request. */
  function outcome(answer: Json): { id: string } | { code: number; status: string } {
    const [done] = objectsIn(answer.successfulRecords) ?? []
    if (typeof done?.memoryRecordId === 'string') return { id: done.memoryRecordId }
    const [failed] = objectsIn(answer.failedRecords) ?? []
    if (!failed) throw notAsDescribed('Its answer')
    return { code: Number(failed.errorCode) || 400, status: wordIn(failed.errorMessage) }
  }
  function refusal(code: number): ServiceProblem {
    return code === 402 ? noRoom('402') : problemOf({ status: code, headers: new Headers() }, '', FORBIDDEN)
  }

  const service: MemoryService = {
    async check(signal) {
      if ((await ask('POST', '/memoryRecords', { namespacePath: '/nexgile-check/', maxResults: 1 }, signal)) === null) throw noMemory()
    },
    async write(space, entry, signal) {
      const answer = await ask('POST', '/memoryRecords/batchCreate', { records: [{ requestIdentifier: entry.key.replace('/', '_'), ...recordOf(space, entry) }], ...expiryOf(entry, Date.now()) }, signal)
      if (answer === null) throw noMemory()
      const made = outcome(answer)
      if ('id' in made) return made.id
      throw refusal(made.code)
    },
    async read(space, id, signal) {
      const answer = await ask('GET', `/memoryRecord/${encodeURIComponent(id)}`, null, signal)
      if (answer === null) return null
      if (!isObject(answer.memoryRecord)) throw notAsDescribed('Its answer')
      // an id of another space is not ours to see
      return namespaceOf(answer.memoryRecord).startsWith(`/${space}/`) ? standing(answer.memoryRecord) : null
    },
    async correct(space, id, entry, signal) {
      const answer = await ask('POST', '/memoryRecords/batchUpdate', { records: [{ memoryRecordId: id, ...recordOf(space, entry) }], ...expiryOf(entry, Date.now()) }, signal)
      if (answer === null) throw noMemory()
      const changed = outcome(answer)
      if ('id' in changed) return true
      if (changed.code === 404) return false
      throw refusal(changed.code)
    },
    async delete(_space, ids, signal) {
      for (let at = 0; at < ids.length; at += MOST_AT_ONCE) {
        const answer = await ask('POST', '/memoryRecords/batchDelete', { records: ids.slice(at, at + MOST_AT_ONCE).map((id) => ({ memoryRecordId: id })) }, signal)
        if (answer === null) throw noMemory()
        // one that is not there any more needs no deletion
        const failed = (objectsIn(answer.failedRecords) ?? []).find(({ errorCode }) => Number(errorCode) !== 404)
        if (failed) throw refusal(Number(failed.errorCode) || 500)
      }
    },
    async list(within, after, signal) {
      const answer = await ask('POST', '/memoryRecords', { ...inside(within), maxResults: PAGE, ...(after !== null && { nextToken: after }) }, signal)
      if (answer === null) throw noMemory()
      const records = objectsIn(answer.memoryRecordSummaries)
      if (!records) throw notAsDescribed('Its list')
      return { entries: records.map(standing), next: typeof answer.nextToken === 'string' && answer.nextToken !== '' ? answer.nextToken : null }
    },
    async find(within, question, most, signal) {
      const answer = await ask('POST', '/retrieve', { ...inside(within), maxResults: Math.min(most, PAGE), searchCriteria: { searchQuery: startOf(question, MOST_QUESTION), topK: Math.min(most, PAGE) } }, signal)
      if (answer === null) throw noMemory()
      const records = objectsIn(answer.memoryRecordSummaries)
      if (!records) throw notAsDescribed('What it finds')
      return records.flatMap(({ memoryRecordId: id, score }) => (typeof id === 'string' && typeof score === 'number' && Number.isFinite(score) ? [{ id, likeness: Math.min(1, Math.max(0, score)) }] : []))
    },
  }
  return service
}

const namespaceOf = ({ namespaces }: Json): string => (Array.isArray(namespaces) && typeof namespaces[0] === 'string' ? namespaces[0] : '')

function standing(found: Json): StandingEntry {
  const own = isObject(found.metadata) && isObject(found.metadata.entry) ? found.metadata.entry.stringValue : null
  const text = isObject(found.content) ? found.content.text : null
  if (typeof found.memoryRecordId !== 'string' || typeof text !== 'string') throw new ServiceProblem('away', 'An entry of its answer has no id or no text.')
  return { id: found.memoryRecordId, key: typeof own === 'string' ? own : null, text }
}

/** It takes few signs there, and 256 of them. */
const inMetadata = (text: string): string => text.replace(/[^a-zA-Z0-9\s._:/=+@-]/g, '_').slice(0, 256)
