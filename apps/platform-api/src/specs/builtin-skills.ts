/**
 * SSK-3.1: the built-in skills of every spec project (`@nexgile/spec-model/skills/builtin`): the three writing rules
 * (SSK-2, never deleted) and the skills of `builtin/` (each workflow story adds its own), copied into each project.
 *
 * - **Copies.** A copy is a skill like any other (SSK-1) that records its source and the catalogue version its text was
 *   made from (`spec_documents.skill_source`, `skill_source_version`, migrations 0108 and 0111). `createProject` adds
 *   every built-in skill in the transaction that makes the project (`addBuiltinSkills`): all or none when the project
 *   has no room for them, `-2` to `-9` after a name that is taken. The writing rules' hourly job adds them to the
 *   projects made before (writing-rules.ts); the other built-in skills reach an older project through **Add built-in
 *   skill** (`addBuiltinSkill`), which also adds back one a team deleted.
 * - **Newer versions.** The list says, per copy, the version the catalogue offers when it is higher than the copy's and
 *   than the one its team chose to keep (`newerVersionOf`). It is worked out when the list is read, from the catalogue
 *   this release ships, so it holds from the first request after a deploy without a job or a stored flag.
 *   - **Update** (`updateBuiltinCopy`) writes the shipped text (with the copy's own name) as a version named
 *     "Built-in version N" by the person who pressed it, then restores the document to it through SPC-06's restore:
 *     the text before stays in the history as "Before restore", open editors get the change, and a stale revision is
 *     refused with 409 `stale_revision` (the version is then removed again). The copy then holds version N.
 *   - **Keep mine** (`keepBuiltinVersion`) records the version offered, which hides the notice until a higher one.
 * - **Bring skills up to date** (`builtin-skills-all.ts`) does both, Update for every copy that nobody changed and Add, in one press.
 * - Events: a person's **Add built-in skill** is `specs.project_document.created` (kind `skill`), as for any skill they
 *   make, so automations see it; **Update** is `specs.skill.builtin_updated` (besides the restore's own), **Keep mine**
 *   `specs.skill.builtin_kept`. A copy made with the project records nothing of its own (the project's creation is one
 *   change).
 *
 * Tests run another catalogue through `useCatalogueForTests` (a skill of `builtin/` at version 1, then 2).
 */
import type { OrgTx } from '@nexgile/db'
import type { RestoreVersionResult } from '@nexgile/platform-client'
import { MAX_SKILLS_PER_PROJECT, skillExportText } from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS, builtinSkillOf, newerVersionOf, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { checkRoom, documentCounts, requireProjectDoc, type ProjectDocRow } from './project-docs.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { restoreVersion } from './versions/restore.ts'
import type { VersionsEnv } from './versions/store.ts'

/** Names tried for a copy: the skill's own, then `-2` to `-9`. */
const NAME_TRIES = 9

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')

let catalogueForTests: readonly BuiltinSkill[] | null = null

/** The built-in skills of this release (another catalogue while a test set one). */
export function shippedSkills(): readonly BuiltinSkill[] {
  return catalogueForTests ?? BUILTIN_SKILLS
}

/** Tests only: run with `catalogue` instead of the shipped one (null: the shipped one again). */
export function useCatalogueForTests(catalogue: readonly BuiltinSkill[] | null): void {
  catalogueForTests = catalogue
}

/** The shipped skill of a source, or undefined. */
export const shippedSkillOf = (source: string | null | undefined): BuiltinSkill | undefined => builtinSkillOf(source, shippedSkills())

/** The version the catalogue offers a copy, or null (`newerVersionOf`). */
export const offeredVersionOf = (row: Pick<ProjectDocRow, 'skillSource' | 'skillSourceVersion' | 'skillKeptVersion'>): number | null =>
  newerVersionOf(shippedSkillOf(row.skillSource), row.skillSourceVersion, row.skillKeptVersion)

/** The most characters of a project document's name (`PROJECT_DOC_NAME_PATTERN`, `spec_documents_name_check`). */
const NAME_MAX = 64

/**
 * The skill's name, then `-2` to `-9`. SSK-4: a Skills Library skill's name may be 64 characters long, so the name is
 * cut before its suffix (and of the dashes it then ends with) to stay a project document's name.
 */
