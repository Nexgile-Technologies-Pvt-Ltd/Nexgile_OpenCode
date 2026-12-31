/**
 * KNW-4: the routes of what a meeting decided (`SPECS_MEETINGS_ROUTES`; service.ts, take.ts; SOU-4: questions.ts). Whoever has a role on the project and may
 * open the file sees the points; what each of them may do with one is asked where it is done.
 */
import type { SPECS_MEETINGS_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, WRITES } from '../http.ts'
import { meetingsEnv } from './env.ts'
import { answerQuestion, askPeople, haveCasesFound } from './questions.ts'
import { changePoint, haveRead, readMeeting, type Asked } from './service.ts'
import { takePoints } from './take.ts'

type R = typeof SPECS_MEETINGS_ROUTES

export function meetingsHandlers(deps: AppDeps): Handlers<R> {
  const env = meetingsEnv(deps)
  const asked = (ctx: RequestContext, { orgId, projectId, fileId }: Omit<Asked, 'actor'>): Asked => ({ actor: actorOf(ctx), orgId, projectId, fileId })
  const seen = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } } as const
  return {
    'specs.meetings.get': { ...seen, rateLimit: READS, audit: null, handle: (ctx, { params }) => readMeeting(env, asked(ctx, params)) },
    'specs.meetings.read': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: (ctx, { params, body }) => haveRead(env, asked(ctx, params), body.again),
    },
    'specs.meetings.update': { ...seen, rateLimit: WRITES, audit: { none: 'a tick or another place on a card changes nothing in the project yet' }, handle: (ctx, { params, body }) => changePoint(env, asked(ctx, params), params.pointId, body) },
    'specs.meetings.suggest': { ...seen, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => takePoints(env, asked(ctx, params), body.points) },
    'specs.meetings.cases': { ...seen, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => haveCasesFound(env, asked(ctx, params), body.points) },
    'specs.meetings.answer': { ...seen, rateLimit: WRITES, audit: { none: 'an answer beside a meeting changes nothing in the project yet' }, handle: (ctx, { params, body }) => answerQuestion(env, asked(ctx, params), params.questionId, body) },
    'specs.meetings.ask': { ...seen, rateLimit: WRITES, audit: { none: OWN_AUDIT }, handle: (ctx, { params, body }) => askPeople(env, asked(ctx, params), body.questions) },
  }
}
