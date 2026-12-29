/**
 * The Skills Library's changes (SAG-03 steps 2 to 4), each in one transaction with its own audit row (ids, version,
 * SHA-256 and counts only) and, when it changes what cloud runners load, a `skills.library_changed` job (jobs.ts).
 *
 * Publishing: the bundle rules of bundle.ts with the organisation's scan level, then the canonical tar is stored as a
 * PLT-17 `skill_bundle` object and the version row is written in the transaction that adds the object's row, so a
 * version never exists without its bytes and a refused one leaves nothing behind. Each publish is a new version of
 * the skill of that name (made by the first one): `pending`, or `approved` at once when the organisation does not
 * require review.
 *
 * Review: only from `pending` (409 otherwise). Nobody approves their own version (403 `self_review_not_allowed`),
 * except the only Owner or Admin of the organisation, whose approval records `selfReview: true`. Approving a version of
 * a deprecated skill makes it active again.
 *
 * SSK-4: a publish is for coding agents unless it says `specs_agent` (a spec project's skill, specs/library-skills.ts);
 * a name another target holds is refused with 409 `name_taken`. A Specs-agent skill is never installed (409 `conflict`,
 * `specs_agent_skill`) nor For everyone, and changes of it reach no runner.
 */
import { basename } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import {
  LIBRARY_BUNDLE_CONTENT_TYPE,
  LIBRARY_BUNDLE_MAX_BYTES,
  LIBRARY_BUNDLE_RULES,
  type LibraryPublishedFrom,
  type LibraryPublishResult,
  type LibrarySettings,
  type LibrarySkill,
  type LibrarySkillDetail,
  type LibrarySkillTarget,
  type LibraryWorkspacePublishBody,
} from '@nexgile/platform-client'
import { readLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import type { AuditActorType, AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import { RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../modules/runners/call-runner.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import { checkBundle, type CheckedBundle } from './bundle.ts'
import { enqueueLibraryChanged, SKILLS_SERVICE, type LibraryChangeTargets } from './jobs.ts'
import { tellPublisher, tellReviewers } from './notices.ts'
import { SKILL_BUNDLE_CLASS, skillBundleOwnerRef } from './object-class.ts'
import {
  addInstall,
  findSkill,
  findVersion,
  insertVersion,
  installedWorkspaceIds,
  librarySettings,
  listSkills,
  listVersions,
  lockLibrarySettings,
  lockSkill,
  lockVersion,
  nextVersionOf,
  publicVersion,
  removeInstall,
  reviewerCount,
  reviewVersion,
  saveLibrarySettings,
  setForEveryone,
  setSkillState,
  targetOf,
  workspaceInstalls,
  type LibraryInstallRow,
  type LibraryViewer,
  type StoredVersion,
} from './store.ts'

export const EXPORT_BUNDLE_CHANNEL = 'skills:exportBundle'
/** How long a runner may take to build and send a 10 MB tar. */
export const EXPORT_TIMEOUT_MS = 60_000

export interface LibraryEnv {
  db: Pick<Db, 'withOrg'>
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  audit: AuditSink
  /** Tells who can review, and who published (notices.ts). */
  notifier: Notifier
  metrics: { publish: Counter; bundleBytes: Histogram }
  log: Logger
  /** Where the scan's temporary folders go (the system's temporary folder by default). */
  tmpRoot?: string
}

export interface LibraryActor extends LibraryViewer {
  /** The audit row's actor: the person, or the API token they used. */
  auditActor: { type: AuditActorType; id: string | null }
  meta: { requestId: string | null; ip: string | null; userAgent: string | null }
}

async function record<A extends AuditAction>(env: Pick<LibraryEnv, 'audit'>, tx: OrgTx, actor: LibraryActor, action: A, target: { type: string; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  await env.audit.record({ action, orgId: tx.orgId, actor: actor.auditActor, target, outcome: 'success', details, requestId: actor.meta.requestId, ip: actor.meta.ip, userAgent: actor.meta.userAgent }, tx)
}

const skillTarget = (skillId: string) => ({ type: 'library_skill', id: skillId })

/** The runners a change of this skill reaches: all of the organisation's when it is for everyone, else its workspaces. */
async function changeTargets(tx: OrgTx, skill: { id: string; forEveryone: boolean }): Promise<LibraryChangeTargets> {
  return skill.forEveryone ? { all: true } : { workspaceIds: await installedWorkspaceIds(tx, skill.id) }
}

/** SSK-4: what a runner never loads (a Specs-agent skill) changes nothing for runners. */
async function enqueueChange(tx: OrgTx, skill: { id: string; forEveryone: boolean; target?: LibrarySkillTarget }): Promise<void> {
  if ((skill.target ?? (await targetOf(tx, skill.id))) === 'specs_agent') return
  await enqueueLibraryChanged(tx, await changeTargets(tx, skill))
}

/** SSK-4: 409 `name_taken` for a publish under a name the other target holds. */
function nameTaken(name: string, target: LibrarySkillTarget): ApiError {
  const what = target === 'specs_agent' ? 'a Specs agent skill' : 'a coding agent skill'
  return new ApiError('name_taken', `The library has ${what} named ${name}. Rename this skill and publish again.`, { details: { name, target } })
}

async function requireSkill(tx: OrgTx, viewer: LibraryViewer, skillId: string): Promise<LibrarySkill> {
  const skill = await findSkill(tx, viewer, skillId)
  if (!skill) throw new ApiError('not_found')
  return skill
}

// ---------------------------------------------------------------------------------------------------------------
// Publishing

/** Steps 1 to 3 of bundle.ts with the organisation's scan level; a refusal is counted and logged (names only). */
function checked(env: LibraryEnv, orgId: string, tar: Uint8Array, settings: LibrarySettings): CheckedBundle {
  try {
    return checkBundle(tar, { scanLevel: settings.scanLevel, ...(env.tmpRoot ? { tmpRoot: env.tmpRoot } : {}) })
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'bundle_invalid' || err.code === 'scan_blocked')) {
      env.metrics.publish.inc({ result: err.code })
      const details = err.details as { rule?: string; findings?: Array<{ ruleId: string }> } | undefined
      if (err.code === 'scan_blocked') {
        env.log.info('Skill version refused by the scan', { event: 'skills.scan_blocked', org_id: orgId, findings: [...new Set((details?.findings ?? []).map((f) => f.ruleId))] })
      } else {
        env.log.info('Skill version refused', { event: 'skills.version_published', result: 'bundle_invalid', org_id: orgId, rule: details?.rule })
      }
    }
    throw err
  }
}

/** A new version from a tar (the desktop's, what a cloud workspace's runner sent, or SSK-4's spec project skill). */
export async function publishVersion(env: LibraryEnv, actor: LibraryActor, input: { orgId: string; tar: Uint8Array; from: LibraryPublishedFrom; target?: LibrarySkillTarget }): Promise<LibraryPublishResult> {
  const target = input.target ?? 'coding_agent'
  const settings = await env.db.withOrg(input.orgId, (tx) => librarySettings(tx), { name: 'skills_library.publish_settings' })
  const bundle = checked(env, input.orgId, input.tar, settings)
  const review = settings.reviewRequired ? 'pending' : 'approved'
  const sizeBytes = bundle.tar.byteLength
  const ref = await env.objects.beginServerUpload({ orgId: input.orgId, class: SKILL_BUNDLE_CLASS, contentType: LIBRARY_BUNDLE_CONTENT_TYPE })
  let result: LibraryPublishResult | null = null
  try {
    await env.objects.putServerPart(ref, 1, bundle.tar, sizeBytes)
    await env.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256: bundle.sha256, fileName: `${bundle.name}.tar`, contentType: LIBRARY_BUNDLE_CONTENT_TYPE, createdBy: actor.userId },
      async (tx, object) => {
        const next = await nextVersionOf(tx, { name: bundle.name, description: bundle.description, userId: actor.userId, target })
        if ('taken' in next) throw nameTaken(bundle.name, next.taken)
        await tx.named('skills_library.bundle_owner')`update objects set owner_ref = ${skillBundleOwnerRef(next.skillId, next.version)} where id = ${object.id} and org_id = ${tx.orgId}`
        const version = await insertVersion(tx, {
          skillId: next.skillId,
          version: next.version,
          objectId: object.id,
          sha256: bundle.sha256,
          sizeBytes,
          fileCount: bundle.fileCount,
          scan: bundle.scan,
          review,
          reviewedBy: null,
          publishedBy: actor.userId,
          publishedFrom: input.from,
        })
        await record(env, tx, actor, 'skills.version_published', skillTarget(next.skillId), {
          version: next.version,
          sha256: bundle.sha256,
          fileCount: bundle.fileCount,
          sizeBytes,
          review,
          source: input.from.source,
          from: input.from.kind,
          workspaceId: input.from.workspaceId ?? null,
          highFindings: bundle.scan.counts.high,
          target,
        })
        // An approved version of an active skill changes what its runners load (a Specs agent skill: none).
        if (review === 'approved' && next.state === 'active') await enqueueChange(tx, { id: next.skillId, forEveryone: next.forEveryone, target })
        if (review === 'pending') await tellReviewers(env, tx, actor.userId, { skillId: next.skillId, name: bundle.name, version: next.version })
        result = { skill: await requireSkill(tx, actor, next.skillId), version: publicVersion(version) }
      },
    )
  } catch (err) {
    await env.objects.abortServerUpload(ref).catch(() => undefined)
    throw err
  }
  const out = result as LibraryPublishResult | null
  if (!out) throw new Error('skills library: the version was not written')
  env.metrics.publish.inc({ result: review })
  env.metrics.bundleBytes.observe({}, sizeBytes)
  env.log.info('Skill version published', { event: 'skills.version_published', result: review, org_id: input.orgId, skill_id: out.skill.id, version: out.version.version, file_count: bundle.fileCount, size_bytes: sizeBytes })
  return out
}

