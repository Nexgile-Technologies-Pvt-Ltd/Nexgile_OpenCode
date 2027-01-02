/**
 * The specs service (SPC-01): the functions the handlers, the `spec-project` seed and later issues call to change
 * spec projects, members, connected repositories and specs. Each runs on a transaction of one organisation
 * (`withOrg`, the binder's `orgScope(ctx).tx` in a route), checks the limits, writes the rows and records the
 * change with `recordSpecsEvent` (activity and audit) in the same transaction.
 *
 * Uniqueness is the database's: `insert … on conflict do nothing` answers a taken key or slug without breaking the
 * transaction, and two parallel requests cannot both pass. The last-owner rule is a deferred constraint trigger
 * (migration 0012) that the member functions run at once (`set constraints … immediate`) so its refusal is a 409.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { buildStarterDocument, type SpecStarter } from '@nexgile/spec-model/starter-documents'
import { createWorkflowState, defaultFlowForType, type DesignLevel, type SpecFlow, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { SPEC_DOC_KINDS_BY_TYPE, type SpecDocKind, type SpecType } from '@nexgile/spec-model/types'
import { renderedTemplateBytes, specTemplateType } from '@nexgile/spec-model/templates'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names'
import type { SpecDocumentRow, SpecProjectKind, SpecProjectMemberRow, SpecProjectRepositoryRow, SpecProjectRow, SpecRow } from '@nexgile/db'
import { AGENT_WORKSPACE_REPOSITORIES, PROGRAMME_LIMITS, PROJECT_REPOSITORIES_MAX, DEFAULT_APPROVAL_POLICY, DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT, SPEC_OWN_LETTERS, SPEC_PROJECT_KEY_PATTERN, isOwnLetters, type AgentReads } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { memberMay } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import { refuseOverwriting } from '../http/meanwhile.ts'
import { hasAccount } from '../modules/identity/has-account.ts'
import type { MemberRemoved } from '../modules/orgs/hooks.ts'
import { effectiveRole, ownsProject, ownsProjectRow, type SpecsActor, type SpecsRole } from './authz.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsRequestMeta } from './activity.ts'
import { stepRulesOf } from './approval-policy.ts'
import { copyApprovalDefault } from './approval-templates.ts'
import { refuseOtherRole } from './changed-since.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { followDeletedDocuments } from './demands/link-rows.ts'
import { documentArrived, documentsMade } from './design-docs/store.ts'
import { formerNames, lastWithKey, namesArray } from './former-names.ts'
import { freeKeyForProject } from './org-knowledge-project.ts'
import { copyOrgTemplates, projectTemplateTexts, projectWritingStandard } from './templates.ts'
import { addBuiltinSkills } from './builtin-skills.ts'
import { uuidArray } from './work-items/rules.ts'

/** The limits of SPC-01 step 6 (SPECS_* environment variables; PLT-11 may lower them per plan). */
export interface SpecsLimits {
  maxProjectsPerOrg: number
  maxMembersPerProject: number
  maxSpecsPerProject: number
  maxDocumentsPerProject: number
  /** Markdown, UTF-8 bytes; enforced by SPC-02 and SPC-13 on writes, and here on the starter documents. */
  maxDocumentBytes: number
  maxTitleChars: number
}

export const DEFAULT_SPECS_LIMITS: SpecsLimits = Object.freeze({
  maxProjectsPerOrg: 200,
  maxMembersPerProject: 500,
  maxSpecsPerProject: 500,
  maxDocumentsPerProject: 5_000,
  maxDocumentBytes: 524_288,
  maxTitleChars: 200,
})

/** Names of the limits as `details.limit` of `limit_reached` and the label of `specs_limit_reached_total`. */
export type SpecsLimitName =
  | 'projects_per_org'
  // SGN-4: an organisation's programmes, and the projects of one (`PROGRAMME_LIMITS`)
  | 'programmes_per_org'
  | 'projects_per_programme'
  | 'programme_releases_per_programme'
  | 'members_per_project'
  // SGN-7: the people with a role on parts of a project (`SPECS_AREA_LIMITS.membersPerProject`)
  | 'area_members_per_project'
  | 'specs_per_project'
  // DOC-7: the folders of a project's specification (`SPEC_CONTENTS_LIMITS.folders`)
  | 'folders_per_project'
  | 'documents_per_project'
  | 'document_bytes'
  | 'title_chars'
  | 'project_documents_per_project'
  // RPO-5.1: the repositories connected to a project (`PROJECT_REPOSITORIES_MAX`)
  | 'repositories_per_project'
  | 'design_documents_per_project'
  // DOC-5: a template's Markdown (`MAX_TEMPLATE_BYTES`)
  | 'template_bytes'
  // DSI-4: the terms of a project, and of the organisation (`SPEC_TERM_LIMITS.perList`)
  | 'terms_per_project'
  | 'terms_per_org'
  // SCP-5: the organisation's own entries of the catalogue of quality targets (`SPEC_QUALITY_LIMITS.ownPerOrg`)
  | 'quality_entries_per_org'
  // SCP-12: the organisation's own topics (`TOPIC_LIMITS.ownPerOrg`)
  | 'own_topics_per_org'
  // DPH-3: the own cases of a project's or an organisation's list (`REQUIREMENT_CASE_LIMITS.own`)
  | 'own_cases_per_list'
  // SCP-11: the requirements one Scope board holds, and those one requirement needs (`SCOPE_LIMITS`)
  | 'requirements_per_scope'
  | 'goals_per_requirement'
  | 'needs_per_requirement'
  // RPO-16: comparisons of features of several projects, and the rules of one (`COMPARISON_LIMITS`)
  | 'feature_comparisons_per_org'
  | 'rules_per_feature_comparison'
  | 'repository_templates_per_org'
  | 'repository_creations_per_project'
  | 'parity_plans_per_project'
  // RPL-5: plans for a switch-over, their steps and runs, and the entries of a run's log (`CUTOVER_LIMITS`)
  | 'cutover_plans'
  | 'cutover_steps'
  | 'cutover_runs'
  | 'cutover_entries'
  // RPO-7: the areas of a long recovery run (`RECOVERY_LIMITS.areas`)
  | 'recovery_areas'
  // RPL-7: the places of a project (`PLACE_LIMITS`)
  | 'places'
  // RPL-3: the steps and kinds of record of a parity plan, and the features one step names (`TRANSITION_LIMITS`)
  | 'transition_steps'
  // RPL-9: what has to be done to close the old system of a plan, and its later dates (`CLOSING_LIMITS`)
  | 'closing_points'
  | 'closing_dates'
  // RPL-8: merges of products in one project (`PRODUCT_MERGE_LIMITS`)
  | 'product_merges_per_project'
  // RPL-6: the expected differences of a plan (`PARITY_RUN_LIMITS`)
  | 'parity_run_rules'
  | 'measurement_imports'
  // SGN-6: the requirements a project shares, the versions of one, and the places that use one (`SHARED_REQUIREMENT_LIMITS`)
  | 'shared_requirements'
  | 'shared_requirement_versions'
  | 'shared_requirement_places'
  // DBR-10: programs whose source is lost, and what is seen of one (`LOST_PROGRAM_LIMITS`)
  | 'lost_programs'
  | 'lost_program_screens'
  | 'lost_program_tries'
  | 'lost_program_notes'
  // IMP-9: the upgrades of SAP or Salesforce of a project (`PLATFORM_LIMITS`)
  | 'platform_upgrades'
  | 'transition_records'
  | 'transition_features_per_step'
  // SCP-1: the lists of demands of a project, and the demands of one list (`DEMAND_LIMITS`)
  | 'demand_lists_per_project'
  | 'demands_per_list'
  | 'requirements_per_demand'
  // SCP-7: the proofs of a control, the organisation's lists a project uses, and the projects that use one (`CONTROL_LIMITS`)
  | 'proofs_per_control'
  | 'control_lists_per_project'
  | 'projects_per_control_list'
  // EDT-7: people one document is shared with (`SPECS_SHARE_LIMITS.perDocument`)
  | 'shares_per_document'
  // SGN-2: guests and open invitations of one document or spec (`GUEST_LIMITS.perTarget`)
  | 'guests_per_document'
  // SGN-10: with a role on one whole project
  | 'guests_per_project'
  // SCP-6: a project's question sets, those an agent proposed, and the people of one
  | 'question_sets'
  | 'question_sets_proposed'
  | 'question_set_people'
  // SSK-1: a project's skills (`MAX_SKILLS_PER_PROJECT`)
  | 'skills_per_project'
  // DOC-1: a project's feature documents (`MAX_FEATURES_PER_PROJECT`), and the features one spec changes (`MAX_FEATURES_PER_SPEC`)
  | 'features_per_project'
  | 'features_per_spec'
  // DBR-1.2, RPO-17: a project's imports of one kind, and the versions of one (`CODE_IMPORT_LIMITS`)
  | 'code_imports_per_project'
  | 'code_import_versions'
  // DSI-1: a spec's API contracts (`MAX_CONTRACTS_PER_SPEC`)
  | 'contracts_per_spec'
  // RPL-2: the rehearsals of a spec that moves data (`REHEARSAL_LIMITS.perSpec`)
  | 'rehearsals_per_spec'
  // KNW-5: a project's clickable designs and slides, the versions of one and its comments (`DRAWINGS_LIMITS`)
  | 'drawings_per_project'
  | 'drawing_versions'
  | 'drawing_comments'
  // IMP-3: what the criteria of one spec do to the rules of its features (`FEATURE_RULE_LIMITS.changesPerSpec`)
  | 'rule_changes_per_spec'

