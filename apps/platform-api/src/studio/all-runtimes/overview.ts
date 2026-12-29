/**
 * The page over all Runtimes of an organisation (OBS-5, docs/agents/all-runtimes.md). It puts together what the Runtimes told (`../runtimes`),
 * the agents with those who answer for them (`../agents`, `../registry`), the releases, and the content rules. Every part of it is read as the
 * person who asks, so each sum is of what that person may see.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_ALL_RUNTIMES_LIMITS as L, type StudioAgentOfNobody, type StudioAllRuntimes, type StudioAllRuntimesSums, type StudioAreaBudget, type StudioAreaLine, type StudioOwner, type StudioPackageBehind,
  type StudioRulesBehind, type StudioTold,
} from '@nexgile/platform-client'
import { findAgents, type AgentFound } from '../agents/service.ts'
import { reachOf } from '../content-rules/reach.ts'
import { newestSigned } from '../content-rules/store.ts'
import { micro, ownerOf, usd } from '../registry/list.ts'
import { heardOfAgents, listNotes, projectsOfPackages, type HeardRow } from '../registry/store.ts'
import { listRuntimes, stateOf, type Hidden, type RuntimeRow } from '../runtimes/store.ts'
import { unitOfThing } from '../units/store.ts'
import * as db from './store.ts'

const DAY_MS = 86_400_000
const day = (at: number): string => new Date(at).toISOString().slice(0, 10)
/** The day has begun already in the areas east of us, as on the page of one Runtime (`studio.runtimes.numbers`). */
const EASTERNMOST_MS = 14 * 3_600_000

const known = <T>(value: T): StudioTold<T> => ({ value, why: null })
const NOT_KNOWN = { value: null, why: 'not_known' } as const
const KEPT_BACK = { value: null, why: 'kept_back' } as const
const NONE = { value: null, why: null } as const

const areaKey = (runtimeId: string, area: string): string => `${runtimeId} ${area}`
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** The mean with two digits after the point. */
const meanOf = (sum: string, count: number): string => String(Math.round((Number(sum) / count) * 100) / 100)

interface Place {
  row: RuntimeRow
  area: string | null
  isTest: boolean
  isGone: boolean
}

/** Every area that a Runtime has, but those for tests, and every other one that did something in these days. */
function placesOf(runtimes: readonly RuntimeRow[], did: readonly db.AreaRow[]): Place[] {
  const didIn = Map.groupBy(did, ({ runtimeId }) => runtimeId)
  return runtimes.flatMap((row): Place[] => {
    const said = 'areas' in row.said ? row.said.areas : []
    const ids = new Set(said.map(({ id }) => id))
    const worked = new Set((didIn.get(row.id) ?? []).map(({ area }) => area))
    const places: Place[] = [
      ...said.filter(({ id, isTest }) => !isTest || worked.has(id)).map(({ id, isTest }) => ({ row, area: id, isTest, isGone: false })),
      ...[...worked].filter((area) => !ids.has(area)).map((area) => ({ row, area, isTest: false, isGone: true })),
    ]
    return places.length > 0 ? places.sort((a, b) => byName.compare(a.area!, b.area!)) : [{ row, area: null, isTest: false, isGone: false }]
  })
}

/** Who answers for the agents of an area, whoever answers for the most of them first. */
function ownersOf(owners: readonly (StudioOwner | null)[]): Pick<StudioAreaLine, 'owners' | 'moreOwners'> {
  const counted = new Map<string, { owner: StudioOwner; n: number }>()
  for (const owner of owners) {
    if (!owner) continue
    const key = owner.kind === 'person' ? owner.id : `role ${owner.name}`
    counted.set(key, { owner, n: (counted.get(key)?.n ?? 0) + 1 })
  }
  const all = [...counted.values()].sort((a, b) => b.n - a.n || byName.compare(a.owner.name ?? '', b.owner.name ?? '')).map(({ owner }) => owner)
  return { owners: all.slice(0, L.owners), moreOwners: Math.max(0, all.length - L.owners) }
}

const addUp = <T>(lines: readonly StudioAreaLine[], of: (line: StudioAreaLine) => StudioTold<T>, add: (values: T[]) => T): { value: T | null; without: number } => {
  const values = lines.flatMap((line) => of(line).value ?? [])
  return { value: values.length > 0 || lines.length === 0 ? add(values as T[]) : null, without: lines.length - values.length }
}
const count = (values: readonly number[]): number => values.reduce((sum, one) => sum + one, 0)
const money = (values: readonly string[]): string => usd(values.reduce((sum, one) => sum + micro(one), 0n))

