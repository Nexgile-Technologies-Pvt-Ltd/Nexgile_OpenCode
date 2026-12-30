/**
 * What a run has asked a knowledge base (KBS-5): from its record and the package of its release, so that a person can ask the same in the version of
 * then and see what was found. Whoever may not see what the search has answered hears nothing of the question either.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { KNOWLEDGE } from '@nexgile/agent-runtime/connectors/knowledge'
import { getObservations, getPersonInArea, listRuns, listTalkers, placesOfReceipts, type SearchSettings } from '@nexgile/agent-runtime/store'
import { valuesOf } from '@nexgile/agent-spec/documents'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type AgentPackage, personIn, SearchReadCallSchema, type SearchWay } from '@nexgile/agent-spec/schema'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { askerOf } from '../routes/knowledge-bases.ts'
import { namesIn } from '../routes/people.ts'
import { runsOf } from './may-see.ts'
import { maySeeValuesOf } from './others-data.ts'
import { packageOf } from './packages.ts'
import { whyWithout } from './without-values.ts'

export interface SearchOfRun {
  base: string
  version: number | null
  /** It was asked in an index of the company, which has no versions. */
  inIndex: boolean
  question: string
  by: SearchWay | null
  limit: number | null
  where: SearchSettings['where']
  whereOfCase: Array<{ field: string; case: string }>
  isForDecision: boolean
  person: { id: string; name: string | null } | null
  at: Date
}

const noSuch = () => new HttpError('not_found', 'There is no such search of a run in a knowledge base.', { reason: 'no_search' })
/** The version of the base stands in the observation as `refund-rules 3`. */
const VERSION = / (\d+)$/

/** The reads of a package that search a knowledge base of the area, by their ids. */
export function searchesIn({ reads, connections }: AgentPackage): Record<string, string> {
  const places = connections?.connections ?? {}
  return Object.fromEntries(
    Object.entries(reads).flatMap(([id, { connection, call }]) => {
      const place = Object.hasOwn(places, connection) ? places[connection]! : null
      return place?.kind === KNOWLEDGE && place.base && SearchReadCallSchema.safeParse(call).success ? [[id, place.base]] : []
    }),
  )
}
/** Of these, the ones that somebody can ask once more: in a base where they may search, or that they look after. */
export async function searchesFor(runtime: Runtime, area: string, caller: Caller, pack: AgentPackage | null): Promise<Record<string, string>> {
  const all = Object.entries(pack ? searchesIn(pack) : {})
  if (all.length === 0) return {}
  const open = await runtime.bases.testedBy(area, askerOf(caller, area), all.map(([, base]) => base))
  return Object.fromEntries(all.filter(([, base]) => open.has(base)))
}

/** For whom it searched, as the list of people has them now. In a channel that is whoever wrote. */
const personToday = (runtime: Runtime, area: string, forPerson: string | null, runId: string) =>
  runtime.store.inArea(area, async (tx) => {
    const id = forPerson ?? (await listTalkers(tx, [runId])).get(runId)
    const known = id === undefined ? null : await getPersonInArea(tx, id)
    return known && { id: known.id, name: known.name, email: known.email }
  }, 'runs.search.person')

export async function searchOfRun(runtime: Runtime, area: string, caller: Caller, runId: string, receipt: string): Promise<SearchOfRun> {
  const { store, record } = runtime
  const found = await store.inArea(area, async (tx) => {
    const [run] = await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })
    if (!run) return null
    return { seen: (await getObservations(tx, runId, [receipt]))[0], place: (await placesOfReceipts(tx, runId, [receipt]))[0] }
  }, 'runs.search')
  if (!found?.seen || !found.place || found.seen.tool.kind !== 'read') throw noSuch()
  const { seen, place } = found
  const [done] = await record.withNumbers({ areaId: area, runId: place.runId, numbers: [place.done], size: { ofOne: 1_000, ofAll: 1_000 } })
  if (done?.event.type !== 'action.done') throw noSuch()

  const pack = await packageOf(runtime, area, done.releaseDigest)
  const read = pack && Object.hasOwn(pack.reads, seen.tool.id) ? pack.reads[seen.tool.id]! : null
  const base = pack ? searchesIn(pack)[seen.tool.id] : undefined
  const call = read && SearchReadCallSchema.safeParse(read.call)
  if (!call?.success || !base) throw noSuch()
  if (!(await maySeeValuesOf(runtime, area, place.runId, { event: done.event, number: place.done }, caller))) throw new HttpError('forbidden', 'You may not see what this search has found, so you cannot see what was asked either.')
  if (done.personalDataDeleted && (await whyWithout(runtime, area, place.runId, place.done)) === 'left') throw new HttpError('conflict', 'What this search has found left the record after the run, because the terms of a system do not allow to keep it, and the question with it.', { reason: 'left' })
  if (done.personalDataDeleted) throw new HttpError('conflict', 'The personal data of this case is deleted, and the question with it.', { reason: 'deleted' })

  const { search, by = null, limit = null, where = [] } = call.data
  // with what the list of people says of them today
  const person = personIn(search).length === 0 ? null : await personToday(runtime, area, seen.forPerson, place.runId)
  const filled = fillFromInput(search, seen.input as JsonObject, { person })
  // a try can have searched in the documents that stand in for the base, and those have no version
  const version = VERSION.exec(seen.version ?? '')?.[1]
  if (!filled.ok || (version === undefined && seen.version !== null)) throw noSuch()
  const names = seen.forPerson === null ? null : await namesIn(runtime, area, [seen.forPerson])
  return {
    base, version: version === undefined ? null : Number(version),
    // a base that was empty then has shown no document. When nothing was found, the index of today is the better guess
    inIndex: version === undefined && ((seen.documents ?? []).length > 0 || runtime.indexDesk.isRead(area, base)),
    question: typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value), by, limit,
    where: where.flatMap(({ field, is, value, today = false, or_empty: orEmpty = false, case: ofCase }) => (ofCase === undefined ? [{ field, is, values: today ? [] : (valuesOf(value) ?? []), today, orEmpty }] : [])),
    whereOfCase: where.flatMap(({ field, case: ofCase }) => (ofCase === undefined ? [] : [{ field, case: ofCase }])),
    isForDecision: read!.use === 'decide', person: seen.forPerson === null ? null : { id: seen.forPerson, name: names!.get(seen.forPerson) ?? null }, at: seen.at,
  }
}