/** Called with the limit's name each time one refuses a change (the module counts `specs_limit_reached_total`). */
export type LimitObserver = (limit: SpecsLimitName) => void

export interface SpecsContext extends SpecsEventContext {
  audit: AuditSink
  limits: SpecsLimits
  /** The service clock (epoch ms), so tests can move it. */
  now: () => number
  onLimit?: LimitObserver
  /** CMP-6: whether the organisation has the company map. Without it nothing of a term stands there. */
  mapIsOn?: (orgId: string) => boolean
}

/** Who made a change and the request it came in, for the activity and audit rows. */
export type SpecsChangeActor = SpecsActor & { meta?: SpecsRequestMeta }

export const PROJECT_KEY = SPEC_PROJECT_KEY_PATTERN

/** An archived project is purged this long after it was archived; a deleted spec can be restored for as long. */
export const SPECS_RETENTION_DAYS = 30
const RETENTION_MS = SPECS_RETENTION_DAYS * 86_400_000

/** Length in characters as PostgreSQL's `length()` counts them (code points, not UTF-16 units). */
const chars = (text: string) => [...text].length

const iso = (ms: number) => new Date(ms).toISOString()

// ---- errors ----

/** BIG-1: what to do about a limit, for a program or an agent that reads the message; the web app has words of its own (`refusal-words.ts`). */
const LIMIT_ADVICE: Partial<Record<SpecsLimitName, string>> = {
  features_per_project: 'The project has as many features as it can hold. Join features that say the same, retire what the product no longer has (a retired feature takes no room), or put a part of the product into a second project.',
  design_documents_per_project: 'The project has as many system design documents as it can hold. Delete those that nobody needs, or put a part of the product into a second project.',
}

