/** The routes of the questions about a pull request (PRQ-5). Whoever may read it may ask, also Viewers: the question and its answer are for their own eyes. */
import type { OrgTx } from '@nexgile/db'
import { PULL_REQUEST_REVIEW_LIMITS as L, type ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { ChangedLines, linesAt } from '../lines.ts'
import { headMoved, notThere, type PullRequestReader, type Shown } from '../read.ts'
import type { PeopleReviewsEnv } from '../review/env.ts'
import type { Mine } from '../review/store.ts'
import type { RepositoryRow } from '../store.ts'
import { isForgotten, orderAnswer, questionView } from './run.ts'
import { addQuestion, questionsOf } from './store.ts'

type Routes = typeof ROUTES

/** Each asks a model. */
const ASKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
/** Of one person about one pull request, at the same time. */
export const QUESTIONS_AT_ONCE = 3

interface Given {
  env: PeopleReviewsEnv
  reader: PullRequestReader
  opened: (ctx: RequestContext, params: { orgId: string; repositoryId: string; number: number }) => Promise<{ userId: string; repository: RepositoryRow; shown: Shown; mine: Mine }>
  inOrg: <T>(orgId: string, userId: string | null, name: string, run: (tx: OrgTx) => Promise<T>) => Promise<T>
  meta: (ctx: RequestContext) => { ip: string | null; userAgent: string | null; requestId: string }
  looks: { authz: { action: 'repo.list'; orgFrom: 'params.orgId'; transaction: 'authz-only' }; rateLimit: RateLimitRule; audit: null }
}

export function questionHandlers({ env, reader, opened, inOrg, meta, looks }: Given): Pick<{ [Id in keyof Routes]: HandlerDef<Routes[Id]> }, 'pullRequestReview.questions' | 'pullRequestReview.ask'> {
  return {
    'pullRequestReview.questions': {
      ...looks,
      async handle(ctx, { params }) {
        const { userId, mine } = await opened(ctx, params)
        const rows = await inOrg(params.orgId, userId, 'questions', async (tx) => {
          const found = await questionsOf(tx, mine, L.questions)
          // the program that wrote it is gone: whoever looks has another one go on
          for (const row of found) if (isForgotten(row, env.now())) await orderAnswer(env, tx, row.id, new Date(env.now()))
          return found
        })
        return { questions: rows.map(questionView) }
      },
    },

    'pullRequestReview.ask': {
      authz: looks.authz, rateLimit: ASKS,
      audit: { none: 'the handler writes the audit row in the transaction that keeps the question; the same id once more asks nothing' },
      async handle(ctx, { params, body: { id, head, question, place } }) {
        const { orgId, number } = params
        const { userId, repository, shown, mine } = await opened(ctx, params)
        if (!env.isAiOn(orgId)) throw new ApiError('feature_disabled', 'This organisation does not use AI.', { details: { flag: 'cloud.ai' } })
        if (shown.request.headSha !== head) throw headMoved(shown.request.headSha)
        if (place && !linesAt(place, new ChangedLines((await reader.differences(orgId, repository, number, head)).files))) {
          throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.place', message: 'is not in the difference of this commit' }] })
        }
        const row = await inOrg(orgId, userId, 'ask', async (tx) => {
          const at = new Date(env.now())
          const before = await questionsOf(tx, mine, L.questions)
          if (!before.some((q) => q.id === id) && before.filter((q) => q.state === 'waiting' || q.state === 'writing').length >= QUESTIONS_AT_ONCE) {
            throw new ApiError('conflict', 'Wait for an answer to your other questions first.', { details: { reason: 'too_many' } })
          }
          const added = await addQuestion(tx, mine, { id, headSha: head, question, place }, L.questions, at)
          if (!added) throw notThere()
          if (added.isNew) {
            await orderAnswer(env, tx, id, at)
            await env.audit.record({
              action: 'review.question_asked', orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success', details: { pr_number: number }, ...meta(ctx),
            }, tx)
          }
          return added.row
        })
        return { question: questionView(row) }
      },
    },
  }
}
