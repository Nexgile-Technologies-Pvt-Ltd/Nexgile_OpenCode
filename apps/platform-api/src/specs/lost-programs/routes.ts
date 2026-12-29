/**
 * DBR-10 (#1021): the routes of programs whose source is lost (`SPECS_LOST_PROGRAM_ROUTES`, docs/specs/lost-programs.md). Who
 * sees the project reads them; who edits its documents changes them and starts the agent. A program, screen, try or note that
 * is not of the address is 404. Every change answers the whole program, as the page shows it.
 */
import type { LostProgram, SPECS_LOST_PROGRAM_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { LOST_PROGRAM_LIMITS } from '@nexgile/platform-client'
import { SpecsForbidden, specsCheckOf } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { writeDocument } from './document.ts'
import * as service from './service.ts'
import { sessionMaxCost, startSession, stopSession } from './session.ts'
import { lostProgramsOn } from './switch.ts'

type P = { orgId: string; projectId: string; programId: string }
const SESSIONS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: LOST_PROGRAM_LIMITS.sessionsPerHour, windowSeconds: 3600 }]

export function lostProgramHandlers(deps: AppDeps): Handlers<typeof SPECS_LOST_PROGRAM_ROUTES> {
  const check = specsCheckOf(deps)
  const reads = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource } as const
  const writes = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const
  // while the switch is off these answer 403 before they come here (flags/registry.ts)
  const change = { authz: writes, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const

  const mostUsd = sessionMaxCost(deps.config.specsTestAgent)
  const mayOf = async (ctx: RequestContext, params: { orgId: string; projectId: string }): Promise<service.May> => {
    const actor = actorOf(ctx)
    const edits = await check(orgScope(ctx).tx, actor, 'document.edit', { projectId: params.projectId }).then(
      () => true,
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return false
        throw err
      },
    )
    const enabled = lostProgramsOn(deps.flags, params.orgId, actor.userId!)
    return { enabled, mayEdit: edits, mayStart: enabled && edits && deps.flags.isEnabled('specs.tests_agent', { orgId: params.orgId, userId: actor.userId! }), mostUsd }
  }
  const answer = async (ctx: RequestContext, params: P): Promise<LostProgram> => service.programDetail(orgScope(ctx).tx, params.projectId, params.programId, await mayOf(ctx, params))
  /** The transaction, the service context and the person of a change. */
  const of = (ctx: RequestContext, params: { projectId: string }) => {
    traceProject(ctx, params.projectId)
    return [orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId] as const
  }

  return {
    'specs.lostPrograms.list': {
      authz: reads,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return service.listPrograms(orgScope(ctx).tx, params.projectId, await mayOf(ctx, params))
      },
    },
    'specs.lostPrograms.create': {
      ...change,
      async handle(ctx, { params, body }) {
        const programId = await service.createProgram(...of(ctx, params), body)
        return answer(ctx, { ...params, programId })
      },
    },
    'specs.lostPrograms.get': {
      authz: reads,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.update': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.updateProgram(...of(ctx, params), params.programId, body)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.delete': {
      ...change,
      async handle(ctx, { params }) {
        await service.deleteProgram(...of(ctx, params), params.programId)
        return undefined
      },
    },
    'specs.lostPrograms.addScreen': {
      ...change,
      async handle(ctx, { params, body }) {
        const screenId = await service.addScreen(...of(ctx, params), params.programId, body)
        return { screenId, program: await answer(ctx, params) }
      },
    },
    'specs.lostPrograms.updateScreen': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.updateScreen(...of(ctx, params), params.programId, params.screenId, body)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.deleteScreen': {
      ...change,
      async handle(ctx, { params }) {
        await service.deleteScreen(...of(ctx, params), params.programId, params.screenId)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.acceptScreen': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.acceptScreen(...of(ctx, params), params.programId, params.screenId, body.version)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.addTry': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.addTry(...of(ctx, params), params.programId, params.screenId, body)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.deleteTry': {
      ...change,
      async handle(ctx, { params }) {
        await service.deleteTry(...of(ctx, params), params.programId, params.screenId, params.tryId)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.addNote': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.addNote(...of(ctx, params), params.programId, body)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.updateNote': {
      ...change,
      async handle(ctx, { params, body }) {
        await service.updateNote(...of(ctx, params), params.programId, params.noteId, body)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.deleteNote': {
      ...change,
      async handle(ctx, { params }) {
        await service.deleteNote(...of(ctx, params), params.programId, params.noteId)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.startSession': {
      ...change,
      rateLimit: SESSIONS,
      async handle(ctx, { params }) {
        await startSession(...of(ctx, params), params.programId, { nexgileEnv: deps.config.env, config: deps.config.specsTestAgent, orgDailyCostUsd: deps.config.specsAgent.orgDailyCostUsd })
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.stopSession': {
      // whoever may start it may stop it, also while the switch is off
      ...change,
      async handle(ctx, { params }) {
        await stopSession(...of(ctx, params), params.programId)
        return answer(ctx, params)
      },
    },
    'specs.lostPrograms.writeDocument': {
      // the suggestions go through the live document: the decision has its own transaction
      ...change,
      authz: { ...writes, transaction: 'authz-only' },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const userId = actor.userId!
        const written = await writeDocument(suggestionsEnv(deps), specsContext(deps, ctx), { ...actor, userId }, params.orgId, params.projectId, params.programId)
        const program = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const enabled = lostProgramsOn(deps.flags, params.orgId, userId)
            return service.programDetail(tx, params.projectId, params.programId, { enabled, mayEdit: enabled, mayStart: enabled && deps.flags.isEnabled('specs.tests_agent', { orgId: params.orgId, userId }), mostUsd })
          },
          { userId, name: 'specs.lost_programs.after_write' },
        )
        return { ...written, program }
      },
    },
  }
}