export function limitReached(ctx: SpecsContext, limit: SpecsLimitName, max: number): ApiError {
  ctx.onLimit?.(limit)
  const advice = LIMIT_ADVICE[limit]
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.${advice ? ` ${advice}` : ''}`, { details: { limit, max } })
}

const keyTaken = (key: string) => new ApiError('key_taken', undefined, { details: { key } })
const invalidKey = (key: string) => new ApiError('invalid_key', undefined, { details: { key: key.slice(0, 32) } })

/** What a new key has to be, for a new project and for one that gets another. */
function checkKey(key: string): void {
  if (!PROJECT_KEY.test(key)) throw invalidKey(key)
  if (isOwnLetters(key)) throw new ApiError('key_reserved', undefined, { details: { key, means: SPEC_OWN_LETTERS[key] } })
}
const lastOwner = () => new ApiError('last_owner')

/** True for the deferred owner trigger's refusal (migration 0012). */
export function isLastOwnerViolation(err: unknown): boolean {
  return sqlState(err) === 'NX001'
}

// ---- reads ----

export const PROJECT_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", key, name, description, visibility, kind, speaker_names as "speakerNames", next_item_number as "nextItemNumber", created_by as "createdBy", former_keys as "formerKeys",
  archived_at as "archivedAt", created_at as "createdAt", updated_at as "updatedAt"`

/**
 * SCP-4: a freeze of the project (`all`) and whoever adds to it (`shared`, many at a time) wait for each other. A lock of
 * its own: the lock on the row lets foreign keys through, and the freeze's lets every `updated_at` through.
 */
export async function waitForFreeze(tx: OrgTx, projectId: string, as: 'shared' | 'all'): Promise<void> {
  const key = `specs.freeze:${projectId}`
  if (as === 'all') await tx.named('specs.project.freeze_lock')`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  else await tx.named('specs.project.freeze_wait')`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`
}

/** A live project of the transaction's organisation; `forUpdate` locks its row (member changes of one project run one at a time), but not against the foreign keys of rows that others add. */
export async function getProject(tx: OrgTx, projectId: string, opts: { forUpdate?: boolean } = {}): Promise<SpecProjectRow | null> {
  if (opts.forUpdate) await waitForFreeze(tx, projectId, 'shared')
  const rows = opts.forUpdate
    ? await tx.named('specs.project.lock')<SpecProjectRow>`select ${PROJECT_COLUMNS(tx)} from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null for no key update`
    : await tx.named('specs.project.get')<SpecProjectRow>`select ${PROJECT_COLUMNS(tx)} from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  return rows[0] ?? null
}

export async function requireProject(tx: OrgTx, projectId: string, opts: { forUpdate?: boolean } = {}): Promise<SpecProjectRow> {
  const project = await getProject(tx, projectId, opts)
  if (!project) throw new ApiError('not_found')
  return project
}

// ---- projects ----

/** What people make: a project, or a programme of several (SGN-4). */
export type MadeProjectKind = Exclude<SpecProjectKind, 'org_knowledge' | 'private'>

export interface CreateProjectInput {
  /** `project` when left out. */
  kind?: MadeProjectKind
  name: string
  key: string
  description?: string | null
  visibility: 'private' | 'organisation'
}

/** 422 `limit_reached` when the organisation has as many live ones of the kind as it may (the caller holds the lock on creating). */
async function requireRoomFor(tx: OrgTx, ctx: SpecsContext, kind: MadeProjectKind): Promise<void> {
  const [row] = await tx.named('specs.project.count')<{ count: number }>`
    select count(*)::int as count from spec_projects where org_id = ${tx.orgId} and archived_at is null and kind = ${kind}`
  const [limit, max] = kind === 'programme' ? (['programmes_per_org', PROGRAMME_LIMITS.perOrg] as const) : (['projects_per_org', ctx.limits.maxProjectsPerOrg] as const)
  if ((row?.count ?? 0) >= max) throw limitReached(ctx, limit, max)
}

/**
 * Create a project; the actor becomes its owner. 422 `invalid_key` and `key_reserved`, 409 `key_taken`, 422 `limit_reached`.
 * `builtinSkills: false` (SPJ-1's copy of a project's skills, which brings the old project's copies) skips the copies
 * of the built-in skills.
 */
export async function createProject(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, input: CreateProjectInput, opts: { builtinSkills?: boolean } = {}): Promise<SpecProjectRow> {
  checkKey(input.key)
  // One project creation of the organisation at a time, so the count below is exact.
  await tx.named('specs.project.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.projects:${tx.orgId}`}, 0))`
  const kind = input.kind ?? 'project'
  await requireRoomFor(tx, ctx, kind)
  // KB-3: a key the knowledge project has (nobody sees it) is given to this project
  await freeKeyForProject(tx, input.key)
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  const rows = await tx.named('specs.project.insert')<SpecProjectRow>`
    insert into spec_projects (id, org_id, key, name, description, visibility, created_by, created_at, updated_at, kind)
    values (${id}, ${tx.orgId}, ${input.key}, ${input.name}, ${input.description ?? null}, ${input.visibility}, ${actor.userId}, ${at}, ${at}, ${kind})
    on conflict (org_id, key) do nothing
    returning ${PROJECT_COLUMNS(tx)}`
  const project = rows[0]
  if (!project) throw keyTaken(input.key)
  await tx.named('specs.member.insert')`
    insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at)
    values (${tx.orgId}, ${id}, ${actor.userId}, 'owner', ${actor.userId}, ${at}, ${at})`
  await recordSpecsEvent(tx, ctx, {
    projectId: id,
    verb: 'specs.project.created',
    objectType: 'spec_project',
    objectId: id,
    ...eventActor(actor),
    data: { visibility: input.visibility },
    meta: actor.meta,
  })
  // DOC-5: the organisation's templates become the new project's own
  await copyOrgTemplates(tx, ctx, actor, id, at)
  // SSK-2, SSK-3.1: the project's own copy of every built-in skill (the writing rules among them)
  if (opts.builtinSkills !== false) await addBuiltinSkills(tx, ctx, id)
  return project
}

// ---- members ----

const MEMBER_COLUMNS = (tx: OrgTx) => tx.fragment`
  org_id as "orgId", project_id as "projectId", user_id as "userId", role, added_by as "addedBy", created_at as "createdAt", updated_at as "updatedAt"`

export async function memberRole(tx: OrgTx, projectId: string, userId: string): Promise<SpecsRole | null> {
  const rows = await tx.named('specs.member.get')<{ role: SpecsRole }>`select role from spec_project_members where project_id = ${projectId} and user_id = ${userId} and org_id = ${tx.orgId}`
  return rows[0]?.role ?? null
}

/**
 * 409 `last_owner` when `userId` is the project's only owner (the project row is locked, so this is exact). The
 * deferred trigger checks the same again when the change is made (`checkOwnersNow`). An owner with the organisation's
 * view-only role may only look at the project, so beside an owner who acts as one they do not count: nobody would be
 * left to give the role to somebody else. Nor does one whose account is deleted, who is a member for some days more.
 */
async function refuseLastOwner(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  const rows = await tx.named('specs.member.other_owners')<{ kept: boolean }>`
    select exists (
      select 1 from spec_project_members o join memberships om on om.org_id = o.org_id and om.user_id = o.user_id
      where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and ${ownsProjectRow(tx, tx.fragment`o`)} and o.user_id <> ${userId}
        and ${hasAccount(tx, tx.fragment`o.user_id`)}
        and (${memberMay(tx, 'specs.work', tx.fragment`om`)} or exists (select 1 from memberships m where m.org_id = o.org_id and m.user_id = ${userId} and not ${memberMay(tx, 'specs.work')}))) as kept`
  if (!rows[0]?.kept) throw lastOwner()
}

/** Run the deferred last-owner check now, so its refusal is a 409 and not a failed commit. */
async function checkOwnersNow(tx: OrgTx): Promise<void> {
  try {
    await tx.named('specs.member.check_owner')`set constraints spec_project_members_owner immediate`
  } catch (err) {
    if (isLastOwnerViolation(err)) throw lastOwner()
    throw err
  }
}

/**
 * Giving or taking away the `owner` role is for project owners only (the route's action, `members.manage`, is
 * also an admin's): refused as `AuthzRefusal` (403, audited as `authz.denied`).
 */
async function requireOwnerForOwnerChange(tx: OrgTx, actor: SpecsActor, project: SpecProjectRow, from: SpecsRole | null, to: SpecsRole | null): Promise<void> {
  if (!ownsProject(from) && !ownsProject(to)) return
  const role = await effectiveRole(tx, actor, { id: project.id, orgId: project.orgId, visibility: project.visibility })
  if (!ownsProject(role)) throw new AuthzRefusal('specs.members.manage', 'owner_role_needs_owner', 'forbidden', { target: { spec_project_id: project.id } })
}

export interface PutMemberResult {
  member: SpecProjectMemberRow
  change: 'added' | 'role_changed' | 'unchanged'
}

/**
 * Add `userId` to the project with `role`, or change their role. 422 `not_org_member` (not a member of the
 * organisation), 409 `last_owner`, 422 `limit_reached`, 403 for an owner change by a non-owner.
 */
export async function putMember(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, userId: string, role: SpecsRole, was?: SpecsRole | null): Promise<PutMemberResult> {
  // the membership before the project, as `removeOrgMember` locks them: a removal in progress is waited for, and then they are gone
  const orgMember = await tx.named('specs.member.org_member')<{ ok: number }>`select 1 as ok from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${hasAccount(tx, tx.fragment`m.user_id`)} for share of m`
  const project = await requireProject(tx, projectId, { forUpdate: true })
  if (orgMember.length === 0) throw new ApiError('not_org_member')
  const from = await memberRole(tx, projectId, userId)
  if (from === role) {
    const rows = await tx.named('specs.member.read')<SpecProjectMemberRow>`select ${MEMBER_COLUMNS(tx)} from spec_project_members where project_id = ${projectId} and user_id = ${userId}`
    return { member: rows[0] as SpecProjectMemberRow, change: 'unchanged' }
  }
  refuseOtherRole(was, from)
  // The last owner first: of two owners demoting each other at once, the second one gets 409 whatever its role is now.
  if (ownsProject(from)) await refuseLastOwner(tx, projectId, userId)
  await requireOwnerForOwnerChange(tx, actor, project, from, role)
  const at = new Date(ctx.now())
  let member: SpecProjectMemberRow | undefined
  if (from === null) {
    const [{ count }] = (await tx.named('specs.member.count')<{ count: number }>`select count(*)::int as count from spec_project_members where project_id = ${projectId}`) as [{ count: number }]
    if (count >= ctx.limits.maxMembersPerProject) throw limitReached(ctx, 'members_per_project', ctx.limits.maxMembersPerProject)
    const rows = await tx.named('specs.member.insert')<SpecProjectMemberRow>`
      insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at)
      values (${tx.orgId}, ${projectId}, ${userId}, ${role}, ${actor.userId}, ${at}, ${at})
      returning ${MEMBER_COLUMNS(tx)}`
    member = rows[0]
    // SGN-7: a role on the whole project takes the place of one on a part of it
    await tx.named('specs.member.insert')`delete from spec_project_area_members where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId}`
  } else {
    const rows = await tx.named('specs.member.update')<SpecProjectMemberRow>`
      update spec_project_members set role = ${role}, updated_at = ${at} where project_id = ${projectId} and user_id = ${userId}
      returning ${MEMBER_COLUMNS(tx)}`
    member = rows[0]
    if (ownsProject(from)) await checkOwnersNow(tx)
  }
  if (!member) throw new Error('specs: the member row was not written')
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: from === null ? 'specs.member.added' : 'specs.member.role_changed',
    objectType: 'user',
    objectId: userId,
    ...eventActor(actor),
    data: from === null ? { project_id: projectId, role } : { project_id: projectId, from, to: role },
    meta: actor.meta,
  } as Parameters<typeof recordSpecsEvent>[2])
  // SPC-02: open co-editing connections of the project are checked again once this commits
  await notifyRightsChanged(tx, projectId)
  await touchProject(tx, projectId, at)
  return { member, change: from === null ? 'added' : 'role_changed' }
}

