/**
 * LRN-5: what a person does with a proposal of **Improve our skills** (docs/specs/skills.md#deciding-about-a-proposal).
 *
 * - `acceptProposal`. A change of a skill becomes a version of it: the text with the change is kept as a version named `PROPOSAL_VERSION_NAME`,
 *   and restored over the revision that the person saw, as **Update** of a built-in skill does it (versions/restore.ts). So people who have the
 *   skill open see it change, the text before is a version too, and nothing but the shown lines is another one. A new skill is made as the
 *   Skills page makes one, a removal deletes one, a new automation belongs to who accepts it, and an automation nobody needs is
 *   switched off, never deleted: its runs stay.
 * - `takeBack`, in one press for `goBackDays`, while what was made is as it was made: the text before comes back byte for byte, a new skill
 *   goes, a deleted one is there again, an automation is switched the other way.
 * - One at a time: the restore runs in transactions of its own, so the proposal is marked (`applying_at`) for as long. A second press, and a
 *   rejection meanwhile, get 409 `being_decided`. When the server went away in the middle, the next press after a minute finds the version that was
 *   restored and only writes down that it was.
 * - `recommendProposal`: who may not accept it says that somebody should. `sendProposal`: tells the person that a new automation is for.
 *
 * Audit: `specs.skill_proposal.accepted`, `.taken_back`, `.rejected`, `.recommended`, `.sent`: ids and kinds, never the words.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { CreateAutomationBody, SKILL_LEARNING_LIMITS, type SkillProposalHinder } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { createAutomation, setEnabled, type AutomationsEnv } from '../../automations/service.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { projectSkill } from '../agent-chat/skills.ts'
import { createProjectDoc, deleteProjectDoc, undeleteSkill } from '../project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { restoreVersion } from '../versions/restore.ts'
import type { VersionsEnv } from '../versions/store.ts'
import { isApplying, proposalReader, proposalSummary, readProposal, withEdits, type ProposalRow } from './proposals.ts'

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** The name of the version that holds what a proposal made of a skill. */
export const PROPOSAL_VERSION_NAME = 'Proposal of Improve our skills'

export interface DecidingEnv {
  db: Db
  audit: AuditSink
  now: () => number
  versions: VersionsEnv
  specs: SpecsContext
  automations: AutomationsEnv
  notifier: Pick<Notifier, 'notify'>
}

export interface Asked {
  orgId: string
  projectId: string
  id: string
  actor: SpecsChangeActor
}

const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const beingDecided = () => conflict('being_decided', 'Somebody is deciding about this proposal at this moment. Look at it again in a minute.')

/** 409 for a proposal that somebody decided already, with who and when. */
export const alreadyDecided = (p: ProposalRow): ApiError =>
  new ApiError('already_decided', 'Somebody already decided about this proposal.', { details: { status: p.state, decidedBy: p.decidedBy, decidedByName: p.decidedByName, decidedAt: p.decidedAt?.toISOString() ?? null } })

const HINDERED: Record<SkillProposalHinder, () => ApiError> = {
  no_right: () => new ApiError('forbidden', 'You may not accept this proposal. You can recommend it.'),
  not_yours: () => new ApiError('forbidden', 'This automation is for somebody else: only they can set it up. You can send it to them.'),
  no_longer_fits: () => conflict('no_longer_fits', 'The skill was changed since, and this change does not fit it any more.'),
  gone: () => conflict('gone', 'What this proposal is about is not there any more.'),
  name_taken: () => conflict('name_taken', 'The project has a skill of this name already.'),
}

export async function auditProposal(tx: OrgTx, audit: AuditSink, actor: SpecsChangeActor, action: Extract<AuditAction, `specs.skill_proposal.${string}`>, p: Pick<ProposalRow, 'id' | 'projectId' | 'kind'>, details: Record<string, unknown> = {}): Promise<void> {
  await audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'skill_proposal', id: p.id },
      outcome: 'success',
      details: { project_id: p.projectId, kind: p.kind, ...details } as never,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

