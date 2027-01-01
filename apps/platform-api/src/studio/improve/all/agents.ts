/**
 * The findings of all agents of an organisation on one page (EVA-8, docs/agents/improve.md#all-agents): each agent that does real work, how many of its
 * findings wait and how bad they are, how judges marked its runs, and when its work is looked at. The agents are those of `../../agents/service.ts`, so
 * nobody sees one here, and no number counts one, whose project they may not see. An agent that is gone stays on the page as long as it has a finding.
 */
import { takesOrder } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import {
  ownerKey, STUDIO_ALL_FINDINGS_LIMITS as L, type StudioAgentOfFindings, type StudioBySeverity, type StudioFindingsAgents, type StudioFindingsAgentsQuery, type StudioFindingsOnly, type StudioFindingsPlace, type StudioOwner,
} from '@nexgile/platform-client'
import { findAgents, folded, holdsWords, ORDER, type AgentFound } from '../../agents/service.ts'
import { daysAgo, ownerOf, placeKey, toldOf, type Told } from '../../registry/list.ts'
import * as registry from '../../registry/store.ts'
import { listRuntimes, stateOf, type RuntimeRow } from '../../runtimes/store.ts'
import { todayOf } from '../days.ts'
import { limitsOf } from '../limits-store.ts'
import { limitJson } from '../watches.ts'
import * as db from './agents-store.ts'
import { byWorst } from './worst.ts'

const NONE: StudioBySeverity = { critical: 0, high: 0, medium: 0, low: 0 }
const keyOf = ({ projectId, agent }: { projectId: string; agent: string | null }): string => `${projectId} ${agent ?? ''}`
const spot = ({ runtimeId, area }: { runtimeId: string; area: string }): string => `${runtimeId} ${area}`

/** The areas with real work that let their work be used to improve an agent: an area for tests of a connected Runtime names them, and the Runtime takes such orders. */
function opened(runtimes: readonly RuntimeRow[]): Set<string> {
  return new Set(runtimes.flatMap(({ id, publicKey, said }) =>
    publicKey !== null && 'areas' in said && takesOrder(said.takes, 'improve') ? said.areas.flatMap(({ isTest, improves }) => (isTest ? (improves ?? []).map((area) => spot({ runtimeId: id, area })) : [])) : []))
}

interface Line extends Omit<StudioAgentOfFindings, 'marks' | 'runs' | 'places' | 'morePlaces'> {
  key: string
  words: string
  units: string[]
  owned: string
  found: AgentFound | undefined
  /** `<runtime> <area>` */
  spots: Set<string>
}

interface Everything {
  lines: Line[]
  told: Told
  watches: Map<string, db.WatchedPlace>
  looks: Map<string, Date>
  open: Set<string>
  reading: number
}

type Env = { now(): number }

