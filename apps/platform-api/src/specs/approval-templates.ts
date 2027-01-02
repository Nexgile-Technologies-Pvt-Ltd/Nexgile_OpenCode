/**
 * Templates of approval policies (SGN-1 step 7): an organisation's policies by name, and the one a project's new specs
 * start with.
 *
 * - Rows of `approval_policy_templates` (migration 0164), stored in the two parts a spec stores its policy in. Every
 *   member of the organisation reads them (`org.read`: a policy names people and roles, as a spec's does); its owners
 *   and admins write them (`org.update`), a person only: a token or an agent never decides who approves.
 * - A project's choice is `spec_projects.settings.approvalTemplateId` (no migration: a reader takes a missing key, or
 *   the id of a template that is gone, as Standard, the policy specs had before). `createSpec` copies the template into
 *   the new spec, whatever made the spec (the page, the API, an import); nothing later changes a spec that exists.
 * - A policy nobody could ever fulfil is refused (422 `not_enough_approvers`): a step for named people only that needs
 *   more than it names. Whether a project has the people is its own question, which its specs answer (`shortSteps`).
 * - Audit entries hold ids and counts, never a name.
 */
import type { OrgTx } from '@nexgile/db'
import { APPROVAL_TEMPLATE_LIMITS, DEFAULT_APPROVAL_POLICY, type ApprovalPolicy, type ApprovalTemplate, type CreateApprovalTemplateBody, type SPECS_APPROVAL_TEMPLATE_ROUTES, type UpdateApprovalTemplateBody } from '@nexgile/platform-client'
import { requiredInAll, shortSteps } from '@nexgile/spec-model/approval-steps'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { FlagKey } from '../flags/registry.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireUnchanged } from '../http/unchanged.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { basePolicyOf, everyRuleOf, namedInPolicy, patchedPolicy, policyOf, requireOrgMembers, requireReadableStepNames, requireSignatureFlag, requireStepsFlag, stepRulesOf, withoutPerson } from './approval-policy.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, WRITES } from './http.ts'
import type { SpecsChangeActor, SpecsContext } from './store.ts'
import { nameOrder } from '../text-search/name-order.ts'