/** The version a seed wrote, or null when the library holds a skill of that name already. */
export interface SeededVersion {
  skillId: string
  version: LibraryPublishResult['version']
}

/** A seed found the skill made meanwhile: nothing is written, and the upload is given up. */
class AlreadySeeded extends Error {}

/**
 * CAG-2: a skill Nexgile ships, as version 1 of a new skill of the organisation's library. The checks and the storage
 * are a publish's (the bundle rules, the secret check and the scan at the organisation's level, the canonical tar as a
 * `skill_bundle` object); the version is then approved without a review (`reviewedBy` null) and the skill is For
 * everyone, from `{ kind: 'nexgile', source: 'global' }` with no person (`publishedBy` and the skill's `createdBy`
 * null), audited `skills.version_published` with the system actor `skills.seed_builtin`.
 *
 * When the library holds a skill of that name already, in any state, nothing is written and the answer is null: an
 * Admin who deprecated it keeps it deprecated, and the job may run again.
 */
export async function seedSkill(env: LibraryEnv, input: { orgId: string; tar: Uint8Array; actorId: string }): Promise<SeededVersion | null> {
  const settings = await env.db.withOrg(input.orgId, (tx) => librarySettings(tx), { name: 'skills_library.seed_settings' })
  const bundle = checked(env, input.orgId, input.tar, settings)
  // An organisation deleted before the job ran gets nothing
  const [state] = await env.db.withOrg(
    input.orgId,
    (tx) => tx.named('skills_library.seed_state')<{ held: boolean; live: boolean }>`
      select exists (select 1 from library_skills where org_id = ${tx.orgId} and name = ${bundle.name}) as held,
        coalesce((select deleted_at is null from organizations where id = ${tx.orgId}), false) as live`,
    { name: 'skills_library.seed_state' },
  )
  if (!state || state.held || !state.live) return null
  const from: LibraryPublishedFrom = { kind: 'nexgile', source: 'global' }
  const sizeBytes = bundle.tar.byteLength
  const ref = await env.objects.beginServerUpload({ orgId: input.orgId, class: SKILL_BUNDLE_CLASS, contentType: LIBRARY_BUNDLE_CONTENT_TYPE })
  let result: SeededVersion | null = null
  try {
    await env.objects.putServerPart(ref, 1, bundle.tar, sizeBytes)
    await env.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256: bundle.sha256, fileName: `${bundle.name}.tar`, contentType: LIBRARY_BUNDLE_CONTENT_TYPE, createdBy: null },
      async (tx, object) => {
        const next = await nextVersionOf(tx, { name: bundle.name, description: bundle.description, userId: null })
        // Made by a publish or another seed since the check above: leave it as it is
        if ('taken' in next || !next.created) throw new AlreadySeeded()
        await tx.named('skills_library.bundle_owner')`update objects set owner_ref = ${skillBundleOwnerRef(next.skillId, next.version)} where id = ${object.id} and org_id = ${tx.orgId}`
        const version = await insertVersion(tx, {
          skillId: next.skillId,
          version: next.version,
          objectId: object.id,
          sha256: bundle.sha256,
          sizeBytes,
          fileCount: bundle.fileCount,
          scan: bundle.scan,
          review: 'approved',
          reviewedBy: null,
          publishedBy: null,
          publishedFrom: from,
        })
        await setForEveryone(tx, next.skillId, true)
        await env.audit.record(
          {
            action: 'skills.version_published',
            orgId: tx.orgId,
            actor: { type: 'system', id: input.actorId },
            target: skillTarget(next.skillId),
            outcome: 'success',
            details: { version: next.version, sha256: bundle.sha256, fileCount: bundle.fileCount, sizeBytes, review: 'approved', source: from.source, from: from.kind, workspaceId: null, highFindings: bundle.scan.counts.high },
            requestId: null,
            ip: null,
            userAgent: null,
          },
          tx,
        )
        await enqueueLibraryChanged(tx, { all: true })
        result = { skillId: next.skillId, version: publicVersion(version) }
      },
    )
  } catch (err) {
    await env.objects.abortServerUpload(ref).catch(() => undefined)
    if (err instanceof AlreadySeeded) return null
    throw err
  }
  const out = result as SeededVersion | null
  if (!out) throw new Error('skills library: the seeded version was not written')
  env.metrics.publish.inc({ result: 'approved' })
  env.metrics.bundleBytes.observe({}, sizeBytes)
  return out
}