async function everything(env: Env, tx: OrgTx, reader: string, { severity, kind, timeZone }: Pick<StudioFindingsAgentsQuery, 'severity' | 'kind' | 'timeZone'>): Promise<Everything> {
  const now = env.now()
  const today = todayOf(env, timeZone)
  const runtimes = await listRuntimes(tx)
  const { agents, waiting } = await findAgents(tx, runtimes)
  const projects = new Map((await db.projectsWithUnits(tx)).map((one) => [one.id, one]))
  const notes = new Map((await registry.listNotes(tx)).map((note) => [keyOf(note), note]))
  const told = toldOf(agents, await registry.projectsOfPackages(tx), { runtimes, works: await registry.worksSince(tx, daysAgo(now, L.days)), heard: await registry.heardOfAgents(tx) })
  const watches = await db.allWatches(tx)
  const looks = new Map((await db.looksByHand(tx)).map((one) => [`${keyOf(one)} ${spot(one)}`, one.at]))

  const lines = new Map<string, Line>()
  const found = new Map(agents.map((one) => [keyOf({ projectId: one.item.project.id, agent: one.item.id }), one]))
  const lineOf = (projectId: string, agent: string | null): Line | null => {
    const key = keyOf({ projectId, agent })
    const there = lines.get(key)
    if (there) return there
    const project = projects.get(projectId)
    // somebody can make or delete a project between two looks into the database: it stands in the next answer, or in none
    if (!project) return null
    const one = found.get(key)
    const note = notes.get(key)
    const owner = note ? ownerOf(note) : null
    const line: Line = {
      key, found: one, units: project.units, owner, owned: ownerKey(owner), spots: new Set(), words: folded([one?.item.title ?? '', agent ?? '', project.title].join('\n')),
      project: { id: project.id, title: project.title }, unit: project.unitId === null ? null : { id: project.unitId, name: project.unitName! },
      agent, title: one?.item.title ?? null, isThere: agent === null || one?.item.inNewest === true, open: { ...NONE }, back: 0, proposals: 0, needs: 0, late: 0, mine: 0,
    }
    lines.set(key, line)
    return line
  }
  for (const { item, at } of agents) {
    const places = at.filter(({ isTest }) => !isTest)
    if (places.length === 0) continue
    const line = lineOf(item.project.id, item.id)
    for (const { runtime, area } of places) line?.spots.add(spot({ runtimeId: runtime.id, area }))
  }
  for (const watch of watches) lineOf(watch.projectId, watch.agent)?.spots.add(spot(watch))
  for (const one of await db.agentsWithFindings(tx)) lineOf(one.projectId, one.agent)?.spots.add(spot(one))
  for (const { projectId, agent, severity: how, n, back, proposals, needs, late, mine } of await db.openFindings(tx, { severity, kind, reader, today })) {
    const line = lineOf(projectId, agent)
    if (!line) continue
    line.open[how] += n
    line.back += back
    line.proposals += proposals
    line.needs += needs
    line.late += late
    line.mine += mine
  }
  return { lines: [...lines.values()], told, watches: new Map(watches.map((one) => [`${keyOf(one)} ${spot(one)}`, one])), looks, open: opened(runtimes), reading: waiting }
}

const countOf = ({ open: { critical, high, medium, low } }: Pick<Line, 'open'>): number => critical + high + medium + low
const ONLY: Record<StudioFindingsOnly, (line: Line) => number> = {
  open: countOf, critical: ({ open }) => open.critical, proposals: ({ proposals }) => proposals, back: ({ back }) => back, mine: ({ mine }) => mine, late: ({ late }) => late,
}

function placesOf({ told, watches, looks, open }: Everything, line: Line, now: number): StudioFindingsPlace[] {
  const versions = new Map((line.found?.at ?? []).map((place) => [spot({ runtimeId: place.runtime.id, area: place.area }), place.version]))
  return [...line.spots].flatMap((at): StudioFindingsPlace[] => {
    const [runtimeId, area] = [at.slice(0, at.indexOf(' ')), at.slice(at.indexOf(' ') + 1)]
    const runtime = told.runtimes.get(runtimeId)
    if (!runtime) return []
    const watch = watches.get(`${line.key} ${at}`)
    const last = [watch?.lookedAt, looks.get(`${line.key} ${at}`), looks.get(`${keyOf({ projectId: line.project.id, agent: null })} ${at}`)].reduce<Date | null>((max, one) => (one && (!max || one > max) ? one : max), null)
    const version = versions.get(at) ?? null
    return [{
      runtime: { id: runtime.id, name: runtime.name }, area, version, lookedAt: last?.toISOString() ?? null,
      silentSince: stateOf(runtime, now) === 'connected' ? null : ((runtime.lastSeenAt ?? runtime.pairedAt ?? runtime.createdAt).toISOString()),
      canLook: line.agent !== null && line.isThere && version !== null && open.has(at),
      look: watch ? { isOn: watch.isOn, every: watch.every, afterLow: watch.afterLow, proposeFrom: watch.proposeFrom, nextAt: watch.nextAt?.toISOString() ?? null, isLooking: watch.isLooking, problem: watch.problem, limitId: watch.limitId } : null,
    }]
  }).sort((a, b) => Number(b.look?.isOn ?? false) - Number(a.look?.isOn ?? false) || ORDER.compare(a.runtime.name, b.runtime.name) || ORDER.compare(a.area, b.area))
}

