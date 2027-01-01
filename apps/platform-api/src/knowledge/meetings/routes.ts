/**
 * KNW-6 (#1945): the routes of the meetings that arrive by themselves (`KNOWLEDGE_MEETING_ROUTES`). Each is about the signed-in person's own
 * meetings and choices; what they may do in the project is asked by service.ts, with the project.
 */
import type { KNOWLEDGE_MEETING_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, projectResource, READS, traceProject, WRITES } from '../../specs/http.ts'
import { answerMeeting, arrivingMeetings, type Asked, changeMeetingChoice, chooseMeetings, disconnectMeetings, seriesOf, signInForMeetings, stopMeetingChoice } from './service.ts'

/** Each asks another program, with the person's account. */
const ASKS_THERE: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const OWN_ROWS = 'knowledge/meetings/service.ts writes specs.knowledge.meetings_chosen in the transaction of the change'

export function knowledgeMeetingHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_MEETING_ROUTES> {
  const connections = deps.knowledgeConnections
  const askedBy = (ctx: RequestContext, { orgId, projectId }: { orgId: string; projectId: string }): Asked => {
    traceProject(ctx, projectId)
    return { caller: { orgId, ...actorOf(ctx) }, projectId }
  }
  const inProject = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource } as const

  return {
    'specs.arrivals.get': {
      authz: inProject,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        return arrivingMeetings(tx, connections, askedBy(ctx, params), standing)
      },
    },

    'specs.arrivals.series': {
      authz: { ...inProject, transaction: 'authz-only' },
      rateLimit: ASKS_THERE,
      audit: null,
      handle: (ctx, { params }) => seriesOf(connections, askedBy(ctx, params), params.connectionId),
    },

    'specs.arrivals.choose': {
      authz: { ...inProject, transaction: 'authz-only' },
      rateLimit: ASKS_THERE,
      audit: { none: OWN_ROWS },
      handle: (ctx, { params, body }) => chooseMeetings(connections, askedBy(ctx, params), body),
    },

    'specs.arrivals.change': {
      authz: inProject,
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      handle: (ctx, { params, body }) => changeMeetingChoice(orgScope(ctx).tx, connections, askedBy(ctx, params), params.choiceId, body),
    },

    'specs.arrivals.stop': {
      // whoever may not see the project any more can still stop what they chose for it
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await stopMeetingChoice(orgScope(ctx).tx, connections, askedBy(ctx, params), params.choiceId)
        return undefined
      },
    },

    'specs.arrivals.answer': {
      authz: inProject,
      rateLimit: WRITES,
      audit: { none: 'knowledge/meetings/take.ts writes specs.knowledge.meeting_arrived when the meeting comes; that somebody left one out is theirs alone' },
      handle: (ctx, { params, body }) => answerMeeting(orgScope(ctx).tx, connections, askedBy(ctx, params), params.meetingId, body),
    },

    'specs.arrivals.signIn': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: ASKS_THERE,
      audit: { none: 'knowledge/systems/people.ts writes specs.systems.signed_in when the person came back' },
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        return { url: await signInForMeetings(tx, connections, { orgId: params.orgId, ...actorOf(ctx) }, standing, params.connectionId) }
      },
    },

    'specs.arrivals.disconnect': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: ASKS_THERE,
      audit: { none: 'knowledge/systems/people.ts writes specs.systems.signed_out, and each file that goes has its row (specs.knowledge.file_deleted) in the transaction of the change' },
      async handle(ctx, { params, query }) {
        const caller = { orgId: params.orgId, ...actorOf(ctx) }
        return disconnectMeetings(connections, caller, params.connectionId, query, (tx, { fileId, projectId, versions }) =>
          deps.auditSink.record(
            {
              action: 'specs.knowledge.file_deleted',
              orgId: params.orgId,
              actor: { type: 'user', id: caller.userId },
              target: { type: 'knowledge_file', id: fileId },
              outcome: 'success',
              details: { project_id: projectId, versions },
              requestId: caller.meta?.requestId ?? null,
              ip: caller.meta?.ip ?? null,
              userAgent: caller.meta?.userAgent ?? null,
            },
            tx,
          ),
        )
      },
    },
  }
}
