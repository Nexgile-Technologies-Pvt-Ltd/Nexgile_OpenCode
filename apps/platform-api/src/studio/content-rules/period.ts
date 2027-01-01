/**
 * How it stood with the ready sets of rules in a time (GRD-1, docs/agents/rules-for-laws.md#the-report-for-a-time). The version of the content rules that
 * held at the end of the time says which sets and which answers count. The Runtimes have told of each day how their settings stood and what their records
 * hold, and `PeriodCount` of the package format adds it up. period-json.ts, period-csv.ts, period-pdf.ts and period-zip.ts write it down.
 */
import {
  dayAfter, daysBetween, findLawSet, isLawSetId, keeps, type LawRule, type LawSet, type LawSetId, type OrganizationRules, type PeriodArea, PeriodCount, REQUEST_LAWS, type RuleInPeriod, type SeenOutside, seenOutside, type SetInUse, setsInUse, withSets,
} from '@nexgile/agent-spec/content-rules'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_RULE_SETS_LIMITS, STUDIO_RULES_PERIOD_DAYS_BACK, STUDIO_RULES_PERIOD_LIMITS as L, type StudioRuleFact, type StudioRuleSetProject, type StudioRulesPeriodQuery,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { saidOfThemselves } from '../all-runtimes/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { namesOf } from '../releases/store.ts'
import { listRuntimes } from '../runtimes/store.ts'
import { type RulesActor, rulesOf } from './env.ts'
import { areasSeen, namedIn, projectsSeen } from './rule-sets.ts'
import { Chain, type Held } from './sets-report.ts'
import { areasWithDays, proofDays, type ProofDayRow, type RequestsFound, requestsOf, toldOfAreas, versionsHeld } from './sets-store.ts'
import { findVersion, listSigned, organizationAndPeople, signedUntil } from './store.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A day begins first where the clocks are 14 hours before ours, and ends last where they are 12 hours behind. */
const [FIRST_HOURS, LAST_HOURS] = [14, 12]
/** A Runtime counts a day soon after it is over, and tells it within the hour. */
const GRACE_HOURS = 2
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
/** The first day that began after this moment everywhere. */
const firstWhole = (at: number): string => dayAfter(dayOf(at + FIRST_HOURS * HOUR_MS))
const later = (...days: string[]): string => days.reduce((a, b) => (a > b ? a : b))
const earlier = (...days: string[]): string => days.reduce((a, b) => (a < b ? a : b))

export interface AreaOfPeriod {
  /** Its Runtime and its name in one word. */
  key: string
  runtime: { id: string; name: string; console: string | null }
  area: string
  /** The settings of the Runtime still have it. */
  isThere: boolean
  isKeptBack: boolean
  /** How its settings stand now, with the last change of each. */
  facts: readonly StudioRuleFact[]
  /** The first day of which Studio knew of it. */
  known: string
  /** From here on every day has to be there. */
  settled: string
  /** The last day that is asked for: of an area that is gone, the last one that was told. */
  last: string
}
export interface SetOfPeriod {
  id: LawSetId
  set: LawSet
  inUse: SetInUse
  since: Held
  /** Nobody looked further back than `since`. */
  isOlder: boolean
  /** The first day of the report on which the set was in use. */
  first: string
  rules: RuleInPeriod[]
}
export interface Period {
  from: string
  to: string
  lastWhole: string | null
  now: number
  madeBy: string
  organization: { id: string; name: string }
  runtime: string | null
  /** What each connected Runtime is called, by its id. */
  runtimeNames: ReadonlyMap<string, string>
  /** The one that held at the end. */
  version: Held
  /** Every one that held in this time, the newest first. */
  versions: Held[]
  sets: SetOfPeriod[]
  areas: AreaOfPeriod[]
  /** Of each area the days of which nobody told, by its key. */
  missing: ReadonlyMap<string, ReadonlyArray<{ from: string; to: string }>>
  /** Of each area so many days that somebody told as a whole, by its key. */
  told: ReadonlyMap<string, number>
  projects: StudioRuleSetProject[]
  /** What people asked about their own data. Null: no set of this report is a law that gives them this right. */
  requests: RequestsFound | null
  nameOf(id: string | null | undefined): string | null
}

