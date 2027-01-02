/**
 * Whom the breaking changes of a contract touch, and the plan for them (IMP-4).
 *
 * - A change is about a route, a field or something that must be sent (`reachOf`). Whoever calls the route is touched by the
 *   first; by the others those whose code near the call names the field, or does not name what must be sent. Of the rest
 *   nobody can tell from the code: they are counted apart. Callers in logs and by hand are touched as far as anybody knows.
 * - Calls of tests are left out: they change with the program they test.
 * - A plan is asked for while the comparison with what clients have (`last`) has a breaking change, whether or not anybody
 *   found a caller: a caller that nobody knows is what this is for. It covers the changes that were there when it was written.
 */
import { API_CALLER_LIMITS, type ApiChangeCallers, type ApiChangePlan, type ApiPlanAnswer, type ApiPlanState, type ApiTouched, type ContractComparisonResult } from '@nexgile/platform-client'
import type { ContractChange } from '@nexgile/spec-model/contracts/compare'
import { isTouched, reachOf, routeKeyOf } from '@nexgile/spec-model/contracts/surface'
import type { ComparedContract } from '../contracts/compare.ts'
import { isAddress } from './question.ts'
import { callsOf, coveredDays, outsideCallers, type KnownCallers, type OwnersOf, type ReadCall } from './read.ts'
import type { PlanRow } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

const L = API_CALLER_LIMITS

const sameName = (a: string, b: string) => a === b || a.toLowerCase() === b.toLowerCase()

/** A call of a changed route. */
interface Touch {
  call: ReadCall
  is: 'yes' | 'maybe'
}
export interface TouchedBy {
  change: ContractChange
  calls: Touch[]
  /** The names of the callers outside, in lower case. */
  callers: string[]
  json: ApiTouched
}

/** A line whose method nobody can tell is a possible call of each route of its path. It is one call to look at. */
const placeOf = (c: Pick<ReadCall, 'gitRepositoryId' | 'file' | 'line'>) => `${c.gitRepositoryId} ${c.file}:${c.line}`
/** The first of each place. */
function eachPlace<T>(all: readonly T[], place: (one: T) => string): T[] {
  const seen = new Set<string>()
  return all.filter((one) => !seen.has(place(one)) && seen.add(place(one)))
}

/** For each breaking change those it touches. Null while nobody looked in the code, imported a log or added a caller. */
export function touchedBy(found: NonNullable<ComparedContract['found']>, known: KnownCallers, unread: ReadonlySet<string>, ownersOf: OwnersOf): TouchedBy[] | null {
  if (!isKnown(known)) return null
  const calls = Map.groupBy(callsOf(known, unread, ownersOf).filter((c) => !c.isTest), (c) => c.key)
  const hidden = Map.groupBy(known.repositories.filter((r) => unread.has(r.gitRepositoryId)).flatMap((r) => r.calls.filter((c) => !c.isTest).map((c) => ({ ...c, gitRepositoryId: r.gitRepositoryId }))), (c) => c.route)
  const outside = Map.groupBy(outsideCallers(known), (c) => c.key ?? '')
  // a search of before its routes were kept says nothing against itself
  const searches = known.repositories.map((r) => (r.asked === null ? null : new Set(r.asked)))
  const isSearchedFor = (key: string) => searches.length > 0 && searches.every((routes) => routes === null || routes.has(key))
  return found.breaking.map((change) => {
    const reach = reachOf(change)
    const names = new Map((found.moreRoutes[change.id] ?? change.routes).map((r) => [routeKeyOf(r), r]))
    const all: Touch[] = [...names.keys()].flatMap((key) =>
      // a call that is only perhaps one of this API is only perhaps touched
      (calls.get(key) ?? []).map((call) => ({ call, is: call.isSure ? isTouched(reach, reach.kind !== 'route' && call.fields.some((f) => sameName(f, reach.name))) : 'maybe' })),
    )
    all.sort((a, b) => Number(a.is === 'maybe') - Number(b.is === 'maybe') || Number(b.call.isSure) - Number(a.call.isSure))
    const touched = eachPlace(all, (t) => placeOf(t.call))
    // one line for a caller of several of the routes, as often as its busiest one calls
    const callers = new Map<string, ApiTouched['callers'][number]>()
    for (const key of names.keys()) {
      for (const { name, calls: n, lastSeen, contact } of outside.get(key) ?? []) {
        const own = callers.get(name.toLowerCase())
        if (!own) callers.set(name.toLowerCase(), { name, calls: n, lastSeen, contact })
        else {
          if ((n ?? 0) > (own.calls ?? 0)) own.calls = n
          if (lastSeen !== null && lastSeen > (own.lastSeen ?? '')) own.lastSeen = lastSeen
        }
      }
    }
    const inside = touched.filter((t) => t.is === 'yes').length
    return {
      change,
      calls: touched,
      callers: [...callers.keys()],
      json: {
        changeId: change.id,
        reach: { kind: reach.kind, name: reach.kind === 'route' ? null : reach.name },
        inside,
        maybe: touched.length - inside,
        isSearched: [...names.keys()].every((key) => !isAddress(key) || isSearchedFor(key)),
        hidden: eachPlace([...names.keys()].flatMap((key) => hidden.get(key) ?? []), placeOf).length,
        outside: callers.size,
        calls: touched.slice(0, L.perChange).map(({ call, is }) => ({ route: names.get(call.key)!, repository: call.repository, file: call.file, line: call.line, url: call.url, routine: call.routine, isSure: call.isSure, owners: call.owners, isTouched: is })),
        callers: [...callers.values()].sort((a, b) => (b.calls ?? -1) - (a.calls ?? -1) || compareNames(a.name, b.name)).slice(0, L.perChange),
      },
    }
  })
}