function budgetsOf(lines: readonly StudioAreaLine[]): StudioAllRuntimesSums['budgets'] {
  const all = lines.flatMap(({ budget }) => budget.value ?? [])
  return (['month', 'week', 'day'] as const).flatMap((per) => {
    const some = all.filter((one) => one.per === per)
    return some.length === 0 ? [] : [{ per, areas: some.length, usedUsd: money(some.map(({ usedUsd }) => usedUsd)), mostUsd: money(some.map(({ mostUsd }) => mostUsd)) }]
  })
}

/** An agent of a package that Studio did not release, with the places where it works: a Runtime tells them. */
type AgentOutside = Pick<StudioAgentOfNobody, 'id' | 'package'> & { places: StudioAgentOfNobody['places'] }
function agentsOutside(runtimes: readonly RuntimeRow[], heard: ReadonlyMap<string, readonly HeardRow[]>, releasedAt: ReadonlyMap<string, number>, isOwned: (packageName: string, agent: string) => boolean): AgentOutside[] {
  const found = new Map<string, AgentOutside>()
  for (const row of runtimes) {
    if (row.takenBackAt || !('areas' in row.said)) continue
    for (const { id: area, isTest, active } of row.said.areas) {
      const outside = new Set(active.filter(({ digest }) => !releasedAt.has(digest)).map((one) => one.package))
      for (const told of isTest ? [] : heard.get(areaKey(row.id, area)) ?? []) {
        if (!outside.has(told.package) || isOwned(told.package, told.agent)) continue
        const key = `${told.package} ${told.agent}`
        const one = found.get(key) ?? { id: told.agent, package: told.package, places: [] }
        one.places.push({ runtime: { id: row.id, name: row.name }, area })
        found.set(key, one)
      }
    }
  }
  return [...found.values()]
}

const placesFirst = (places: StudioAgentOfNobody['places']): Pick<StudioAgentOfNobody, 'places' | 'morePlaces'> => {
  const all = places.toSorted((a, b) => byName.compare(a.runtime.name, b.runtime.name) || byName.compare(a.area, b.area))
  return { places: all.slice(0, L.places), morePlaces: Math.max(0, all.length - L.places) }
}

/** Agents with real work for which nobody answers. */
function agentsOfNobody(agents: readonly AgentFound[], outside: readonly AgentOutside[], owned: ReadonlySet<string>, releases: readonly db.NewestRelease[]): StudioAgentOfNobody[] {
  const last = new Map(releases.map((release) => [release.projectId, release]))
  const ofProjects = agents.filter(({ item }) => item.stage === 'works' && !owned.has(`${item.project.id} ${item.id}`))
    .map(({ item, at }): StudioAgentOfNobody => {
      const places = at.filter(({ isTest }) => !isTest)
      const release = last.get(item.project.id)
      return {
        project: { id: item.project.id, title: item.project.title }, package: places[0]?.package ?? release?.package ?? item.id, id: item.id, title: item.title,
        ...placesFirst(places.map(({ runtime, area }) => ({ runtime, area }))),
        lastRelease: release ? { version: release.version, at: release.at.toISOString(), by: release.by === null ? null : { id: release.by, name: release.byName?.slice(0, 200) ?? null }, hasLeft: release.hasLeft } : null,
      }
    })
  return [...ofProjects, ...outside.map(({ places, ...one }): StudioAgentOfNobody => ({ project: null, ...one, title: null, ...placesFirst(places), lastRelease: null }))]
    .sort((a, b) => byName.compare(a.title ?? a.id, b.title ?? b.id) || byName.compare(a.project?.title ?? a.package, b.project?.title ?? b.package))
}

/** Packages of which an area runs an older release than the newest one for real work. Areas for tests are left out: they try what comes. */
function packagesBehind(runtimes: readonly RuntimeRow[], releases: readonly db.NewestRelease[], releasedAt: ReadonlyMap<string, number>): StudioPackageBehind[] {
  const newest = new Map(releases.map((release) => [release.package, release]))
  const active = runtimes.flatMap((row) => (row.takenBackAt || !('areas' in row.said) ? [] : row.said.areas.filter(({ isTest }) => !isTest).flatMap((area) => area.active.map((one) => ({ ...one, runtime: { id: row.id, name: row.name }, area: area.id })))))
  const others = active.filter((one) => (newest.get(one.package)?.digest ?? one.digest) !== one.digest)
  const older = others.filter((one) => {
    const [release, at] = [newest.get(one.package)!, releasedAt.get(one.digest)]
    // one that somebody made without Studio has only its number
    return at === undefined ? Bun.semver.order(one.version, release.version) < 0 : at < release.at.getTime()
  })
  return [...Map.groupBy(older, (one) => one.package)].map(([named, places]) => {
    const release = newest.get(named)!
    return {
      project: { id: release.projectId, title: release.title }, package: named, newest: release.version, newestAt: release.at.toISOString(),
      places: places.slice(0, L.places).map(({ runtime, area, version }) => ({ runtime, area, version })), morePlaces: Math.max(0, places.length - L.places),
    }
  }).sort((a, b) => byName.compare(a.project.title, b.project.title))
}