/** What a runner's `skills:exportBundle` answers (step 4). */
const ExportedBundle = z.object({
  name: z.string().min(1).max(64),
  // base64 of at most 10 MB of tar (and a little of the tar's own headers)
  tarBase64: z.string().min(1).max(Math.ceil((LIBRARY_BUNDLE_MAX_BYTES + 512 * 1024) / 3) * 4),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})

/**
 * Why the runner refused `skills:exportBundle` (`skill_not_found`, `bundle_too_large`, `bundle_invalid`): the handler
 * error's `data.reason` (a runner answers `HANDLER_ERROR` with the reason in its data), else the error's code.
 */
function exportRefusalOf(err: RunnerCallError): string | null {
  if (err.reason !== 'runner_error') return null
  const reason = (err.cause as { data?: { reason?: unknown } } | undefined)?.data?.reason
  if (typeof reason === 'string' && /^[a-z_]{3,40}$/.test(reason)) return reason
  return err.detail
}

export interface WorkspaceExportEnv {
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
}

/**
 * The tar of a skill of a cloud workspace, from its runner: exactly one `skills:exportBundle` call (after SAG-01's
 * `workspaces:get` for the runner's own workspace id, kept 10 minutes), acting for the person publishing.
 */
export async function exportFromWorkspace(env: WorkspaceExportEnv, target: RunnerCallTarget, userId: string, body: LibraryWorkspacePublishBody, log: Logger): Promise<{ tar: Uint8Array; from: LibraryPublishedFrom }> {
  const actingFor = { userId }
  let raw: unknown
  try {
    const ws = await runnerWorkspaceId(env.runnerCalls, target, { service: SKILLS_SERVICE, actingFor, wake: false })
    const args = { slug: body.slug, source: body.source, ...(body.workingDirectory ? { workingDirectory: body.workingDirectory } : {}) }
    raw = await env.runnerCalls.callRunner(target, EXPORT_BUNDLE_CHANNEL, [ws.id, args], { service: SKILLS_SERVICE, actingFor, wake: false, timeoutMs: EXPORT_TIMEOUT_MS })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    const refusal = exportRefusalOf(err)
    if (refusal === 'bundle_too_large') {
      throw new ApiError('bundle_too_large', 'This skill is over 10 MB, so it cannot be published.', { details: { maxBytes: LIBRARY_BUNDLE_MAX_BYTES } })
    }
    if (refusal === 'skill_not_found') throw new ApiError('not_found', 'This workspace has no skill of that name there.')
    if (refusal === 'bundle_invalid') {
      const rule = (err.cause as { data?: { rule?: unknown } } | undefined)?.data?.rule
      throw new ApiError('bundle_invalid', 'This skill\'s folder breaks a rule of the library.', { details: { rule: (LIBRARY_BUNDLE_RULES as readonly unknown[]).includes(rule) ? rule : 'tar' } })
    }
    if (err.reason === 'workspace_unavailable') throw new ApiError('conflict', 'Start the workspace first: its runner sends the skill.', { details: { reason: 'workspace_not_running' } })
    log.warn('Skill not exported by the runner', { event: 'skills.export_failed', reason: err.reason, detail: err.detail, org_id: target.orgId, workspace_id: target.workspaceId })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }
  const parsed = ExportedBundle.safeParse(raw)
  const tar = parsed.success ? new Uint8Array(Buffer.from(parsed.data.tarBase64, 'base64')) : null
  const sha = tar ? new Bun.CryptoHasher('sha256').update(tar).digest('hex') : null
  if (!parsed.success || !tar || parsed.data.name !== body.slug || sha !== parsed.data.sha256) {
    log.warn('Skill not exported by the runner', { event: 'skills.export_failed', reason: 'runner_answer_invalid', org_id: target.orgId, workspace_id: target.workspaceId })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
  }
  const from: LibraryPublishedFrom = { kind: 'cloud_workspace', workspaceId: target.workspaceId, source: body.source }
  // The project folder's base name only, never its whole path.
  const project = body.source === 'project' && body.workingDirectory ? basename(body.workingDirectory.replace(/(?<![\\/])[\\/]+$/, '')).slice(0, 200) : ''
  if (project) from.project = project
  return { tar, from }
}

