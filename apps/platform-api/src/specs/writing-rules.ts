/**
 * SSK-2.1: the three writing-rules skills of every spec project, **Requirements writing rules**, **Design writing
 * rules** and **Work item writing rules** (`@nexgile/spec-model/skills/writing-rules`).
 *
 * - `addWritingRules` writes the project's own copy of each one it lacks: a skill like any other (SSK-1), whose text
 *   its Editors edit and whose name and title they change, that records its source in `spec_documents.skill_source`
 *   (migration 0108; at most one live copy of a source per project, 0109's unique index). `createProject` calls it in
 *   the transaction that makes the project; the job below calls it for the projects made before this release.
 * - Nobody deletes a copy: `deleteProjectDoc` refuses it with 409 `skill_protected` (`refuseProtectedSkill`), through
 *   the skills route and SPC-08's project document route alike.
 * - A copy takes the skill's name (`requirements-writing-rules`); when the project has a skill of that name already
 *   (a deleted one counts for its 30 days, as 0012's unique index counts it), `-2` to `-9` is added, and when all of
 *   those are taken that skill is skipped (`no_name`).
 * - A project without room for the missing ones under `MAX_SKILLS_PER_PROJECT` or SPC-01's document limit gets none
 *   (`no_room`); the job tries again on its next run.
 * - The system adds them: the first version of each has no author. A new project's creation stays one change with
 *   one activity row (`specs.project.created`); the backfill records one `specs.project.writing_rules_added` event by
 *   the system (how many). No `specs.project_document.created` is recorded for them, so no automation's "document
 *   created" trigger runs because a project received its rules. The project's `updated_at` does not change.
 *
 * `specs.skills.seed_writing_rules` (worker, hourly) is the backfill: it finds, across organisations, the live
 * projects of live organisations that lack a writing-rules skill (`db.system('specs.skills.seed')`, ids only, by
 * project id in batches), then in each project's organisation locks the project, checks again and adds what is still
 * missing. A queued job rather than a SQL data migration, because the text lives in code (it may change after its
 * review, and a migration would freeze a copy of it), and each skill needs its first version and the activity row
 * that only the service writes. Once every project has its three, a run is one indexed query.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { MAX_SKILLS_PER_PROJECT } from '@nexgile/spec-model/skills'
import { isWritingRulesSource, WRITING_RULES, WRITING_RULES_SOURCE_PREFIX, type WritingRulesSkill, type WritingRulesSource } from '@nexgile/spec-model/skills/writing-rules'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { recordSpecsEvent } from './activity.ts'
import { documentCounts } from './project-docs.ts'
import { getProject, type SpecsContext, type SpecsLimits } from './store.ts'

export const WRITING_RULES_SEED_JOB = 'specs.skills.seed_writing_rules'
export const WRITING_RULES_SEED_EVERY_SECONDS = 3_600
const SEED_BATCH = 100
/** Names tried for a copy: the skill's own, then `-2` to `-9`. */
const NAME_TRIES = 9

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')

export interface WritingRulesAdded {
  /** The sources added, in `WRITING_RULES` order. */
  added: WritingRulesSource[]
  /** Why none or not all were added: no room for them, or every name tried was taken. */
  skipped: Array<{ source: WritingRulesSource; reason: 'no_room' | 'no_name' }>
}

/** The skill's name, then `-2` to `-9`. */
export function writingRulesNames(name: string): string[] {
  return Array.from({ length: NAME_TRIES }, (_, i) => (i === 0 ? name : `${name}-${i + 1}`))
}

/**
 * Add the writing-rules skills the project lacks. The caller holds the project's lock (`createProject` made it in
 * this transaction; the job locks it). `backfill`: record `specs.project.writing_rules_added` (a project's creation is
 * its own event). See the file comment.
 */
export async function addWritingRules(tx: OrgTx, ctx: SpecsContext, projectId: string, opts: { backfill: boolean }): Promise<WritingRulesAdded> {
  const have = await tx.named('specs.writing_rules.have')<{ source: string }>`
    select skill_source as source from spec_documents
    where project_id = ${projectId} and org_id = ${tx.orgId} and skill_source like ${`${WRITING_RULES_SOURCE_PREFIX}%`} and deleted_at is null`
  const present = new Set(have.map((r) => r.source))
  const missing = WRITING_RULES.filter((s) => !present.has(s.source))
  const out: WritingRulesAdded = { added: [], skipped: [] }
  if (missing.length === 0) return out
  const counts = await documentCounts(tx, projectId)
  if (counts.skills + missing.length > MAX_SKILLS_PER_PROJECT || counts.documents + missing.length > ctx.limits.maxDocumentsPerProject) {
    out.skipped = missing.map((s) => ({ source: s.source, reason: 'no_room' as const }))
    return out
  }
  const at = new Date(ctx.now())
  for (const skill of missing) {
    if (await insertCopy(tx, projectId, skill, at)) out.added.push(skill.source)
    else out.skipped.push({ source: skill.source, reason: 'no_name' })
  }
  if (opts.backfill && out.added.length > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.project.writing_rules_added',
      objectType: 'spec_project',
      objectId: projectId,
      source: 'system',
      actorUserId: null,
      data: { project_id: projectId, count: out.added.length },
    })
  }
  return out
}

