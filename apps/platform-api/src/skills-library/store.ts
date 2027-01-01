/**
 * The Skills Library's rows (SAG-03, migration 0080): skills, their versions, the installs and the organisation's
 * settings. Every function runs in the caller's organisation transaction (row-level security).
 *
 * Who sees what: Admins and Owners (`skills.review`) see every version; anyone else sees the approved versions and
 * the ones they published themselves, and a skill only when they see one of its versions. What desktop apps and
 * runners load (`librarySkillList`) is the newest approved version of each active skill that is for everyone or
 * installed for them.
 *
 * SSK-4 (migration 0139): a skill is for coding agents (`coding_agent`) or for the Specs agent (`specs_agent`). What
 * desktop apps and runners load, and what a runner may read, is coding agents' skills only; the list answers one kind.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type {
  LibraryPublishedFrom,
  LibraryReviewState,
  LibraryScanLevel,
  LibraryScanReport,
  LibrarySettings,
  LibrarySkill,
  LibrarySkillList,
  LibrarySkillState,
  LibrarySkillTarget,
  LibrarySkillVersion,
  LibraryWorkspaceInstall,
} from '@nexgile/platform-client'
import { memberMay } from '../authz/own-roles.ts'
import { likeWords } from '../text-search/like-words.ts'

export interface LibraryViewer {
  userId: string
  /** Sees every version (`skills.review`: Admins and Owners). */
  reviewer: boolean
}

export const DEFAULT_LIBRARY_SETTINGS = { reviewRequired: true, scanLevel: 'block-high' } as const satisfies Pick<LibrarySettings, 'reviewRequired' | 'scanLevel'>

/** Most skills a list answers (the route's schema allows 1000). */
export const LIBRARY_LIST_MAX = 1000

const iso = (d: Date | string): string => (d instanceof Date ? d : new Date(d)).toISOString()
const isoOrNull = (d: Date | string | null): string | null => (d === null ? null : iso(d))

/** `%text%` for ILIKE, with the pattern characters escaped. */

// ---------------------------------------------------------------------------------------------------------------
// Settings

interface SettingsRow {
  review_required: boolean
  scan_level: LibraryScanLevel
  updated_by: string | null
  updated_at: Date
}

const settingsOf = (r: SettingsRow | undefined): LibrarySettings =>
  r ? { reviewRequired: r.review_required, scanLevel: r.scan_level, updatedBy: r.updated_by, updatedAt: iso(r.updated_at) } : { ...DEFAULT_LIBRARY_SETTINGS, updatedBy: null, updatedAt: null }

/** The organisation's settings (the defaults when it never changed one). */
export async function librarySettings(tx: OrgTx): Promise<LibrarySettings> {
  const rows = await tx.named('skills_library.settings')<SettingsRow>`
    select review_required, scan_level, updated_by, updated_at from library_settings where org_id = ${tx.orgId}`
  return settingsOf(rows[0])
}

/** The settings, locked until the transaction ends (a row with the defaults is made first when there is none). */
export async function lockLibrarySettings(tx: OrgTx): Promise<LibrarySettings> {
  await tx.named('skills_library.settings_row')`insert into library_settings (org_id) values (${tx.orgId}) on conflict (org_id) do nothing`
  const rows = await tx.named('skills_library.settings_lock')<SettingsRow>`
    select review_required, scan_level, updated_by, updated_at from library_settings where org_id = ${tx.orgId} for update`
  return settingsOf(rows[0])
}

export async function saveLibrarySettings(tx: OrgTx, next: Pick<LibrarySettings, 'reviewRequired' | 'scanLevel'>, userId: string): Promise<LibrarySettings> {
  const rows = await tx.named('skills_library.settings_save')<SettingsRow>`
    update library_settings set review_required = ${next.reviewRequired}, scan_level = ${next.scanLevel}, updated_by = ${userId}, updated_at = now()
    where org_id = ${tx.orgId}
    returning review_required, scan_level, updated_by, updated_at`
  return settingsOf(rows[0])
}

// ---------------------------------------------------------------------------------------------------------------
// Skills

interface SkillRow {
  id: string
  org_id: string
  name: string
  description: string | null
  state: LibrarySkillState
  for_everyone: boolean
  created_by: string | null
  created_at: Date
  latest_version: number | null
  approved_version: number | null
  pending_versions: number
  installed_for_me: boolean
  workspace_installs: number
}

