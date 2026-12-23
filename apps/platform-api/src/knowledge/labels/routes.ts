/**
 * The routes of the confidentiality labels (SRC-15; schemas/knowledge-labels.ts says what they mean, store.ts what each needs).
 * The kill switch `specs.knowledge_labels` closes the two that give something a label it did not have: adding one, and setting
 * one on a file. Rules stay in force while it is off, so they can be read and changed.
 */
import type { KNOWLEDGE_LABEL_ROUTES } from '@nexgile/platform-client'
import { authorize, orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { hostedModelGate, hostedModelOffered } from '../../modules/ai-settings/hosted-model.ts'
import { actorOf } from '../../specs/http.ts'
import { KNOWLEDGE_FILE_RESOURCE, KNOWLEDGE_ORG_RESOURCE } from '../authz.ts'
import type { KnowledgeActor, KnowledgeContext } from '../files.ts'
import { createLabel, deleteLabel, listLabels, setFileLabel, setLabelSettings, updateLabel } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function knowledgeLabelHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_LABEL_ROUTES> {
  const context = (ctx: RequestContext): Pick<KnowledgeContext, 'audit' | 'onLimit'> => ({
    audit: deps.auditSink,
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  })
  const callerOf = (ctx: RequestContext): KnowledgeActor => {
    const { userId, meta } = actorOf(ctx)
    return { userId, meta }
  }
  const now = () => new Date(deps.now())
  const list = async (ctx: RequestContext, orgId: string, decides?: boolean) =>
    listLabels(orgScope(ctx).tx, { decides: decides ?? (await authorize(ctx, 'knowledge.connect', { orgId })).allow, hosted: hostedModelOffered(hostedModelGate(deps), orgId) })
  const admins = { action: 'knowledge.connect', orgFrom: 'params.orgId' } as const
  const inStore = (action: string) => ({ none: `labels/store.ts writes ${action} in the transaction of the change` })

  return {
    'specs.knowledgeLabels.list': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_ORG_RESOURCE, id: params.orgId, orgId: params.orgId }) },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => list(ctx, params.orgId),
    },

    'specs.knowledgeLabels.create': {
      authz: admins,
      rateLimit: CHANGES,
      audit: inStore('specs.knowledge.label_added'),
      handle: async (ctx, { body }) => ({ label: await createLabel(orgScope(ctx).tx, context(ctx), callerOf(ctx), body, now()) }),
    },

    'specs.knowledgeLabels.update': {
      authz: admins,
      rateLimit: CHANGES,
      audit: inStore('specs.knowledge.label_changed'),
      handle: async (ctx, { params, body }) => ({ label: await updateLabel(orgScope(ctx).tx, context(ctx), callerOf(ctx), params.labelId, body, now()) }),
    },

    'specs.knowledgeLabels.delete': {
      authz: admins,
      rateLimit: CHANGES,
      audit: inStore('specs.knowledge.label_deleted'),
      async handle(ctx, { params }) {
        await deleteLabel(orgScope(ctx).tx, context(ctx), callerOf(ctx), params.labelId)
        return undefined
      },
    },

    'specs.knowledgeLabels.settings': {
      authz: admins,
      rateLimit: CHANGES,
      audit: inStore('specs.knowledge.label_settings_set'),
      async handle(ctx, { params, body }) {
        await setLabelSettings(orgScope(ctx).tx, context(ctx), callerOf(ctx), body, now())
        return list(ctx, params.orgId, true)
      },
    },

    'specs.knowledgeLabels.setOnFile': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: ({ params }) => ({ type: KNOWLEDGE_FILE_RESOURCE, id: params.fileId, orgId: params.orgId }) },
      rateLimit: CHANGES,
      audit: inStore('specs.knowledge.label_set'),
      async handle(ctx, { params, body }) {
        const decides = (await authorize(ctx, 'knowledge.connect', { orgId: params.orgId })).allow
        return { file: await setFileLabel(orgScope(ctx).tx, context(ctx), callerOf(ctx), params.fileId, body, decides, now()) }
      },
    },
  }
}
