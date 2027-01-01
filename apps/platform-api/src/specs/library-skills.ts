/**
 * SSK-4: project skills shared through the organisation Skills Library (SAG-03, `skills-library/`) as skills for the
 * Specs agent (`library_skills.target` `specs_agent`, migration 0139).
 *
 * - **Publish to organisation** (`publishProjectSkill`, Editors and above of the project, who are Editors or above of
 *   the organisation too, the library's `skills.publish`): the skill's text, with its front matter's `name` set to the
 *   library skill's, is packed as a one-file bundle (`SKILL.md`) and goes through the library's publish, its checks,
 *   scan and review (`publishVersion`). It versions the library skill the copy comes from, else the skill of the
 *   copy's name (made by the first publish). A skill that is the team's own, or a copy of that library skill, then
 *   records the library skill as its source at the version just published, so its team is offered later versions too.
 * - **Add from library** (`addLibrarySkill`, as making any project document): the newest approved version of an active
 *   Specs-agent skill becomes a copy (`skill_source` `library/<skill id>`, `skill_source_version`, migrations 0108 and
 *   0111), under the library's name or `-2` to `-9`. The bundle is read from storage and checked against the version's
 *   SHA-256.
 * - **Newer versions** (`libraryOfferedVersion`): the list offers a copy the newest approved version of its library
 *   skill when it is higher than the copy's and than the one its team kept, while the skill is active and the library
 *   is on. **Update from source** (`updateLibraryCopy`) takes it whole as SSK-3.1's Update does a built-in version (a
 *   version named "Library version N", then SPC-06's restore, so the text before stays in the history); **Keep mine**
 *   (`keepLibraryVersion`) hides it until a higher one; **Merge with mine** (`mergeLibraryCopy`) offers the
 *   differences between the version the copy holds and the newer one as suggestions of the agent on the copy
 *   (library-merge.ts), each passage both changed with a comment of the agent too, and the copy then holds the newer
 *   version.
 * - Coding-agent skills of the library are never offered or added here, and a Specs-agent skill is never loaded by a
 *   desktop app or a workspace (skills-library/store.ts).
 * - Events, each with its audit row: `specs.skill.published`, `specs.project_document.created` (an added copy, as any
 *   skill a person makes), `specs.skill.library_updated`, `specs.skill.library_kept`, `specs.skill.library_merged`.
 *   They name the library skill and versions, never the text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { LIBRARY_SKILL_SOURCE_PREFIX, SUGGESTION_LIMITS, type LibraryPublishResult, type LibrarySkillOffer, type LibrarySkillState, type RestoreVersionResult } from '@nexgile/platform-client'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { readSkillFrontMatter, skillExportText, skillIssues, skillTitleOf } from '@nexgile/spec-model/skills'
import { ApiError } from '../http/errors.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import { publishVersion, versionSkillText, type LibraryActor, type LibraryEnv } from '../skills-library/service.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { placeHunk } from './agent-jobs/block-diff.ts'
import { insertCopy } from './builtin-skills.ts'
import { onlyChangedBySince } from './collab/authors.ts'
import { runMaterializedHandlers } from './collab/materialize.ts'
import { writeDocumentVersion } from './collab/versions.ts'
import { createThread, type CommentActor, type CommentsEnv } from './comments.ts'
import { planLibraryMerge } from './library-merge.ts'
import { checkRoom, documentCounts, requireProjectDoc, type ProjectDocRow } from './project-docs.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { createBlockSuggestion, type SuggestionActor, type SuggestionsEnv } from './suggestions.ts'
import { restoreVersion } from './versions/restore.ts'
import type { VersionsEnv } from './versions/store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const enc = new TextEncoder()

/** The source a copy of a library skill records. */
export const librarySourceOf = (skillId: string) => `${LIBRARY_SKILL_SOURCE_PREFIX}${skillId}`

/** The library skill a copy comes from, or null for any other skill. */
export function librarySkillIdOf(source: string | null | undefined): string | null {
  if (!source?.startsWith(LIBRARY_SKILL_SOURCE_PREFIX)) return null
  const id = source.slice(LIBRARY_SKILL_SOURCE_PREFIX.length)
  return UUID.test(id) ? id : null
}

/** A Specs-agent skill of the library as a copy's list entry reads it. */
export interface LibraryCopyInfo {
  skillId: string
  name: string
  state: LibrarySkillState
  /** Its newest approved version, or null. */
  approvedVersion: number | null
}

