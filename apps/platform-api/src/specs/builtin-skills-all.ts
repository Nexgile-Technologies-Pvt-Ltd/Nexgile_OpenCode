/**
 * QAL (#1865): **Bring skills up to date** (docs/specs/skills.md, "Built-in skills"). A project keeps the built-in skills of the day it was
 * made. Three weeks later nineteen of its copies had an older text and sixteen skills were missing, and an Editor had to press **Update** and
 * **Add** thirty-five times. This is one press for all of them, after a look at the list. Nothing changes without it: the team chooses (#665).
 *
 * - **Taken along** is a copy that nobody changed (`changedCopies`: it still has the words it was made with), at the revision the person saw,
 *   for which this release ships a newer text that the team did not answer with **Keep mine**. It gets that text with its own name, as the
 *   version "Built-in version N" by the person. The title follows, unless the team gave another one.
 * - **Left as it is**, and counted in `left`: a copy that was changed, kept, deleted or updated meanwhile, and one with a suggestion that waits
 *   for an answer. A copy the team changed has its own **Update** (builtin-skills.ts), which asks first.
 * - **Added** are the asked skills that the project has no copy of, all or none (422 `limit_reached`).
 *
 * A copy that nobody ever opened has no live state (`spec_document_snapshots`): its row is written with the others in one transaction, under a
 * lock that `loadDocumentInTx` waits for. An opened one is changed through `applyServerChange`, only while its live text is the one that was
 * read, and whoever has it open sees the new text.
 *
 * One `specs.project.builtin_skills_updated` says how many were updated and added: thirty-five lines, or as many runs of an automation that
 * waits for new documents, would say no more.
 */