/** Whether anybody asked who calls the API: without it no number of callers says anything. */
export const isKnown = (known: KnownCallers): boolean => known.look !== null || known.logs.length > 0 || known.byHand.length > 0

export function changeCallersJson(touched: readonly TouchedBy[], known: KnownCallers): ApiChangeCallers {
  return { lookedAt: known.look?.finishedAt?.toISOString() ?? null, period: coveredDays(known.logs), changes: touched.map((t) => t.json) }
}

/** How many calls and callers the changes touch together: a call that has to change for one of them has to change. */
export function touchedTogether(touched: readonly TouchedBy[]): { inside: number; maybe: number; outside: number } {
  const calls = new Map<string, 'yes' | 'maybe'>()
  for (const { call, is } of touched.flatMap((t) => t.calls)) if (calls.get(placeOf(call)) !== 'yes') calls.set(placeOf(call), is)
  const inside = [...calls.values()].filter((is) => is === 'yes').length
  return { inside, maybe: calls.size - inside, outside: new Set(touched.flatMap((t) => t.callers)).size }
}

export const planJson = (p: PlanRow): ApiChangePlan => ({ version: p.version, due: p.due, told: p.told, note: p.note, updatedAt: p.updatedAt.toISOString(), updatedByName: p.updatedByName })

const NO_CLIENTS: ReadonlySet<ContractComparisonResult['state']> = new Set(['never_approved', 'no_repository_file', 'repository_file_missing'])

/** Whether the change of a contract has the plan it needs; `compared` is its comparison with `last`, null when that did not end. */
export function planStateOf(compared: Pick<ComparedContract, 'result' | 'found'> | null, plan: PlanRow | undefined): ApiPlanState {
  const { found, result } = compared ?? { found: null, result: null }
  // nothing that clients have, as far as anybody knows: nothing to break
  if (result && NO_CLIENTS.has(result.state)) return 'none_needed'
  if (!found || !found.complete || found.counts.breaking > found.breaking.length) return plan ? 'ready' : found && found.counts.breaking > 0 ? 'missing' : 'unknown'
  if (found.counts.breaking === 0) return 'none_needed'
  if (!plan) return 'missing'
  const planned = new Set(plan.changeIds)
  return found.breaking.every((c) => planned.has(c.id)) ? 'ready' : 'incomplete'
}

export const planAnswer = (compared: Parameters<typeof planStateOf>[0], plan: PlanRow | undefined): ApiPlanAnswer => ({ state: planStateOf(compared, plan), plan: plan ? planJson(plan) : null })
