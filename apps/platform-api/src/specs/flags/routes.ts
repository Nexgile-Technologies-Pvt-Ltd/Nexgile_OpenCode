/** The routes of the flags (SOU-2, `SPECS_FLAG_ROUTES`): those that wait with a proposed page, and the decision about one that stands in a document. */
import type { SPECS_FLAG_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { agentChatResource } from '../agent-chat/handlers.ts'
import { ownChat, readMessage } from '../agent-chat/store.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, traceProject } from '../http.ts'
import { reviewWalkEnv } from '../review-walk/env.ts'
import { SUGGESTION_CREATES } from '../suggestions.ts'
import { decideFlag } from './decide.ts'
import { proposedFlags } from './proposed.ts'

export function flagHandlers(deps: AppDeps): Handlers<typeof SPECS_FLAG_ROUTES> {
  const env = reviewWalkEnv(deps)
  return {
    'specs.flags.proposed': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const chat = await ownChat(tx, params.chatId, userId)
        traceProject(ctx, chat.projectId)
        const message = await readMessage(tx, params.messageId)
        const proposal = message?.chatId === chat.id ? message.proposals.find((p) => p.id === params.proposalId) : undefined
        if (!proposal) throw new ApiError('not_found')
        return proposedFlags(tx, userId, chat.projectId, proposal)
      },
    },
    'specs.flags.decide': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: SUGGESTION_CREATES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => ({ items: await decideFlag(env, { actor: actorOf(ctx), orgId: params.orgId, documentId: params.documentId }, params.threadId, body) }),
    },
  }
}