/** The mean of each day over all places that tell it. Null: none does. */
function marksIn(rows: readonly db.MarksRow[]): StudioAgentOfFindings['marks'] {
  if (rows.length === 0) return null
  const days = new Map<string, { judged: number; sum: number }>()
  for (const { day, judged, sum } of rows) {
    const one = days.get(day) ?? { judged: 0, sum: 0 }
    days.set(day, { judged: one.judged + judged, sum: one.sum + sum })
  }
  return [...days].filter(([, { judged }]) => judged > 0).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-(L.days + 1)).map(([day, { judged, sum }]) => ({ day, judged, mean: Math.round((sum / judged) * 100) / 100 }))
}

/** The one that is chosen stands there whatever else has to go, because the page says its name. */
function byName<T>(items: Iterable<readonly [string, T]>, name: (one: T) => string, chosen: string | undefined): T[] {
  const all = [...new Map(items)].sort(([, a], [, b]) => ORDER.compare(name(a), name(b)))
  const shown = all.slice(0, L.choices)
  const now = chosen === undefined || shown.some(([key]) => key === chosen) ? undefined : all.find(([key]) => key === chosen)
  return [...(now ? [now, ...shown.slice(0, -1)] : shown)].map(([, one]) => one)
}

export async function agentsOfFindings(env: Env, tx: OrgTx, reader: string, { q = '', unitId, projectId, owner, severity, kind, only, after, timeZone }: StudioFindingsAgentsQuery): Promise<StudioFindingsAgents> {
  const all = await everything(env, tx, reader, { severity, kind, timeZone })
  const holds = holdsWords(q)
  const chosen = all.lines.filter((line) =>
    (q === '' || holds(line.words)) && (unitId === undefined || line.units.includes(unitId)) && (projectId === undefined || line.project.id === projectId) && (owner === undefined || line.owned === owner)
    // whoever asks for a kind or for how bad it is wants the agents that have such a finding
    && ((severity === undefined && kind === undefined) || countOf(line) > 0))
  const sum = (of: (line: Line) => number): number => chosen.reduce((n, line) => n + of(line), 0)
  const those = (only === undefined ? chosen : chosen.filter((line) => ONLY[only](line) > 0)).sort(byWorst)
  const page = those.slice(after, after + L.page)

  const { told, lines } = all
  const runtimes = [...told.runtimes.keys()]
  const limits = await limitsOf(tx, [...new Set([...all.watches.values()].flatMap(({ limitId }) => limitId ?? []))], new Date(env.now()))
  const marks = Map.groupBy(page.length === 0 ? [] : await db.marksOf(tx, [...new Set(page.flatMap(({ agent }) => agent ?? []))], runtimes, daysAgo(env.now(), L.days)), placeKey)
  return {
    agents: page.map((line) => {
      const { key, words: _w, units: _u, owned: _o, found: _f, spots: _s, ...says } = line
      const places = placesOf(all, line, env.now())
      const heard = told.placesOf.get(key) ?? []
      return {
        ...says, places: places.slice(0, L.places), morePlaces: Math.max(0, places.length - L.places), marks: marksIn(heard.flatMap((place) => marks.get(place) ?? [])),
        runs: heard.length === 0 ? null : heard.reduce((n, place) => n + (told.works.get(place)?.runs ?? 0), 0),
      }
    }),
    next: after + L.page < those.length ? after + L.page : null,
    total: those.length, all: lines.length, reading: all.reading,
    counts: { open: sum(ONLY.open), critical: sum(ONLY.critical), proposals: sum(ONLY.proposals), back: sum(ONLY.back), mine: sum(ONLY.mine), late: sum(ONLY.late) },
    units: byName(lines.flatMap(({ unit }) => (unit ? [[unit.id, unit] as const] : [])), ({ name }) => name, unitId),
    projects: byName(lines.map(({ project }) => [project.id, project] as const), ({ title }) => title, projectId),
    owners: byName(lines.flatMap(({ owner: one, owned }): Array<readonly [string, StudioOwner]> => (one ? [[owned, one]] : [])), ({ name }) => name ?? '', owner),
    hasNobody: lines.some(({ owner: one }) => one === null),
    limits: [...limits.values()].sort((a, b) => b.agents - a.agents || (a.id < b.id ? -1 : 1)).slice(0, L.limits).map(limitJson),
  }
}