/** The Specs-agent library skills of `skillIds` (others, and coding agents' skills, left out). */
export async function libraryInfoOf(tx: OrgTx, skillIds: readonly string[]): Promise<Map<string, LibraryCopyInfo>> {
  if (skillIds.length === 0) return new Map()
  const rows = await tx.named('specs.library_skills.info')<{ id: string; name: string; state: LibrarySkillState; approved: number | null }>`
    select s.id, s.name, s.state, max(v.version) filter (where v.review = 'approved') as approved
    from library_skills s left join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id
    where s.org_id = ${tx.orgId} and s.id = any(${`{${[...new Set(skillIds)].join(',')}}`}::uuid[]) and s.target = 'specs_agent'
    group by s.id`
  return new Map(rows.map((r) => [r.id, { skillId: r.id, name: r.name, state: r.state, approvedVersion: r.approved === null ? null : Number(r.approved) }]))
}

/** The library version a copy is offered (see the file comment), or null. */
export function libraryOfferedVersion(doc: Pick<ProjectDocRow, 'skillSourceVersion' | 'skillKeptVersion'>, info: LibraryCopyInfo | undefined, libraryOn: boolean): number | null {
  if (!info || !libraryOn || info.state !== 'active' || info.approvedVersion === null) return null
  if (info.approvedVersion <= (doc.skillSourceVersion ?? 1)) return null
  if (doc.skillKeptVersion !== null && info.approvedVersion <= doc.skillKeptVersion) return null
  return info.approvedVersion
}

/** A version of a Specs-agent library skill: what its bundle is read with. */
interface StoredLibraryVersion {
  skillId: string
  name: string
  version: number
  objectId: string
  sha256: string
}

/** The newest approved version of an active Specs-agent skill, or null. */
async function newestApproved(tx: OrgTx, skillId: string): Promise<StoredLibraryVersion | null> {
  const rows = await tx.named('specs.library_skills.newest')<{ name: string; version: number; objectId: string; sha256: string }>`
    select s.name, v.version, v.object_id as "objectId", v.sha256
    from library_skills s join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id
    where s.org_id = ${tx.orgId} and s.id = ${skillId} and s.target = 'specs_agent' and s.state = 'active' and v.review = 'approved'
    order by v.version desc limit 1`
  const r = rows[0]
  return r ? { skillId, ...r, version: Number(r.version) } : null
}

/** One version of a Specs-agent skill, whatever its review (the version a copy holds), or null. */
async function versionOf(tx: OrgTx, skillId: string, version: number): Promise<StoredLibraryVersion | null> {
  const rows = await tx.named('specs.library_skills.version')<{ name: string; objectId: string; sha256: string }>`
    select s.name, v.object_id as "objectId", v.sha256
    from library_skills s join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id
    where s.org_id = ${tx.orgId} and s.id = ${skillId} and s.target = 'specs_agent' and v.version = ${version}`
  const r = rows[0]
  return r ? { skillId, name: r.name, version, objectId: r.objectId, sha256: r.sha256 } : null
}

// ---------------------------------------------------------------------------------------------------------------
// Publish to organisation

export interface PublishSkillEnv {
  db: Db
  library: LibraryEnv
  specs: SpecsContext
  versions: VersionsEnv
}

/**
 * **Publish to organisation**: a new version of the Specs-agent library skill (see the file comment). 422
 * `skill_front_matter_invalid` for a skill whose front matter the list says would not work; the library's own
 * refusals (`bundle_invalid` for a secret, `scan_blocked`, 409 `name_taken` for a name a coding agent skill holds).
 * `revision`: the text that stood there when the person was asked; 409 `stale_revision` when somebody else changed it since.
 * What goes out is a version of the skill, with what was typed up to this moment: the stored text is two seconds behind the page.
 */