/** Remove `userId` from the project. 404 when they are not a member; 409 `last_owner`; 403 for an owner by a non-owner. */
export async function removeMember(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, userId: string): Promise<void> {
  const project = await requireProject(tx, projectId, { forUpdate: true })
  const from = await memberRole(tx, projectId, userId)
  if (!from) throw new ApiError('not_found')
  if (ownsProject(from)) await refuseLastOwner(tx, projectId, userId)
  await requireOwnerForOwnerChange(tx, actor, project, from, null)
  await tx.named('specs.member.delete')`delete from spec_project_members where project_id = ${projectId} and user_id = ${userId}`
  if (ownsProject(from)) await checkOwnersNow(tx)
  const at = new Date(ctx.now())
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.member.removed',
    objectType: 'user',
    objectId: userId,
    ...eventActor(actor),
    data: { project_id: projectId, role: from },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  await touchProject(tx, projectId, at)
}

/** The projects that somebody has a role on, always in the same order: two Owners who leave at once are counted one after the other. */
export async function lockProjectsOf(tx: OrgTx, userId: string): Promise<void> {
  await tx.named('specs.member.lock_projects')`
    select p.id from spec_projects p join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}::uuid
    where p.org_id = ${tx.orgId} order by p.id for no key update of p`
}

/**
 * Whoever left the organisation, or was removed from it, has no role on its projects any more: an invitation later starts
 * without them. Only the last Owner of a project keeps the row, since a project always has one. It gives nothing while
 * they are away, and **Pass on** takes it when it makes somebody else the Owner (`handover/kinds/specs.ts`).
 */
export async function removeOrgMember(tx: OrgTx, events: SpecsEventContext, e: Pick<MemberRemoved, 'userId' | 'actor' | 'at'>): Promise<number> {
  await lockProjectsOf(tx, e.userId)
  const gone = await tx.named('specs.member.left_org')<{ projectId: string; role: SpecsRole }>`
    delete from spec_project_members pm where pm.org_id = ${tx.orgId} and pm.user_id = ${e.userId}::uuid
      and (not ${ownsProjectRow(tx)} or exists (select 1 from spec_project_members o where o.project_id = pm.project_id and ${ownsProjectRow(tx, tx.fragment`o`)} and o.user_id <> pm.user_id))
    returning pm.project_id::text as "projectId", pm.role`
  const { userId, ...meta } = e.actor
  for (const { projectId, role } of gone.sort((a, b) => a.projectId.localeCompare(b.projectId))) {
    await recordSpecsEvent(tx, events, {
      projectId,
      verb: 'specs.member.removed',
      objectType: 'user',
      objectId: e.userId,
      source: userId ? 'person' : 'system',
      actorUserId: userId,
      data: { project_id: projectId, role },
      meta,
    })
  }
  return gone.length
}

/**
 * Moves the project's `updated_at` to `at` (never back). It never waits for the project's row: whoever touches holds a
 * spec's or a document's row by now, and somebody who holds the project's row (a creation, a restore) may be waiting
 * for that very row, which would be a deadlock. Who holds it changes the project at this moment too and writes the time.
 */
export async function touchProject(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  await tx.named('specs.project.touch')`
    update spec_projects set updated_at = greatest(updated_at, ${at})
    where id = (select id from spec_projects where id = ${projectId} for no key update skip locked)`
}

// ---- specs ----

export interface CreateSpecInput {
  /** The name a person typed; the slug is `slugifySpecName(name)` and the title `name.trim()`. */
  name: string
  type: SpecType
  flow?: SpecFlow
  designLevel?: DesignLevel
  description?: string
  /** RPL-2: the template a feature spec starts from instead of the usual one; ignored for a bugfix spec. */
  template?: SpecStarter
  /** A repository connected to the project (`spec_project_repositories.id`). */
  repositoryId?: string | null
  /**
   * The text of a document instead of its starter document (the `spec-project` development seed's sample
   * `tasks.md`). The routes never set it: a spec made through the API starts with the starter documents.
   */
  markdown?: Partial<Record<SpecDocKind, string>>
  /** BIG-2: the document that starts with what an agent wrote. The routes never set it. */
  written?: WrittenText & { kind: SpecDocKind }
}

/** BIG-2: what an agent wrote for a new document. Whoever makes the document has read it and takes it over. */
export interface WrittenText {
  /** The document's whole text, from the one that it would start with. */
  compose: (start: string, kind: SpecDocumentKind) => string
  /** The chat that it was written in, which the first version of the document names. */
  agentChatId: string
}