// ---------------------------------------------------------------------------------------------------------------
// Reading

export async function skillDetail(tx: OrgTx, viewer: LibraryViewer, skillId: string): Promise<LibrarySkillDetail> {
  const skill = await requireSkill(tx, viewer, skillId)
  const versions = (await listVersions(tx, viewer, skillId)).map(publicVersion)
  return { skill, target: (await targetOf(tx, skillId)) ?? 'coding_agent', versions, installs: await workspaceInstalls(tx, skillId) }
}

/** SSK-4: 409 `conflict` (`specs_agent_skill`) for what only coding agents' skills do (install, For everyone). */
function notForSpecsSkills(): ApiError {
  return new ApiError('conflict', 'This skill is for the Specs agent: spec projects add it on their page Skills, so it is never installed or loaded by desktop apps and workspaces.', { details: { reason: 'specs_agent_skill' } })
}

/**
 * SSK-4: the text of a version's `SKILL.md`, read from its stored bundle and checked against the version's SHA-256
 * (a Specs-agent skill is that one file). Throws 404 when the object is gone, 409 `conflict` when the bytes are not
 * the version's or hold no `SKILL.md`.
 */
export async function versionSkillText(objects: Pick<ObjectsService, 'read'>, orgId: string, version: { objectId: string; sha256: string }): Promise<string> {
  const body = await objects.read(orgId, version.objectId)
  const bytes = new Uint8Array(await new Response(body).arrayBuffer())
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== version.sha256) throw new ApiError('conflict', 'The stored skill does not match its version.', { details: { reason: 'bundle_mismatch' } })
  let bundle
  try {
    bundle = readLibraryBundle(bytes)
  } catch {
    throw new ApiError('conflict', 'The stored skill could not be read.', { details: { reason: 'bundle_mismatch' } })
  }
  const file = bundle.files.find((f) => f.path === 'SKILL.md')
  if (!file) throw new ApiError('conflict', 'The stored skill has no SKILL.md.', { details: { reason: 'bundle_mismatch' } })
  return new TextDecoder().decode(file.bytes)
}

