/**
 * The ways of an organisation, and the way of one project (BLD-9, docs/agents/ways.md): who makes them, which one a project goes, and which branch each step is there.
 *
 * - Whoever manages the whole organisation says what its ways are and which one a project goes. Whoever manages one project alone does not: a way says who has to say yes.
 * - A branch of a step after the first one is protected (branches/store.ts), whether its own rules say so or not, and may be released when the step has an area.
 *   So there is no way around what the step asks for, but for those who may release the project and change the branch by hand.
 * - Each change writes its audit row with ids and numbers alone.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_RUNTIME_LIMITS, STUDIO_WAY_LIMITS as L, type StudioProjectWay, type StudioWay, type StudioWayChoice, type StudioWayRefusal, type StudioWays, type StudioWayWrite } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { BranchActor, BranchEnv } from '../branches/service.ts'
import { holdMain } from '../branches/service.ts'
import { listBranches, type BranchRow } from '../branches/store.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import { openProject, type StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { Branches } from '../promotions/branches.ts'
import { aboutSteps, chooseWay, deleteWay, holdWays, insertWay, listWays, placesToChoose, releasesOf, stepOf, updateWay, wayOf, whoMayRelease, type StepRow, type WayRow } from './store.ts'

/** So many people one can choose from. */
const PEOPLE = 200
const noWay = (): ApiError => new ApiError('not_found', 'The organisation has no such way.')
export const refuseWay = (reason: StudioWayRefusal['reason'], message: string): ApiError => new ApiError('conflict', message, { details: { reason } satisfies StudioWayRefusal })
const silentSince = (now: number): Date => new Date(now - STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000)

export function recordWay<A extends AuditAction>(env: BranchEnv, tx: OrgTx, actor: StudioActor, action: A, target: { type: 'org' | 'studio_project'; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target, outcome: 'success', ...actor.meta, details }, tx)
}

const wayJson = (way: WayRow, about: Awaited<ReturnType<typeof aboutSteps>>): StudioWay => ({
  id: way.id, name: way.name, isDefault: way.isDefault, version: way.version, steps: way.steps.map(about), changed: { by: person(way.changedBy, way.changedByName), at: way.changedAt.toISOString() }, projects: way.projects, unseen: way.unseen,
})

export async function viewWays(env: Pick<BranchEnv, 'now'>, tx: OrgTx, mayChange: boolean): Promise<StudioWays> {
  const [ways, since] = [await listWays(tx, mayChange), silentSince(env.now())]
  const about = await aboutSteps(tx, ways.flatMap(({ steps }) => steps), since)
  return { ways: ways.map((way) => wayJson(way, about)), may: { change: mayChange }, places: mayChange ? await placesToChoose(tx, since) : [], people: mayChange ? await whoMayRelease(tx, PEOPLE) : [] }
}
async function oneWay(env: Pick<BranchEnv, 'now'>, tx: OrgTx, id: string): Promise<StudioWay> {
  const way = (await listWays(tx, true)).find((one) => one.id === id)!
  return wayJson(way, await aboutSteps(tx, way.steps, silentSince(env.now())))
}

/** What somebody wrote, as it is kept. Nobody names a person or an area that is not there; what stood in the way before may stay. */
async function stepsToKeep(env: Pick<BranchEnv, 'now'>, tx: OrgTx, written: z.output<typeof StudioWayWrite>['steps'], before: readonly StepRow[]): Promise<StepRow[]> {
  const known = new Set<string | null>([...(await whoMayRelease(tx, PEOPLE)).map(({ id }) => id), ...before.flatMap(({ needs }) => needs.people)])
  const areas = new Set([...(await placesToChoose(tx, silentSince(env.now()))), ...before.flatMap(({ places }) => places)].map(({ runtimeId, area }) => `${runtimeId} ${area}`))
  const own = new Set(before.map(({ id }) => id))
  const wrong: Array<{ path: string; message: string }> = []
  written.forEach(({ id, needs, places }, at) => {
    if (id !== null && !own.has(id)) wrong.push({ path: `steps.${at}.id`, message: 'the way has no such step' })
    if (needs.people.some((one) => !known.has(one))) wrong.push({ path: `steps.${at}.needs.people`, message: 'must be people who may release' })
    if (places.some(({ runtimeId, area }) => !areas.has(`${runtimeId} ${area}`))) wrong.push({ path: `steps.${at}.places`, message: 'must be areas of connected Runtimes' })
  })
  if (wrong.length > 0) throw new ApiError('validation_failed', 'This way names somebody or something that is not there.', { details: wrong })
  return written.map(({ id, name, branch, needs, places }) => ({ id: id ?? Bun.randomUUIDv7(), name, branch, needs, places: [...new Map(places.map((place) => [`${place.runtimeId} ${place.area}`, place])).values()] }))
}

function refuseName(all: readonly WayRow[], name: string, but: string | null): void {
  if (all.some((one) => one.id !== but && one.name.toLowerCase() === name.toLowerCase())) throw refuseWay('name_taken', `The organisation has a way with the name "${name}" already.`)
}
const newer = (): ApiError => refuseWay('newer_version', 'Somebody changed this way since you looked at it. Look at it again.')

export async function makeWay(env: BranchEnv, tx: OrgTx, actor: StudioActor, input: z.output<typeof StudioWayWrite>): Promise<StudioWay> {
  await holdWays(tx)
  const all = await listWays(tx)
  refuseName(all, input.name, null)
  if (all.length >= L.ways) throw new ApiError('limit_reached', `An organisation can have at most ${L.ways} ways.`, { details: { limit: 'studio_ways', max: L.ways } })
  const way = { id: Bun.randomUUIDv7(), name: input.name, isDefault: input.isDefault, steps: await stepsToKeep(env, tx, input.steps, []) }
  await insertWay(tx, way, actor.userId, new Date(env.now()))
  await recordWay(env, tx, actor, 'studio.way.made', { type: 'org', id: tx.orgId }, { wayId: way.id, steps: way.steps.length, isDefault: way.isDefault })
  return oneWay(env, tx, way.id)
}