/** The first version of a document: the text it starts with, by who made it; and, when an agent wrote it, that too. */
export async function insertFirstVersion(tx: OrgTx, v: { documentId: string; projectId: string; markdown: string; sha: string; userId: string | null; at: Date; written?: WrittenText | undefined }): Promise<void> {
  const by = v.written ? { authors: v.userId ? [v.userId] : [], sources: ['agent'], chats: [v.written.agentChatId] } : { authors: [], sources: [], chats: [] }
  await tx.named('specs.version.insert')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, authors, sources, agent_chats, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${v.documentId}, ${v.projectId}, 'auto', ${v.markdown}, ${v.sha}, ${v.userId}, ${uuidArray(by.authors)}::uuid[], ${`{${by.sources.join(',')}}`}::text[], ${uuidArray(by.chats)}::uuid[], ${v.at})`
}

/** The flow `createSpec` (packages/shared/src/specs/storage.ts) gives: a bugfix spec always gets `bugfix`. */
export function flowFor(type: SpecType, flow: SpecFlow | undefined): SpecFlow {
  return type === 'bugfix' ? 'bugfix' : flow && flow !== 'bugfix' ? flow : defaultFlowForType(type)
}

/** The workflow stored for a new spec: `createWorkflowState` as `createSpec` makes it, without `sessionId`. */
export function newWorkflow(type: SpecType, input: Pick<CreateSpecInput, 'flow' | 'designLevel'>, nowMs: number): SpecWorkflowState {
  return createWorkflowState(flowFor(type, input.flow), { designLevel: input.designLevel, now: iso(nowMs) })
}

/** The document title of each kind (the document's own heading comes from its Markdown). */
export const DOCUMENT_TITLES: Readonly<Record<SpecDocKind, string>> = { requirements: 'Requirements', bugfix: 'Bugfix', design: 'Design', tasks: 'Tasks' }

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')

export interface CreatedSpec {
  spec: SpecRow
  documents: SpecDocumentRow[]
}

/** The documents that count against `maxDocumentsPerProject`: not deleted, not of a deleted spec, and not a knowledge note (KB-3: notes count as knowledge files). */
export function liveDocumentCount(tx: OrgTx, projectId: string) {
  return tx.fragment`
    select count(*)::int from spec_documents d left join specs s on s.id = d.spec_id
    where d.project_id = ${projectId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.kind <> 'knowledge'`
}

/** Whether a name holds a letter or a digit of any script. */
export function hasLetterOrDigit(name: string): boolean {
  return /[\p{L}\p{N}]/u.test(name)
}

/**
 * The slug of a new spec whose name has no Latin letter or digit: the first free `spec`, `spec-2`… (as the desktop app
 * names its folder). The same title as a live spec of the project is the same name: 409 `conflict` (`slug_taken`).
 */
async function slugOfUnscriptedName(tx: OrgTx, projectId: string, name: string, title: string): Promise<string> {
  const same = await liveSpecSlugWithTitle(tx, projectId, title)
  const taken = await liveSlugs(tx, projectId)
  const free = nextFreeSpecName(name, (s) => taken.has(s))
  if (same) throw new ApiError('conflict', 'A spec with this name exists in the project.', { details: { reason: 'slug_taken', slug: same, suggestedSlug: free } })
  return free
}

/** The slug of the project's live spec titled `title` (trimmed), or null. */
export async function liveSpecSlugWithTitle(tx: OrgTx, projectId: string, title: string): Promise<string | null> {
  const rows = await tx.named('specs.spec.same_title')<{ slug: string }>`
    select slug from specs where project_id = ${projectId} and org_id = ${tx.orgId} and deleted_at is null and title = ${title.trim()} limit 1`
  return rows[0]?.slug ?? null
}

/** The live slugs of a project, for `suggestedSlug`. */
async function liveSlugs(tx: OrgTx, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.spec.slugs')<{ slug: string }>`select slug from specs where project_id = ${projectId} and org_id = ${tx.orgId} and deleted_at is null`
  return new Set(rows.map((r) => r.slug))
}

/**
 * Create a spec with the starter documents of its type, exactly as the desktop `createSpec` writes them, and the
 * first `auto` version of each document. 422 `invalid_name` for a name with no letter or digit, 409 `conflict`
 * (`slug_taken`, with `suggestedSlug`), 422 `limit_reached`, 404 for a repository the project has not connected.
 */
export async function createSpec(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: CreateSpecInput): Promise<CreatedSpec> {
  const latin = slugifySpecName(input.name)
  // a name of letters or digits that are not Latin ("登录", "כניסה") gets the desktop's slug for it, `spec`, `spec-2`…
  const unscripted = !SPEC_NAME_REGEX.test(latin)
  if (unscripted && !hasLetterOrDigit(input.name)) throw new ApiError('invalid_name')
  const title = input.name.trim() || latin
  if (chars(title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
  // The project row is locked, so the counts below are exact for parallel creations in one project (and so is the
  // free slug of a name without Latin letters).
  await requireProject(tx, projectId, { forUpdate: true })
  const slug = unscripted ? await slugOfUnscriptedName(tx, projectId, input.name, title) : latin
  if (input.repositoryId) {
    const repo = await tx.named('specs.spec.repository')`select 1 from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.provider <> 'import'
      where c.id = ${input.repositoryId} and c.project_id = ${projectId} and c.org_id = ${tx.orgId}`
    if (repo.length === 0) throw new ApiError('not_found', 'The repository is not connected to this project.')
  }
  const kinds = SPEC_DOC_KINDS_BY_TYPE[input.type]
  const [counts] = (await tx.named('specs.spec.counts')<{ specs: number; documents: number }>`
    select (select count(*)::int from specs where project_id = ${projectId} and deleted_at is null) as specs,
           (${liveDocumentCount(tx, projectId)}) as documents`) as [{ specs: number; documents: number }]
  if (counts.specs >= ctx.limits.maxSpecsPerProject) throw limitReached(ctx, 'specs_per_project', ctx.limits.maxSpecsPerProject)
  if (counts.documents + kinds.length > ctx.limits.maxDocumentsPerProject) throw limitReached(ctx, 'documents_per_project', ctx.limits.maxDocumentsPerProject)

  const nowMs = ctx.now()
  const at = new Date(nowMs)
  const workflow = newWorkflow(input.type, input, nowMs)
  const id = Bun.randomUUIDv7()
  const specRows = await tx.named('specs.spec.insert')<SpecRow>`
    insert into specs (id, org_id, project_id, slug, title, type, workflow, approval_steps, repository_id, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${slug}, ${title}, ${input.type}, ${workflow}::jsonb, ${stepRulesOf(DEFAULT_APPROVAL_POLICY)}::jsonb, ${input.repositoryId ?? null}::uuid, ${actor.userId}, ${at}, ${at})
    on conflict (project_id, slug) where deleted_at is null do nothing
    returning ${SPEC_COLUMNS(tx)}`
  const spec = specRows[0]
  if (!spec) {
    const taken = await liveSlugs(tx, projectId)
    throw new ApiError('conflict', 'A spec with this name exists in the project.', { details: { reason: 'slug_taken', slug, suggestedSlug: nextFreeSpecName(input.name, (s) => taken.has(s)) } })
  }
  // SGN-1: who approves it, from the template of approval policies the project chose
  await copyApprovalDefault(tx, projectId, id)
  const documents: SpecDocumentRow[] = []
  // DOC-5: the project's own template of each document, where it has one
  const starter = input.type === 'feature' ? input.template : undefined
  const templateTypes = kinds.map((kind) => specTemplateType(kind, input.type, workflow.designLevel, starter))
  const templates = await projectTemplateTexts(tx, projectId, templateTypes)
  // GRN-9: the requirements follow the project's writing standard (stable IDs, Terminology, Behaviour and rules)
  // (RPL-2: and the tasks a data migration starts with, which cite them); LNG-3: every document its language
  const standard = kinds.some((kind) => input.markdown?.[kind] === undefined) ? await projectWritingStandard(tx, projectId) : undefined
  for (const [index, kind] of kinds.entries()) {
    const template = input.markdown?.[kind] === undefined ? templates.get(templateTypes[index]!) : undefined
    // refused before the text is built: a template of many placeholders and a long name would make megabytes
    if (template !== undefined && renderedTemplateBytes(template, { title, description: input.description }) > ctx.limits.maxDocumentBytes) {
      throw limitReached(ctx, 'document_bytes', ctx.limits.maxDocumentBytes)
    }
    const start =
      input.markdown?.[kind] ??
      buildStarterDocument(kind, title, input.description, input.type, workflow.designLevel, template, {
        ...(standard?.language ? { language: standard.language } : {}),
        ...((kind === 'requirements' || starter) && standard ? { standard } : {}),
        ...(starter ? { starter } : {}),
      })
    const written = input.written?.kind === kind ? input.written : undefined
    const markdown = written ? written.compose(start, kind) : start
    const size = utf8Bytes(markdown)
    if (size > ctx.limits.maxDocumentBytes) throw limitReached(ctx, 'document_bytes', ctx.limits.maxDocumentBytes)
    const sha = sha256Hex(markdown)
    const documentId = Bun.randomUUIDv7()
    const rows = await tx.named('specs.document.insert')<SpecDocumentRow>`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
      values (${documentId}, ${tx.orgId}, ${projectId}, ${id}, ${kind}, ${DOCUMENT_TITLES[kind]}, ${markdown}, ${sha}, ${size}, ${at}, ${at})
      returning ${DOCUMENT_COLUMNS(tx)}`
    await insertFirstVersion(tx, { documentId, projectId, markdown, sha, userId: actor.userId, at, written })
    documents.push(rows[0] as SpecDocumentRow)
  }
  // their own links, and those of the project's other documents to them
  await documentsMade(tx, projectId, documents.map((doc) => doc.id), nowMs)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.spec.created',
    objectType: 'spec',
    objectId: id,
    specId: id,
    ...eventActor(actor),
    data: { project_id: projectId, type: input.type, flow: workflow.flow, documents: documents.length, ...(starter ? { template: starter } : {}), ...(input.written ? { by_agent: true } : {}) },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return { spec, documents }
}

/**
 * A spec of the transaction's organisation (deleted ones too, with `includeDeleted`); `forUpdate` locks its row as a change of it
 * does, not more: what only names the spec meanwhile, as an entry of the activity does, need not wait.
 */
export async function getSpecRow(tx: OrgTx, specId: string, opts: { includeDeleted?: boolean; forUpdate?: boolean } = {}): Promise<SpecRow | null> {
  const rows = opts.forUpdate
    ? await tx.named('specs.spec.lock')<SpecRow>`select ${SPEC_COLUMNS(tx)} from specs where id = ${specId} and org_id = ${tx.orgId} for no key update`
    : await tx.named('specs.spec.get')<SpecRow>`select ${SPEC_COLUMNS(tx)} from specs where id = ${specId} and org_id = ${tx.orgId}`
  const spec = rows[0]
  if (!spec || (spec.deletedAt && !opts.includeDeleted)) return null
  return spec
}

async function requireLiveSpec(tx: OrgTx, specId: string): Promise<SpecRow> {
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  return spec
}

/** Change a spec's title (its slug never changes). 422 `limit_reached` (`title_chars`); 404 for a deleted spec. */
export async function updateSpec(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, input: { title?: string; was?: { title: string } }): Promise<SpecRow> {
  const spec = await requireLiveSpec(tx, specId)
  refuseOverwriting<{ title: string | undefined }>({ title: spec.title }, { title: input.title }, input.was)
  if (input.title === undefined || input.title === spec.title) return spec
  if (chars(input.title) > ctx.limits.maxTitleChars) throw limitReached(ctx, 'title_chars', ctx.limits.maxTitleChars)
  const at = new Date(ctx.now())
  const rows = await tx.named('specs.spec.update')<SpecRow>`
    update specs set title = ${input.title}, updated_at = ${at} where id = ${specId} returning ${SPEC_COLUMNS(tx)}`
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.spec.updated',
    objectType: 'spec',
    objectId: specId,
    specId,
    ...eventActor(actor),
    data: { project_id: spec.projectId, fields: ['title'] },
    meta: actor.meta,
  })
  await touchProject(tx, spec.projectId, at)
  return rows[0] as SpecRow
}

/** Soft-delete a spec: it answers 404 from then on and can be restored for 30 days. 404 when it is deleted already. */
export async function deleteSpec(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string): Promise<{ projectId: string }> {
  const spec = await requireLiveSpec(tx, specId)
  const at = new Date(ctx.now())
  await tx.named('specs.spec.delete')`update specs set deleted_at = ${at}, updated_at = ${at} where id = ${specId}`
  // SCP-1: the demands its requirements answer are open again
  await followDeletedDocuments(tx, ctx, eventActor(actor), { specId }, true)
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.spec.deleted',
    objectType: 'spec',
    objectId: specId,
    specId,
    ...eventActor(actor),
    data: { project_id: spec.projectId },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, spec.projectId)
  await touchProject(tx, spec.projectId, at)
  return { projectId: spec.projectId }
}

/**
 * Restore a spec deleted less than 30 days ago. 409 `conflict` with `reason` `not_deleted`, or `slug_taken` when a
 * newer spec of the project has its slug; 404 once the 30 days are over; 422 `limit_reached` like a new spec.
 */
export async function restoreSpec(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string): Promise<SpecRow> {
  const found = await getSpecRow(tx, specId, { includeDeleted: true })
  if (!found) throw new ApiError('not_found')
  // The project row first (as createSpec locks it), then the spec's.
  await requireProject(tx, found.projectId, { forUpdate: true })
  const spec = (await getSpecRow(tx, specId, { includeDeleted: true, forUpdate: true })) as SpecRow
  const nowMs = ctx.now()
  if (!spec.deletedAt) throw new ApiError('conflict', 'The spec is not deleted.', { details: { reason: 'not_deleted' } })
  if (spec.deletedAt.getTime() <= nowMs - RETENTION_MS) throw new ApiError('not_found')
  const [joined] = await tx.named('specs.spec.joined')`select 1 from feature_joins where org_id = ${tx.orgId} and spec_id = ${specId} and state = 'joined'`
  if (joined) throw new ApiError('conflict', 'The spec was joined with its feature. Take that back instead.', { details: { reason: 'joined' } })
  const taken = await liveSlugs(tx, spec.projectId)
  if (taken.has(spec.slug)) throw new ApiError('conflict', 'A newer spec of the project has this name.', { details: { reason: 'slug_taken', slug: spec.slug } })
  const [counts] = (await tx.named('specs.spec.restore_counts')<{ specs: number; documents: number; own: number }>`
    select (select count(*)::int from specs where project_id = ${spec.projectId} and deleted_at is null) as specs,
           (${liveDocumentCount(tx, spec.projectId)}) as documents,
           (select count(*)::int from spec_documents where spec_id = ${specId} and deleted_at is null) as own`) as [{ specs: number; documents: number; own: number }]
  if (counts.specs >= ctx.limits.maxSpecsPerProject) throw limitReached(ctx, 'specs_per_project', ctx.limits.maxSpecsPerProject)
  if (counts.documents + counts.own > ctx.limits.maxDocumentsPerProject) throw limitReached(ctx, 'documents_per_project', ctx.limits.maxDocumentsPerProject)
  const at = new Date(nowMs)
  const rows = await tx.named('specs.spec.restore')<SpecRow>`
    update specs set deleted_at = null, updated_at = ${at} where id = ${specId} returning ${SPEC_COLUMNS(tx)}`
  await followDeletedDocuments(tx, ctx, eventActor(actor), { specId }, false)
  // another spec may have had its name meanwhile, and the links with it
  const documents = await tx.named('specs.spec.document_ids')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and deleted_at is null order by kind, id`
  for (const { id } of documents) await documentArrived(tx, spec.projectId, id)
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.spec.restored',
    objectType: 'spec',
    objectId: specId,
    specId,
    ...eventActor(actor),
    data: { project_id: spec.projectId },
    meta: actor.meta,
  })
  await touchProject(tx, spec.projectId, at)
  return rows[0] as SpecRow
}

