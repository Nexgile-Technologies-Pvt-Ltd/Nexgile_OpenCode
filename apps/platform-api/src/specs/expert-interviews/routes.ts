/**
 * The routes of interviews with people who know the work (RUL-5, `SPECS_EXPERT_INTERVIEWS_ROUTES`; service.ts). Who may
 * edit the project's documents asks; the person answers their own with `specs.document.suggest`.
 */
import type { SPECS_EXPERT_INTERVIEWS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf, OWN_AUDIT, projectRecordResource, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { expertInterviewsEnv } from './env.ts'
import { interviewJson, interviewsJson, mineJson } from './read.ts'
import { answerQuestion, changeState, decideStatement, passQuestion, placeStatement, readAgain, requireInterviews, startInterview, writeQuestions, type Asked } from './service.ts'

type R = typeof SPECS_EXPERT_INTERVIEWS_ROUTES

export function expertInterviewHandlers(deps: AppDeps): Handlers<R> {
  const env = expertInterviewsEnv(deps)
  /** Who asks, once the switches are on for them. */
  const asked = (ctx: RequestContext, { orgId, projectId }: Pick<Asked, 'orgId' | 'projectId'>): Asked => {
    const actor = actorOf(ctx)
    requireInterviews(env, { orgId, actor })
    traceProject(ctx, projectId)
    return { orgId, projectId, actor }
  }
  const project = { orgFrom: 'params.orgId', resource: projectResource } as const
  const read = { rateLimit: READS, audit: null } as const
  const record = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectRecordResource } as const
  // a sentence becomes a change of a live document, and an answer an agent job: each with transactions of its own
  const edit = { authz: { action: 'specs.document.edit', ...project, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const answer = { authz: { action: 'specs.document.suggest', ...project, transaction: 'authz-only' }, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.expertInterviews.list': {
      authz: record,
      ...read,
      async handle(ctx, { params }) {
        asked(ctx, params)
        return interviewsJson(orgScope(ctx).tx, params.projectId)
      },
    },
    'specs.expertInterviews.get': {
      authz: record,
      ...read,
      async handle(ctx, { params }) {
        asked(ctx, params)
        return interviewJson(orgScope(ctx).tx, params.projectId, params.interviewId)
      },
    },
    'specs.expertInterviews.start': { ...edit, handle: async (ctx, { params, body }) => startInterview(env, asked(ctx, params), body) },
    'specs.expertInterviews.write': { ...edit, handle: async (ctx, { params, body }) => writeQuestions(env, asked(ctx, params), params.interviewId, body) },
    'specs.expertInterviews.state': { ...edit, handle: async (ctx, { params, body }) => changeState(env, asked(ctx, params), params.interviewId, body) },
    'specs.expertInterviews.read': { ...edit, handle: async (ctx, { params }) => readAgain(env, asked(ctx, params), params.interviewId) },
    'specs.expertInterviews.pass': { ...edit, handle: async (ctx, { params, body }) => passQuestion(env, asked(ctx, params), params.interviewId, params.questionId, body.personId) },
    'specs.expertInterviews.place': { ...edit, handle: async (ctx, { params, body }) => placeStatement(env, asked(ctx, params), params.interviewId, params.statementId, body) },

    'specs.expertQuestions.mine': {
      authz: { action: 'specs.project.view', ...project },
      ...read,
      async handle(ctx, { params }) {
        const { actor } = asked(ctx, params)
        return mineJson(orgScope(ctx).tx, params.projectId, actor.userId)
      },
    },
    'specs.expertQuestions.answer': { ...answer, handle: async (ctx, { params, body }) => answerQuestion(env, asked(ctx, params), params.questionId, body) },
    'specs.expertQuestions.decide': { ...answer, handle: async (ctx, { params, body }) => decideStatement(env, asked(ctx, params), params.statementId, body) },
  }
}
