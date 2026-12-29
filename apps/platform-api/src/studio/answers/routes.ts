/**
 * The routes with which people say whether an answer out of the tables was right (DAT-6, `STUDIO_ANSWER_ROUTES`; docs/agents/questions.md), behind the
 * switch `studio.gaps.dat`. Every member of the project reads. Who may change its package says it below an answer, and who may approve entries of the
 * business map says that somebody has looked at one that was not right.
 */
import type { STUDIO_ANSWER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { answersNotRight, endNotRight, listExamples, markAnswer, marksIn, unmarkAnswer, type AnswerEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const MARKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const FLAG = 'studio.gaps.dat'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const DECIDE = { action: 'studio.entry.approve', orgFrom: 'params.orgId' } as const
const WITH_THE_MARK = { none: 'who said it and when stands with the mark, and a draft that comes of it writes studio.map.drafts_put' } as const

export function studioAnswersHandlers(deps: AppDeps): Handlers<typeof STUDIO_ANSWER_ROUTES> {
  const env: AnswerEnv = {
    ...studioEnv(deps), notifier: deps.notifier,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  const requireOpen = (orgId: string, userId: string): void => {
    if (!deps.flags.isEnabled(FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'Saying whether an answer was right is not open yet.', { details: { flag: FLAG } })
  }
  return {
    'studio.answers.ofChat': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => marksIn(env, orgScope(ctx).tx, params.projectId, params.chatId, actorOf(ctx).userId) },
    'studio.answers.mark': { authz: EDIT, rateLimit: MARKS, audit: WITH_THE_MARK, handle: (ctx, { params, body }) => {
      requireOpen(params.orgId, actorOf(ctx).userId)
      return markAnswer(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.tryId, body)
    } },
    'studio.answers.unmark': {
      authz: EDIT, rateLimit: MARKS, audit: WITH_THE_MARK,
      async handle(ctx, { params, query }) {
        await unmarkAnswer(env, orgScope(ctx).tx, actorOf(ctx).userId, params.projectId, params.tryId, query.read)
        return {}
      },
    },
    'studio.answers.notRight': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => answersNotRight(env, orgScope(ctx).tx, params.projectId, standingIn(ctx), query.about ?? null) },
    'studio.answers.done': {
      authz: DECIDE, rateLimit: MARKS, audit: WITH_THE_MARK,
      async handle(ctx, { params }) {
        await endNotRight(env, orgScope(ctx).tx, actorOf(ctx).userId, params.projectId, params.markId)
        return {}
      },
    },
    'studio.examples.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => listExamples(orgScope(ctx).tx, params.projectId, query, env.now()) },
  }
}