const inOrg = <T>(env: DecidingEnv, a: Asked, name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(a.orgId, fn, { userId: a.actor.userId, name })

// ── the version of a skill ────────────────────────────────────────────────────

/** Keeps `markdown` as a version of the skill, so that its history names where the change came from. */
async function keepVersion(tx: OrgTx, skill: { id: string; projectId: string }, markdown: string, userId: string, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.skill_proposals.version')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_by, created_at)
    values (${id}, ${tx.orgId}, ${skill.id}, ${skill.projectId}, 'import', ${PROPOSAL_VERSION_NAME}, ${markdown}, ${sha256Hex(markdown)}, ${userId}, ${at})`
  return id
}

/** What a restore of `versionId` left, when the server went away before it was written down: the version of the text before. */
async function restoredBefore(tx: OrgTx, versionId: string): Promise<{ beforeVersionId: string | null; by: string | null } | null> {
  const [row] = await tx.named('specs.skill_proposals.restored')<{ before: string | null; by: string | null }>`
    select r.created_by as by, (select b.id from spec_document_versions b where b.org_id = r.org_id and b.document_id = r.document_id and b.kind = 'auto' and b.created_at <= r.created_at and b.id <> r.id
      order by b.created_at desc, b.id desc limit 1) as before
    from spec_document_versions r where r.org_id = ${tx.orgId} and r.restored_from_version_id = ${versionId} order by r.created_at limit 1`
  return row ? { beforeVersionId: row.before, by: row.by } : null
}

type Prepared =
  | { kind: 'done' }
  /** The text is in the skill already: only the proposal does not know. */
  | { kind: 'found'; p: ProposalRow; beforeVersionId: string | null }
  | { kind: 'restore'; p: ProposalRow; versionId: string; revision: number }

const mark = (tx: OrgTx, id: string, at: Date, versionId?: string) =>
  tx.named('specs.skill_proposals.mark')`update skill_proposals set applying_at = ${at}, version_id = ${versionId === undefined ? tx.fragment`version_id` : tx.fragment`${versionId}::uuid`} where org_id = ${tx.orgId} and id = ${id}`
/** Whoever began at `at` lets it go, unless it took so long that somebody else has begun or decided since. */
const unmark = (tx: OrgTx, id: string, at: Date, opts: { noVersion?: boolean } = {}) =>
  tx.named('specs.skill_proposals.unmark')`update skill_proposals set applying_at = null, version_id = ${opts.noVersion ? tx.fragment`null` : tx.fragment`version_id`} where org_id = ${tx.orgId} and id = ${id} and applying_at = ${at}`

async function acceptChange(env: DecidingEnv, a: Asked, revision: number): Promise<void> {
  const at = new Date(env.now())
  const ready = await inOrg(env, a, 'specs.skill_proposals.accept.prepare', async (tx): Promise<Prepared> => {
    const p = await toAccept(tx, env, a)
    if (!p) return { kind: 'done' }
    if (p.versionId !== null) {
      const found = await restoredBefore(tx, p.versionId)
      if (found) return { kind: 'found', p, ...found }
      await dropVersion(tx, p.versionId)
    }
    await refuseHindered(tx, p, a, at)
    const skill = (await projectSkill(tx, a.projectId, { id: p.skillId! }))!
    if (skill.revision !== revision) throw new ApiError('stale_revision', 'The skill changed since you opened the proposal. Look at it again, then accept.', { details: { revision: skill.revision } })
    const applied = withEdits(skill.markdown, 'edits' in p.change ? p.change.edits : [])
    if (!applied.ok) throw HINDERED.no_longer_fits()
    const versionId = await keepVersion(tx, skill, applied.text, a.actor.userId, at)
    await mark(tx, p.id, at, versionId)
    return { kind: 'restore', p, versionId, revision }
  })
  if (ready.kind === 'done') return
  let beforeVersionId = ready.kind === 'found' ? ready.beforeVersionId : null
  if (ready.kind === 'restore') {
    try {
      beforeVersionId = (await restoreVersion(env.versions, a.actor, a.orgId, ready.versionId, ready.revision)).beforeVersionId
    } catch (err) {
      // nothing changed: the version goes again, so that the history holds only what the skill was
      await inOrg(env, a, 'specs.skill_proposals.accept.undo', async (tx) => {
        await unmark(tx, ready.p.id, at, { noVersion: true })
        await dropVersion(tx, ready.versionId)
      })
      throw err
    }
  }
  await inOrg(env, a, 'specs.skill_proposals.accept.done', async (tx) => {
    // it took longer than a minute: somebody else found the text in the skill and wrote it down, and maybe took it back since
    if ((await readProposal(tx, a.projectId, a.id, true)).state !== 'waits') return
    await keepBefore(tx, ready.p.id, beforeVersionId)
    await accepted(tx, env, a, ready.p)
  })
}

const keepBefore = (tx: OrgTx, id: string, versionId: string | null) => tx.named('specs.skill_proposals.before_version')`update skill_proposals set before_version_id = ${versionId} where org_id = ${tx.orgId} and id = ${id}`

const dropVersion = (tx: OrgTx, id: string) =>
  tx.named('specs.skill_proposals.version_remove')`delete from spec_document_versions v where v.id = ${id} and v.org_id = ${tx.orgId} and not exists (select 1 from spec_release_documents h where h.version_id = v.id)`

// ── accepting ─────────────────────────────────────────────────────────────────

/** The proposal, locked, when it is there to be decided; null when the same person accepted it before. */
async function toAccept(tx: OrgTx, env: Pick<DecidingEnv, 'now'>, a: Asked): Promise<ProposalRow | null> {
  const p = await readProposal(tx, a.projectId, a.id, true)
  if (p.state === 'accepted' && p.decidedBy === a.actor.userId) return null
  if (p.state !== 'waits') throw alreadyDecided(p)
  if (isApplying(p, new Date(env.now()))) throw beingDecided()
  return p
}

async function refuseHindered(tx: OrgTx, p: ProposalRow, a: Asked, now: Date): Promise<void> {
  const { hinder } = await proposalSummary(tx, p, await proposalReader(tx, a.projectId, a.actor.userId, now))
  if (hinder) throw HINDERED[hinder]()
}

async function accepted(tx: OrgTx, env: Pick<DecidingEnv, 'audit' | 'now'>, a: Asked, p: ProposalRow, made: { skillId?: string; automationId?: string; versionId?: string } = {}): Promise<void> {
  await tx.named('specs.skill_proposals.accept')`
    update skill_proposals set state = 'accepted', decided_by = ${a.actor.userId}, decided_at = ${new Date(env.now())}, applying_at = null,
      made_skill_id = ${made.skillId ?? null}, made_automation_id = ${made.automationId ?? null}, version_id = coalesce(${made.versionId ?? null}::uuid, version_id)
    where org_id = ${tx.orgId} and id = ${p.id}`
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.accepted', p, { made_id: made.skillId ?? made.automationId ?? null })
}

/** A person accepts it. `revision`: the skill as they saw it, for a change of one. Accepting again what one accepted changes nothing. */
export async function acceptProposal(env: DecidingEnv, a: Asked, revision: number | undefined): Promise<void> {
  const kind = await inOrg(env, a, 'specs.skill_proposals.accept.kind', async (tx) => (await readProposal(tx, a.projectId, a.id)).kind)
  if (kind === 'change_skill') {
    if (revision === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.revision', message: 'is needed for a change of a skill' }] })
    return acceptChange(env, a, revision)
  }
  await inOrg(env, a, 'specs.skill_proposals.accept', async (tx) => {
    const p = await toAccept(tx, env, a)
    if (!p) return
    const now = new Date(env.now())
    await refuseHindered(tx, p, a, now)
    const by = a.actor.userId
    if ('markdown' in p.change) {
      const { name, title, markdown } = p.change
      const doc = await createProjectDoc(tx, env.specs, a.actor, a.projectId, { kind: 'skill', name, title, markdown })
      return accepted(tx, env, a, p, { skillId: doc.id, versionId: await keepVersion(tx, doc, (await projectSkill(tx, a.projectId, { id: doc.id }))!.markdown, by, now) })
    }
    if ('instructions' in p.change) {
      const { name, instructions, cron, timezone } = p.change
      const body = CreateAutomationBody.parse({ name, enabled: true, trigger: { type: 'schedule', cron, timezone }, action: { type: 'agent_prompt', instructions } })
      return accepted(tx, env, a, p, { automationId: (await createAutomation(tx, env.automations, by, a.projectId, body)).id })
    }
    if (p.kind === 'remove_skill') await deleteProjectDoc(tx, env.specs, a.actor, p.skillId!, { skillOf: a.projectId })
    else await setEnabled(tx, env.automations, by, p.automationId!, false)
    return accepted(tx, env, a, p)
  })
}

// ── going back ────────────────────────────────────────────────────────────────

async function takenBack(tx: OrgTx, env: DecidingEnv, a: Asked, p: ProposalRow): Promise<void> {
  await tx.named('specs.skill_proposals.take_back')`
    update skill_proposals set state = 'taken_back', decided_by = ${a.actor.userId}, decided_at = ${new Date(env.now())}, applying_at = null where org_id = ${tx.orgId} and id = ${p.id}`
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.taken_back', p)
}

/** What was accepted goes back. Taking back again what one took back changes nothing. */
export async function takeBack(env: DecidingEnv, a: Asked): Promise<void> {
  const ready = await inOrg(env, a, 'specs.skill_proposals.take_back', async (tx) => {
    const p = await readProposal(tx, a.projectId, a.id, true)
    if (p.state === 'taken_back' && p.decidedBy === a.actor.userId) return null
    if (p.state !== 'accepted') throw p.state === 'waits' ? conflict('not_accepted', 'Nobody accepted this proposal, so there is nothing to take back.') : alreadyDecided(p)
    const now = new Date(env.now())
    if (isApplying(p, now)) throw beingDecided()
    const reader = await proposalReader(tx, a.projectId, a.actor.userId, now)
    const isAutomation = p.kind === 'new_automation' || p.kind === 'remove_automation'
    if (isAutomation ? !reader.mayManageAutomations : !reader.mayEdit) throw new ApiError('forbidden')
    if (now.getTime() - p.decidedAt!.getTime() >= SKILL_LEARNING_LIMITS.goBackDays * 24 * 3_600_000) throw conflict('too_late', `A proposal goes back in one press for ${SKILL_LEARNING_LIMITS.goBackDays} days. The versions of the skill are still there.`)
    if ((await proposalSummary(tx, p, reader)).goBackUntil === null) throw conflict('changed_since', 'This was changed since the proposal was accepted, so it does not go back in one press. The versions of a skill are still there.')
    switch (p.kind) {
      case 'change_skill': {
        const skill = (await projectSkill(tx, a.projectId, { id: p.skillId! }))!
        await mark(tx, p.id, now)
        return { p, at: now, versionId: p.beforeVersionId!, revision: skill.revision }
      }
      case 'new_skill':
        await deleteProjectDoc(tx, env.specs, a.actor, p.madeSkillId!, { skillOf: a.projectId })
        break
      case 'remove_skill':
        await undeleteSkill(tx, env.specs, a.actor, a.projectId, p.skillId!)
        break
      default:
        await setEnabled(tx, env.automations, a.actor.userId, (p.kind === 'new_automation' ? p.madeAutomationId : p.automationId)!, p.kind === 'remove_automation')
    }
    await takenBack(tx, env, a, p)
    return null
  })
  if (!ready) return
  try {
    await restoreVersion(env.versions, a.actor, a.orgId, ready.versionId, ready.revision)
  } catch (err) {
    await inOrg(env, a, 'specs.skill_proposals.take_back.undo', (tx) => unmark(tx, ready.p.id, ready.at))
    throw err
  }
  await inOrg(env, a, 'specs.skill_proposals.take_back.done', (tx) => takenBack(tx, env, a, ready.p))
}

// ── the rest ──────────────────────────────────────────────────────────────────

/**
 * A person rejects it. The same person rejecting it again changes nothing; once somebody else decided, 409. When its text is in the
 * skill already, and only the server of whoever accepted it went away before that was written down, it is accepted, and the answer says so.
 */
export async function rejectProposal(tx: OrgTx, env: Pick<DecidingEnv, 'audit' | 'now'>, a: Asked, reason: string | null): Promise<void> {
  const p = await readProposal(tx, a.projectId, a.id, true)
  if (p.state === 'rejected' && p.decidedBy === a.actor.userId) return
  if (p.state !== 'waits') throw alreadyDecided(p)
  const now = new Date(env.now())
  if (isApplying(p, now)) throw beingDecided()
  const made = p.versionId === null ? null : await restoredBefore(tx, p.versionId)
  if (made?.by) {
    await keepBefore(tx, p.id, made.beforeVersionId)
    return accepted(tx, env, { ...a, actor: { userId: made.by, source: 'person' } }, p)
  }
  await tx.named('specs.skill_proposals.reject')`
    update skill_proposals set state = 'rejected', reason = ${reason}, decided_by = ${a.actor.userId}, decided_at = ${now}, applying_at = null where org_id = ${tx.orgId} and id = ${a.id}`
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.rejected', p, { with_reason: reason !== null })
}

/** Who may not accept it says that somebody should, or takes that back. */
export async function recommendProposal(tx: OrgTx, env: Pick<DecidingEnv, 'audit' | 'now'>, a: Asked, recommend: boolean): Promise<void> {
  const p = await readProposal(tx, a.projectId, a.id, true)
  if (p.state !== 'waits') throw alreadyDecided(p)
  const now = await proposalSummary(tx, p, await proposalReader(tx, a.projectId, a.actor.userId, new Date(env.now())))
  if (now.recommended.byMe === recommend) return
  if (recommend && !now.canRecommend) throw now.canAccept ? conflict('can_accept', 'You may accept this proposal yourself.') : HINDERED[now.hinder ?? 'no_right']()
  if (recommend) {
    await tx.named('specs.skill_proposals.recommend')`
      insert into skill_proposal_recommendations (org_id, proposal_id, user_id, project_id, created_at) values (${tx.orgId}, ${p.id}, ${a.actor.userId}, ${p.projectId}, ${new Date(env.now())}) on conflict do nothing`
  } else {
    await tx.named('specs.skill_proposals.recommend_not')`delete from skill_proposal_recommendations where org_id = ${tx.orgId} and proposal_id = ${p.id} and user_id = ${a.actor.userId}`
  }
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.recommended', p, { recommend })
}

/** Tells the person that a new automation is for, once. Only they can set it up. */
export async function sendProposal(tx: OrgTx, env: Pick<DecidingEnv, 'audit' | 'now' | 'notifier'>, a: Asked): Promise<void> {
  const p = await readProposal(tx, a.projectId, a.id, true)
  if (p.state !== 'waits') throw alreadyDecided(p)
  if (p.sentAt !== null) return
  const now = new Date(env.now())
  if (!(await proposalSummary(tx, p, await proposalReader(tx, a.projectId, a.actor.userId, now))).canSend) throw conflict('not_for_somebody', 'This proposal is not an automation for somebody else.')
  await tx.named('specs.skill_proposals.send')`update skill_proposals set sent_at = ${now}, sent_by = ${a.actor.userId} where org_id = ${tx.orgId} and id = ${p.id}`
  const [names] = await tx.named('specs.skill_proposals.send_names')<{ key: string; actorName: string | null }>`
    select p.key, (select left(nullif(btrim(u.display_name), ''), 200) from users u where u.id = ${a.actor.userId}) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${p.projectId}`
  await env.notifier.notify(tx, {
    type: 'specs.skill_proposal.for_you',
    orgId: tx.orgId,
    recipients: [p.forUserId!],
    payload: { projectId: p.projectId, projectKey: names!.key, proposalId: p.id, actorName: names!.actorName },
    actorId: a.actor.userId,
    dedupeKey: `skill-proposal:${p.id}`,
  })
  await auditProposal(tx, env.audit, a.actor, 'specs.skill_proposal.sent', p)
}

