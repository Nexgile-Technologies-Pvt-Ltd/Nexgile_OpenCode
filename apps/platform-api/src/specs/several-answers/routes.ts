/** Several models answer and judge each other (NXT-2): the routes of packages/platform-client/src/schemas/specs-several-answers.ts. Switch `specs.several_answers`. */
import type { SPECS_SEVERAL_ANSWERS_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { ownChat, readMessages, messageJson } from '../agent-chat/store.ts'
import { specsResolver } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject } from '../http.ts'
import { severalEnvOf, type SeveralEnv } from './env.ts'
import { severalDetail } from './read.ts'
import { askAgain, offerOfSeveral } from './start.ts'
import { readSeveral } from './store.ts'

/** Each reads the project once for its price. */
const OFFERS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each begins an agent job. */
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

/** The `spec_several_answers` resolver: a question's project. Idempotent. */
export function registerSeveralAnswersResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_several_answers')) return
  registry.register(
    specsResolver('spec_several_answers', async (tx, id) => {
      const [row] = await tx.named('specs.authz.several_answers')<{ projectId: string }>`select project_id as "projectId" from several_answers where id = ${id} and org_id = ${tx.orgId}`
      return row ? { projectId: row.projectId } : null
    }),
  )
}

const resource = (i: { params: { orgId: string; severalId: string } }): ResourceRef => ({ type: 'spec_several_answers', id: i.params.severalId, orgId: i.params.orgId })

export function severalAnswersHandlers(deps: AppDeps): Handlers<typeof SPECS_SEVERAL_ANSWERS_ROUTES> {
  let own: SeveralEnv | null = null
  const envOf = () => (own ??= severalEnvOf(deps))
  return {
    // it reads the project for the price, in transactions of its own
    'specs.severalAnswers.offer': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: OFFERS,
      audit: { none: 'it says what a question would cost, and changes nothing' },
      handle: (ctx, { params, body }) => {
        traceProject(ctx, params.projectId)
        return offerOfSeveral(envOf(), params.orgId, actorOf(ctx).userId, params.projectId, body)
      },
    },

    // also while the switch is off: what was answered stays readable, as its chat does
    'specs.severalAnswers.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params: { orgId, severalId } }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const row = await readSeveral(tx, { id: severalId })
        if (!row) throw new ApiError('not_found')
        // 404 for everybody but the person of the chat
        const chat = await ownChat(tx, row.chatId, userId)
        const question = (await readMessages(tx, chat.id)).find((m) => m.id === row.questionId)
        if (!question) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        return severalDetail(tx, { row, chat, question, isOn: envOf().isOn({ orgId, userId }) })
      },
    },

    'specs.severalAnswers.again': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource, transaction: 'authz-only' },
      rateLimit: STARTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params: { orgId, severalId } }) {
        const { userId, meta } = actorOf(ctx)
        const sent = await askAgain(envOf(), orgId, { userId, ...(meta ? { meta } : {}) }, severalId)
        traceProject(ctx, sent.chat.projectId)
        return { messageId: sent.answer.id, question: messageJson(sent.question), answer: messageJson(sent.answer), delivered: sent.delivered, messageCount: sent.chat.messageCount }
      },
    },
  }
}
