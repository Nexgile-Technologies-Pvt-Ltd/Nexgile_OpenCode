/**
 * The address of a project that its people forward emails to, which then are feedback (BTN-3): `shop-feedback-k3v7…`, with random
 * letters as the address for Knowledge has them (`knowledge/mail/address.ts`). It is no secret: only an email of a member who sees
 * the project is taken (receive.ts). While this deployment takes no emails, or the switch `specs.knowledge_mail` is off, it is
 * not shown, and one that was made stays.
 */
import type { OrgTx } from '@nexgile/db'
import type { FeedbackMailAddressResult, SPECS_FEEDBACK_MAIL_ROUTES } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { randomLetters } from '../../knowledge/mail/address.ts'
import { traceProject } from '../../specs/http.ts'
import { feedbackProjectResource } from '../authz.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from '../limits.ts'
import { FEEDBACK_OWN_AUDIT } from '../public-form.ts'
import type { FeedbackActor } from '../service.ts'

/** Whether an email to this address is for a project's feedback and not for its knowledge, whose addresses have one part less. */
export const isFeedbackAddress = (to: string): boolean => /^[a-z0-9]+-feedback-/i.test(to.trim())
/** Whether emails are taken as feedback for the organisation now. */
export const feedbackMailOn = (deps: Pick<AppDeps, 'flags'>, orgId: string): boolean => deps.flags.isEnabled('specs.enabled', { orgId }) && deps.flags.isEnabled('specs.knowledge_mail', { orgId })

interface AddressRow {
  localPart: string
  createdAt: Date
  createdBy: string | null
}

async function findAddress(tx: OrgTx, projectId: string, opts: { lock?: boolean } = {}): Promise<AddressRow | null> {
  const [row] = await tx.named('feedback.mail.address')<AddressRow>`
    select local_part as "localPart", created_at as "createdAt", created_by as "createdBy" from feedback_mail_addresses
    where org_id = ${tx.orgId} and project_id = ${projectId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

type Change = { action: 'feedback.mail_address_made'; details: { project_id: string; replaced: boolean } } | { action: 'feedback.mail_address_removed'; details: { project_id: string } }

const record = (tx: OrgTx, audit: AuditSink, actor: FeedbackActor, requestId: string | null, projectId: string, change: Change): Promise<void> =>
  audit.record({ ...change, orgId: tx.orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'spec_project', id: projectId }, outcome: 'success', ip: null, userAgent: actor.userAgent ?? null, requestId }, tx)

/**
 * The project's address: the one it has, or a new one where it has none, or where `replace` names the one it has. Two people who
 * change it at once make one new address: the second one named one that is gone, and gets the new one.
 */
export async function makeFeedbackAddress(tx: OrgTx, audit: AuditSink, actor: FeedbackActor, projectId: string, opts: { domain: string; replace?: string; requestId?: string | null }): Promise<AddressRow> {
  // whoever comes second waits here, also while there is no row to lock
  const [project] = await tx.named('feedback.mail.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  if (!project) throw new ApiError('not_found')
  const before = await findAddress(tx, projectId, { lock: true })
  if (before && opts.replace?.trim().toLowerCase() !== `${before.localPart}@${opts.domain}`) return before
  await tx.named('feedback.mail.make')`
    insert into feedback_mail_addresses (org_id, project_id, local_part, created_by) values (${tx.orgId}, ${projectId}, ${`${project.key.toLowerCase()}-feedback-${randomLetters()}`}, ${actor.userId})
    on conflict (org_id, project_id) do update set local_part = excluded.local_part, created_by = excluded.created_by, created_at = now()`
  await record(tx, audit, actor, opts.requestId ?? null, projectId, { action: 'feedback.mail_address_made', details: { project_id: projectId, replaced: before !== null } })
  return (await findAddress(tx, projectId))!
}

/** Takes the address away; the messages that came stay. */
export async function removeFeedbackAddress(tx: OrgTx, audit: AuditSink, actor: FeedbackActor, projectId: string, requestId: string | null): Promise<void> {
  const gone = await tx.named('feedback.mail.remove')`delete from feedback_mail_addresses where org_id = ${tx.orgId} and project_id = ${projectId} returning 1`
  if (gone.length > 0) await record(tx, audit, actor, requestId, projectId, { action: 'feedback.mail_address_removed', details: { project_id: projectId } })
}

export function feedbackMailHandlers(deps: AppDeps, personOf: (ctx: RequestContext) => FeedbackActor): Handlers<typeof SPECS_FEEDBACK_MAIL_ROUTES> {
  const { inboundMail } = deps.config
  const result = (orgId: string, row: AddressRow | null): FeedbackMailAddressResult => {
    if (!inboundMail || !feedbackMailOn(deps, orgId)) return { available: false, mail: null }
    return { available: true, mail: row && { address: `${row.localPart}@${inboundMail.domain}`, createdAt: new Date(row.createdAt).toISOString(), createdBy: row.createdBy } }
  }
  return {
    'specs.feedbackMail.get': {
      authz: { action: 'feedback.submit', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return result(params.orgId, await findAddress(orgScope(ctx).tx, params.projectId))
      },
    },
    'specs.feedbackMail.make': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        if (!inboundMail) throw new ApiError('feature_disabled', 'This deployment takes no emails.')
        return result(params.orgId, await makeFeedbackAddress(orgScope(ctx).tx, deps.auditSink, personOf(ctx), params.projectId, { domain: inboundMail.domain, replace: body.replace, requestId: ctx.requestId }))
      },
    },
    'specs.feedbackMail.remove': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await removeFeedbackAddress(orgScope(ctx).tx, deps.auditSink, personOf(ctx), params.projectId, ctx.requestId)
        return result(params.orgId, null)
      },
    },
  }
}