/** A version's stored object id, if the viewer sees the version (pending and rejected ones: publisher and Admins). */
export async function visibleVersion(tx: OrgTx, viewer: LibraryViewer, skillId: string, version: number): Promise<StoredVersion> {
  const v = await findVersion(tx, viewer, skillId, version)
  if (!v) throw new ApiError('not_found')
  return v
}

// ---------------------------------------------------------------------------------------------------------------
// Review

export async function reviewSkillVersion(env: Pick<LibraryEnv, 'audit' | 'log' | 'notifier'>, tx: OrgTx, actor: LibraryActor, input: { skillId: string; version: number; decision: 'approved' | 'rejected' }): Promise<LibraryPublishResult> {
  const skill = await lockSkill(tx, input.skillId)
  if (!skill) throw new ApiError('not_found')
  const current = await lockVersion(tx, input.skillId, input.version)
  if (!current) throw new ApiError('not_found')
  if (current.review !== 'pending') {
    throw new ApiError('conflict', `Version ${current.version} was already ${current.review}.`, { details: { reason: 'not_pending', review: current.review } })
  }
  let selfReview = false
  if (current.publishedBy === actor.userId) {
    // Nobody approves (or rejects) their own version, unless nobody else could.
    if ((await reviewerCount(tx)) > 1) throw new ApiError('self_review_not_allowed')
    selfReview = true
  }
  const updated = await reviewVersion(tx, input.skillId, input.version, input.decision, actor.userId)
  if (input.decision === 'approved') {
    const reactivated = skill.state === 'deprecated'
    if (reactivated) await setSkillState(tx, skill.id, 'active')
    await record(env, tx, actor, 'skills.version_approved', skillTarget(skill.id), { version: updated.version, sha256: updated.sha256, selfReview, reactivated })
    await enqueueChange(tx, skill)
  } else {
    await record(env, tx, actor, 'skills.version_rejected', skillTarget(skill.id), { version: updated.version, sha256: updated.sha256 })
  }
  env.log.info('Skill version reviewed', { event: 'skills.version_reviewed', org_id: tx.orgId, skill_id: skill.id, version: updated.version, review: input.decision, self_review: selfReview })
  const reviewed = await requireSkill(tx, actor, skill.id)
  await tellPublisher(env, tx, actor.userId, { skillId: skill.id, name: reviewed.name, version: updated.version }, current.publishedBy, input.decision)
  return { skill: reviewed, version: publicVersion(updated) }
}