const skillOf = (r: SkillRow): LibrarySkill => ({
  id: r.id,
  orgId: r.org_id,
  name: r.name,
  description: r.description,
  state: r.state,
  forEveryone: r.for_everyone,
  createdBy: r.created_by,
  createdAt: iso(r.created_at),
  latestVersion: r.latest_version,
  approvedVersion: r.approved_version,
  pendingVersions: r.pending_versions,
  installedForMe: r.installed_for_me,
  workspaceInstalls: r.workspace_installs,
})

/** The skills the viewer sees, by name (one skill with `skillId`, of either kind; else coding agents' unless `target` says). */
export async function listSkills(tx: OrgTx, viewer: LibraryViewer, q: { state?: LibrarySkillState; query?: string; skillId?: string; target?: LibrarySkillTarget } = {}): Promise<LibrarySkill[]> {
  const pattern = q.query ? likeWords(q.query) : null
  const target = q.skillId ? (q.target ?? null) : (q.target ?? 'coding_agent')
  const rows = await tx.named('skills_library.skills')<SkillRow>`
    select s.id, s.org_id, s.name, s.description, s.state, s.for_everyone, s.created_by, s.created_at,
      max(v.version) as latest_version,
      max(v.version) filter (where v.review = 'approved') as approved_version,
      (count(v.version) filter (where v.review = 'pending'))::int as pending_versions,
      exists (select 1 from library_skill_installs i where i.org_id = s.org_id and i.skill_id = s.id and i.user_id = ${viewer.userId}) as installed_for_me,
      (select count(*)::int from library_skill_installs i where i.org_id = s.org_id and i.skill_id = s.id and i.workspace_id is not null) as workspace_installs
    from library_skills s
      left join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id
        and (${viewer.reviewer}::boolean or v.review = 'approved' or v.published_by = ${viewer.userId})
    where s.org_id = ${tx.orgId}
      and (${q.skillId ?? null}::uuid is null or s.id = ${q.skillId ?? null}::uuid)
      and (${q.state ?? null}::text is null or s.state = ${q.state ?? null}::text)
      and (${target}::text is null or s.target = ${target}::text)
      and (${pattern}::text[] is null or concat_ws(' ', s.name, s.description) ilike all(${pattern}::text[]))
    group by s.id
    having ${viewer.reviewer}::boolean or count(v.version) > 0
    order by s.name
    limit ${LIBRARY_LIST_MAX}`
  return rows.map(skillOf)
}

/** One skill as the viewer sees it, or null (none, or none of its versions visible to them). */
export async function findSkill(tx: OrgTx, viewer: LibraryViewer, skillId: string): Promise<LibrarySkill | null> {
  return (await listSkills(tx, viewer, { skillId }))[0] ?? null
}

/** A skill's own row, locked until the transaction ends. */
export async function lockSkill(tx: OrgTx, skillId: string): Promise<{ id: string; state: LibrarySkillState; forEveryone: boolean; target: LibrarySkillTarget } | null> {
  const rows = await tx.named('skills_library.skill_lock')<{ id: string; state: LibrarySkillState; for_everyone: boolean; target: LibrarySkillTarget }>`
    select id, state, for_everyone, target from library_skills where org_id = ${tx.orgId} and id = ${skillId} for update`
  const r = rows[0]
  return r ? { id: r.id, state: r.state, forEveryone: r.for_everyone, target: r.target } : null
}

/** SSK-4: who a skill is for, or null when the organisation has no skill of that id. */
export async function targetOf(tx: OrgTx, skillId: string): Promise<LibrarySkillTarget | null> {
  const rows = await tx.named('skills_library.skill_target')<{ target: LibrarySkillTarget }>`
    select target from library_skills where org_id = ${tx.orgId} and id = ${skillId}`
  return rows[0]?.target ?? null
}

/**
 * The skill of `name` with its next version number, made when it does not exist yet; its row stays locked until the
 * transaction ends, so two publishes of one name get versions 1 and 2. The description becomes the new version's.
 * `userId` is null for a skill Nexgile ships (CAG-2's seed), which no person made.
 *
 * SSK-4: a name is the organisation's once, whatever the target: when a skill of the other target holds it, nothing is
 * written and the answer is `{ taken }` with that target.
 */
