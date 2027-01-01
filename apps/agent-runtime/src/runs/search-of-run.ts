/**
 * What a run has asked a knowledge base (KBS-5), or several that are searched as one (KNW-8): from its record and the package of its release, so that a person can ask the same in the version of
 * then and see what was found. Whoever may not see what the search has answered hears nothing of the question either.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { KNOWLEDGE } from '@nexgile/agent-runtime/connectors/knowledge'
import { placeFrom, placeText } from '@nexgile/agent-runtime/knowledge-bases'
import { getObservations, getPersonInArea, listRuns, listTalkers, placesOfReceipts, type SearchSettings } from '@nexgile/agent-runtime/store'
import { valuesOf } from '@nexgile/agent-spec/documents'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type AgentPackage, basesAsOne, personIn, type SearchAge, SearchReadCallSchema, type SearchWay } from '@nexgile/agent-spec/schema'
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
  /** Null: it was a `group`. */
  base: string | null
  version: number | null
  group: { label: string | null; bases: string[]; versions: Record<string, number> } | null
  /** It was asked in an index of the company, which has no versions. For a group: one of its bases is. */
  inIndex: boolean
  question: string
  by: SearchWay | null
  limit: number | null
  age: SearchAge | null
  where: SearchSettings['where']
  whereOfCase: Array<{ field: string; case: string }>
  isForDecision: boolean
  person: { id: string; name: string | null } | null
  at: Date
}

const noSuch = () => new HttpError('not_found', 'There is no such search of a run in a knowledge base.', { reason: 'no_search' })
/** The version of the base stands in the observation as `refund-rules 3`. */
const VERSION = / (\d+)$/
/** And those of several: `refund-rules 3, shops 5`. Only a base that gave an answer has one there. */
const VERSIONS = /([a-z][a-z0-9-]*) (\d+)(?:, |$)/g

/** The reads of a package that search a knowledge base of the area or several as one, by their ids: `refund-rules`, `#service`, or `+shops+travel`. */
export function searchesIn({ reads, connections }: AgentPackage): Record<string, string> {
  const places = connections?.connections ?? {}
  return Object.fromEntries(
    Object.entries(reads).flatMap(([id, { connection, call }]) => {
      const place = Object.hasOwn(places, connection) ? places[connection]! : null
      if (place?.kind !== KNOWLEDGE || !SearchReadCallSchema.safeParse(call).success) return []
      const group = basesAsOne(place)
      return group ? [[id, placeText(group)]] : place.base ? [[id, place.base]] : []
    }),
  )
}
/** Of these, the ones that somebody can ask once more: in a base where they may search, or that they look after. `bases`: how these bases are called. */
export async function searchesFor(runtime: Runtime, area: string, caller: Caller, pack: AgentPackage | null): Promise<{ searches: Record<string, string>; bases: Record<string, string> }> {
  const all = Object.entries(pack ? searchesIn(pack) : {})
  if (all.length === 0) return { searches: {}, bases: {} }
  const asker = askerOf(caller, area)
  const places = all.map(([, place]) => place)
  const groups = places.flatMap((place) => placeFrom(place) ?? [])
  const [bases, tested] = [await runtime.bases.testedBy(area, asker, places.filter((place) => placeFrom(place) === null)), groups.length === 0 ? new Map() : await runtime.basesAsOne.desk.testedBy(area, asker, groups)]
  return { searches: Object.fromEntries(all.filter(([, place]) => bases.has(place) || tested.has(place))), bases: Object.fromEntries(bases) }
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
  const asked = pack ? searchesIn(pack)[seen.tool.id] : undefined
  const call = read && SearchReadCallSchema.safeParse(read.call)
  if (!call?.success || !asked) throw noSuch()
  if (!(await maySeeValuesOf(runtime, area, place.runId, { event: done.event, number: place.done }, caller))) throw new HttpError('forbidden', 'You may not see what this search has found, so you cannot see what was asked either.')
  if (done.personalDataDeleted && (await whyWithout(runtime, area, place.runId, place.done)) === 'left') throw new HttpError('conflict', 'What this search has found left the record after the run, because the terms of a system do not allow to keep it, and the question with it.', { reason: 'left' })
  if (done.personalDataDeleted) throw new HttpError('conflict', 'The personal data of this case is deleted, and the question with it.', { reason: 'deleted' })

  const { search, by = null, limit = null, age = null, where = [] } = call.data
  // with what the list of people says of them today
  const person = personIn(search).length === 0 ? null : await personToday(runtime, area, seen.forPerson, place.runId)
  const filled = fillFromInput(search, seen.input as JsonObject, { person })
  // a try can have searched in the documents that stand in for the base, and those have no version
  const group = placeFrom(asked)
  const version = group ? undefined : VERSION.exec(seen.version ?? '')?.[1]
  const versions = group ? [...(seen.version ?? '').matchAll(VERSIONS)].map(([, id, number]): [string, number] => [id!, Number(number)]) : []
  if (!filled.ok || (version === undefined && versions.length === 0 && seen.version !== null)) throw noSuch()
  const names = seen.forPerson === null ? null : await namesIn(runtime, area, [seen.forPerson])
  // one that is not for this person is not named, although the run has found something in it
  const open = group ? ((await runtime.basesAsOne.desk.testedBy(area, askerOf(caller, area), [group])).get(asked) ?? []) : []
  return {
    ...(group
      ? { base: null, version: null, group: { label: 'label' in group ? group.label : null, bases: open, versions: Object.fromEntries(versions.filter(([id]) => open.includes(id))) }, inIndex: open.some((id) => runtime.indexDesk.isRead(area, id)) }
      // a base that was empty then has shown no document. When nothing was found, the index of today is the better guess
      : { base: asked, version: version === undefined ? null : Number(version), group: null, inIndex: version === undefined && ((seen.documents ?? []).length > 0 || runtime.indexDesk.isRead(area, asked)) }),
    question: typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value), by, limit, age,
    where: where.flatMap(({ field, is, value, today = false, or_empty: orEmpty = false, case: ofCase }) => (ofCase === undefined ? [{ field, is, values: today ? [] : (valuesOf(value) ?? []), today, orEmpty }] : [])),
    whereOfCase: where.flatMap(({ field, case: ofCase }) => (ofCase === undefined ? [] : [{ field, case: ofCase }])),
    isForDecision: read!.use === 'decide', person: seen.forPerson === null ? null : { id: seen.forPerson, name: names!.get(seen.forPerson) ?? null }, at: seen.at,
  }
}
