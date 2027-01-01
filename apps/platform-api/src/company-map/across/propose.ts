/**
 * ONE-1 (#2441): which tables of several sources hold the same things, looked for in the name of one person, and put into the company map as drafts.
 *
 * Two steps, because the first one asks the sources for minutes and the second one holds the map for a moment: `proposeAcross` and `draftAcross`. What the person may do is asked in
 * each of them, as it is then. Nothing of a row leaves the first step: a proposal has names, counts and made-up examples.
 */
import { draftsAcross, type DraftedSource, type ModelLimits, type NotDrafted, type Proposals, type ProposeLimits, proposeThings, withModel, withoutSources } from '@nexgile/agent-ontology/across'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapDrafted } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { ApiError } from '../../http/errors.ts'
import { askerOf, isOpen, mayWrite, openSources, type Viewer } from '../access.ts'
import { mapSeenBy, putDrafts } from '../drafts.ts'
import type { Doer, MapEnv } from '../service.ts'
import { stateOfSource, waysTo } from '../sources/ways.ts'
import { lockMap } from '../store.ts'
import { type PersonSource, sourceOfPerson } from './source.ts'

/** The program, as the map names it. */
export const ACROSS = 'across'

/** In whose name it is done. */
export interface ForPerson { orgId: string; userId: string }
export interface AcrossOrder {
  /** The sources, by the keys that the map has for them: `crm`. */
  sources: readonly string[]
  /** What stands in the record of questions of each source. */
  title: string
  /** It puts the proposals in order and writes a sentence for each. Null: the programs alone, and the drafts say that. */
  model: DraftModel | null
  language?: string
  limits?: ProposeLimits
  modelLimits?: ModelLimits
}
/** A source that was left out, because no question gets to it now. */
export interface NotReached { key: string; name: string; state: 'partly' | 'not_reachable' | 'no_way' }
export interface AcrossProposals {
  proposals: Proposals
  sources: DraftedSource[]
  notReached: NotReached[]
}

const refused = (message: string): ApiError => new ApiError('forbidden', message)

/** What this person may do at this moment. Nobody without a person, and nobody who may not write the map or ask databases. */
export async function viewerNow(env: Pick<DataEnv, 'isOn' | 'mapIsOn'>, tx: OrgTx, { userId }: ForPerson): Promise<Viewer> {
  if (!env.mapIsOn(tx.orgId) || !env.isOn(tx.orgId)) throw new ApiError('not_found')
  const standing = await memberNow(tx, userId)
  if (!standing) throw refused('This person is not in the organisation any more, so no source is asked for them.')
  const viewer: Viewer = { userId, standing, isPerson: false }
  if (!mayWrite(viewer) || !memberAllows(standing, 'data.ask')) throw refused('This person may not write the company map or may not ask databases.')
  return viewer
}
function named(person: ForPerson): ForPerson {
  if (!person?.orgId || !person.userId) throw refused('Sources are asked in the name of a person. Nobody was named, so nothing was asked.')
  return person
}

/** Throws `not_found` for a source that is not there and for one that this person may not ask, before any of them is asked. */
export async function proposeAcross(env: DataEnv, person: ForPerson, { sources: keys, title, model, language, limits, modelLimits }: AcrossOrder, signal: AbortSignal): Promise<AcrossProposals> {
  const { orgId, userId } = named(person)
  const notReached: NotReached[] = []
  const { manages, open } = await env.db.withOrg(orgId, async (tx) => {
    const asker = askerOf(await viewerNow(env, tx, person))
    const open = new Map<string, { key: string; name: string; connectionId: string }>()
    for (const wanted of keys) {
      const found = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, wanted, asker)
      if (!found) throw new ApiError('not_found')
      const { key, name } = found.source
      const connections = found.ways.flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, isReady: way.state === 'ready' }] : []))
      const connectionId = connections.find(({ isReady }) => isReady)?.id
      // one that was joined with another one is the same source
      if (connectionId !== undefined) open.set(key, { key, name, connectionId })
      else if (!notReached.some((one) => one.key === key)) notReached.push({ key, name, state: connections.length === 0 ? 'no_way' : stateOfSource(found.ways) === 'partly' ? 'partly' : 'not_reachable' })
    }
    return { manages: asker.manages, open: [...open.values()] }
  }, { name: 'company_map.across_sources' })

  const names = namesOf(open)
  const opened: Array<PersonSource & { connection: string }> = []
  for (const { key, connectionId } of open) opened.push({ ...(await sourceOfPerson(env, { orgId, userId, manages, isProgram: true }, connectionId, { title, signal })), name: names.get(key)!, connection: key })
  const found = await proposeThings(opened, { ...limits, today: new Date(env.now()).toISOString().slice(0, 10) })
  signal.throwIfAborted()
  const proposals = model ? await withModel(found, model, { ...modelLimits, ...(language !== undefined && { language }), signal }) : found
  return { proposals, sources: opened.map(({ name, connection, tables }) => ({ name, connection, tables, asks: true })), notReached }
}

/** Two sources may have the same name, and a proposal says which one it means. */
export function namesOf(open: ReadonlyArray<{ key: string; name: string }>): Map<string, string> {
  const times = new Map<string, number>()
  for (const { name } of open) times.set(name, (times.get(name) ?? 0) + 1)
  return new Map(open.map(({ key, name }) => [key, times.get(name) === 1 ? name : `${name} (${key})`]))
}

/**
 * Puts the proposals into the map as drafts, never approved. They are made against the map as it is in this moment, as this person knows it: what it has already is used and not drafted
 * again. `closed`: sources that this person may not ask any more, by their names. Nothing about them is drafted.
 */
export async function draftAcross(env: DataEnv & MapEnv, person: ForPerson, act: Doer, { proposals, sources }: Pick<AcrossProposals, 'proposals' | 'sources'>): Promise<{ drafted: CompanyMapDrafted; not: NotDrafted[]; closed: string[] }> {
  return env.db.withOrg(named(person).orgId, async (tx) => {
    const viewer = await viewerNow(env, tx, person)
    await lockMap(tx)
    const open = await openSources(tx, viewer)
    const [left, closed] = [sources.filter(({ connection }) => isOpen(open, [connection])), sources.filter(({ connection }) => !isOpen(open, [connection])).map(({ name }) => name)]
    const { finds, not } = draftsAcross(withoutSources(proposals, new Set(closed)), { sources: left, map: await mapSeenBy(tx, viewer), at: new Date(env.now()).toISOString() })
    return { drafted: await putDrafts(env, tx, act, viewer, { from: ACROSS, finds, writer: null }), not, closed }
  }, { name: 'company_map.across_drafts' })
}