export async function nextVersionOf(
  tx: OrgTx,
  input: { name: string; description: string | null; userId: string | null; target?: LibrarySkillTarget },
): Promise<{ skillId: string; version: number; created: boolean; state: LibrarySkillState; forEveryone: boolean } | { taken: LibrarySkillTarget }> {
  const target = input.target ?? 'coding_agent'
  const rows = await tx.named('skills_library.next_version')<{ id: string; last_version: number; created: boolean; state: LibrarySkillState; for_everyone: boolean }>`
    insert into library_skills (id, org_id, name, description, state, created_by, last_version, target)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.name}, ${input.description}, 'active', ${input.userId}, 1, ${target})
    on conflict (org_id, name) do update set last_version = library_skills.last_version + 1, description = excluded.description
      where library_skills.target = excluded.target
    returning id, last_version, (xmax = 0) as created, state, for_everyone`
  const r = rows[0]
  if (!r) {
    const held = await tx.named('skills_library.name_target')<{ target: LibrarySkillTarget }>`
      select target from library_skills where org_id = ${tx.orgId} and name = ${input.name}`
    return { taken: held[0]?.target ?? (target === 'coding_agent' ? 'specs_agent' : 'coding_agent') }
  }
  return { skillId: r.id, version: r.last_version, created: r.created, state: r.state, forEveryone: r.for_everyone }
}

export async function setSkillState(tx: OrgTx, skillId: string, state: LibrarySkillState): Promise<void> {
  await tx.named('skills_library.skill_state')`update library_skills set state = ${state} where org_id = ${tx.orgId} and id = ${skillId}`
}

export async function setForEveryone(tx: OrgTx, skillId: string, value: boolean): Promise<void> {
  await tx.named('skills_library.for_everyone')`update library_skills set for_everyone = ${value} where org_id = ${tx.orgId} and id = ${skillId}`
}

// ---------------------------------------------------------------------------------------------------------------
// Versions

interface VersionRow {
  skill_id: string
  version: number
  object_id: string
  sha256: string
  size_bytes: number
  file_count: number
  scan: LibraryScanReport
  review: LibraryReviewState
  reviewed_by: string | null
  reviewed_at: Date | null
  published_by: string | null
  published_from: LibraryPublishedFrom
  published_at: Date
}

export interface StoredVersion extends LibrarySkillVersion {
  objectId: string
}

const versionOf = (r: VersionRow): StoredVersion => ({
  skillId: r.skill_id,
  version: r.version,
  sha256: r.sha256,
  sizeBytes: r.size_bytes,
  fileCount: r.file_count,
  scan: r.scan,
  review: r.review,
  reviewedBy: r.reviewed_by,
  reviewedAt: isoOrNull(r.reviewed_at),
  publishedBy: r.published_by,
  publishedFrom: r.published_from,
  publishedAt: iso(r.published_at),
  objectId: r.object_id,
})

/** The version without its object id, as the API shows it. */
export function publicVersion(v: StoredVersion): LibrarySkillVersion {
  const { objectId: _objectId, ...rest } = v
  return rest
}

const VERSION_COLUMNS = (tx: OrgTx) =>
  tx.fragment`skill_id, version, object_id, sha256, size_bytes, file_count, scan, review, reviewed_by, reviewed_at, published_by, published_from, published_at`

export async function insertVersion(
  tx: OrgTx,
  v: { skillId: string; version: number; objectId: string; sha256: string; sizeBytes: number; fileCount: number; scan: LibraryScanReport; review: LibraryReviewState; reviewedBy: string | null; publishedBy: string | null; publishedFrom: LibraryPublishedFrom },
): Promise<StoredVersion> {
  // approved while review was off: nobody reviewed it, and a time without a person would read as "a former member"
  const reviewedAt = v.review === 'approved' && v.publishedFrom.kind === 'nexgile' ? new Date() : null
  const rows = await tx.named('skills_library.version_insert')<VersionRow>`
    insert into library_skill_versions (org_id, skill_id, version, object_id, sha256, size_bytes, file_count, scan, review, reviewed_by, reviewed_at, published_by, published_from)
    values (${tx.orgId}, ${v.skillId}, ${v.version}, ${v.objectId}, ${v.sha256}, ${v.sizeBytes}, ${v.fileCount}, ${v.scan as never}::jsonb, ${v.review}, ${v.reviewedBy},
      ${reviewedAt}, ${v.publishedBy}, ${v.publishedFrom as never}::jsonb)
    returning ${VERSION_COLUMNS(tx)}`
  return versionOf(rows[0]!)
}