export async function changeWay(env: BranchEnv, tx: OrgTx, actor: StudioActor, id: string, version: number, input: z.output<typeof StudioWayWrite>): Promise<StudioWay> {
  await holdWays(tx)
  const all = await listWays(tx)
  const was = all.find((one) => one.id === id)
  if (!was) throw noWay()
  const steps = await stepsToKeep(env, tx, input.steps, was.steps)
  if (was.version !== version) {
    // the same press twice
    if (was.version === version + 1 && was.name === input.name && was.isDefault === input.isDefault && Bun.deepEquals(was.steps.map((step) => ({ ...step, id: null })), steps.map((step) => ({ ...step, id: null })))) return oneWay(env, tx, id)
    throw newer()
  }
  refuseName(all, input.name, id)
  await updateWay(tx, { id, name: input.name, isDefault: input.isDefault, steps }, actor.userId, new Date(env.now()))
  await recordWay(env, tx, actor, 'studio.way.changed', { type: 'org', id: tx.orgId }, { wayId: id, steps: steps.length, isDefault: input.isDefault, projects: was.projects })
  return oneWay(env, tx, id)
}

export async function removeWay(env: BranchEnv, tx: OrgTx, actor: StudioActor, id: string, version: number): Promise<void> {
  await holdWays(tx)
  const was = (await listWays(tx)).find((one) => one.id === id)
  if (!was) throw noWay()
  if (was.version !== version) throw newer()
  await deleteWay(tx, id)
  await recordWay(env, tx, actor, 'studio.way.deleted', { type: 'org', id: tx.orgId }, { wayId: id, projects: was.projects })
}

// ── the way of one project ───────────────────────────────────────────────────

/** The branch of each step. The first one is every other branch, so it is the one that was asked about. */
export function branchesOfSteps(steps: readonly StepRow[], branches: readonly BranchRow[], asked: string): { here: number; at: Array<BranchRow | null> } {
  const at: Array<BranchRow | null> = steps.map(() => null)
  let here = 0
  for (const branch of branches) {
    const nth = stepOf(steps, branch)
    if (branch.id === asked) here = nth
    if (nth > 0 || branch.id === asked) at[nth] = branch
  }
  return { here, at }
}

export async function viewProjectWay(env: Pick<BranchEnv, 'now'>, tx: OrgTx, projectId: string, may: StudioProjectWay['may']): Promise<StudioProjectWay> {
  const project = await openProject(tx, projectId)
  const mainId = project.branchOf ?? project.id
  const [{ chosen, way }, all] = [await wayOf(tx, mainId), await listWays(tx)]
  const more = {
    choice: chosen === null ? ('default' as const) : chosen.wayId === null ? ('none' as const) : ('own' as const),
    ways: all.map(({ id, name, isDefault }) => ({ id, name, isDefault })), may,
  }
  if (!way) return { ...more, way: null, here: null }
  // a project that never had a second branch has its main one alone
  const branches = await listBranches(tx, mainId)
  const { here, at } = branchesOfSteps(way.steps, branches, projectId)
  const pairs = at.flatMap((branch, nth) => {
    const before = nth === 0 ? null : at[nth - 1]
    return branch && before ? [{ key: String(nth), a: { branch: before.id, version: before.version }, b: { branch: branch.id, version: branch.version } }] : []
  })
  const apart = pairs.length === 0 ? new Map<string, { a: number; b: number }>() : await (await Branches.of(tx, mainId)).apart(pairs)
  const releases = await releasesOf(tx, at.flatMap((branch) => branch?.id ?? []))
  const about = await aboutSteps(tx, way.steps, silentSince(env.now()))
  return {
    ...more, here: way.steps[here]!.id,
    way: {
      id: way.id, name: way.name,
      steps: way.steps.map((step, nth) => {
        const branch = at[nth]
        const release = branch && releases.get(branch.id)
        return {
          ...about(step), at: branch ? { id: branch.id, name: branch.name, version: branch.version } : null, waits: apart.get(String(nth))?.a ?? null,
          release: release ? { id: release.id, version: release.version, at: release.at.toISOString() } : null,
        }
      }),
    },
  }
}

export async function chooseProjectWay(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, input: z.output<typeof StudioWayChoice>): Promise<StudioProjectWay> {
  const main = await holdMain(tx, actor, projectId, 'studio.project.share')
  if (input.choice === 'own' && !(await listWays(tx)).some(({ id }) => id === input.wayId)) throw noWay()
  const { chosen } = await wayOf(tx, main.id)
  const wanted = input.choice === 'own' ? input.wayId : input.choice === 'none' ? null : undefined
  const named = (one: NonNullable<typeof input.was>): string => (one.choice === 'own' ? one.wayId : one.choice)
  refuseOverwriting({ way: chosen ? (chosen.wayId ?? 'none') : 'default' }, { way: named(input) }, input.was && { way: named(input.was) })
  if (chosen?.wayId !== wanted) {
    await chooseWay(tx, main.id, wanted, actor.userId, new Date(env.now()))
    await recordWay(env, tx, actor, 'studio.way.chosen', { type: 'studio_project', id: main.id }, { choice: input.choice, wayId: wanted ?? null })
  }
  return viewProjectWay(env, tx, projectId, { choose: true, change: true })
}
