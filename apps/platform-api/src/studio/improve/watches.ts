/**
 * How often the real work of an agent is looked at by itself, and how much that may cost in a month (EVA-7, docs/agents/improve.md): what a person or a
 * program sets. Nothing is on until somebody turns it on. looking.ts does what is set here.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioSharedLimit, StudioWatch, StudioWatchList, StudioWatchSet } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { isTimeZone } from './days.ts'
import { titleIn } from './findings-store.ts'
import { dropLimits, type LimitRow } from './limits-store.ts'
import { packageNameOf, placesOf } from './store.ts'
import * as db from './watches-store.ts'

type Now = { now(): number }

/** What the page offers for an agent that nobody has set yet. */
const OFFERED: Pick<StudioWatch, 'isOn' | 'every' | 'afterLow' | 'monthUsd' | 'proposeFrom' | 'timeZone'> = { isOn: false, every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC' }

export const limitJson = ({ id, monthUsd, spentUsd, agents, version }: LimitRow): StudioSharedLimit => ({ id, monthUsd, spentUsd, agents, version })
export const watchJson = (row: db.WatchRow): StudioWatch => ({
  runtime: { id: row.runtimeId, name: row.runtimeName }, area: row.area, agent: row.agent, agentTitle: titleIn(row.agentTitle), isOn: row.isOn, every: row.every, afterLow: row.afterLow, monthUsd: row.monthUsd, proposeFrom: row.proposeFrom,
  timeZone: row.timeZone, version: row.version, spentUsd: row.spentUsd, nextAt: row.nextAt?.toISOString() ?? null, lookedAt: row.lookedAt?.toISOString() ?? null, isLooking: row.isLooking, problem: row.problem,
  setBy: person(row.setBy, row.setByName), shared: row.shared && limitJson(row.shared),
})
const offered = (runtime: StudioWatch['runtime'], area: string, { agent, title }: db.AgentOfProject): StudioWatch =>
  ({ runtime, area, agent, agentTitle: titleIn(title), ...OFFERED, version: 0, spentUsd: '0', nextAt: null, lookedAt: null, isLooking: false, problem: null, setBy: null, shared: null })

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

const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

/** 409 `no_package`, or the name of its package. */
export async function needPackage(tx: OrgTx, projectId: string): Promise<string> {
  const name = await packageNameOf(tx, projectId)
  if (name === null) throw new ApiError('conflict', 'This project does not say the name of its package, so nobody knows which work is its own. Write "name" into "agent-package.yaml".', { details: { reason: 'no_package' } })
  return name
}
export async function checkTimeZone(tx: OrgTx, name: string): Promise<void> {
  if (!isTimeZone(name) || !(await db.knowsTimeZone(tx, name))) throw wrong('timeZone', 'is a time zone, such as "Europe/Berlin"')
}

type Rhythm = Omit<StudioWatchSet, 'runtimeId' | 'area' | 'agent' | 'version' | 'staysShared'>
/** What is written for one agent. `limitId`: the limit that it shares with others, `monthUsd` is then what it had of its own. */
export type WatchPut = Rhythm & { limitId: string | null }
export const isSame = (row: db.WatchRow, set: WatchPut): boolean =>
  row.limitId === set.limitId && (Object.keys(OFFERED) as Array<keyof typeof OFFERED>).every((key) => (key === 'monthUsd' ? Number(row[key]) === Number(set[key]) : row[key] === set[key]))
/** What one agent has of its own as long as it shares a limit. */
export const ownUsd = (before: db.WatchRow | null | undefined): string => before?.monthUsd ?? OFFERED.monthUsd

/** Null: somebody else has set it since `version`. `isMore`: the limit that it shares is more money than it was. */
export async function putWatch(env: Now & { audit: AuditSink }, tx: OrgTx, actor: StudioActor, place: db.WatchPlace & { package: string }, set: WatchPut, { before, version, isMore = false }: { before: db.WatchRow | null; version: number; isMore?: boolean }): Promise<string | null> {
  // turned on now, or the money that was used up is more now: nobody waits until the morning to see whether it works
  const isNow = set.isOn && (!before?.isOn || (before.problem !== null && (isMore || before.limitId !== set.limitId || Number(set.monthUsd) >= Number(before.monthUsd))))
  const id = (before?.version ?? 0) === version ? await db.putWatch(tx, { ...place, ...set, by: actor.userId, now: new Date(env.now()), isNow }, version) : null
  if (id === null) return null
  const { runtimeId, area, agent } = place
  const { isOn, every, afterLow, monthUsd, proposeFrom, limitId } = set
  await env.audit.record({
    orgId: tx.orgId, actor: actor.audit, action: 'studio.watch.set', target: { type: 'studio_project', id: place.projectId }, outcome: 'success', ...actor.meta,
    details: { runtimeId, area, agent, isOn, every, afterLow, ...(limitId === null ? { monthUsd } : { limitId }), proposeFrom },
  }, tx)
  return id
}

export async function setWatch(env: Now & { audit: AuditSink }, tx: OrgTx, actor: StudioActor, projectId: string, { version, staysShared, runtimeId, area, agent, ...rhythm }: StudioWatchSet): Promise<StudioWatch> {
  await openProject(tx, projectId)
  const now = new Date(env.now())
  const place = { projectId, runtimeId, area, agent }
  const name = await needPackage(tx, projectId)
  const before = await db.findWatch(tx, place, now)
  // to turn it off is always possible, also when the agent or the area is gone
  if (rhythm.isOn || !before) {
    if (!(await db.agentsOf(tx, projectId)).some((one) => one.agent === agent)) throw wrong('agent', `This project has no agent "${agent}".`)
    if (!(await placesOf(env, tx, name)).some((one) => one.runtimeId === runtimeId && one.area === area)) {
      throw new ApiError('conflict', `This Runtime does not let the work of the area "${area}" be used to improve an agent. An administrator of the area allows it with the setting "improvesIn".`, { details: { reason: 'not_allowed' } })
    }
  }
  await checkTimeZone(tx, rhythm.timeZone)
  const staysIn = (row: db.WatchRow | null) => (staysShared && row?.limitId ? { limitId: row.limitId, monthUsd: row.monthUsd } : { limitId: null, monthUsd: rhythm.monthUsd })
  const wanted = (row: db.WatchRow | null): WatchPut => ({ ...rhythm, ...staysIn(row) })
  const isSet = (row: db.WatchRow): boolean => row.version >= version && isSame(row, wanted(row))
  if (before && isSet(before)) return watchJson(before)
  const id = await putWatch(env, tx, actor, { ...place, package: name }, wanted(before), { before, version })
  if (id === null) {
    // pressed twice: the same is set once
    const there = await db.findWatch(tx, place, now)
    if (there && isSet(there)) return watchJson(there)
    throw new ApiError('conflict', 'Somebody else has set this in the meantime. Look at it again.', { details: { reason: 'changed' } })
  }
  if (before?.limitId && !staysShared) await dropLimits(tx, [before.limitId])
  return watchJson((await db.readWatch(tx, id, now))!)
}