/** The versions the viewer sees, newest first (at most 100). */
export async function listVersions(tx: OrgTx, viewer: LibraryViewer, skillId: string): Promise<StoredVersion[]> {
  const rows = await tx.named('skills_library.versions')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from library_skill_versions
    where org_id = ${tx.orgId} and skill_id = ${skillId} and (${viewer.reviewer}::boolean or review = 'approved' or published_by = ${viewer.userId})
    order by version desc limit 100`
  return rows.map(versionOf)
}

/** One version if the viewer sees it. */
export async function findVersion(tx: OrgTx, viewer: LibraryViewer, skillId: string, version: number): Promise<StoredVersion | null> {
  const rows = await tx.named('skills_library.version')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from library_skill_versions
    where org_id = ${tx.orgId} and skill_id = ${skillId} and version = ${version}
      and (${viewer.reviewer}::boolean or review = 'approved' or published_by = ${viewer.userId})`
  return rows[0] ? versionOf(rows[0]) : null
}

/** One version, locked until the transaction ends (for a review). */
export async function lockVersion(tx: OrgTx, skillId: string, version: number): Promise<StoredVersion | null> {
  const rows = await tx.named('skills_library.version_lock')<VersionRow>`
    select ${VERSION_COLUMNS(tx)} from library_skill_versions where org_id = ${tx.orgId} and skill_id = ${skillId} and version = ${version} for update`
  return rows[0] ? versionOf(rows[0]) : null
}

export async function reviewVersion(tx: OrgTx, skillId: string, version: number, review: 'approved' | 'rejected', reviewerId: string): Promise<StoredVersion> {
  const rows = await tx.named('skills_library.version_review')<VersionRow>`
    update library_skill_versions set review = ${review}, reviewed_by = ${reviewerId}, reviewed_at = now()
    where org_id = ${tx.orgId} and skill_id = ${skillId} and version = ${version}
    returning ${VERSION_COLUMNS(tx)}`
  return versionOf(rows[0]!)
}

/** How many members of the organisation may review (for the self-review rule). */
export async function reviewerCount(tx: OrgTx): Promise<number> {
  const rows = await tx.named('skills_library.reviewers')<{ n: number }>`
    select count(*)::int as n from memberships m where m.org_id = ${tx.orgId} and ${memberMay(tx, 'skills.review')}`
  return rows[0]?.n ?? 0
}

// ---------------------------------------------------------------------------------------------------------------
// Installs

interface InstallRow {
  skill_id: string
  workspace_id: string | null
  user_id: string | null
  installed_by: string | null
  installed_at: Date
}

export interface LibraryInstallRow {
  skillId: string
  workspaceId: string | null
  installedAt: string
}

const installOf = (r: InstallRow): LibraryInstallRow => ({ skillId: r.skill_id, workspaceId: r.workspace_id, installedAt: iso(r.installed_at) })

/** Installs the skill in a workspace or for a person; `created` is false when it already was. */
export async function addInstall(
  tx: OrgTx,
  input: { skillId: string; workspaceId: string | null; userId: string | null; installedBy: string },
): Promise<{ install: LibraryInstallRow; created: boolean }> {
  const inserted = await tx.named('skills_library.install_add')<InstallRow>`
    insert into library_skill_installs (id, org_id, skill_id, workspace_id, user_id, installed_by)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${input.skillId}, ${input.workspaceId}, ${input.userId}, ${input.installedBy})
    on conflict (skill_id, workspace_id, user_id) do nothing
    returning skill_id, workspace_id, user_id, installed_by, installed_at`
  if (inserted[0]) return { install: installOf(inserted[0]), created: true }
  const existing = await tx.named('skills_library.install_find')<InstallRow>`
    select skill_id, workspace_id, user_id, installed_by, installed_at from library_skill_installs
    where org_id = ${tx.orgId} and skill_id = ${input.skillId}
      and workspace_id is not distinct from ${input.workspaceId}::uuid and user_id is not distinct from ${input.userId}::uuid`
  return { install: installOf(existing[0]!), created: false }
}

/** Removes an install; false when there was none. */
export async function removeInstall(tx: OrgTx, input: { skillId: string; workspaceId: string | null; userId: string | null }): Promise<boolean> {
  const rows = await tx.named('skills_library.install_remove')<{ id: string }>`
    delete from library_skill_installs
    where org_id = ${tx.orgId} and skill_id = ${input.skillId}
      and workspace_id is not distinct from ${input.workspaceId}::uuid and user_id is not distinct from ${input.userId}::uuid
    returning id`
  return rows.length > 0
}

