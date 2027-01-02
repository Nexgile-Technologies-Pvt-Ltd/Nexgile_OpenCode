/**
 * The routes of SRC-13's emails (schemas/knowledge-mail.ts): the address of a project, for who may add files to it, and the
 * one our mail service hands each email to (receive.ts). The switch `specs.knowledge_mail` closes making an address and the
 * receiving; while it is off, or this deployment has no mail service, the address is not shown. An email to a project's address for
 * feedback (BTN-3) comes the same way, and feedback/mail/receive.ts takes it.
 */
import { KNOWLEDGE_MAIL_LIMITS, MAIL_SECRET_HEADER, MAIL_TO_HEADER, type KNOWLEDGE_MAIL_ROUTES, type KnowledgeMailAddressResult } from '@nexgile/platform-client'
import { authorize, orgScope } from '../../authz/authorize.ts'
import { feedbackMailOn, isFeedbackAddress } from '../../feedback/mail/address.ts'
import { receiveFeedbackMail } from '../../feedback/mail/receive.ts'
import { feedbackEnv } from '../../feedback/routes.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { actorOf, traceProject } from '../../specs/http.ts'
import { holdsSecret } from '../../trackers/azure/webhooks.ts'
import { KNOWLEDGE_PROJECT_RESOURCE } from '../authz.ts'
import { extractorFor, type KnowledgeExtractor } from '../extractor.ts'
import { findMailAddress, mailAddressJson, makeMailAddress, removeMailAddress, type MailAddressRow } from './address.ts'
import { isForLater, isTaken, receiveMail, type IncomingMail } from './receive.ts'

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

const OWN_ROWS = 'mail/address.ts writes specs.knowledge.mail_address_made or mail_address_removed in the transaction of the change (never the address)'
type ProjectParams = { params: { orgId: string; projectId: string } }
const project = (i: ProjectParams) => ({ type: KNOWLEDGE_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })

/** `to` as the header has it: percent-encoded, because an address may hold other letters than a header can. */
function addressIn(header: string | null): string {
  try {
    return decodeURIComponent(header ?? '')
  } catch {
    return ''
  }
}

export function knowledgeMailHandlers(deps: AppDeps): Handlers<typeof KNOWLEDGE_MAIL_ROUTES> {
  const { inboundMail } = deps.config
  let reader: KnowledgeExtractor | undefined
  const extractor = () => (reader ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  const enabled = (orgId: string) => deps.flags.isEnabled('specs.knowledge', { orgId }) && deps.flags.isEnabled('specs.knowledge_mail', { orgId })
  const result = async (ctx: RequestContext, input: ProjectParams, row: MailAddressRow | null): Promise<KnowledgeMailAddressResult> => {
    const { orgId } = input.params
    const canChange = (await authorize(ctx, 'knowledge.decide', { orgId, resource: project(input) })).allow
    if (!inboundMail || !enabled(orgId)) return { available: false, mail: null, canChange }
    return { available: true, mail: row && mailAddressJson(row, inboundMail.domain), canChange }
  }

  return {
    'specs.knowledgeMail.get': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: project },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return result(ctx, { params }, await findMailAddress(orgScope(ctx).tx, params.projectId))
      },
    },

    'specs.knowledgeMail.make': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: project },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        if (!inboundMail) throw new ApiError('feature_disabled', 'This deployment takes no emails.')
        const { userId, meta } = actorOf(ctx)
        const mayChange = (await authorize(ctx, 'knowledge.decide', { orgId: params.orgId, resource: project({ params }) })).allow
        const row = await makeMailAddress(orgScope(ctx).tx, deps.auditSink, { userId, meta }, params.projectId, { domain: inboundMail.domain, replace: body.replace, mayChange })
        return result(ctx, { params }, row)
      },
    },

    'specs.knowledgeMail.remove': {
      authz: { action: 'knowledge.decide', orgFrom: 'params.orgId', resource: project },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { userId, meta } = actorOf(ctx)
        await removeMailAddress(orgScope(ctx).tx, deps.auditSink, { userId, meta }, params.projectId)
        return result(ctx, { params }, null)
      },
    },

    'webhooks.mail': {
      // anyone may call it: the secret is checked before the body is read
      authz: async () => 'allow' as const,
      rateLimit: { key: 'global', limit: 100, windowSeconds: 1, eachAddress: 10 },
      audit: { none: 'mail/receive.ts writes specs.knowledge.file_added for an email that becomes a file, feedback/mail/receive.ts feedback.item_created for one that is feedback; one that is refused changes nothing' },
      async handle(ctx, { bodyStream }) {
        const sent = ctx.headers.get(MAIL_SECRET_HEADER)
        if (!inboundMail?.secrets.some((secret) => holdsSecret(sent, secret) === 'valid')) throw new ApiError('unauthenticated', 'The mail service is not known here.')
        const mail: IncomingMail = {
          to: addressIn(ctx.headers.get(MAIL_TO_HEADER)),
          domain: inboundMail.domain,
          raw: new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()),
          log: ctx.log,
          overLimit: async (orgId) => !(await deps.rateLimitStore.hit(`webhooks.mail:${orgId}`, KNOWLEDGE_MAIL_LIMITS.perOrgMinute, 60)).allowed,
        }
        if (isFeedbackAddress(mail.to)) {
          const found = await receiveFeedbackMail(
            { db: deps.db, objects: deps.objects, enabled: (orgId) => feedbackMailOn(deps, orgId), extractor, feedback: feedbackEnv(deps, ctx), now: deps.now, mails: deps.metrics.knowledgeMails },
            mail,
          )
          return { taken: isTaken(found), ...(isForLater(found) ? { later: true as const } : {}) }
        }
        const found = await receiveMail(
          {
            db: deps.db,
            objects: deps.objects,
            enabled,
            refuses: async (orgId, contentType) => (await deps.objects.classes.knowledge?.refuses?.(orgId, contentType)) ?? false,
            knowledge: {
              audit: deps.auditSink,
              config: deps.config.knowledge,
              onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
              onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
            },
            fileMaxBytes: deps.config.knowledge.fileMaxBytes,
            now: deps.now,
            mails: deps.metrics.knowledgeMails,
          },
          mail,
        )
        return { taken: isTaken(found), ...(isForLater(found) ? { later: true as const } : {}) }
      },
    },
  }
}
