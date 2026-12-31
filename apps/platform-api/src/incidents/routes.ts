/**
 * The routes of the incidents and of the agents that look into them (AUT-6, `INCIDENT_ROUTES`; docs/cloud/alerts-and-incidents.md). Every member reads, Editors and above let
 * one be looked into, write to its thread and let the repair be prepared, Owners and Admins set the agents up. An incident of a project or a repository that is not open to somebody
 * is not there for them. Behind `cloud.incident_agent`.
 */
import type { OrgTx } from '@nexgile/db'
import type { Incident, INCIDENT_ROUTES, IncidentAgent } from '@nexgile/platform-client'
import { memberAllows } from '../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { startsOutside } from '../security/batches/env.ts'
import { openOf } from '../security/findings/access.ts'
import { actorOf, personOf } from '../security/findings/who.ts'
import type { FindingActor } from '../security/findings/types.ts'
import { askForRepair, lookAgain, makeDraft, saveDraft, sayToThread } from './actions.ts'
import { incidentsEnvOf } from './setup.ts'
import { addAgent, type AgentsReader, changeAgent, choices, removeAgent, repositoriesToChoose, type Setter, shownAgents } from './service.ts'
import { tellTest } from './tell.ts'
import { incidentJson, listIncidents, type Reader, repositoriesOfIncidents, seenIncident } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each asks an address outside, or makes a workspace. */
const SET_UPS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 600 }
const TESTS: RateLimitRule[] = [{ key: 'user', limit: 10, windowSeconds: 60 }, { key: 'org', limit: 60, windowSeconds: 3600 }]
/** Each lets an agent work. */
const STARTS: RateLimitRule[] = [{ key: 'user', limit: 30, windowSeconds: 3600 }, { key: 'org', limit: 120, windowSeconds: 3600 }]

const READ = { action: 'incidents.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'incidents.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'incidents.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own incident.* audit rows in the transaction of the change (none when nothing changed)' } as const

