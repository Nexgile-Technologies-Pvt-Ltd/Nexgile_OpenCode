/**
 * ACR-3 (#2458): an approved match of the map (ONE-3) in a question over several sources. Support has no customer number for every fourth client, and the match knows by name and address which
 * customer each of them is: so their claims count for the region of that customer, as those of the others do.
 *
 * The pairs are found in the name of whoever asks: the kept ones, or the two lists are read and matched for this question, and forgotten. Nobody gets a pair of a list that they may not see as a
 * whole. Where there can be none, the question has its answer without them, and says so.
 *
 * A source that breaks while its list is read is something else: the answer without the pairs would be another number than a moment before and a moment later (PRV-4). So there is none, as when a
 * part of the question breaks.
 */
import type { AskableTable, PairedPart } from '@nexgile/agent-spec/asked'
import type { SamePairs } from '@nexgile/data-across/run'
import type { DataEnv } from '../../data-connections/env.ts'
import { ApiError } from '../../http/errors.ts'
import { matchOf } from '../matches/resolve.ts'
import type { RunOptions } from '../matches/run.ts'
import { isOfThisMoment, NoMatch } from '../matches/why.ts'
import { pairsFor, readerNow, seesBoth } from '../matches/work.ts'
import type { OpenMap } from './map.ts'

export type PairsEnv = DataEnv & { matching?: Pick<RunOptions, 'own' | 'room'> }
export interface AskingPairs {
  orgId: string
  userId: string
  /** Everybody who will read the answer. */
  readers?: readonly string[] | undefined
  /** Nobody waits for the answer. Not there: somebody does, so their lists are read as the parts of their question are, also in the hours that a source keeps for people. */
  isProgram?: boolean | undefined
  map: Pick<OpenMap, 'askable' | 'matches'>
  /** The connection of Cowork behind a name of the map. */
  connectionOf: (source: string) => string | null
}

const NOT_ALL = 'Whoever asks may not see all records of one of the two lists.'

/** Looks for the pairs of each match once, however many parts and sums of a question need them. Throws `NoMatch` when there are none only at this moment. */
export function pairsOnce(env: PairsEnv, asking: AskingPairs, signal: AbortSignal): (match: string) => Promise<SamePairs> {
  const all = new Map<string, Promise<SamePairs>>()
  return (match) => {
    const known = all.get(match) ?? pairsNow(env, asking, match, signal)
    all.set(match, known)
    return known
  }
}

async function pairsNow(env: PairsEnv, { orgId, userId, readers = [], isProgram = false, map: { askable, matches }, connectionOf }: AskingPairs, id: string, signal: AbortSignal): Promise<SamePairs> {
  const entry = matches.get(id)
  if (!entry) throw new Error(`The question takes the match "${id}", and the map does not have it.`)
  const objects = askable.overThings?.map.objects ?? {}
  try {
    const match = matchOf(entry, { object: (object) => objects[object] ?? null, connection: connectionOf })
    const reader = await env.db.withOrg(orgId, async (tx) => {
      const own = await readerNow(tx, userId)
      // of a record that one of them may not see, none of them hears
      for (const other of readers) { const one = await readerNow(tx, other); if (!one || !(await seesBoth(tx, one, match))) return null }
      return own && { ...own, isProgram }
    }, { name: 'data_across.pairs' })
    const found = reader && (await pairsFor(env, reader, id, match, signal))
    if (!found) return { why: NOT_ALL }
    return { pairs: found.pairs.filter(({ result }) => result === 'same').sort((a, b) => b.sure - a.sure).map(({ left, right }) => ({ from: left, to: right })) }
  } catch (error) {
    if (signal.aborted) throw error
    if (error instanceof NoMatch && !isOfThisMoment(error.reason)) return { why: error.message }
    // a source that was closed for them a moment ago: no word about which one
    if (error instanceof ApiError && error.code === 'not_found') return { why: NOT_ALL }
    throw error
  }
}

/** The tables of these objects, and those in which the partners of their records are. */
export function withPartners({ overThings, tables }: OpenMap['askable'], objects: readonly AskableTable[]): AskableTable[] {
  const all = new Map(objects.map((table) => [table.id, table]))
  const partners = matchesAmong({ overThings }, [...all.keys()]).map(({ partner }) => partner)
  for (const id of partners) if (!all.has(id)) { const table = tables.find((one) => one.id === id); if (table) all.set(id, table) }
  return [...all.values()]
}
/** The matches that know partners of the records of these objects. */
export function matchesAmong({ overThings }: Pick<OpenMap['askable'], 'overThings'>, objects: readonly string[]): Array<{ match: string; partner: string }> {
  return Object.values(overThings?.map.things ?? {}).flatMap((thing) => Object.values(thing.in).flatMap((part: PairedPart) => (part.paired && objects.includes(part.object) ? [{ match: part.paired.match, partner: part.paired.partner.object }] : [])))
}