/** One copy under the first free name; false when every name tried is taken. */
async function insertCopy(tx: OrgTx, projectId: string, skill: WritingRulesSkill, at: Date): Promise<boolean> {
  const names = writingRulesNames(skill.name)
  const taken = await tx.named('specs.writing_rules.names_taken')<{ name: string }>`
    select name from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and kind = 'skill' and name = any(${`{${names.join(',')}}`}::text[])`
  const takenNames = new Set(taken.map((r) => r.name))
  const markdown = skill.markdown
  const sha = sha256Hex(markdown)
  for (const name of names) {
    if (takenNames.has(name)) continue
    const id = Bun.randomUUIDv7()
    const rows = await tx.named('specs.writing_rules.insert')<{ id: string }>`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, skill_source, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${projectId}, null, 'skill', ${name}, ${skill.title}, ${markdown}, ${sha}, ${utf8Bytes(markdown)}, ${skill.source}, ${at}, ${at})
      on conflict do nothing
      returning id`
    // refused by a unique index: the name was taken meanwhile (the source cannot be: the project is locked)
    if (rows.length === 0) continue
    await tx.named('specs.version.insert')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${projectId}, 'auto', ${markdown}, ${sha}, null, ${at})`
    return true
  }
  return false
}

// ---- protection ----

/** 409 `skill_protected` for a project's copy of a writing-rules skill (`skill_source`, never its front matter). */
export function refuseProtectedSkill(skillSource: string | null): void {
  if (isWritingRulesSource(skillSource)) {
    throw new ApiError('skill_protected', undefined, { details: { source: skillSource } })
  }
}

/** Whether a skill with this source is protected: renamed and edited, never deleted (the list's `protected`). */
export const isProtectedSkill = (skillSource: string | null): boolean => isWritingRulesSource(skillSource)

/** Whether the project document `id` is a protected skill (for a path that names a document, not a skill). */
export async function isProtectedDocument(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('specs.writing_rules.source_of')<{ source: string | null }>`
    select skill_source as source from spec_documents where org_id = ${tx.orgId} and id = ${id}`
  return isProtectedSkill(rows[0]?.source ?? null)
}

// ---- the backfill job ----

export interface WritingRulesSeedDeps {
  audit: AuditSink
  limits: SpecsLimits
}

export interface WritingRulesSeeded {
  /** Projects that received at least one skill. */
  projects: number
  skills: number
  /** Projects found without room for theirs. */
  noRoom: number
}

/**
 * The backfill: every live project of a live organisation that lacks a writing-rules skill gets the missing ones, in
 * batches of `batch` projects by id. See the file comment.
 */
export async function seedMissingWritingRules(db: Db, deps: WritingRulesSeedDeps, now: () => number, log: Pick<Logger, 'info'>, opts: { batch?: number } = {}): Promise<WritingRulesSeeded> {
  const batch = opts.batch ?? SEED_BATCH
  const out: WritingRulesSeeded = { projects: 0, skills: 0, noRoom: 0 }
  const ctx: SpecsContext = { audit: deps.audit, limits: deps.limits, now }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const due = await db.system(
      'specs.skills.seed',
      (tx) => tx.named('specs.writing_rules.due')<{ orgId: string; projectId: string }>`
        select p.org_id as "orgId", p.id as "projectId" from spec_projects p
        join organizations o on o.id = p.org_id and o.deleted_at is null
        where p.archived_at is null and p.id > ${after}::uuid
          and (select count(*) from spec_documents d
               where d.project_id = p.id and d.skill_source like ${`${WRITING_RULES_SOURCE_PREFIX}%`} and d.deleted_at is null) < ${WRITING_RULES.length}
        order by p.id limit ${batch}`,
      { name: 'specs.writing_rules.due' },
    )
    for (const { orgId, projectId } of due) {
      const result = await db.withOrg(
        orgId,
        async (tx) => {
          // archived or gone meanwhile: nothing to add
          if (!(await getProject(tx, projectId, { forUpdate: true }))) return null
          return addWritingRules(tx, ctx, projectId, { backfill: true })
        },
        { name: 'specs.writing_rules.seed' },
      )
      if (!result) continue
      if (result.added.length > 0) {
        out.projects++
        out.skills += result.added.length
      }
      if (result.skipped.some((s) => s.reason === 'no_room')) out.noRoom++
      if (result.skipped.length > 0) {
        log.info('Writing rules not added to a project', { event: 'specs.writing_rules.skipped', org_id: orgId, project_id: projectId, reasons: [...new Set(result.skipped.map((s) => s.reason))] })
      }
    }
    if (due.length < batch) return out
    after = due[due.length - 1]!.projectId
  }
}

/** `specs.skills.seed_writing_rules`, hourly. */
export function registerWritingRulesJob(registry: JobRegistry, deps: () => WritingRulesSeedDeps): void {
  if (registry.has(WRITING_RULES_SEED_JOB)) return
  registry.register(WRITING_RULES_SEED_JOB, {
    samplePayload: {},
    schedule: { everySeconds: WRITING_RULES_SEED_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const seeded = await seedMissingWritingRules(ctx.db, deps(), () => ctx.now().getTime(), ctx.log)
      ctx.log.info('Writing rules backfill done', { event: 'specs.writing_rules.seeded', projects: seeded.projects, skills: seeded.skills, no_room: seeded.noRoom })
    },
  })
}