export async function workspaceInstalls(tx: OrgTx, skillId: string): Promise<{ workspaces: LibraryWorkspaceInstall[]; people: number }> {
  const rows = await tx.named('skills_library.installs_workspaces')<InstallRow>`
    select skill_id, workspace_id, user_id, installed_by, installed_at from library_skill_installs
    where org_id = ${tx.orgId} and skill_id = ${skillId} and workspace_id is not null
    order by installed_at, workspace_id limit 1000`
  const people = await tx.named('skills_library.installs_people')<{ n: number }>`
    select count(*)::int as n from library_skill_installs where org_id = ${tx.orgId} and skill_id = ${skillId} and user_id is not null`
  return {
    workspaces: rows.map((r) => ({ workspaceId: r.workspace_id!, installedBy: r.installed_by, installedAt: iso(r.installed_at) })),
    people: people[0]?.n ?? 0,
  }
}

/** The workspaces a skill is installed in (whose running runners a change reaches). */
export async function installedWorkspaceIds(tx: OrgTx, skillId: string): Promise<string[]> {
  const rows = await tx.named('skills_library.installed_workspaces')<{ workspace_id: string }>`
    select workspace_id from library_skill_installs where org_id = ${tx.orgId} and skill_id = ${skillId} and workspace_id is not null`
  return rows.map((r) => r.workspace_id)
}

// ---------------------------------------------------------------------------------------------------------------
// What desktop apps and runners load

/** The SHA-256 of the sorted `name:sha256` lines: the same list always has the same revision. */
export function libraryRevision(skills: ReadonlyArray<{ name: string; sha256: string }>): string {
  const lines = skills.map((s) => `${s.name}:${s.sha256}`).sort()
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

/**
 * The newest approved version of each active skill that is for everyone or installed for `for` (a person's desktop
 * apps, or one cloud workspace).
 */
export async function librarySkillList(tx: OrgTx, target: { userId: string } | { workspaceId: string }): Promise<LibrarySkillList> {
  const userId = 'userId' in target ? target.userId : null
  const workspaceId = 'workspaceId' in target ? target.workspaceId : null
  const rows = await tx.named('skills_library.loaded')<{ id: string; name: string; version: number; sha256: string; size_bytes: number }>`
    select s.id, s.name, v.version, v.sha256, v.size_bytes
    from library_skills s
      join lateral (
        select version, sha256, size_bytes from library_skill_versions v
        where v.org_id = s.org_id and v.skill_id = s.id and v.review = 'approved'
        order by v.version desc limit 1
      ) v on true
    where s.org_id = ${tx.orgId} and s.state = 'active' and s.target = 'coding_agent'
      and (s.for_everyone or exists (
        select 1 from library_skill_installs i
        where i.org_id = s.org_id and i.skill_id = s.id
          and (i.user_id = ${userId}::uuid or i.workspace_id = ${workspaceId}::uuid)))
    order by s.name
    limit ${LIBRARY_LIST_MAX}`
  const skills = rows.map((r) => ({ skillId: r.id, name: r.name, version: r.version, sha256: r.sha256, sizeBytes: r.size_bytes }))
  return { revision: libraryRevision(skills), skills }
}

/**
 * A version a cloud workspace may load (approved, of an active skill that is for everyone or installed in that
 * workspace): what the runner's bundle route streams. Null for any other, so a runner never reads past its own list.
 */
export async function workspaceLoadableVersion(tx: OrgTx, workspaceId: string, name: string, version: number): Promise<{ objectId: string; sha256: string; sizeBytes: number } | null> {
  const rows = await tx.named('skills_library.workspace_version')<{ object_id: string; sha256: string; size_bytes: number }>`
    select v.object_id, v.sha256, v.size_bytes
    from library_skills s
      join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id
    where s.org_id = ${tx.orgId} and s.name = ${name} and s.state = 'active' and s.target = 'coding_agent'
      and v.version = ${version} and v.review = 'approved'
      and (s.for_everyone or exists (
        select 1 from library_skill_installs i
        where i.org_id = s.org_id and i.skill_id = s.id and i.workspace_id = ${workspaceId}::uuid))
    limit 1`
  const r = rows[0]
  return r ? { objectId: r.object_id, sha256: r.sha256, sizeBytes: r.size_bytes } : null
}