const wrongField = (field: string, message: string): ApiError => new ApiError('validation_failed', message, { details: [{ path: field, message }] })

/** Says what is wrong with a time before anything is read. */
export function checkTime({ from, to }: Pick<StudioRulesPeriodQuery, 'from' | 'to'>, now: number): void {
  if (to < from) throw wrongField('to', 'The last day is before the first one.')
  if (from > dayOf(now + FIRST_HOURS * HOUR_MS)) throw wrongField('from', 'This time is still to come.')
  if (from < dayOf(now - STUDIO_RULES_PERIOD_DAYS_BACK * DAY_MS)) throw wrongField('from', `The numbers of a day are kept for ${STUDIO_RULES_PERIOD_DAYS_BACK} days. Begin later.`)
  if (daysBetween(from, to) > L.days) throw wrongField('to', `A report has ${L.days} days at most. Make two.`)
}

interface CountOptions {
  /** Gets the same rows, for the file with every day. */
  onDays?: ((rows: readonly ProofDayRow[], areas: ReadonlyMap<string, AreaOfPeriod>) => void) | undefined
  /** So many requests of people are read one by one. */
  requests?: number
}
export async function countPeriod(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, ask: StudioRulesPeriodQuery, { onDays, requests: most = L.requestsShown }: CountOptions = {}): Promise<Period> {
  const now = env.now()
  checkTime(ask, now)
  const { from, to, runtime = null } = ask
  const [begins, ends] = [Date.parse(from) - FIRST_HOURS * HOUR_MS, Math.min(now, Date.parse(to) + DAY_MS + LAST_HOURS * HOUR_MS)]
  const over = dayOf(now - (LAST_HOURS + GRACE_HOURS) * HOUR_MS - DAY_MS)
  const lastWhole = over < from ? null : earlier(over, to)

  const last = await signedUntil(tx, new Date(ends))
  if (!last) throw new ApiError('not_found', 'No version of the content rules was signed until the end of this time.')
  const version: Held = { row: last, rules: await rulesOf(env, tx, last) }
  const ids = wantedSets(ask.sets, version)
  const { chains, versions, known } = await versionsBack(env, tx, version, ids, begins)

  const runtimes = await listRuntimes(tx)
  if (runtime !== null && !runtimes.some(({ id }) => id === runtime)) throw new ApiError('not_found', 'There is no such Runtime.')
  const areas = await areasOf(tx, { from, to, runtime, now, runtimes, last: lastWhole ?? dayAfter(from, -1) })
  const days = daysBetween(from, to)
  if (areas.length > L.areas || areas.length * days > L.areaDays) {
    throw wrongField('to', `This would be ${areas.length} areas on ${days} days. A report has ${L.areas} areas and ${L.areaDays} days of areas at most. Choose a shorter time, or one Runtime.`)
  }
  await alsoHeld(env, tx, known, await versionsHeld(tx, { from, to, runtime }, STUDIO_RULE_SETS_LIMITS.versionsBack))

  const projects = await projectsSeen(tx)
  const seen = seenOutside({ now: new Date(ends).toISOString(), areas: [], projects })
  const counts = ids.map((id) => {
    const chain = chains.get(id)!
    const since = chain.oldest!
    const [first, settled] = [later(from, dayOf(since.row.signedAt!.getTime())), later(from, firstWhole(since.row.signedAt!.getTime()))]
    return { id, since, isOlder: chain.isOpen, first, inUse: version.rules.sets![id]!, count: new PeriodCount(periodOf({ set: findLawSet(id), inUse: version.rules.sets![id]!, first, settled, to, areas, since, known, seen })) }
  })
  const byKey = new Map(areas.map((area) => [area.key, area]))
  // the days of which nobody told are the same for every set, but for those before it was in use
  const all = new PeriodCount(periodOf({ set: NO_RULES, inUse: { edition: 1 }, first: from, settled: from, to, areas, since: version, known, seen }))
  const told = new Map<string, number>()
  for await (const rows of proofDays(tx, { from, to, runtime })) {
    for (const { runtimeId, area, ...row } of rows) {
      const day = { ...row, area: `${runtimeId} ${area}` }
      if (!byKey.has(day.area)) continue
      for (const { count } of counts) count.add(day)
      all.add(day)
      if (day.whole) told.set(day.area, (told.get(day.area) ?? 0) + 1)
    }
    onDays?.(rows, byKey)
    // the sums of so many days take a moment, and others wait for an answer too
    await Bun.sleep(0)
  }
  const laws = REQUEST_LAWS.filter((law) => ids.includes(law))
  const requests = laws.length === 0 ? null : await requestsOf(tx, { from, to, runtime, laws, over: lastWhole ?? dayAfter(from, -1), limit: most })
  const names = await namesOf(tx, [...new Set([...namedIn([version.rules]), actor.userId, ...[...versions, ...counts.map(({ since }) => since)].flatMap(({ row: { approvedBy, writtenBy } }) => [approvedBy, ...writtenBy]).filter((id) => id !== null)])])
  return {
    from, to, lastWhole, now, madeBy: actor.userId, organization: { id: tx.orgId, name: (await organizationAndPeople(tx, [])).organization }, runtime: runtimes.find(({ id }) => id === runtime)?.name ?? null, version, versions, areas, projects, told,
    sets: counts.map(({ id, count, ...set }) => ({ id, set: findLawSet(id), ...set, rules: count.rules() })),
    requests, runtimeNames: new Map(runtimes.map(({ id, name }) => [id, name])),
    missing: new Map(areas.map(({ key }) => [key, all.missing(key)])),
    nameOf: (id) => (typeof id === 'string' ? (names.get(id) ?? null) : null),
  }
}