async function rulesBehind(tx: OrgTx, runtimes: readonly RuntimeRow[], now: number): Promise<StudioRulesBehind | null> {
  const newest = await newestSigned(tx)
  if (!newest) return null
  const old = runtimes.flatMap((row) => reachOf(row, newest, now) ?? []).filter(({ reach }) => reach !== 'holds')
  return old.length === 0 ? null : { newest: newest.number, runtimes: old.slice(0, L.places).map(({ id, name, number }) => ({ id, name, number })), more: Math.max(0, old.length - L.places) }
}

export interface Range {
  days: number
  now: number
}

export async function readAllRuntimes(tx: OrgTx, hidden: Hidden, { days, now }: Range): Promise<StudioAllRuntimes> {
  const [from, to] = [day(now - (days - 1) * DAY_MS), day(now + EASTERNMOST_MS)]
  const runtimes = await listRuntimes(tx)
  const ids = runtimes.map(({ id }) => id)
  const did = await db.areasBetween(tx, ids, from, to, hidden)
  const [didIn, nowIn, ofThemselves] = [new Map(did.map((row) => [areaKey(row.runtimeId, row.area), row])), new Map((await db.areasNow(tx)).map((row) => [areaKey(row.runtimeId, row.area), row])), await db.saidOfThemselves(tx)]
  const { agents, waiting: reading } = await findAgents(tx, runtimes)
  const releases = await db.newestReleases(tx)
  const releasedAt = await db.releasedAt(tx, [...new Set(runtimes.flatMap(({ said }) => ('areas' in said ? said.areas.flatMap(({ active }) => active.map(({ digest }) => digest)) : [])))])

  // who answers for which agent, and which agents stand where: those that Studio released, and those that the Runtime tells of
  const owners = new Map((await listNotes(tx)).flatMap((note) => { const owner = ownerOf(note); return owner ? [[`${note.projectId} ${note.agent}`, owner] as const] : [] }))
  const heard = Map.groupBy((await heardOfAgents(tx)).filter((row) => !hidden.packages.has(row.package)), ({ runtimeId, area }) => areaKey(runtimeId, area))
  const projectOf = new Map((await projectsOfPackages(tx)).map((one) => [one.package, one.projectId]))
  const standing = new Map<string, Map<string, StudioOwner | null>>()
  for (const { item, at } of agents) {
    for (const place of at) {
      const key = areaKey(place.runtime.id, place.area)
      const there = standing.get(key) ?? new Map<string, StudioOwner | null>()
      standing.set(key, there.set(`${place.package} ${item.id}`, owners.get(`${item.project.id} ${item.id}`) ?? null))
    }
  }

  const lines = placesOf(runtimes, did).map(({ row, area, isTest, isGone }): StudioAreaLine => {
    const state = stateOf(row, now)
    const { keepsBack: kept, console } = ofThemselves.get(row.id) ?? { keepsBack: null, console: null }
    const key = areaKey(row.id, area ?? '')
    const [use, here] = [didIn.get(key), nowIn.get(key)]
    const isConnected = state === 'connected' || state === 'silent'
    const number = <T>(name: string, isKept: boolean | undefined, value: T): StudioTold<T> => (area === null ? NOT_KNOWN : isKept || kept?.has(name) ? KEPT_BACK : known(value))
    const said = <T>(name: string, value: StudioTold<T>): StudioTold<T> => (kept === null || area === null || isGone || !isConnected ? NOT_KNOWN : kept.has(name) ? KEPT_BACK : value)
    const judged = use?.judged ?? null
    const quality: StudioTold<string> = area === null ? NOT_KNOWN : use?.noQuality || kept?.has('quality') ? KEPT_BACK : judged === null ? (kept === null ? NOT_KNOWN : NONE) : judged === 0 ? NONE : known(meanOf(use!.scoreSum!, judged))
    return {
      runtime: { id: row.id, name: row.name, state, console: isConnected ? console : null }, heardAt: row.lastSeenAt?.toISOString() ?? null, isClockWrong: row.clockWrongAt !== null, unit: unitOfThing(row).unit ?? null, area, isTest, isGone,
      ...agentsIn({ area, isGone, row, there: standing.get(key), told: heard.get(key), kept, releasedAt, hidden, projectOf, owners, since: Date.parse(from) }),
      runs: number('runs', use?.noRuns, use?.runs ?? 0), failed: number('failed', use?.noFailed, use?.failed ?? 0), costUsd: number('cost', use?.noCost, use?.costUsd ?? '0'),
      quality: { ...quality, judged: quality.value === null ? 0 : judged! },
      waiting: said('waiting', here?.waiting == null ? NOT_KNOWN : known({ runs: here.waiting, since: here.since?.toISOString() ?? null })),
      budget: said<StudioAreaBudget>('budget', here ? { value: here.budget, why: null } : NOT_KNOWN),
    }
  })

  const outside = agentsOutside(runtimes, heard, releasedAt, (name, agent) => owners.has(`${projectOf.get(name)} ${agent}`))
  const nobody = agentsOfNobody(agents, outside, new Set(owners.keys()), releases)
  const behind = packagesBehind(runtimes, releases, releasedAt)
  const states = runtimes.map((row) => stateOf(row, now))
  return {
    // where the next day has begun already, it counts
    from, to: did.reduce((last, { lastDay }) => (lastDay > last ? lastDay : last), day(now)),
    sums: {
      runtimes: runtimes.length, notReached: states.filter((state) => state === 'silent').length, notConnected: states.filter((state) => state === 'waiting' || state === 'taken_back').length,
      agents: addUp(lines.filter(({ isTest, isGone }) => !isTest && !isGone), ({ agents: n }) => n, count), newAgents: count(lines.filter(({ isTest }) => !isTest).map(({ newAgents }) => newAgents)),
      runs: addUp(lines, ({ runs }) => runs, count), failed: addUp(lines, ({ failed }) => failed, count), costUsd: addUp(lines, ({ costUsd }) => costUsd, money),
      budgets: budgetsOf(lines), compared: await compared(tx, ids, hidden, { days, now }),
    },
    lines: lines.slice(0, L.lines), moreLines: Math.max(0, lines.length - L.lines),
    nobody: nobody.slice(0, L.named), moreNobody: Math.max(0, nobody.length - L.named),
    behind: behind.slice(0, L.named), moreBehind: Math.max(0, behind.length - L.named),
    rulesBehind: await rulesBehind(tx, runtimes, now), reading,
  }
}