export function incidentHandlers(deps: AppDeps): Handlers<typeof INCIDENT_ROUTES> {
  const env = incidentsEnvOf(deps)
  const may = (ctx: RequestContext, action: 'incidents.write' | 'incidents.manage') => memberAllows(ctx.org!.standing, action)
  const inOrg = <T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }

  /** Which repositories are open to them is asked at the Git host where the organisation wants that, so outside the transaction that reads. */
  async function readerOf(ctx: RequestContext): Promise<Reader> {
    const userId = personOf(ctx)
    const ids = await inOrg(ctx, 'incidents.repositories', repositoriesOfIncidents)
    return {
      userId, standing: ctx.org!.standing, open: await openOf(deps, { orgId: ctx.org!.orgId, userId }, ids), mayWrite: may(ctx, 'incidents.write'),
      mayStart: ctx.principal.kind === 'user' && userId !== null && startsOutside(deps, ctx.org!.orgId, userId), publicUrl: deps.config.publicUrl,
    }
  }
  async function shown(ctx: RequestContext, id: string, reader?: Reader): Promise<Incident> {
    const as = reader ?? (await readerOf(ctx))
    const found = await inOrg(ctx, 'incidents.get', async (tx) => {
      const row = await seenIncident(tx, as, id)
      return row ? incidentJson(tx, as, row) : null
    })
    if (!found) throw new ApiError('not_found')
    return found
  }
  /** Does something with an incident that they may see, and answers it as it is then. */
  async function on(ctx: RequestContext, id: string, work: (reader: Reader) => Promise<void>): Promise<Incident> {
    const reader = await readerOf(ctx)
    if (!(await inOrg(ctx, 'incidents.seen', (tx) => seenIncident(tx, reader, id)))) throw new ApiError('not_found')
    await work(reader)
    return shown(ctx, id, reader)
  }
  /** A person who is signed in; the routes that use it take no token. */
  function personHere(ctx: RequestContext): FindingActor & { userId: string } {
    const actor = actorOf(ctx)
    if (actor.userId === null) throw new ApiError('forbidden')
    return { ...actor, userId: actor.userId }
  }
  const setterOf = (ctx: RequestContext): Setter => ({ actor: personHere(ctx), standing: ctx.org!.standing })
  async function agents(ctx: RequestContext, id?: string): Promise<IncidentAgent[]> {
    const { open, userId, standing } = await readerOf(ctx)
    const reader: AgentsReader = { open, userId, standing, mayManage: may(ctx, 'incidents.manage') }
    return inOrg(ctx, 'incidents.agents', (tx) => shownAgents(tx, env, reader, id))
  }
  async function agent(ctx: RequestContext, id: string): Promise<IncidentAgent> {
    const [one] = await agents(ctx, id)
    if (!one) throw new ApiError('not_found')
    return one
  }
  const startsHere = (ctx: RequestContext, userId: string): void => {
    if (!startsOutside(deps, ctx.org!.orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'cloud.start_outside' } })
  }

  return {
    'incidents.agents.list': { authz: READ, rateLimit: READS, audit: null, handle: async (ctx) => ({ items: await agents(ctx), mayManage: may(ctx, 'incidents.manage') }) },
    'incidents.agents.choices': {
      authz: MANAGE, rateLimit: READS, audit: null,
      async handle(ctx) {
        const { userId } = personHere(ctx)
        const repositories = await inOrg(ctx, 'incidents.repositories_to_choose', repositoriesToChoose)
        const open = await openOf(deps, { orgId: ctx.org!.orgId, userId }, repositories.map(({ id }) => id))
        return inOrg(ctx, 'incidents.choices', (tx) => choices(tx, env, { userId, standing: ctx.org!.standing, open, mayManage: true }, repositories))
      },
    },
    'incidents.agents.add': {
      authz: MANAGE, rateLimit: SET_UPS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        const setter = setterOf(ctx)
        startsHere(ctx, setter.actor.userId)
        return agent(ctx, await addAgent(env, orgId, setter, body))
      },
    },
    'incidents.agents.change': {
      authz: MANAGE, rateLimit: SET_UPS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, agentId }, body }) {
        await changeAgent(env, orgId, setterOf(ctx), agentId, body)
        return agent(ctx, agentId)
      },
    },
    'incidents.agents.remove': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: async (ctx, { params }) => void (await removeAgent(env, params.orgId, setterOf(ctx), params.agentId)) },
    'incidents.agents.test': {
      authz: MANAGE, rateLimit: TESTS, audit: 'incident.agent_tested',
      async handle(ctx, { params: { orgId, agentId } }) {
        const problem = await tellTest(env, orgId, agentId)
        if (problem === 'gone') throw new ApiError('not_found')
        if (problem === 'nobody') throw new ApiError('conflict', 'This agent reports to nobody.', { details: { reason: 'tells_nobody' } })
        Object.assign(ctx.audit, { target: { agentId }, details: { ok: problem === null, problem } })
        return { ok: problem === null, problem }
      },
    },
    'incidents.list': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const before = query.cursor === undefined ? null : Number(query.cursor)
        if (before !== null && !(Number.isSafeInteger(before) && before > 0 && before <= 2_147_483_647)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
        const reader = await readerOf(ctx)
        const { items, next, total } = await inOrg(ctx, 'incidents.list', (tx) => listIncidents(tx, reader, { ...query, before }))
        return { items, nextCursor: next === null ? null : String(next), total }
      },
    },
    'incidents.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { params }) => shown(ctx, params.incidentId) },
    'incidents.look': { authz: WRITE, rateLimit: STARTS, audit: OWN_ROWS, handle: (ctx, { params: { orgId, incidentId } }) => on(ctx, incidentId, () => lookAgain(env, orgId, actorOf(ctx), incidentId)) },
    'incidents.say': {
      authz: WRITE, rateLimit: CHANGES, audit: { none: 'the thread writes cowork_thread.message_sent itself' },
      handle: (ctx, { params: { orgId, incidentId }, body }) =>
        on(ctx, incidentId, async () => {
          const actor = personHere(ctx)
          startsHere(ctx, actor.userId)
          await sayToThread(env, orgId, actor, incidentId, { text: body.text, key: Bun.randomUUIDv7(), name: null })
        }),
    },
    'incidents.repair': {
      authz: WRITE, rateLimit: STARTS, audit: OWN_ROWS,
      handle: (ctx, { params: { orgId, incidentId } }) =>
        on(ctx, incidentId, async () => {
          const actor = personHere(ctx)
          startsHere(ctx, actor.userId)
          await askForRepair(env, orgId, actor, incidentId)
        }),
    },
    'incidents.draft.make': { authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params: { orgId, incidentId } }) => on(ctx, incidentId, () => makeDraft(env, orgId, actorOf(ctx), incidentId)) },
    'incidents.draft.save': { authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params: { orgId, incidentId }, body }) => on(ctx, incidentId, () => saveDraft(env, orgId, actorOf(ctx), incidentId, body)) },
  }
}
