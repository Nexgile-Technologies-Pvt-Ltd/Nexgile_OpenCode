/**
 * "Waits for you" (SHL-3): what waits for the person in a project as one list, the heaviest first (order.ts), for the home, for its
 * **Show all** and for the agent that goes through it with them, who all read it here. The home and the agent have it while
 * `specs.new_screens` is on.
 *
 * - `GET …/waits` (`specs.projects.waits`): a page of the list with how many of each kind there are, or what the person put off.
 * - `GET …/waits/:kind/:id` (`specs.projects.wait`): whether one entry still waits, and else who did it, asked when its button is pressed.
 * - `PUT …/waits/:kind/:id/put-off` (`specs.projects.putOff`): "Not today", and back again.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { PROJECT_HOME_LIMITS, PROJECT_WAIT_WEIGHTS, type ListProjectWaitsQuery, type ProjectWaitKind, type ProjectWaitList, type ProjectWaits, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, type SpecsActor, type SpecsProjectRef } from '../authz.ts'
import { NEW_SCREENS_FLAG } from '../home-stages.ts'
import { actorOf, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { whoDidIt } from './done.ts'
import { comparePlaces, placeOf, type WaitPlace } from './order.ts'
import { nextDay, putOff, putOffs } from './put-off.ts'
import { readWait, readWaits, waitReader, type WaitReader, type WaitsEnv } from './read.ts'

/** The most entries of a kind that a list holds; their number is right beyond it. */
const MOST = 1000

export const waitsOn = (deps: Pick<AppDeps, 'flags'>, orgId: string, userId: string): boolean => deps.flags.isEnabled(NEW_SCREENS_FLAG, { orgId, userId })

/** The project as the person has it, with what is offered to them; 404 for anybody else. */
export async function waitsAccess(tx: OrgTx, deps: Pick<AppDeps, 'flags' | 'now' | 'logger'>, actor: SpecsActor, projectId: string, timeZone?: string): Promise<{ project: SpecsProjectRef; reader: WaitReader }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { role, allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
  if (!role) throw new ApiError('not_found')
  return { project, reader: waitReader(deps, tx.orgId, { userId: actor.userId, role, allowed: new Set(allowed), seesNoCode: areas === true || guest === true }, timeZone) }
}

/** The first of the list and how long it is, in the transaction of the caller. */
export async function firstWaits(env: WaitsEnv, tx: OrgTx, project: SpecsProjectRef, reader: WaitReader, limit: number = PROJECT_HOME_LIMITS.waits): Promise<ProjectWaits> {
  const hidden = await putOffs(tx, project.id, reader.userId, reader.now)
  const waiting = await readWaits(env, tx, project, reader, { limit, show: 'waiting', hidden })
  const away = await readWaits(env, tx, project, reader, { limit: 1, show: 'put_off', hidden })
  return { total: waiting.total, items: waiting.items.slice(0, limit), putOff: away.total, missing: waiting.missing }
}

/** The list of the home: in a transaction of its own, so that nothing else of the page waits for it or fails with it. */
export async function homeWaits(env: WaitsEnv & { db: Pick<Db, 'withOrg'> }, orgId: string, project: SpecsProjectRef, reader: WaitReader): Promise<ProjectWaits> {
  try {
    return await env.db.withOrg(orgId, (tx) => firstWaits(env, tx, project, reader), { userId: reader.userId, name: 'specs.projects.home.waits' })
  } catch (err) {
    env.logger.warn('What waits for a person could not be read', { event: 'specs.home.waits_failed', project_id: project.id, err })
    return { total: 0, items: [], putOff: 0, missing: [...reader.offers] }
  }
}

const encode = (place: WaitPlace): string => Buffer.from(JSON.stringify(place), 'utf8').toString('base64url')
function decode(cursor: string | undefined): WaitPlace | null {
  if (cursor === undefined) return null
  try {
    const [weight, rank, since, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof weight === 'number' && weight in PROJECT_WAIT_WEIGHTS && Number.isInteger(rank) && typeof since === 'string' && typeof id === 'string') return [weight, rank as number, since, id]
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

/** A page of the list, all of it in its order: an entry that was done in the meantime moves nothing from its place. */
export async function listWaits(env: WaitsEnv, tx: OrgTx, project: SpecsProjectRef, reader: WaitReader, query: z.output<typeof ListProjectWaitsQuery>): Promise<ProjectWaitList> {
  const after = decode(query.cursor)
  const hidden = await putOffs(tx, project.id, reader.userId, reader.now)
  const limit = (show: typeof query.show) => (kind: ProjectWaitKind) => (show === query.show && (query.kind === undefined || query.kind === kind) ? MOST : 1)
  const waiting = await readWaits(env, tx, project, reader, { limit: limit('waiting'), show: 'waiting', hidden })
  const away = await readWaits(env, tx, project, reader, { limit: limit('put_off'), show: 'put_off', hidden })
  const shown = query.show === 'put_off' ? away : waiting
  const rows = shown.items.filter((w) => (query.kind === undefined || w.kind === query.kind) && (after === null || comparePlaces(placeOf(w), after) > 0))
  const page = rows.slice(0, query.limit)
  const last = page.at(-1)
  return { total: waiting.total, putOff: away.total, counts: shown.counts, items: page, nextCursor: last && rows.length > page.length ? encode(placeOf(last)) : null, missing: shown.missing }
}

type WaitRoutes = Pick<typeof SPECS_HOME_ROUTES, 'specs.projects.waits' | 'specs.projects.wait' | 'specs.projects.putOff'>

export function waitHandlers(deps: AppDeps): Handlers<WaitRoutes> {
  const authz = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } as const
  /** Runs `use` in one transaction of the person. */
  const asPerson = <T>(ctx: Parameters<typeof actorOf>[0], params: { orgId: string; projectId: string }, name: string, timeZone: string | undefined, use: (tx: OrgTx, at: { project: SpecsProjectRef; reader: WaitReader }) => Promise<T>): Promise<T> => {
    traceProject(ctx, params.projectId)
    const actor = actorOf(ctx)
    return deps.db.withOrg(params.orgId, async (tx) => use(tx, await waitsAccess(tx, deps, actor, params.projectId, timeZone)), { userId: actor.userId, name })
  }
  return {
    'specs.projects.waits': {
      authz,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) => asPerson(ctx, params, 'specs.projects.waits', query.tz, (tx, { project, reader }) => listWaits({ logger: ctx.log }, tx, project, reader, query)),
    },
    'specs.projects.wait': {
      authz,
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params, query }) =>
        asPerson(ctx, params, 'specs.projects.wait', query.tz, async (tx, { project, reader }) => {
          const waits = (await readWait(tx, project, reader, params)) !== null
          return { waits, done: waits ? null : await whoDidIt(tx, project, reader, params) }
        }),
    },
    'specs.projects.putOff': {
      authz,
      // a write of the caller's own row: the state-changing bound
      rateLimit: WRITES,
      audit: { none: 'hides an entry of the list from the caller only, until their next day; nothing anyone else sees changes' },
      handle: (ctx, { params, body }) =>
        asPerson(ctx, params, 'specs.projects.put_off', body.timeZone, async (tx, { project, reader }) => {
          // what does not wait for them cannot be put off, so nothing is kept about it
          if (body.putOff && !(await readWait(tx, project, reader, params))) throw new ApiError('not_found')
          const until = body.putOff ? nextDay(reader.now.getTime(), body.timeZone) : null
          await putOff(tx, project.id, reader.userId, params, until, reader.now)
          return { until: until?.toISOString() ?? null }
        }),
    },
  }
}