interface AgentsOf {
  area: string | null
  isGone: boolean
  row: RuntimeRow
  there: ReadonlyMap<string, StudioOwner | null> | undefined
  told: readonly HeardRow[] | undefined
  kept: ReadonlySet<string> | null
  releasedAt: ReadonlyMap<string, number>
  hidden: Hidden
  projectOf: ReadonlyMap<string, string>
  owners: ReadonlyMap<string, StudioOwner>
  since: number
}

/** The agents of one area. Of a package that Studio did not release only the Runtime can tell them. */
function agentsIn({ area, isGone, row, there = new Map(), told = [], kept, releasedAt, hidden, projectOf, owners, since }: AgentsOf): Pick<StudioAreaLine, 'agents' | 'newAgents' | 'owners' | 'moreOwners'> {
  if (area === null || isGone || row.takenBackAt) return { agents: NOT_KNOWN, newAgents: 0, owners: [], moreOwners: 0 }
  const active = ('areas' in row.said ? (row.said.areas.find(({ id }) => id === area)?.active ?? []) : []).filter((one) => !hidden.packages.has(one.package))
  const packages = new Set(active.map((one) => one.package))
  const all = new Map(there)
  for (const one of told) {
    if (!packages.has(one.package)) continue
    const project = projectOf.get(one.package)
    if (!all.has(`${one.package} ${one.agent}`)) all.set(`${one.package} ${one.agent}`, (project && owners.get(`${project} ${one.agent}`)) || null)
  }
  const keepsAgents = kept?.has('agents') ?? false
  const withAgents = new Set([...all.keys()].map((key) => key.split(' ')[0]!))
  // what Studio released it knows, and of the rest a Runtime of today tells every agent
  const isWhole = (kept !== null && !keepsAgents) || active.every((one) => releasedAt.has(one.digest) || withAgents.has(one.package))
  return {
    agents: isWhole ? known(all.size) : keepsAgents ? KEPT_BACK : NOT_KNOWN,
    newAgents: told.filter((one) => packages.has(one.package) && one.knownSince.getTime() >= since).length, ...ownersOf([...all.values()]),
  }
}

/** Whole days alone, as many as were asked for up to yesterday, and as many before them. */
async function compared(tx: OrgTx, runtimes: readonly string[], hidden: Hidden, { days, now }: Range): Promise<StudioAllRuntimesSums['compared']> {
  const of = async (last: number) => {
    const [from, to] = [day(now - (last + days - 1) * DAY_MS), day(now - last * DAY_MS)]
    const { lines, ...total } = await db.totalBetween(tx, runtimes, from, to, hidden)
    return { lines, total: { from, to, ...total } }
  }
  const [last, before] = [await of(1), await of(1 + days)]
  return { now: last.total, before: before.lines === 0 ? null : before.total }
}