import type { OrgTx } from '@nexgile/db'
import type { UpdateBuiltinSkillsBody, UpdatedBuiltinSkills } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { skillExportText, skillTitleOf } from '@nexgile/spec-model/skills'
import type { BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { builtinVersionName, insertCopy, missingBuiltinSkills, offeredVersionOf, shippedSkillOf, type UpdateBuiltinEnv } from './builtin-skills.ts'
import { applyServerChange, ServerChangeStoredError } from './collab/index.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from './collab/materialize.ts'
import { writeDocumentVersion } from './collab/versions.ts'
import { checkRoom, documentCounts } from './project-docs.ts'
import { changedCopies } from './skill-uses/changed.ts'
import { getProject, touchProject, type SpecsChangeActor } from './store.ts'

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

interface Copy {
  id: string
  name: string | null
  title: string
  markdown: string
  sha: string
  revision: number
  skillSource: string
  skillSourceVersion: number | null
  skillKeptVersion: number | null
  /** It has a live state: somebody opened it once. */
  isOpened: boolean
}
type Asked = UpdateBuiltinSkillsBody['update']

/** The asked copies that may take the newer text (see the file comment). `lock`: nobody opens one of them for the first time meanwhile. */
async function copiesToUpdate(tx: OrgTx, projectId: string, asked: Asked, lock: boolean): Promise<Copy[]> {
  if (asked.length === 0) return []
  const ids = `{${asked.map((a) => a.id).join(',')}}`
  if (lock) {
    await tx.named('specs.builtin_all.lock')`
      select 1 from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${ids}::uuid[]) and kind = 'skill' and deleted_at is null order by id for update`
  }
  const rows = await tx.named('specs.builtin_all.copies')<Copy>`
    select d.id, d.name, d.title, d.markdown, d.markdown_sha256 as sha, d.revision::int as revision, d.skill_source as "skillSource",
           d.skill_source_version as "skillSourceVersion", d.skill_kept_version as "skillKeptVersion",
           (exists (select 1 from spec_document_snapshots s where s.org_id = d.org_id and s.document_id = d.id)
             or exists (select 1 from spec_document_updates u where u.org_id = d.org_id and u.document_id = d.id)) as "isOpened"
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${ids}::uuid[]) and d.kind = 'skill' and d.skill_source is not null and d.deleted_at is null and d.lock = 'none'
      and not exists (select 1 from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending')
    order by d.id`
  const seen = new Map(asked.map((a) => [a.id, a.revision]))
  const offered = rows.filter((row) => row.revision === seen.get(row.id) && offeredVersionOf(row) !== null)
  const changed = await changedCopies(tx, offered)
  return offered.filter((row) => changed.get(row.id) === false)
}

/** The text and the title that a copy gets. */
function newTextOf(copy: Copy): { skill: BuiltinSkill; markdown: string; title: string } {
  const skill = shippedSkillOf(copy.skillSource)!
  return {
    skill,
    markdown: skillExportText(skill.markdown, copy.name ?? skill.name),
    title: copy.title === skillTitleOf(copy.markdown, `${skill.name}.md`) ? skill.title : copy.title,
  }
}

/** The live text is not the one that was read: somebody writes in it, or it was changed meanwhile. */
class Changed extends Error {}

/** Gives an opened copy the newer text; false when somebody was faster. */
async function updateOpened(env: UpdateBuiltinEnv, actor: SpecsChangeActor, orgId: string, copy: Copy): Promise<boolean> {
  const { skill, markdown, title } = newTextOf(copy)
  try {
    await applyServerChange(
      orgId,
      copy.id,
      { kind: 'restore', actorUserId: actor.userId, ref: copy.skillSource },
      ({ doc, adapter, kind }) => {
        if (adapter.toMarkdown(doc, kind) !== copy.markdown) throw new Changed()
        adapter.applyMarkdown(doc, markdown, kind, 'restore')
        if (adapter.toMarkdown(doc, kind) !== markdown) throw new Error(`The text of ${copy.skillSource} is another one in the editor`)
      },
      {
        precondition: async (tx) => {
          const [now] = await tx.named('specs.builtin_all.precondition')<{ same: boolean }>`
            select markdown_sha256 = ${copy.sha} and lock = 'none' and skill_kept_version is not distinct from ${copy.skillKeptVersion} as same
            from spec_documents where id = ${copy.id} and org_id = ${tx.orgId} and deleted_at is null`
          if (!now?.same) throw new Changed()
        },
      },
    )
  } catch (err) {
    if (err instanceof Changed) return false
    // stored and broadcast; its Markdown copy follows (the version below reads the stored state)
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
  const written = await env.db.withOrg(
    orgId,
    async (tx) => {
      const ctx = { ...env.events, maxDocumentBytes: env.maxDocumentBytes, onVersionWritten: (kind: string) => env.metrics.written.inc({ kind }) }
      const version = await writeDocumentVersion(tx, copy.id, { kind: 'import', name: builtinVersionName(skill.version), createdBy: actor.userId }, ctx)
      await tx.named('specs.builtin_all.opened')`
        update spec_documents set skill_source_version = ${skill.version}, skill_kept_version = null, title = ${title} where id = ${copy.id} and org_id = ${tx.orgId}`
      return version
    },
    { userId: actor.userId, name: 'specs.builtin_all.version' },
  )
  if (written.materialized) await runMaterializedHandlers(written.materialized, env.logger)
  return true
}

/** Gives a copy that nobody ever opened the newer text, in the transaction that holds its row. */
async function updateUnopened(tx: OrgTx, env: UpdateBuiltinEnv, actor: SpecsChangeActor, projectId: string, copy: Copy, at: Date): Promise<DocumentMaterialized> {
  const { skill, markdown, title } = newTextOf(copy)
  const sha = sha256Hex(markdown)
  const [row] = await tx.named('specs.builtin_all.text')<{ revision: number }>`
    update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown, 'utf8')}, revision = revision + 1, title = ${title},
           skill_source_version = ${skill.version}, skill_kept_version = null, updated_at = ${at}, text_changed_at = ${at}
    where id = ${copy.id} and org_id = ${tx.orgId} returning revision::int as revision`
  await tx.named('specs.builtin_all.text_version')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, revision, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${copy.id}, ${projectId}, 'import', ${builtinVersionName(skill.version)}, ${markdown}, ${sha}, ${row!.revision}, ${actor.userId}, ${at})`
  env.metrics.written.inc({ kind: 'import' })
  return { orgId: tx.orgId, projectId, specId: null, documentId: copy.id, kind: 'skill' as SpecDocumentKind, revision: row!.revision }
}

/** The asked skills that the project has no copy of; 404 for one that this release does not ship. There is room for them. */
async function skillsToAdd(tx: OrgTx, env: UpdateBuiltinEnv, projectId: string, sources: readonly string[]): Promise<BuiltinSkill[]> {
  if (sources.length === 0) return []
  if (sources.some((source) => !shippedSkillOf(source))) throw new ApiError('not_found', 'This release ships no built-in skill of that name.')
  const missing = (await missingBuiltinSkills(tx, projectId)).filter((skill) => sources.includes(skill.source))
  if (missing.length > 0) checkRoom(env.specs, await documentCounts(tx, projectId), missing.length, 'skill')
  return missing
}

export async function updateBuiltinSkills(env: UpdateBuiltinEnv, actor: SpecsChangeActor, orgId: string, projectId: string, ask: UpdateBuiltinSkillsBody): Promise<UpdatedBuiltinSkills> {
  const by = (name: string) => ({ userId: actor.userId, name })
  const opened = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await getProject(tx, projectId))) throw new ApiError('not_found')
      // refused before anything is changed
      await skillsToAdd(tx, env, projectId, ask.add)
      return (await copiesToUpdate(tx, projectId, ask.update, false)).filter((copy) => copy.isOpened)
    },
    by('specs.builtin_all.read'),
  )
  let updated = 0
  for (const copy of opened) if (await updateOpened(env, actor, orgId, copy)) updated++
  const after: DocumentMaterialized[] = []
  const added = await env.db.withOrg(
    orgId,
    async (tx) => {
      after.length = 0
      if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
      const at = new Date(env.now())
      for (const copy of await copiesToUpdate(tx, projectId, ask.update, true)) if (!copy.isOpened) after.push(await updateUnopened(tx, env, actor, projectId, copy, at))
      let made = 0
      for (const skill of await skillsToAdd(tx, env, projectId, ask.add)) if (await insertCopy(tx, projectId, skill, at, actor.userId)) made++
      if (updated + after.length + made > 0) {
        await recordSpecsEvent(tx, env.specs, {
          projectId,
          verb: 'specs.project.builtin_skills_updated',
          objectType: 'spec_project',
          objectId: projectId,
          ...eventActor(actor),
          data: { project_id: projectId, updated: updated + after.length, added: made },
          meta: actor.meta,
        })
        await touchProject(tx, projectId, at)
      }
      return made
    },
    by('specs.builtin_all.write'),
  )
  for (const event of after) await runMaterializedHandlers(event, env.logger)
  updated += after.length
  return { updated, added, left: ask.update.length + ask.add.length - updated - added }
}