export function copyNames(name: string): string[] {
  return Array.from({ length: NAME_TRIES }, (_, i) => {
    if (i === 0) return name
    const suffix = `-${i + 1}`
    return `${name.slice(0, NAME_MAX - suffix.length).replace(/-+$/, '')}${suffix}`
  })
}

/** What a copy is made of: a built-in skill, or SSK-4's version of an organisation library skill. */
export type CopySource = Pick<BuiltinSkill, 'name' | 'title' | 'markdown' | 'source' | 'version'>

/** One copy under the first free name, its first `auto` version by `createdBy` (null: the system); null when every name tried is taken. */
export async function insertCopy(tx: OrgTx, projectId: string, skill: CopySource, at: Date, createdBy: string | null): Promise<{ id: string; name: string } | null> {
  const names = copyNames(skill.name)
  const taken = await tx.named('specs.builtin_skills.names_taken')<{ name: string }>`
    select name from spec_documents where project_id = ${projectId} and org_id = ${tx.orgId} and kind = 'skill' and name = any(${`{${names.join(',')}}`}::text[])`
  const takenNames = new Set(taken.map((r) => r.name))
  for (const name of names) {
    if (takenNames.has(name)) continue
    const markdown = skillExportText(skill.markdown, name)
    const sha = sha256Hex(markdown)
    const id = Bun.randomUUIDv7()
    const rows = await tx.named('specs.builtin_skills.insert')<{ id: string }>`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, skill_source, skill_source_version, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${projectId}, null, 'skill', ${name}, ${skill.title}, ${markdown}, ${sha}, ${utf8Bytes(markdown)}, ${skill.source}, ${skill.version}, ${at}, ${at})
      on conflict do nothing
      returning id`
    // refused by a unique index: the name (or, without the project's lock, the source) was taken meanwhile
    if (rows.length === 0) continue
    await tx.named('specs.version.insert')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${projectId}, 'auto', ${markdown}, ${sha}, ${createdBy}, ${at})`
    return { id, name }
  }
  return null
}

export interface BuiltinSkillsAdded {
  /** The sources added, in catalogue order. */
  added: string[]
  /** Why none or not all were added: no room for them, or every name tried was taken. */
  skipped: Array<{ source: string; reason: 'no_room' | 'no_name' }>
}

/** The sources of `skills` the project has a live copy of. */
async function presentSources(tx: OrgTx, projectId: string, sources: readonly string[]): Promise<Set<string>> {
  if (sources.length === 0) return new Set()
  const rows = await tx.named('specs.builtin_skills.present')<{ source: string }>`
    select skill_source as source from spec_documents
    where project_id = ${projectId} and org_id = ${tx.orgId} and skill_source = any(${`{${sources.join(',')}}`}::text[]) and deleted_at is null`
  return new Set(rows.map((r) => r.source))
}

/**
 * Add the skills of `skills` the project lacks, by the system: all or none when there is no room for them under
 * `MAX_SKILLS_PER_PROJECT` or SPC-01's document limit. The caller holds the project's lock. Records no event.
 */
export async function addBuiltinSkills(tx: OrgTx, ctx: SpecsContext, projectId: string, skills: readonly BuiltinSkill[] = shippedSkills()): Promise<BuiltinSkillsAdded> {
  const present = await presentSources(tx, projectId, skills.map((s) => s.source))
  const missing = skills.filter((s) => !present.has(s.source))
  const out: BuiltinSkillsAdded = { added: [], skipped: [] }
  if (missing.length === 0) return out
  const counts = await documentCounts(tx, projectId)
  if (counts.skills + missing.length > MAX_SKILLS_PER_PROJECT || counts.documents + missing.length > ctx.limits.maxDocumentsPerProject) {
    out.skipped = missing.map((s) => ({ source: s.source, reason: 'no_room' as const }))
    return out
  }
  const at = new Date(ctx.now())
  const made = await insertCopies(tx, projectId, missing, at)
  for (const skill of missing) {
    // its own name is taken: the next free one
    if (made.has(skill.source) || (await insertCopy(tx, projectId, skill, at, null))) out.added.push(skill.source)
    else out.skipped.push({ source: skill.source, reason: 'no_name' })
  }
  return out
}

/** As `insertCopy` by the system, for all of them in one go and under their own names: a new project gets some fifty. Answers the sources that were added. */
async function insertCopies(tx: OrgTx, projectId: string, skills: readonly CopySource[], at: Date): Promise<Set<string>> {
  const copies = skills.map((skill) => {
    const markdown = skillExportText(skill.markdown, skill.name)
    return { id: Bun.randomUUIDv7(), version: Bun.randomUUIDv7(), name: skill.name, title: skill.title, markdown, sha: sha256Hex(markdown), bytes: utf8Bytes(markdown), source: skill.source, source_version: skill.version }
  })
  const made = await tx.named('specs.builtin_skills.insert_all')<{ id: string; source: string }>`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, skill_source, skill_source_version, created_at, updated_at)
    select id, ${tx.orgId}, ${projectId}, null, 'skill', name, title, markdown, sha, bytes, source, source_version, ${at}, ${at}
    from jsonb_to_recordset(${JSON.stringify(copies)}::text::jsonb) as c(id uuid, name text, title text, markdown text, sha text, bytes int, source text, source_version int)
    on conflict do nothing
    returning id, skill_source as source`
  const versionOf = new Map(copies.map((copy) => [copy.id, copy.version]))
  if (made.length > 0) {
    await tx.named('specs.version.insert_all')`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
      select v.id, d.org_id, d.id, d.project_id, 'auto', d.markdown, d.markdown_sha256, null, ${at}
      from unnest(${`{${made.map(({ id }) => id).join(',')}}`}::uuid[], ${`{${made.map(({ id }) => versionOf.get(id)).join(',')}}`}::uuid[]) as v(document_id, id)
      join spec_documents d on d.id = v.document_id and d.org_id = ${tx.orgId}`
  }
  return new Set(made.map(({ source }) => source))
}

/** The built-in skills the project has no live copy of (what **Add built-in skill** offers), in catalogue order. */
export async function missingBuiltinSkills(tx: OrgTx, projectId: string): Promise<BuiltinSkill[]> {
  const skills = shippedSkills()
  const present = await presentSources(tx, projectId, skills.map((s) => s.source))
  return skills.filter((s) => !present.has(s.source))
}

/** The sources of `sources` whose copy somebody of the project deleted (for the 30 days that a deleted document is kept). */
export async function deletedSources(tx: OrgTx, projectId: string, sources: readonly string[]): Promise<Set<string>> {
  if (sources.length === 0) return new Set()
  const rows = await tx.named('specs.builtin_skills.deleted')<{ source: string }>`
    select distinct skill_source as source from spec_documents
    where project_id = ${projectId} and org_id = ${tx.orgId} and skill_source = any(${`{${sources.join(',')}}`}::text[]) and deleted_at is not null`
  return new Set(rows.map((r) => r.source))
}

/**
 * A person adds the project's copy of a built-in skill (**Add built-in skill**; also adding back one the team
 * deleted). 404 for a source this release does not ship, 409 `skill_present` when the project has a live copy,
 * SPC-01's limits, 409 `name_taken` when the name and `-2` to `-9` are all taken.
 */
export async function addBuiltinSkill(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, source: string): Promise<ProjectDocRow> {
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const skill = shippedSkillOf(source)
  if (!skill) throw new ApiError('not_found', 'This release ships no built-in skill of that name.')
  if ((await presentSources(tx, projectId, [skill.source])).size > 0) throw new ApiError('skill_present', undefined, { details: { source: skill.source } })
  checkRoom(ctx, await documentCounts(tx, projectId), 1, 'skill')
  const at = new Date(ctx.now())
  const made = await insertCopy(tx, projectId, skill, at, actor.userId)
  if (!made) throw new ApiError('name_taken', undefined, { details: { name: skill.name } })
  const doc = await requireProjectDoc(tx, made.id)
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.project_document.created',
    objectType: 'spec_document',
    objectId: made.id,
    documentId: made.id,
    ...eventActor(actor),
    data: { project_id: projectId, kind: 'skill', from_template: false, size_bytes: doc.sizeBytes, uploaded: false },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return doc
}

/** A live skill of the project that is a copy of a built-in skill this release ships, locked; 404 otherwise. */
async function lockedCopy(tx: OrgTx, projectId: string, documentId: string): Promise<{ doc: ProjectDocRow; skill: BuiltinSkill }> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  const skill = shippedSkillOf(doc.skillSource)
  if (doc.kind !== 'skill' || doc.projectId !== projectId || !skill) throw new ApiError('not_found')
  return { doc, skill }
}

/**
 * **Keep mine**: hide the notice of `version` (the version the person saw offered) until a higher one ships. 409
 * `skill_up_to_date` when that version is not offered (any more): the copy holds it, or the team kept it already.
 */
export async function keepBuiltinVersion(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, documentId: string, version: number): Promise<ProjectDocRow> {
  const { doc, skill } = await lockedCopy(tx, projectId, documentId)
  const offered = offeredVersionOf(doc)
  if (offered === null || version > skill.version) throw new ApiError('skill_up_to_date', undefined, { details: { version: skill.version } })
  // keeping an older offer than the one shown now keeps the one shown: what the person saw is at least as new
  const kept = Math.max(version, offered)
  const at = new Date(ctx.now())
  await tx.named('specs.builtin_skills.keep')`update spec_documents set skill_kept_version = ${kept} where id = ${documentId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.skill.builtin_kept',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: projectId, skill_source: skill.source, version: kept },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return { ...doc, skillKeptVersion: kept }
}