export async function publishProjectSkill(env: PublishSkillEnv, actor: { specs: SpecsChangeActor; library: LibraryActor }, orgId: string, projectId: string, documentId: string, revision?: number): Promise<{ result: LibraryPublishResult; doc: ProjectDocRow }> {
  const prepared = await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = await requireProjectDoc(tx, documentId)
      if (found.kind !== 'skill' || found.projectId !== projectId) throw new ApiError('not_found')
      const { events, maxDocumentBytes, metrics } = env.versions
      const { materialized } = await writeDocumentVersion(tx, documentId, { kind: 'auto', createdBy: actor.specs.userId }, { ...events, maxDocumentBytes, onVersionWritten: (kind) => metrics.written.inc({ kind }) })
      const doc = await requireProjectDoc(tx, documentId)
      // what the person wrote themself since they were asked is no change of somebody else
      if (revision !== undefined && revision !== doc.revision && !(revision < doc.revision && (await onlyChangedBySince(tx, { specId: null, documentId, revision, userId: actor.specs.userId }))))
        throw new ApiError('stale_revision', 'Somebody changed the skill since you were asked.', { details: { revision: doc.revision } })
      const issues = skillIssues(readSkillFrontMatter(doc.markdown))
      if (issues.length > 0) throw new ApiError('skill_front_matter_invalid', "Fix what the page Skills says about this skill's front matter, then publish it.", { details: { issues } })
      const sourceId = librarySkillIdOf(doc.skillSource)
      const source = sourceId ? (await libraryInfoOf(tx, [sourceId])).get(sourceId) : undefined
      return { doc, name: source?.name ?? doc.name ?? '', materialized }
    },
    { userId: actor.specs.userId, name: 'specs.library_skills.publish.read' },
  )
  if (prepared.materialized) await runMaterializedHandlers(prepared.materialized, env.versions.logger)
  const markdown = skillExportText(prepared.doc.markdown, prepared.name)
  const tar = packLibraryBundle(prepared.name, [{ path: 'SKILL.md', bytes: enc.encode(markdown) }])
  const result = await publishVersion(env.library, actor.library, { orgId, tar, from: { kind: 'specs_project', specsProjectId: projectId, source: 'project' }, target: 'specs_agent' })
  const doc = await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await requireProjectDoc(tx, documentId, { lock: true })
      const source = librarySourceOf(result.skill.id)
      let linked = doc
      if (doc.skillSource === null || doc.skillSource === source) {
        // another live skill of the project may be its copy of that library skill: this one then stays the team's own
        const [other] = await tx.named('specs.library_skills.other_copy')<{ id: string }>`
          select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and skill_source = ${source} and deleted_at is null and id <> ${documentId} limit 1`
        if (!other) {
          await tx.named('specs.library_skills.link')`
            update spec_documents set skill_source = ${source}, skill_source_version = ${result.version.version}, skill_kept_version = null where id = ${documentId} and org_id = ${tx.orgId}`
          linked = { ...doc, skillSource: source, skillSourceVersion: result.version.version, skillKeptVersion: null }
        }
      }
      await recordSpecsEvent(tx, env.specs, {
        projectId,
        verb: 'specs.skill.published',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        ...eventActor(actor.specs),
        data: { project_id: projectId, library_skill_id: result.skill.id, version: result.version.version, review: result.version.review === 'approved' ? 'approved' : 'pending' },
        meta: actor.specs.meta,
      })
      return linked
    },
    { userId: actor.specs.userId, name: 'specs.library_skills.publish.link' },
  )
  return { result, doc }
}

// ---------------------------------------------------------------------------------------------------------------
// Add from library

/** The active Specs-agent skills with an approved version that the project has no live copy of, by name. */
export async function libraryOffers(tx: OrgTx, projectId: string): Promise<LibrarySkillOffer[]> {
  const rows = await tx.named('specs.library_skills.offers')<{ id: string; name: string; description: string | null; version: number; publishedAt: Date }>`
    select s.id, s.name, s.description, v.version, v.published_at as "publishedAt"
    from library_skills s
      join lateral (
        select version, published_at from library_skill_versions v
        where v.org_id = s.org_id and v.skill_id = s.id and v.review = 'approved'
        order by v.version desc limit 1
      ) v on true
    where s.org_id = ${tx.orgId} and s.target = 'specs_agent' and s.state = 'active'
      and not exists (
        select 1 from spec_documents d
        where d.org_id = s.org_id and d.project_id = ${projectId} and d.skill_source = ${LIBRARY_SKILL_SOURCE_PREFIX} || s.id::text and d.deleted_at is null)
    order by s.name
    limit 1000`
  return rows.map((r) => ({ skillId: r.id, name: r.name, description: r.description, version: Number(r.version), publishedAt: r.publishedAt.toISOString() }))
}