const NO_RULES: LawSet = { ...findLawSet('fair'), rules: [] }

function wantedSets(sets: string | undefined, { row, rules }: Held): LawSetId[] {
  const inUse = setsInUse(rules)
  if (sets === undefined) {
    if (inUse.length === 0) throw new ApiError('not_found', `Version ${row.number} of the content rules, which held at the end of this time, has no ready set.`)
    return inUse
  }
  const asked = [...new Set(sets.split(','))]
  const missing = asked.find((id) => !isLawSetId(id) || !inUse.includes(id))
  if (missing !== undefined) throw new ApiError('not_found', `Version ${row.number} of the content rules, which held at the end of this time, does not have the set "${missing}".`)
  return inUse.filter((id) => asked.includes(id))
}

/** The versions from the one at the end back to the one that held at the beginning, and further back until each set came into use. */
async function versionsBack(env: ReleaseEnv, tx: OrgTx, version: Held, ids: readonly LawSetId[], begins: number) {
  const chains = new Map(ids.map((id) => [id, new Chain(({ rules }) => rules.sets?.[id] !== undefined)]))
  const [versions, known] = [[] as Held[], new Map<number, OrganizationRules>()]
  let heldAtBegin = false
  for (const row of [version.row, ...(await listSigned(tx, version.row.number, STUDIO_RULE_SETS_LIMITS.versionsBack - 1))]) {
    const one = row.id === version.row.id ? version : { row, rules: await rulesOf(env, tx, row) }
    if (!heldAtBegin) {
      versions.push(one)
      known.set(row.number, withSets(one.rules))
    }
    heldAtBegin ||= row.signedAt!.getTime() <= begins
    const isGoingOn = [...chains.values()].map((chain) => chain.look(one)).includes(true)
    if (heldAtBegin && !isGoingOn) break
  }
  return { chains, versions, known }
}

/** An area can hold an older version than any that held in this time. */
async function alsoHeld(env: ReleaseEnv, tx: OrgTx, known: Map<number, OrganizationRules>, numbers: readonly number[]): Promise<void> {
  for (const number of numbers) {
    if (number === 0 || known.has(number)) continue
    const row = await findVersion(tx, number)
    if (row?.state === 'signed') known.set(number, withSets(await rulesOf(env, tx, row)))
  }
}

