/**
 * The look at many agents at once, with one limit of money for all of them (EVA-8, docs/agents/improve.md#many-agents). The client makes the id of the limit, so the
 * same request twice sets the same once. Whoever may not change a project, or an area that does not let its work be used, is left out and named: the others are set.
 */
import type { OrgTx } from '@nexgile/db'
import type {  StudioAgentInPlace, StudioLookAtMany, StudioLooksSet } from '@nexgile/platform-client'
import type { AuditSink } from '../../../audit/sink.ts'
import { type Standing } from '../../../authz/policy.ts'
import { ApiError } from '../../../http/errors.ts'
import type { StudioActor } from '../../projects/service.ts'
import { rightsInProjects } from '../../rights.ts'
import { dropLimits, holdLimit, insertLimit, limitsOf, putLimit } from '../limits-store.ts'
import { allPlaces, packageNameOf } from '../store.ts'
import { checkTimeZone, isSame, limitJson, ownUsd, putWatch, type WatchPut } from '../watches.ts'
import { agentsOf, holdWatches, placeKey } from '../watches-store.ts'

interface ManyEnv {
  now(): number
  audit: AuditSink
}
const changed = () => new ApiError('conflict', 'Somebody else has set this in the meantime. Look at it again.', { details: { reason: 'changed' } })

type Left = StudioLooksSet['left'][number]
interface Chosen {
  place: StudioAgentInPlace & { package: string }
}

/** Which of them can be set, and why the others cannot. To turn a look off is always possible where the person may change the project. */
async function sortOut(tx: OrgTx, by: Standing & { userId: string }, places: readonly StudioAgentInPlace[], isOn: boolean, isSet: (place: StudioAgentInPlace) => boolean): Promise<{ chosen: Chosen[]; left: Left[] }> {
  const rights = await rightsInProjects(tx, 'studio.package.edit', places.map(({ projectId }) => projectId), by)
  // projects of others, or that are shut to this person: not even that they are there
  if (rights.size === 0) throw new ApiError('not_found')
  const open = await allPlaces(tx)
  const projects = new Map<string, { name: string | null; agents: Set<string> }>()
  for (const [id, may] of rights) if (may) projects.set(id, { name: await packageNameOf(tx, id), agents: new Set((await agentsOf(tx, id)).map(({ agent }) => agent)) })
  const chosen: Chosen[] = []
  const left: Left[] = []
  for (const place of places) {
    const project = projects.get(place.projectId)
    const why = !rights.has(place.projectId) ? 'no_agent' : !project ? 'no_right' : project.name === null ? 'no_package' : !isOn && isSet(place) ? null
      : !project.agents.has(place.agent) ? 'no_agent' : !open.has(`${place.runtimeId} ${place.area}`) ? 'not_allowed' : null
    if (why === null) chosen.push({ place: { ...place, package: project!.name! } })
    else left.push({ ...place, why })
  }
  return { chosen, left }
}

export async function lookAtMany(env: ManyEnv, tx: OrgTx, actor: StudioActor & { userId: string }, standing: Standing, limitId: string, { agents, monthUsd, version, ...rhythm }: StudioLookAtMany): Promise<StudioLooksSet> {
  await checkTimeZone(tx, rhythm.timeZone)
  const now = new Date(env.now())
  const places = [...new Map(agents.map((place) => [placeKey(place), place])).values()]
  // the same request can come twice at the same moment, and two people can choose the same agents
  await tx.named('studio.limits.turns')`select pg_advisory_xact_lock(hashtextextended(${`studio-look-at-many:${tx.orgId}`}, 0))`
  // first what is set for each of them, then the limit: a look that begins now does it in the same order
  const before = await holdWatches(tx, places, now)
  const { chosen, left } = await sortOut(tx, { ...standing, userId: actor.userId }, places, rhythm.isOn, (place) => before.has(placeKey(place)))
  if (chosen.length === 0) {
    throw new ApiError('conflict', 'Nothing was set: none of these agents can be looked at.', { details: { reason: 'nobody_left', left: left.slice(0, 20) } })
  }

  const isNew = await insertLimit(tx, { id: limitId, monthUsd, by: actor.userId, now })
  const limit = (await holdLimit(tx, limitId))!
  const isMore = !isNew && Number(monthUsd) > Number(limit.monthUsd)
  if (isNew ? version !== 0 : limit.version !== version) {
    // pressed twice, or sent again because the answer was lost
    if (isNew || limit.version !== version + 1 || limit.setBy !== actor.userId || Number(limit.monthUsd) !== Number(monthUsd)) throw changed()
  } else if (!isNew && Number(limit.monthUsd) !== Number(monthUsd)) await putLimit(tx, { id: limitId, monthUsd, by: actor.userId, now })

  let isChanged = isNew || Number(limit.monthUsd) !== Number(monthUsd)
  const leaves = new Set<string>()
  for (const { place } of chosen) {
    const row = before.get(placeKey(place)) ?? null
    const set: WatchPut = { ...rhythm, limitId, monthUsd: ownUsd(row) }
    if (row && isSame(row, set)) continue
    if ((await putWatch(env, tx, actor, place, set, { before: row, version: row?.version ?? 0, isMore })) === null) throw changed()
    isChanged = true
    if (row?.limitId && row.limitId !== limitId) leaves.add(row.limitId)
  }
  await dropLimits(tx, [...leaves])
  if (isChanged) {
    const { isOn, every, afterLow, proposeFrom } = rhythm
    await env.audit.record({
      orgId: tx.orgId, actor: actor.audit, action: 'studio.findings.looks_set', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta,
      details: { limitId, agents: chosen.length, left: left.length, isOn, every, afterLow, proposeFrom, monthUsd },
    }, tx)
  }
  return { limit: limitJson((await limitsOf(tx, [limitId], now)).get(limitId)!), set: chosen.length, left }
}