/** Throws 409 `skill_present` when the project has a live copy of the library skill. */
async function requireAbsent(tx: OrgTx, projectId: string, skillId: string): Promise<void> {
  const [present] = await tx.named('specs.library_skills.present')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and skill_source = ${librarySourceOf(skillId)} and deleted_at is null limit 1`
  if (present) throw new ApiError('skill_present', undefined, { details: { source: librarySourceOf(skillId) } })
}

/** What reads a version's stored bundle. */
type LibraryObjects = Pick<ObjectsService, 'read'>

export interface AddLibrarySkillEnv {
  db: Db
  objects: LibraryObjects
  specs: SpecsContext
}

/**
 * **Add from library**: the project's copy of a Specs-agent skill, at its newest approved version. 404 for a skill the
 * organisation's library has no approved Specs-agent version of (a coding agent skill, a deprecated one, another
 * organisation's), 409 `skill_present`, SPC-01's limits, 409 `name_taken` when the name and `-2` to `-9` are taken.
 */
export async function addLibrarySkill(env: AddLibrarySkillEnv, actor: SpecsChangeActor, orgId: string, projectId: string, skillId: string): Promise<ProjectDocRow> {
  const version = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await getProject(tx, projectId))) throw new ApiError('not_found')
      const found = await newestApproved(tx, skillId)
      if (!found) throw new ApiError('not_found', 'The organisation library has no approved Specs agent skill of that id.')
      await requireAbsent(tx, projectId, skillId)
      checkRoom(env.specs, await documentCounts(tx, projectId), 1, 'skill')
      return found
    },
    { userId: actor.userId, name: 'specs.library_skills.add.read' },
  )
  const text = await versionSkillText(env.objects, orgId, version)
  return env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
      await requireAbsent(tx, projectId, skillId)
      checkRoom(env.specs, await documentCounts(tx, projectId), 1, 'skill')
      const at = new Date(env.specs.now())
      const made = await insertCopy(tx, projectId, { name: version.name, title: skillTitleOf(text, version.name), markdown: text, source: librarySourceOf(skillId), version: version.version }, at, actor.userId)
      if (!made) throw new ApiError('name_taken', undefined, { details: { name: version.name } })
      const doc = await requireProjectDoc(tx, made.id)
      await recordSpecsEvent(tx, env.specs, {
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
    },
    { userId: actor.userId, name: 'specs.library_skills.add' },
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Newer versions: Update from source, Keep mine, Merge with mine

/** A live copy of a library skill in the project, and its library skill; 404 for any other document. */
async function libraryCopy(tx: OrgTx, projectId: string, documentId: string, opts: { lock?: boolean } = {}): Promise<{ doc: ProjectDocRow; info: LibraryCopyInfo }> {
  const doc = await requireProjectDoc(tx, documentId, opts)
  const skillId = librarySkillIdOf(doc.skillSource)
  const info = skillId ? (await libraryInfoOf(tx, [skillId])).get(skillId) : undefined
  if (doc.kind !== 'skill' || doc.projectId !== projectId || !info) throw new ApiError('not_found')
  return { doc, info }
}

const upToDate = (version: number | null) => new ApiError('skill_up_to_date', undefined, { details: { version } })

/**
 * **Keep mine**: hide the offer of `version` (the version the person saw offered) until a higher one is approved. 409
 * `skill_up_to_date` when that version is not offered (any more).
 */
export async function keepLibraryVersion(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, documentId: string, version: number): Promise<ProjectDocRow> {
  const { doc, info } = await libraryCopy(tx, projectId, documentId, { lock: true })
  const offered = libraryOfferedVersion(doc, info, true)
  if (offered === null || version > (info.approvedVersion ?? 0)) throw upToDate(info.approvedVersion)
  const kept = Math.max(version, offered)
  const at = new Date(ctx.now())
  await tx.named('specs.library_skills.keep')`update spec_documents set skill_kept_version = ${kept} where id = ${documentId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.skill.library_kept',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: projectId, library_skill_id: info.skillId, version: kept },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return { ...doc, skillKeptVersion: kept }
}

export interface UpdateLibraryEnv extends VersionsEnv {
  specs: SpecsContext
  objects: LibraryObjects
}

/** The name of the version **Update from source** writes of the library's text. */
export const libraryVersionName = (version: number) => `Library version ${version}`

/** The copy's newer library version and its text (with the copy's own name); 409 `skill_up_to_date` when none is newer. */
async function newerText(env: { db: Db; objects: LibraryObjects }, actor: SpecsChangeActor, orgId: string, projectId: string, documentId: string, atLeast = 1) {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { doc, info } = await libraryCopy(tx, projectId, documentId)
      const newest = await newestApproved(tx, info.skillId)
      const holds = doc.skillSourceVersion ?? 1
      if (!newest || newest.version <= holds || newest.version < atLeast) throw upToDate(newest?.version ?? info.approvedVersion)
      return { doc, info, newest, holds, base: await versionOf(tx, info.skillId, holds) }
    },
    { userId: actor.userId, name: 'specs.library_skills.newer' },
  )
  const name = found.doc.name ?? found.newest.name
  const theirs = skillExportText(await versionSkillText(env.objects, orgId, found.newest), name)
  return { ...found, name, theirs }
}