interface AreasOf {
  from: string
  to: string
  last: string
  runtime: string | null
  now: number
  runtimes: Awaited<ReturnType<typeof listRuntimes>>
}
/** Those that the Runtimes have now, and those that told of a day in this time and are gone since. */
async function areasOf(tx: OrgTx, { from, to, last, runtime, now, runtimes }: AreasOf): Promise<AreaOfPeriod[]> {
  const [now_, told, days, back] = [await areasSeen(tx, now, { seesNames: true }), await toldOfAreas(tx), await areasWithDays(tx, from, to), await saidOfThemselves(tx)]
  const keyOf = (id: string, area: string) => `${id} ${area}`
  const [knownSince, ofDays] = [new Map(told.map((row) => [keyOf(row.runtimeId, row.area), row.knownSince.getTime()])), new Map(days.map((row) => [keyOf(row.runtimeId, row.area), row]))]
  const isKeptBack = (id: string) => back.get(id)?.keepsBack?.has('proofs') ?? false
  const there = now_.flatMap(({ runtime: of, area, facts }): AreaOfPeriod[] => {
    const key = keyOf(of.id, area)
    const [since, first] = [knownSince.get(key), ofDays.get(key)?.first]
    // whoever pairs a Runtime anew cannot make days go away of which nobody told
    const known = since === undefined ? first : first === undefined ? dayOf(since) : earlier(dayOf(since), first)
    // it never said a word of its areas, or it came after this time
    if (known === undefined || known > to) return []
    const settled = since !== undefined && (first === undefined || dayOf(since) < first) ? firstWhole(since) : dayAfter(known)
    return [{ key, runtime: of, area, isThere: true, isKeptBack: isKeptBack(of.id), facts: facts ?? [], known, settled: later(from, settled), last }]
  })
  const [had, tests] = [new Set(there.map(({ key }) => key)), new Set(runtimes.flatMap(({ id, said }) => ('areas' in said ? said.areas.filter(({ isTest }) => isTest).map((area) => keyOf(id, area.id)) : [])))]
  const gone = days.flatMap((row): AreaOfPeriod[] => {
    const key = keyOf(row.runtimeId, row.area)
    const of = runtimes.find(({ id }) => id === row.runtimeId)
    if (row.days === 0 || had.has(key) || tests.has(key) || !of) return []
    return [{ key, runtime: { id: of.id, name: of.name, console: back.get(of.id)?.console ?? null }, area: row.area, isThere: false, isKeptBack: isKeptBack(of.id), facts: [], known: row.first, settled: later(from, dayAfter(row.first)), last: earlier(last, row.last) }]
  })
  const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
  return [...there, ...gone].filter((area) => runtime === null || area.runtime.id === runtime).sort((a, b) => byName.compare(a.runtime.name, b.runtime.name) || byName.compare(a.area, b.area) || (a.key < b.key ? -1 : 1))
}

interface CountOf {
  set: LawSet
  inUse: SetInUse
  first: string
  settled: string
  to: string
  areas: readonly AreaOfPeriod[]
  since: Held
  known: ReadonlyMap<number, OrganizationRules>
  seen: SeenOutside
}
function periodOf({ set, inUse, first, settled, to, areas, since, known, seen }: CountOf) {
  const kept = new Map<string, boolean | null>()
  const keepsIn = (number: number, rule: LawRule): boolean | null => {
    if (number === 0) return false
    const key = `${number} ${rule.id}`
    const before = kept.get(key)
    if (before !== undefined) return before
    const holds = known.get(number)
    const is = holds === undefined ? null : rule.held.by === 'texts' && keeps(holds, rule.held.adds)
    kept.set(key, is)
    return is
  }
  return {
    set, answers: inUse.answers, firstVersion: since.row.number, keepsIn, seen,
    areas: areas.flatMap((area): PeriodArea[] => {
      const begins = later(first, area.known)
      return begins > to ? [] : [{ area: area.key, from: begins, settled: later(settled, area.settled), last: area.last }]
    }),
  }
}