export interface UpdateBuiltinEnv extends VersionsEnv {
  specs: SpecsContext
}

/** The name of the version **Update** writes of the shipped text. */
export const builtinVersionName = (version: number) => `Built-in version ${version}`

/**
 * **Update**: the copy takes the shipped text of its skill (with the copy's own name), as a version by the person, and
 * holds that version. `revision`: the document's revision the person saw (409 `stale_revision` when it changed). 409
 * `skill_up_to_date` when the copy holds the shipped version. See the file comment.
 */
export async function updateBuiltinCopy(env: UpdateBuiltinEnv, actor: SpecsChangeActor, orgId: string, projectId: string, documentId: string, revision: number): Promise<RestoreVersionResult> {
  const prepared = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { doc, skill } = await lockedCopy(tx, projectId, documentId)
      if (skill.version <= (doc.skillSourceVersion ?? 1)) throw new ApiError('skill_up_to_date', undefined, { details: { version: skill.version } })
      const markdown = skillExportText(skill.markdown, doc.name ?? skill.name)
      const versionId = Bun.randomUUIDv7()
      await tx.named('specs.builtin_skills.version')`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_by, created_at)
        values (${versionId}, ${tx.orgId}, ${documentId}, ${projectId}, 'import', ${builtinVersionName(skill.version)}, ${markdown}, ${sha256Hex(markdown)}, ${actor.userId}, ${new Date(env.now())})`
      return { versionId, skill }
    },
    { userId: actor.userId, name: 'specs.builtin_skills.update.prepare' },
  )
  let result: RestoreVersionResult
  try {
    result = await restoreVersion(env, actor, orgId, prepared.versionId, revision)
  } catch (err) {
    // nothing changed: the shipped text's version goes again, so the history holds only what the document was
    await env.db.withOrg(orgId, (tx) => tx.named('specs.builtin_skills.version_remove')`delete from spec_document_versions v where v.id = ${prepared.versionId} and v.org_id = ${tx.orgId} and not exists (select 1 from spec_release_documents h where h.version_id = v.id)`, {
      userId: actor.userId,
      name: 'specs.builtin_skills.update.undo',
    })
    throw err
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.builtin_skills.updated')`
        update spec_documents set skill_source_version = ${prepared.skill.version}, skill_kept_version = null where id = ${documentId} and org_id = ${tx.orgId}`
      await recordSpecsEvent(tx, env.specs, {
        projectId,
        verb: 'specs.skill.builtin_updated',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        ...eventActor(actor),
        data: { project_id: projectId, skill_source: prepared.skill.source, version: prepared.skill.version },
        meta: actor.meta,
      })
    },
    { userId: actor.userId, name: 'specs.builtin_skills.update.done' },
  )
  return result
}