/**
 * **Update from source**: the copy takes the newest approved text of its library skill (with the copy's own name), as a
 * version by the person, and holds that version. `revision`: the document's revision the person saw (409
 * `stale_revision` when it changed). See the file comment.
 */
export async function updateLibraryCopy(env: UpdateLibraryEnv, actor: SpecsChangeActor, orgId: string, projectId: string, documentId: string, revision: number): Promise<RestoreVersionResult> {
  const newer = await newerText(env, actor, orgId, projectId, documentId)
  const versionId = Bun.randomUUIDv7()
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const { doc } = await libraryCopy(tx, projectId, documentId, { lock: true })
      if ((doc.skillSourceVersion ?? 1) !== newer.holds) throw upToDate(newer.newest.version)
      await tx.named('specs.library_skills.version_insert')`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_by, created_at)
        values (${versionId}, ${tx.orgId}, ${documentId}, ${projectId}, 'import', ${libraryVersionName(newer.newest.version)}, ${newer.theirs}, ${sha256Hex(newer.theirs)}, ${actor.userId}, ${new Date(env.now())})`
    },
    { userId: actor.userId, name: 'specs.library_skills.update.prepare' },
  )
  let result: RestoreVersionResult
  try {
    result = await restoreVersion(env, actor, orgId, versionId, revision)
  } catch (err) {
    // nothing changed: the library text's version goes again, so the history holds only what the document was
    await env.db.withOrg(orgId, (tx) => tx.named('specs.library_skills.version_remove')`delete from spec_document_versions v where v.id = ${versionId} and v.org_id = ${tx.orgId} and not exists (select 1 from spec_release_documents h where h.version_id = v.id)`, {
      userId: actor.userId,
      name: 'specs.library_skills.update.undo',
    })
    throw err
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.library_skills.updated')`
        update spec_documents set skill_source_version = ${newer.newest.version}, skill_kept_version = null where id = ${documentId} and org_id = ${tx.orgId}`
      await recordSpecsEvent(tx, env.specs, {
        projectId,
        verb: 'specs.skill.library_updated',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        ...eventActor(actor),
        data: { project_id: projectId, library_skill_id: newer.info.skillId, version: newer.newest.version },
        meta: actor.meta,
      })
    },
    { userId: actor.userId, name: 'specs.library_skills.update.done' },
  )
  return result
}

export interface MergeLibraryEnv {
  db: Db
  objects: LibraryObjects
  specs: SpecsContext
  suggestions: SuggestionsEnv
  comments: CommentsEnv
  logger: Logger
}

export interface MergeOutcome {
  version: number
  suggestions: number
  conflicts: number
  skipped: number
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** A line of the project's side of a conflict to anchor its comment on (the longest, at most 200 characters). */
function quoteOf(mine: string): string | null {
  const lines = mine
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+/, '').trim())
    .filter((l) => l.length >= 3 && l !== '---')
  const line = lines.sort((a, b) => b.length - a.length)[0]
  return line ? line.slice(0, 200) : null
}

/**
 * **Merge with mine**: the differences between the library version the copy holds and the newest approved one (at
 * least `version`, the one the person saw offered), merged into the copy's text, as suggestions of the agent on the
 * copy; each passage both changed also gets a comment of the agent. The copy then holds the newer version. 409
 * `skill_up_to_date` when it is not newer; 409 `conflict` (`base_missing`) when the version the copy holds is no longer
 * stored (Update from source works then); 403 `feature_disabled` when the agent's suggestions are turned off.
 */
export async function mergeLibraryCopy(env: MergeLibraryEnv, actor: SpecsChangeActor, orgId: string, projectId: string, documentId: string, version: number): Promise<MergeOutcome> {
  const newer = await newerText(env, actor, orgId, projectId, documentId, version)
  if (!newer.base) throw new ApiError('conflict', 'The library version this copy holds is no longer stored: use Update from source.', { details: { reason: 'base_missing' } })
  const base = skillExportText(await versionSkillText(env.objects, orgId, newer.base), newer.name)
  const plan = planLibraryMerge({ base, mine: newer.doc.markdown, theirs: newer.theirs })
  const to = newer.newest.version
  const label = `version ${to} of ${newer.info.name}`
  const outcome: MergeOutcome = { version: to, suggestions: 0, conflicts: plan.conflicts.length, skipped: 0 }
  const suggester: SuggestionActor = { userId: actor.userId, source: 'agent', sourceRef: `library:${newer.info.skillId}:${to}`, ...(actor.meta ? { meta: actor.meta } : {}) }
  const own = new Set<string>()
  for (const [i, planned] of plan.suggestions.entries()) {
    const note =
      planned.conflict === null
        ? `From ${label} in the organisation library.`
        : `From ${label} in the organisation library, which changed this passage while this project changed it too. Accept to take the library's text, or reject to keep this project's.`
    try {
      const made = await createBlockSuggestion(env.suggestions, suggester, orgId, documentId, {
        note: cut(note, SUGGESTION_LIMITS.noteChars),
        place: (doc) => {
          const at = placeHunk(doc, plan.baseKeys, planned.hunk, own)
          return at ? { ...at, markdown: planned.markdown } : null
        },
      })
      if ('row' in made) {
        own.add(made.row.id)
        outcome.suggestions++
      } else outcome.skipped++
    } catch (err) {
      // nothing offered yet and the agent's suggestions are off: refuse, and the copy keeps its version
      if (err instanceof ApiError && err.code === 'feature_disabled' && outcome.suggestions === 0) throw err
      // the document's pending cap, the hourly pause, the document deleted: the rest is not offered
      if (err instanceof ApiError && ['limit_reached', 'suggestions_paused', 'feature_disabled', 'not_found', 'rate_limited'].includes(err.code)) {
        outcome.skipped += plan.suggestions.length - i
        break
      }
      throw err
    }
  }
  // a comment on each passage both changed (the person's per-minute limit is for what they type, not this)
  const commenter: CommentActor = { userId: actor.userId, source: 'agent', sourceRef: `library:${newer.info.skillId}:${to}`, ...(actor.meta ? { meta: actor.meta } : {}) }
  for (const conflict of plan.conflicts) {
    const body = cut(
      `The organisation library's ${label} changed this passage, and this project changed it too, so the merge could not take both. A suggestion here offers the library's text: accept it to take the library's, or reject it to keep this project's.\n\nThe library's text:\n\n${conflict.theirs.trim() ? conflict.theirs.trim().replace(/^/gm, '> ') : '> (the library removed this passage)'}`,
      4000,
    )
    const quote = quoteOf(conflict.mine)
    const anchors = quote ? [{ type: 'quote' as const, quote: { exact: quote } }, { type: 'document' as const }] : [{ type: 'document' as const }]
    for (const anchor of anchors) {
      try {
        await createThread({ ...env.comments, rateLimits: undefined }, commenter, orgId, documentId, { anchor, body })
        break
      } catch (err) {
        if (err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')) continue
        if (!(err instanceof ApiError)) throw err
        env.logger.warn('A comment on a merged skill was refused', { event: 'specs.library_skills.comment_refused', org_id: orgId, document_id: documentId, code: err.code })
        break
      }
    }
  }
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('specs.library_skills.merged')`
        update spec_documents set skill_source_version = ${to}, skill_kept_version = null where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null`
      await recordSpecsEvent(tx, env.specs, {
        projectId,
        verb: 'specs.skill.library_merged',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        ...eventActor(actor),
        data: { project_id: projectId, library_skill_id: newer.info.skillId, version: to, suggestions: outcome.suggestions, conflicts: outcome.conflicts, skipped: outcome.skipped },
        meta: actor.meta,
      })
      await touchProject(tx, projectId, new Date(env.specs.now()))
    },
    { userId: actor.userId, name: 'specs.library_skills.merge.done' },
  )
  env.logger.info('A library skill was merged into a project copy', { event: 'specs.library_skills.merged', org_id: orgId, document_id: documentId, version: to, suggestions: outcome.suggestions, conflicts: outcome.conflicts, skipped: outcome.skipped })
  return outcome
}

