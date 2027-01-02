/** The routes of SRC-13's saved threads (schemas/knowledge-threads.ts): what Slack (slack/webhook.ts) and Microsoft Teams (teams/webhook.ts) send us. */
import { type ChatConnectionKind, KNOWLEDGE_THREAD_LIMITS, type KNOWLEDGE_THREAD_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { ChatMessage, ThreadWebhookDeps } from './receive.ts'
import { SIGNATURE_HEADER, TIME_HEADER } from './slack/signature.ts'
import { receiveSlack } from './slack/webhook.ts'
import { BotKeys } from './teams/token.ts'
import { receiveTeams } from './teams/webhook.ts'

export const KNOWLEDGE_THREADS_FLAG = 'specs.knowledge_threads'

/** Whether the organisation may connect this chat and save threads from it now. */
export const threadsOn = (deps: Pick<AppDeps, 'flags'>, orgId: string, kind: ChatConnectionKind): boolean =>
  (['specs.knowledge', 'specs.knowledge_connections'] as const).every((flag) => deps.flags.isEnabled(flag, { orgId })) && deps.flags.isPlaceOn(KNOWLEDGE_THREADS_FLAG, kind, { orgId })

// anyone may call them: the signature is checked before anything is done
const OPEN = {
  authz: async () => 'allow' as const,
  rateLimit: { key: 'global', limit: 100, windowSeconds: 1, eachAddress: 10 },
  audit: { none: 'threads/save.ts writes specs.knowledge.thread_saved in the transaction of the change, and a wrong signature is audited specs.knowledge.thread_refused by threads/receive.ts' },
} as const
const refusedAs = (what: string) => new ApiError('unauthenticated', `The ${what} is missing, too old or wrong.`)

export function knowledgeThreadHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_THREAD_ROUTES> {
  const forAll: ThreadWebhookDeps = {
    db: deps.db,
    auditSink: deps.auditSink,
    connections: deps.knowledgeConnections,
    enabled: (orgId, kind) => threadsOn(deps, orgId, kind),
    knowledge: {
      audit: deps.auditSink,
      config: deps.config.knowledge,
      onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
      onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
    },
    now: deps.now,
    appUrl: deps.config.publicUrl,
    messages: deps.metrics.knowledgeThreads,
  }
  const keys = new BotKeys(deps.now, deps.knowledgeConnections.fetchRules)
  const messageOf = async (route: keyof typeof KNOWLEDGE_THREAD_ROUTES, log: Logger, body: ReadableStream<Uint8Array> | undefined): Promise<ChatMessage> => ({
    body: new Uint8Array(await new Response(body ?? null).arrayBuffer()),
    log,
    overLimit: async (id) => !(await deps.rateLimitStore.hit(`${route}:${id}`, KNOWLEDGE_THREAD_LIMITS.webhooksPerMinute, 60)).allowed,
    mayNote: async (id) => (await deps.rateLimitStore.hit(`specs.knowledge.thread_refused:${id}:${Math.floor(deps.now() / 60_000)}`, 1, 60)).allowed,
  })
  return {
    'webhooks.slack': {
      ...OPEN,
      async handle(ctx, { bodyStream }) {
        const { refused, answer } = await receiveSlack(forAll, { ...(await messageOf('webhooks.slack', ctx.log, bodyStream)), time: ctx.headers.get(TIME_HEADER), signature: ctx.headers.get(SIGNATURE_HEADER) })
        if (refused) throw refusedAs('signature')
        return answer
      },
    },
    'webhooks.teams': {
      ...OPEN,
      async handle(ctx, { bodyStream }) {
        const { refused, answer } = await receiveTeams({ ...forAll, keys }, { ...(await messageOf('webhooks.teams', ctx.log, bodyStream)), authorization: ctx.headers.get('authorization') })
        if (refused) throw refusedAs('token')
        return answer
      },
    },
  }
}