// ---- project changes ----

export interface UpdateProjectInput {
  name?: string
  /** null clears it. */
  description?: string | null
  visibility?: 'private' | 'organisation'
  key?: string
  /** KNW-4: whether cards and sources name who said something in a meeting. */
  speakerNames?: boolean
  /** #2523: what the person saw of these fields. */
  was?: { name?: string; description?: string | null; key?: string }
}

type ProjectField = 'name' | 'description' | 'visibility' | 'key' | 'speakerNames'

/**
 * Change a project's name, description, visibility or key; fields equal to what is stored change nothing (and a
 * request that changes nothing records nothing). A key: 422 `invalid_key` and `key_reserved`, 409 `key_locked` once a work item of the
 * project exists (its next item number moved past 1, SPC-10), 409 `key_taken`.
 */
export async function updateProject(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: UpdateProjectInput): Promise<SpecProjectRow> {
  const project = await requireProject(tx, projectId, { forUpdate: true })
  refuseOverwriting<NonNullable<UpdateProjectInput['was']>>(project, input, input.was)
  const fields: ProjectField[] = []
  const name = input.name !== undefined && input.name !== project.name ? (fields.push('name'), input.name) : project.name
  const description = input.description !== undefined && input.description !== project.description ? (fields.push('description'), input.description) : project.description
  const visibility = input.visibility !== undefined && input.visibility !== project.visibility ? (fields.push('visibility'), input.visibility) : project.visibility
  const speakerNames = input.speakerNames !== undefined && input.speakerNames !== project.speakerNames ? (fields.push('speakerNames'), input.speakerNames) : project.speakerNames
  let key = project.key
  if (input.key !== undefined && input.key !== project.key) {
    checkKey(input.key)
    if (project.nextItemNumber > 1) throw new ApiError('key_locked')
    await freeKeyForProject(tx, input.key)
    const used = await tx.named('specs.project.key_used')`select 1 from spec_projects where org_id = ${tx.orgId} and key = ${input.key}`
    if (used.length > 0) throw keyTaken(input.key)
    key = input.key
    fields.push('key')
  }
  if (fields.length === 0) return project
  const at = new Date(ctx.now())
  let rows: SpecProjectRow[]
  try {
    rows = await tx.named('specs.project.update')<SpecProjectRow>`
      update spec_projects set name = ${name}, description = ${description}, visibility = ${visibility}, key = ${key}, speaker_names = ${speakerNames}, updated_at = ${at},
        former_keys = ${namesArray(key === project.key ? project.formerKeys : formerNames(project.formerKeys, project.key, key))}::text[]
      where id = ${projectId} and org_id = ${tx.orgId}
      returning ${PROJECT_COLUMNS(tx)}`
  } catch (err) {
    // Another project took the key between the check and the update (the unique index decides).
    if (sqlState(err) === '23505') throw keyTaken(key)
    throw err
  }
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project.updated',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { fields },
    meta: actor.meta,
  })
  if (fields.includes('key')) await lastWithKey(tx, projectId, project.key)
  if (fields.includes('visibility')) await notifyRightsChanged(tx, projectId)
  return rows[0] as SpecProjectRow
}

