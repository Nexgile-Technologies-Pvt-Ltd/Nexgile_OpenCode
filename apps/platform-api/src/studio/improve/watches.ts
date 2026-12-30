/**
 * How often the real work of an agent is looked at by itself, and how much that may cost in a month (EVA-7, docs/agents/improve.md): what a person or a
 * program sets. Nothing is on until somebody turns it on. looking.ts does what is set here.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioWatch, StudioWatchList, StudioWatchSet } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { titleIn } from './findings-store.ts'
import { packageNameOf, placesOf } from './store.ts'
import * as db from './watches-store.ts'

type Now = { now(): number }

/** What the page offers for an agent that nobody has set yet. */
const OFFERED: Pick<StudioWatch, 'isOn' | 'every' | 'afterLow' | 'monthUsd' | 'proposeFrom' | 'timeZone'> = { isOn: false, every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC' }

export const watchJson = (row: db.WatchRow): StudioWatch => ({
  runtime: { id: row.runtimeId, name: row.runtimeName }, area: row.area, agent: row.agent, agentTitle: titleIn(row.agentTitle), isOn: row.isOn, every: row.every, afterLow: row.afterLow, monthUsd: row.monthUsd, proposeFrom: row.proposeFrom,
  timeZone: row.timeZone, version: row.version, spentUsd: row.spentUsd, nextAt: row.nextAt?.toISOString() ?? null, lookedAt: row.lookedAt?.toISOString() ?? null, isLooking: row.isLooking, problem: row.problem,
  setBy: person(row.setBy, row.setByName),
})
const offered = (runtime: StudioWatch['runtime'], area: string, { agent, title }: db.AgentOfProject): StudioWatch =>
  ({ runtime, area, agent, agentTitle: titleIn(title), ...OFFERED, version: 0, spentUsd: '0', nextAt: null, lookedAt: null, isLooking: false, problem: null, setBy: null })

/** Each agent of the project, in each area with real work that lets its work be used, whether somebody has set something there or not. */
export async function listWatches(env: Now, tx: OrgTx, projectId: string): Promise<StudioWatchList> {
  await openProject(tx, projectId)
  const name = await packageNameOf(tx, projectId)
  const rows = await db.listWatches(tx, projectId, new Date(env.now()))
  const places = (await placesOf(env, tx, name)).filter(({ hasPackage }) => hasPackage)
  const isSet = new Set(rows.map(({ runtimeId, area, agent }) => `${runtimeId} ${area} ${agent}`))
  const others = (await db.agentsOf(tx, projectId)).flatMap((agent) =>
    places.filter(({ runtimeId, area }) => !isSet.has(`${runtimeId} ${area} ${agent.agent}`)).map((place) => offered({ id: place.runtimeId, name: place.name }, place.area, agent)))
  return { watches: [...rows.map(watchJson), ...others].sort((a, b) => a.agent.localeCompare(b.agent) || a.runtime.name.localeCompare(b.runtime.name) || a.area.localeCompare(b.area)) }
}

/** What is set for an agent of a finding, or what the page offers. */
export async function watchOf(env: Now, tx: OrgTx, place: db.WatchPlace): Promise<StudioWatch | null> {
  const row = await db.findWatch(tx, place, new Date(env.now()))
  if (row) return watchJson(row)
  const there = (await placesOf(env, tx, null)).find(({ runtimeId, area }) => runtimeId === place.runtimeId && area === place.area)
  return there ? offered({ id: there.runtimeId, name: there.name }, place.area, (await db.agentsOf(tx, place.projectId)).find(({ agent }) => agent === place.agent) ?? { agent: place.agent, title: null }) : null
}

const isTimeZone = (name: string): boolean => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone !== ''
  } catch {
    return false
  }
}
const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

export async function setWatch(env: Now & { audit: AuditSink }, tx: OrgTx, actor: StudioActor, projectId: string, { version, ...set }: StudioWatchSet): Promise<StudioWatch> {
  await openProject(tx, projectId)
  const now = new Date(env.now())
  const place = { projectId, runtimeId: set.runtimeId, area: set.area, agent: set.agent }
  const name = await packageNameOf(tx, projectId)
  if (name === null) throw new ApiError('conflict', 'This project does not say the name of its package, so nobody knows which work is its own. Write "name" into "agent-package.yaml".', { details: { reason: 'no_package' } })
  const before = await db.findWatch(tx, place, now)
  // to turn it off is always possible, also when the agent or the area is gone
  if (set.isOn || !before) {
    if (!(await db.agentsOf(tx, projectId)).some(({ agent }) => agent === set.agent)) throw wrong('agent', `This project has no agent "${set.agent}".`)
    if (!(await placesOf(env, tx, name)).some(({ runtimeId, area }) => runtimeId === set.runtimeId && area === set.area)) {
      throw new ApiError('conflict', `This Runtime does not let the work of the area "${set.area}" be used to improve an agent. An administrator of the area allows it with the setting "improvesIn".`, { details: { reason: 'not_allowed' } })
    }
  }
  if (!isTimeZone(set.timeZone) || !(await db.knowsTimeZone(tx, set.timeZone))) throw wrong('timeZone', 'is a time zone, such as "Europe/Berlin"')
  const isSame = (row: db.WatchRow | null) =>
    row !== null && row.version >= version && (Object.keys(OFFERED) as Array<keyof typeof OFFERED>).every((key) => (key === 'monthUsd' ? Number(row[key]) === Number(set[key]) : row[key] === set[key]))
  if (isSame(before)) return watchJson(before!)
  // turned on now, or the money that was used up is more now: nobody waits until the morning to see whether it works
  const isNow = set.isOn && (!before?.isOn || (before.problem !== null && Number(set.monthUsd) >= Number(before.monthUsd)))
  const id = (before?.version ?? 0) === version ? await db.putWatch(tx, { ...place, package: name, ...set, by: actor.userId, now, isNow }, version) : null
  if (id === null) {
    // pressed twice: the same is set once
    const there = await db.findWatch(tx, place, now)
    if (isSame(there)) return watchJson(there!)
    throw new ApiError('conflict', 'Somebody else has set this in the meantime. Look at it again.', { details: { reason: 'changed' } })
  }
  await env.audit.record({
    orgId: tx.orgId, actor: actor.audit, action: 'studio.watch.set', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta,
    details: { runtimeId: set.runtimeId, area: set.area, agent: set.agent, isOn: set.isOn, every: set.every, afterLow: set.afterLow, monthUsd: set.monthUsd, proposeFrom: set.proposeFrom },
  }, tx)
  return watchJson((await db.readWatch(tx, id, now))!)
}