export async function deprecateSkill(env: Pick<LibraryEnv, 'audit'>, tx: OrgTx, actor: LibraryActor, skillId: string): Promise<LibrarySkill> {
  const skill = await lockSkill(tx, skillId)
  if (!skill) throw new ApiError('not_found')
  if (skill.state !== 'deprecated') {
    await setSkillState(tx, skillId, 'deprecated')
    const before = await requireSkill(tx, actor, skillId)
    await record(env, tx, actor, 'skills.deprecated', skillTarget(skillId), { approvedVersion: before.approvedVersion })
    await enqueueChange(tx, skill)
  }
  return requireSkill(tx, actor, skillId)
}

export async function changeForEveryone(env: Pick<LibraryEnv, 'audit'>, tx: OrgTx, actor: LibraryActor, skillId: string, value: boolean): Promise<LibrarySkill> {
  const skill = await lockSkill(tx, skillId)
  if (!skill) throw new ApiError('not_found')
  if (value && skill.target === 'specs_agent') throw notForSpecsSkills()
  if (skill.forEveryone !== value) {
    await setForEveryone(tx, skillId, value)
    await record(env, tx, actor, 'skills.for_everyone_changed', skillTarget(skillId), { from: skill.forEveryone, to: value })
    if (skill.state === 'active') await enqueueLibraryChanged(tx, { all: true })
  }
  return requireSkill(tx, actor, skillId)
}