/**
 * Archive a project ("delete"): it answers 404 from then on, and the purge job (OPS-07 schedules it) deletes it with
 * everything in it 30 days later. Its key stays taken until then.
 */
export async function archiveProject(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<{ id: string; archivedAt: Date; purgeAfter: Date }> {
  await requireProject(tx, projectId, { forUpdate: true })
  const [{ count }] = (await tx.named('specs.project.live_specs')<{ count: number }>`
    select count(*)::int as count from specs where project_id = ${projectId} and org_id = ${tx.orgId} and deleted_at is null`) as [{ count: number }]
  const at = new Date(ctx.now())
  await tx.named('specs.project.archive')`update spec_projects set archived_at = ${at}, updated_at = ${at} where id = ${projectId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project.archived',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { specs: count },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  return { id: projectId, archivedAt: at, purgeAfter: new Date(at.getTime() + RETENTION_MS) }
}

/** When an archived project or a deleted spec is purged (30 days later). */
export function purgeDateOf(at: Date): Date {
  return new Date(at.getTime() + RETENTION_MS)
}

/**
 * SPJ-2: restore an archived project before its purge date, with everything in it (its specs, members, settings and
 * connected repositories were kept while it was archived). 409 `conflict` with `reason` `not_archived` for a live
 * project; 404 once its 30 days are over (the purge job deletes it); 422 `limit_reached` like a new project, when the
 * organisation has as many live projects as it may.
 */
export async function restoreProject(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<SpecProjectRow> {
  // One project creation (or restore) of the organisation at a time, so the count below is exact (createProject's lock).
  await tx.named('specs.project.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.projects:${tx.orgId}`}, 0))`
  const rows = await tx.named('specs.project.lock_any')<SpecProjectRow>`
    select ${PROJECT_COLUMNS(tx)} from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  const project = rows[0]
  if (!project || project.kind === 'private') throw new ApiError('not_found')
  if (!project.archivedAt) throw new ApiError('conflict', 'The project is not archived.', { details: { reason: 'not_archived' } })
  const nowMs = ctx.now()
  if (project.archivedAt.getTime() <= nowMs - RETENTION_MS) throw new ApiError('not_found')
  if (project.kind !== 'org_knowledge') await requireRoomFor(tx, ctx, project.kind)
  const [{ specs }] = (await tx.named('specs.project.live_specs_restore')<{ specs: number }>`
    select count(*)::int as specs from specs where project_id = ${projectId} and org_id = ${tx.orgId} and deleted_at is null`) as [{ specs: number }]
  const at = new Date(nowMs)
  const restored = await tx.named('specs.project.restore')<SpecProjectRow>`
    update spec_projects set archived_at = null, updated_at = ${at} where id = ${projectId} and org_id = ${tx.orgId}
    returning ${PROJECT_COLUMNS(tx)}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project.restored',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { specs },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
  return restored[0] as SpecProjectRow
}

// ---- connected repositories ----

export { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT }

export interface ConnectRepositoryInput {
  gitRepositoryId: string
  specsRoot?: string
  steeringRoot?: string
  /** DBR-1.2: the import that connects its own repository (code-imports/service.ts); a person cannot connect one to another project. */
  imported?: boolean
}

/**
 * Connect one of the organisation's repositories (PLT-05) to the project. 404 for a repository the organisation does
 * not have (or that left its installation); 409 `conflict` (`repository_connected`) when it is connected already; 422
 * `limit_reached` for the 201st.
 */
export async function connectRepository(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, input: ConnectRepositoryInput): Promise<SpecProjectRepositoryRow> {
  await requireProject(tx, projectId)
  const repo = await tx.named('specs.repository.find')`
    select 1 from repositories where id = ${input.gitRepositoryId} and org_id = ${tx.orgId} and removed_at is null and (provider = 'import') = ${input.imported ?? false}`
  if (repo.length === 0) throw new ApiError('not_found', 'The organisation has no such repository.')
  const [held] = await tx.named('specs.repository.count')<{ n: number; here: boolean }>`
    select count(*)::int as n, coalesce(bool_or(git_repository_id = ${input.gitRepositoryId}), false) as here
    from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId}`
  if ((held?.n ?? 0) >= PROJECT_REPOSITORIES_MAX && !held?.here) throw limitReached(ctx, 'repositories_per_project', PROJECT_REPOSITORIES_MAX)
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const rows = await tx.named('specs.repository.insert')<SpecProjectRepositoryRow>`
    insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${input.gitRepositoryId}, ${input.specsRoot ?? DEFAULT_SPECS_ROOT}, ${input.steeringRoot ?? DEFAULT_STEERING_ROOT}, ${actor.userId}, ${at}, ${at})
    on conflict (project_id, git_repository_id) do nothing
    returning ${REPOSITORY_COLUMNS(tx)}`
  const row = rows[0]
  if (!row) throw new ApiError('conflict', 'The repository is connected to this project already.', { details: { reason: 'repository_connected' } })
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.repository.connected',
    objectType: 'spec_project_repository',
    objectId: id,
    ...eventActor(actor),
    data: { project_id: projectId, git_repository_id: input.gitRepositoryId },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return row
}

/**
 * RPO-5.1: whether the agent keeps a connected repository checked out, or opens it when it needs it. 404 when it is not
 * connected; 409 `five_kept_open` when people chose `AGENT_WORKSPACE_REPOSITORIES` others to keep open already. The same
 * choice again changes nothing.
 */
export async function updateRepository(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, connectionId: string, input: { agentReads: AgentReads }): Promise<void> {
  await requireProject(tx, projectId)
  const at = new Date(ctx.now())
  const [row] = await tx.named('specs.repository.lock')<{ gitRepositoryId: string; agentReads: AgentReads | null }>`
    select git_repository_id as "gitRepositoryId", agent_reads as "agentReads" from spec_project_repositories
    where id = ${connectionId} and project_id = ${projectId} and org_id = ${tx.orgId} for no key update`
  if (!row) throw new ApiError('not_found')
  if (row.agentReads === input.agentReads) return
  if (input.agentReads === 'kept_open') {
    const [kept] = await tx.named('specs.repository.kept_open')<{ count: number }>`
      select count(*)::int as count from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
      where c.project_id = ${projectId} and c.org_id = ${tx.orgId} and c.agent_reads = 'kept_open' and r.removed_at is null`
    if ((kept?.count ?? 0) >= AGENT_WORKSPACE_REPOSITORIES)
      throw new ApiError('conflict', `The agent keeps at most ${AGENT_WORKSPACE_REPOSITORIES} repositories open, and ${AGENT_WORKSPACE_REPOSITORIES} others were chosen for that: set one of them to be opened when it is needed first.`, { details: { reason: 'five_kept_open' } })
  }
  await tx.named('specs.repository.agent_reads')`
    update spec_project_repositories set agent_reads = ${input.agentReads}, updated_at = ${at} where id = ${connectionId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.repository.reading_changed',
    objectType: 'spec_project_repository',
    objectId: connectionId,
    ...eventActor(actor),
    data: { project_id: projectId, git_repository_id: row.gitRepositoryId, agent_reads: input.agentReads },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
}