interface TemplateRow {
  id: string
  name: string
  policy: unknown
  steps: unknown
  updatedAt: Date
  updatedBy: string | null
  projects: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const COLUMNS = (tx: OrgTx) => tx.fragment`
  t.id::text as id, t.name, t.policy, t.steps, t.updated_at as "updatedAt", t.updated_by::text as "updatedBy",
  (select count(*)::int from spec_projects p where p.org_id = t.org_id and p.archived_at is null and p.settings ->> 'approvalTemplateId' = t.id::text) as projects`

/** A template's policy. One from before REG-1.3 says nothing of open points: they block an approval of the specs it starts, as of every new spec. */
const templatePolicy = (r: Pick<TemplateRow, 'policy' | 'steps'>): ApprovalPolicy => ({ blockOnOpenPoints: true, ...policyOf(r.policy, r.steps) })

const templateJson = (r: TemplateRow): ApprovalTemplate => ({
  id: r.id,
  name: r.name,
  policy: templatePolicy(r),
  projects: r.projects,
  updatedAt: new Date(r.updatedAt).toISOString(),
  updatedBy: r.updatedBy,
})

/** The organisation's templates, by name. */
export async function listApprovalTemplates(tx: OrgTx): Promise<ApprovalTemplate[]> {
  const rows = await tx.named('specs.approval_templates.list')<TemplateRow>`
    select ${COLUMNS(tx)} from approval_policy_templates t where t.org_id = ${tx.orgId} order by ${nameOrder(tx, tx.fragment`t.name`)}, t.id limit ${APPROVAL_TEMPLATE_LIMITS.perOrg}`
  return rows.map(templateJson)
}

async function readTemplate(tx: OrgTx, id: string, forUpdate = false): Promise<TemplateRow | null> {
  const rows = forUpdate
    ? await tx.named('specs.approval_templates.lock')<TemplateRow>`select ${COLUMNS(tx)} from approval_policy_templates t where t.id = ${id} and t.org_id = ${tx.orgId} for update of t`
    : await tx.named('specs.approval_templates.get')<TemplateRow>`select ${COLUMNS(tx)} from approval_policy_templates t where t.id = ${id} and t.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** The policy as it is stored: its totals worked out, its people members, and enough of them. `before`: what a changed template said. */
async function checkedPolicy(tx: OrgTx, policy: ApprovalPolicy, before: ApprovalPolicy = DEFAULT_APPROVAL_POLICY): Promise<ApprovalPolicy> {
  requireReadableStepNames(before, policy)
  // RPL-2's rehearsal is about the data one spec moves: it is asked for there, never by a template
  const out = { ...patchedPolicy(DEFAULT_APPROVAL_POLICY, policy), requireRehearsal: false }
  await requireOrgMembers(tx, namedInPolicy(out))
  for (const steps of everyRuleOf(out)) {
    // whoever joins may get a role, so only a list of names can be too short
    const named = [...new Set(steps.flatMap((s) => s.approvers))]
    const enough = Array.from({ length: requiredInAll(steps) }, (_, i) => `someone ${i}`)
    const short = shortSteps(steps, (s) => (s.approverRoles.length > 0 ? [...named, ...enough] : s.approvers), { allowSamePerson: out.allowSamePerson })[0]
    if (short) throw new ApiError('not_enough_approvers', undefined, { details: { approvers: short.people, required: short.required, ...(short.name ? { step: short.name, stepId: short.stepId } : {}) } })
  }
  return out
}

const requirePerson = (actor: SpecsChangeActor) => {
  if (actor.source !== 'person') throw new ApiError('forbidden', 'Only a person can change who approves.')
}

const stepCount = (policy: ApprovalPolicy) => everyRuleOf(policy).reduce((most, steps) => Math.max(most, steps.length), 1)

async function audit(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, entry: { action: 'specs.approval_template.created' | 'specs.approval_template.updated'; steps: number; templateId: string } | { action: 'specs.approval_template.deleted'; templateId: string; projects: number }): Promise<void> {
  await ctx.audit.record(
    {
      ...(entry.action === 'specs.approval_template.deleted'
        ? { action: entry.action, details: { template_id: entry.templateId, projects: entry.projects } }
        : { action: entry.action, details: { template_id: entry.templateId, steps: entry.steps } }),
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'organization', id: tx.orgId },
      outcome: 'success',
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

const nameTaken = () => new ApiError('conflict', 'Another approval template has this name.', { details: { reason: 'name_taken' } })

export async function createApprovalTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, body: CreateApprovalTemplateBody): Promise<ApprovalTemplate> {
  requirePerson(actor)
  const policy = await checkedPolicy(tx, body.policy)
  // one at a time in an organisation, so the count holds
  await tx.named('specs.approval_templates.org_lock')`select 1 from organizations where id = ${tx.orgId} for no key update`
  const [{ n }] = (await tx.named('specs.approval_templates.count')<{ n: number }>`select count(*)::int as n from approval_policy_templates where org_id = ${tx.orgId}`) as [{ n: number }]
  if (n >= APPROVAL_TEMPLATE_LIMITS.perOrg) {
    throw new ApiError('limit_reached', `An organisation has at most ${APPROVAL_TEMPLATE_LIMITS.perOrg} approval templates.`, { details: { limit: 'approval_templates', max: APPROVAL_TEMPLATE_LIMITS.perOrg } })
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  const made = await tx.named('specs.approval_templates.insert')<{ id: string }>`
    insert into approval_policy_templates (id, org_id, name, policy, steps, updated_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${body.name}, ${basePolicyOf(policy)}::jsonb, ${stepRulesOf(policy)}::jsonb, ${actor.userId}, ${at}, ${at})
    on conflict (org_id, lower(name)) do nothing returning id`
  if (made.length === 0) throw nameTaken()
  await audit(tx, ctx, actor, { action: 'specs.approval_template.created', templateId: id, steps: stepCount(policy) })
  return templateJson((await readTemplate(tx, id))!)
}

/** The specs that started with it keep their copy. */
export async function updateApprovalTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, templateId: string, body: UpdateApprovalTemplateBody): Promise<ApprovalTemplate> {
  requirePerson(actor)
  const row = await readTemplate(tx, templateId, true)
  if (!row) throw new ApiError('not_found')
  if (body.policy) requireUnchanged(body.expected, templatePolicy(row))
  const policy = body.policy ? await checkedPolicy(tx, body.policy, templatePolicy(row)) : templatePolicy(row)
  const name = body.name ?? row.name
  const taken = await tx.named('specs.approval_templates.name')`select 1 from approval_policy_templates where org_id = ${tx.orgId} and lower(name) = lower(${name}) and id <> ${templateId}`
  if (taken.length > 0) throw nameTaken()
  await tx.named('specs.approval_templates.update')`
    update approval_policy_templates set name = ${name}, policy = ${basePolicyOf(policy)}::jsonb, steps = ${stepRulesOf(policy)}::jsonb, updated_by = ${actor.userId}, updated_at = ${new Date(ctx.now())}
    where id = ${templateId} and org_id = ${tx.orgId}`
  await audit(tx, ctx, actor, { action: 'specs.approval_template.updated', templateId, steps: stepCount(policy) })
  return templateJson((await readTemplate(tx, templateId))!)
}

/** Projects that chose it go back to Standard for their next specs. */
export async function deleteApprovalTemplate(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, templateId: string): Promise<void> {
  requirePerson(actor)
  const gone = await tx.named('specs.approval_templates.delete')`delete from approval_policy_templates where id = ${templateId} and org_id = ${tx.orgId} returning id`
  if (gone.length === 0) throw new ApiError('not_found')
  const projects = await tx.named('specs.approval_templates.forget')`
    with chose as (select id from spec_projects where org_id = ${tx.orgId} and settings ->> 'approvalTemplateId' = ${templateId} order by id for no key update)
    update spec_projects p set settings = p.settings - 'approvalTemplateId' from chose where p.org_id = ${tx.orgId} and p.id = chose.id returning p.id`
  await audit(tx, ctx, actor, { action: 'specs.approval_template.deleted', templateId, projects: projects.length })
}

/** A person who left the organisation is named in no template of it. */
export async function forgetPersonInTemplates(tx: OrgTx, userId: string): Promise<void> {
  const rows = await tx.named('specs.approval_templates.naming')<{ id: string; policy: ApprovalPolicy; steps: unknown }>`
    select id, policy, steps from approval_policy_templates
    where org_id = ${tx.orgId} and (strpos(policy::text, ${userId}) > 0 or strpos(steps::text, ${userId}) > 0) order by id for no key update`
  for (const row of rows) {
    const policy = { ...row.policy, approvers: row.policy.approvers.filter((id) => id !== userId) }
    await tx.named('specs.approval_templates.forget_person')`
      update approval_policy_templates set policy = ${policy}::jsonb, steps = ${row.steps === null ? null : withoutPerson(row.steps, userId)}::jsonb where id = ${row.id} and org_id = ${tx.orgId}`
  }
}

// ---- a project's choice ----

/** The template a project's new specs start with, or null (none chosen, or it is gone). */
async function chosenTemplate(tx: OrgTx, projectId: string): Promise<TemplateRow | null> {
  const [row] = await tx.named('specs.approval_default.get')<{ id: string | null }>`
    select settings ->> 'approvalTemplateId' as id from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
  return row?.id && UUID.test(row.id) ? readTemplate(tx, row.id) : null
}

export async function putApprovalDefault(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, templateId: string | null): Promise<{ templateId: string | null }> {
  requirePerson(actor)
  // Held until this commits, so that it is not deleted in between. Before the project, as whoever deletes it has the template and then asks for the
  // projects that chose it: else the two would wait for each other.
  const there = templateId === null ? [] : await tx.named('specs.approval_templates.share')`select 1 from approval_policy_templates where id = ${templateId} and org_id = ${tx.orgId} for key share`
  const rows = await tx.named('specs.approval_default.lock')<{ id: string | null }>`
    select settings ->> 'approvalTemplateId' as id from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null for no key update`
  const project = rows[0]
  if (!project) throw new ApiError('not_found')
  if (templateId !== null && there.length === 0) throw new ApiError('validation_failed', 'This approval template is not there any more.', { details: [{ path: 'templateId', message: 'names no approval template of this organisation' }] })
  if ((project.id ?? null) === templateId) return { templateId }
  await tx.named('specs.approval_default.set')`
    update spec_projects set settings = case when ${templateId}::text is null then settings - 'approvalTemplateId' else jsonb_set(settings, '{approvalTemplateId}', to_jsonb(${templateId}::text)) end,
      updated_at = greatest(updated_at, ${new Date(ctx.now())})
    where id = ${projectId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.approval_default.changed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, template_id: templateId },
    meta: actor.meta,
  })
  return { templateId }
}

/** The policy a spec made now would get (`copyApprovalDefault`). */
export async function newSpecPolicy(tx: OrgTx, projectId: string): Promise<ApprovalPolicy> {
  const row = await chosenTemplate(tx, projectId)
  return row ? templatePolicy(row) : DEFAULT_APPROVAL_POLICY
}

/** `createSpec`: the new spec gets the policy its project chose (nothing to do for Standard, which it was made with). */
export async function copyApprovalDefault(tx: OrgTx, projectId: string, specId: string): Promise<void> {
  const row = await chosenTemplate(tx, projectId)
  if (!row) return
  const policy = templatePolicy(row)
  await tx.named('specs.approval_default.copy')`
    update specs set approval_policy = ${basePolicyOf(policy)}::jsonb, approval_steps = ${stepRulesOf(policy)}::jsonb where id = ${specId} and org_id = ${tx.orgId}`
}

// ---- routes ----

type R = typeof SPECS_APPROVAL_TEMPLATE_ROUTES

export function approvalTemplateHandlers(deps: AppDeps): Handlers<R> {
  const checkFlag = (orgId: string, actor: SpecsChangeActor, policy: ApprovalPolicy | undefined) => {
    if (!policy) return
    const enabled = (key: FlagKey, ctx: { orgId: string }) => deps.flags.isEnabled(key, ctx)
    requireSignatureFlag(enabled, orgId, actor.userId, policy)
    requireStepsFlag(enabled, orgId, actor.userId, policy)
  }
  return {
    'specs.approvalTemplates.list': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return { items: await listApprovalTemplates(orgScope(ctx).tx) }
      },
    },

    'specs.approvalTemplates.create': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        checkFlag(params.orgId, actorOf(ctx), body.policy)
        return createApprovalTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), body)
      },
    },

    'specs.approvalTemplates.update': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        checkFlag(params.orgId, actorOf(ctx), body.policy)
        return updateApprovalTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.templateId, body)
      },
    },

    'specs.approvalTemplates.delete': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteApprovalTemplate(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.templateId)
        return undefined
      },
    },

    'specs.approvalDefault.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { templateId: (await chosenTemplate(orgScope(ctx).tx, params.projectId))?.id ?? null }
      },
    },

    'specs.approvalDefault.put': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return putApprovalDefault(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.projectId, body.templateId)
      },
    },
  }
}
