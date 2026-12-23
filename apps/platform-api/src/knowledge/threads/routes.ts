/** The route of SRC-13's saved threads (schemas/knowledge-threads.ts): what Slack sends us (slack/webhook.ts). */
import { KNOWLEDGE_THREAD_LIMITS, type KNOWLEDGE_THREAD_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { SIGNATURE_HEADER, TIME_HEADER } from './slack/signature.ts'
import { receiveSlack } from './slack/webhook.ts'

export const KNOWLEDGE_THREADS_FLAG = 'specs.knowledge_threads'

/** Whether the organisation may connect a chat and save threads now. */
export const threadsOn = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean =>
  (['specs.knowledge', 'specs.knowledge_connections', KNOWLEDGE_THREADS_FLAG] as const).every((flag) => deps.flags.isEnabled(flag, { orgId }))

export function knowledgeThreadHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_THREAD_ROUTES> {
  return {
    'webhooks.slack': {
      // anyone may call it: the signature is checked before anything is done
      authz: async () => 'allow' as const,
      rateLimit: { key: 'global', limit: 100, windowSeconds: 1 },
      audit: { none: 'threads/save.ts writes specs.knowledge.thread_saved in the transaction of the change, and a wrong signature is audited specs.knowledge.thread_refused by slack/webhook.ts' },
      async handle(ctx, { bodyStream }) {
        const { refused, answer } = await receiveSlack(
          {
            db: deps.db,
            auditSink: deps.auditSink,
            connections: deps.knowledgeConnections,
            enabled: (orgId) => threadsOn(deps, orgId),
            knowledge: {
              audit: deps.auditSink,
              config: deps.config.knowledge,
              onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
              onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
            },
            now: deps.now,
            appUrl: deps.config.publicUrl,
            messages: deps.metrics.knowledgeThreads,
          },
          {
            body: new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
            time: ctx.headers.get(TIME_HEADER),
            signature: ctx.headers.get(SIGNATURE_HEADER),
            log: ctx.log,
            overLimit: async (id) => !(await deps.rateLimitStore.hit(`webhooks.slack:${id}`, KNOWLEDGE_THREAD_LIMITS.webhooksPerMinute, 60)).allowed,
            mayNote: async (id) => (await deps.rateLimitStore.hit(`specs.knowledge.thread_refused:${id}:${Math.floor(deps.now() / 60_000)}`, 1, 60)).allowed,
          },
        )
        if (refused) throw new ApiError('unauthenticated', 'The signature is missing, too old or wrong.')
        return answer
      },
    },
  }
}