/** Disconnect a repository (`connectionId` is the connection's id); specs that named it keep their documents. 404 when not connected. */
export async function disconnectRepository(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, connectionId: string): Promise<void> {
  // the project first: whoever makes a document there holds it and has read which repositories it has
  await requireProject(tx, projectId, { forUpdate: true })
  const imported = await tx.named('specs.repository.imported')`
    select 1 from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.provider = 'import'
    where c.id = ${connectionId} and c.project_id = ${projectId} and c.org_id = ${tx.orgId}`
  if (imported.length > 0) throw new ApiError('conflict', 'This repository was imported or uploaded: delete the import instead.', { details: { reason: 'imported' } })
  const rows = await tx.named('specs.repository.delete')<{ gitRepositoryId: string; name: string | null }>`
    delete from spec_project_repositories where id = ${connectionId} and project_id = ${projectId} and org_id = ${tx.orgId}
    returning git_repository_id as "gitRepositoryId", (select r.full_name from repositories r where r.id = git_repository_id) as name`
  const row = rows[0]
  if (!row) throw new ApiError('not_found')
  const at = new Date(ctx.now())
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.repository.disconnected',
    objectType: 'spec_project_repository',
    objectId: connectionId,
    ...eventActor(actor),
    data: { project_id: projectId, git_repository_id: row.gitRepositoryId },
    ...(row.name ? { objectName: row.name } : {}),
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
}

export const REPOSITORY_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", project_id as "projectId", git_repository_id as "gitRepositoryId", specs_root as "specsRoot", steering_root as "steeringRoot",
  workspace_id as "workspaceId", created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"`

export const SPEC_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", project_id as "projectId", slug, title, type, workflow, repository_id as "repositoryId", created_by as "createdBy",
  deleted_at as "deletedAt", created_at as "createdAt", updated_at as "updatedAt"`

export const DOCUMENT_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, org_id as "orgId", project_id as "projectId", spec_id as "specId", kind, name, title, markdown, markdown_sha256 as "markdownSha256",
  size_bytes as "sizeBytes", revision::float8 as revision, lock, deleted_at as "deletedAt", created_at as "createdAt", updated_at as "updatedAt"`