/** Whether a change of the settings loosens them (needs an Owner who signed in within 10 minutes). */
export function loosens(from: Pick<LibrarySettings, 'reviewRequired' | 'scanLevel'>, to: Pick<LibrarySettings, 'reviewRequired' | 'scanLevel'>): boolean {
  return (from.reviewRequired && !to.reviewRequired) || (from.scanLevel === 'block-high' && to.scanLevel === 'warn')
}

export async function changeSettings(
  env: Pick<LibraryEnv, 'audit'>,
  tx: OrgTx,
  actor: LibraryActor,
  body: { reviewRequired?: boolean; scanLevel?: LibrarySettings['scanLevel'] },
  checkLoosening: () => void,
): Promise<LibrarySettings> {
  const current = await lockLibrarySettings(tx)
  const from = { reviewRequired: current.reviewRequired, scanLevel: current.scanLevel }
  const to = { reviewRequired: body.reviewRequired ?? from.reviewRequired, scanLevel: body.scanLevel ?? from.scanLevel }
  if (from.reviewRequired === to.reviewRequired && from.scanLevel === to.scanLevel) return current
  if (loosens(from, to)) checkLoosening()
  const saved = await saveLibrarySettings(tx, to, actor.userId)
  await record(env, tx, actor, 'skills.settings_changed', { type: 'organization', id: tx.orgId }, { from, to })
  return saved
}

// ---------------------------------------------------------------------------------------------------------------
// Installs

export async function installSkill(env: Pick<LibraryEnv, 'audit'>, tx: OrgTx, actor: LibraryActor, input: { skillId: string; workspaceId: string | null }): Promise<LibraryInstallRow> {
  const skill = await requireSkill(tx, actor, input.skillId)
  if ((await targetOf(tx, skill.id)) === 'specs_agent') throw notForSpecsSkills()
  if (skill.state === 'deprecated') throw new ApiError('conflict', 'This skill is deprecated.', { details: { reason: 'skill_deprecated' } })
  const { install, created } = await addInstall(tx, { skillId: skill.id, workspaceId: input.workspaceId, userId: input.workspaceId ? null : actor.userId, installedBy: actor.userId })
  if (created) {
    await record(env, tx, actor, 'skills.installed', skillTarget(skill.id), { scope: input.workspaceId ? 'workspace' : 'person', workspaceId: input.workspaceId })
    if (input.workspaceId && !skill.forEveryone) await enqueueLibraryChanged(tx, { workspaceIds: [input.workspaceId] })
  }
  return install
}

export async function uninstallSkill(env: Pick<LibraryEnv, 'audit'>, tx: OrgTx, actor: LibraryActor, input: { skillId: string; workspaceId: string | null }): Promise<void> {
  const skill = await requireSkill(tx, actor, input.skillId)
  const removed = await removeInstall(tx, { skillId: skill.id, workspaceId: input.workspaceId, userId: input.workspaceId ? null : actor.userId })
  if (!removed) return
  await record(env, tx, actor, 'skills.uninstalled', skillTarget(skill.id), { scope: input.workspaceId ? 'workspace' : 'person', workspaceId: input.workspaceId })
  if (input.workspaceId && !skill.forEveryone) await enqueueLibraryChanged(tx, { workspaceIds: [input.workspaceId] })
}

export { listSkills }
