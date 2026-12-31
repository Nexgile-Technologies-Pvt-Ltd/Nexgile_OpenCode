/**
 * The library of skills in the database (LIB-2; migration 0512_studio_skills.sql says what the rows mean). Its versions are written by
 * `../texts/store.ts`, because a skill is a shared text with files. Every function runs in the caller's organisation transaction.
 */
import { copyFrom } from '@nexgile/agent-spec/skills/ready'
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioSkillInfo, StudioSkillNotice, StudioSkillOwner, StudioSkillSource, StudioSkillVersion, StudioTextRead } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { person } from '../projects/store.ts'
import { inUse, newestOf, type VersionState } from '../texts/store.ts'
import { newerThan } from './ready/shelf.ts'
import { saidIn } from './ready/store.ts'
import { followColumns, followJoin, followJson, type FollowColumns } from './from/store.ts'
import { unitColumns, unitJoin, unitOfThing, type InUnit } from '../units/store.ts'

export interface SkillRow extends InUnit, FollowColumns {
  id: string
  name: string
  title: string
  description: string
  /** The one that projects take, or while there is none the newest. */
  version: number
  state: VersionState
  waiting: number | null
  files: number
  programs: number
  sizeBytes: number
  source: 'hand' | 'zip' | 'git' | 'ready'
  ownerId: string | null
  ownerName: string | null
  ownerRole: string | null
  audience: 'everybody' | 'projects'
  writtenAt: Date
  projects: number
  older: number
  oldest: number | null
  /** For new projects (LIB-3), with how their agents read it. */
  proposed: StudioTextRead | null
  /** What the head of its newest version says about the ready skill of which it is a copy (BLD-6). */
  copyOf: string | null
}

const ownerOf = ({ ownerId, ownerName, ownerRole }: Pick<SkillRow, 'ownerId' | 'ownerName' | 'ownerRole'>): StudioSkillOwner | null => {
  const who = person(ownerId, ownerName)
  return ownerRole !== null ? { role: ownerRole } : who && { person: who }
}

/** One that follows a repository gets its newer versions from there, and no other one is offered. */
function readyOf({ copyOf, follow }: SkillRow): Pick<StudioSkillInfo, 'ready'> {
  const copy = copyFrom(copyOf)
  return copy ? { ready: { ...copy, newer: follow === null ? newerThan(copy) : null } } : {}
}

export const skillJson = (s: SkillRow): StudioSkillInfo => ({
  id: s.id, name: s.name, title: s.title, description: s.description, version: s.state === 'open' ? s.version : null, waiting: s.waiting,
  files: s.files, programs: s.programs, sizeBytes: Number(s.sizeBytes), source: s.source, owner: ownerOf(s), audience: s.audience, writtenAt: s.writtenAt.toISOString(),
  projects: s.projects, older: s.older, oldest: s.oldest, ...unitOfThing(s), ...(s.proposed !== null && { proposed: s.proposed }), ...(s.follow !== null && { follows: followJson(s)! }), ...readyOf(s),
})

const skillsWith = (tx: OrgTx) => tx.fragment`
  t.id, t.name, v.title, v.description, t.version, v.state, ${newestOf(tx)} as waiting, v.files, v.programs, coalesce(v.size_bytes, octet_length(v.file)) as "sizeBytes",
  coalesce(v.source->>'kind', 'hand') as source, t.owner_id as "ownerId", o.display_name as "ownerName", t.owner_role as "ownerRole", t.audience, v.written_at as "writtenAt",
  coalesce(n.projects, 0) as projects, coalesce(n.older, 0) as older, n.oldest, t.proposed,
  (select ${saidIn(tx, tx.fragment`e.file`)} from studio_text_versions e where e.org_id = t.org_id and e.text_id = t.id order by (e.state <> 'refused') desc, e.version desc limit 1) as "copyOf", ${unitColumns(tx)}, ${followColumns(tx)}
  from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = t.version left join users o on o.id = t.owner_id
    ${unitJoin(tx, tx.fragment`t.unit_id`)} left join ${inUse(tx)} on n.text_id = t.id ${followJoin(tx)}`

export const listSkills = (tx: OrgTx): Promise<SkillRow[]> => tx.named('studio.skills.list')<SkillRow>`select ${skillsWith(tx)} where t.org_id = ${tx.orgId} order by lower(v.title), t.id`

export async function findSkill(tx: OrgTx, id: string): Promise<SkillRow | null> {
  const [row] = await tx.named('studio.skills.find')<SkillRow>`select ${skillsWith(tx)} where t.org_id = ${tx.orgId} and t.id = ${id}`
  return row ?? null
}

/** Those of these skills that the person sees. */
export const skillsAmong = (tx: OrgTx, ids: readonly string[]): Promise<SkillRow[]> =>
  tx.named('studio.skills.among')<SkillRow>`select ${skillsWith(tx)} where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, ids)}) order by lower(v.title), t.id`

/** The projects of the organisation that the person sees. */
export async function countProjects(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.skills.projects')<{ n: number }>`select count(*)::int as n from studio_projects where org_id = ${tx.orgId} and branch_of is null and deleted_at is null`
  return row!.n
}

interface VersionRow {
  version: number
  state: VersionState
  title: string
  description: string
  note: string
  files: number
  sizeBytes: number
  source: StudioSkillSource | null
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  reason: string
}
export const versionJson = (v: VersionRow): StudioSkillVersion => ({
  version: v.version, state: v.state, title: v.title, note: v.note, files: v.files, sizeBytes: Number(v.sizeBytes), source: v.source ?? { kind: 'hand' }, writtenBy: person(v.writtenBy, v.writtenByName),
  writtenAt: v.writtenAt.toISOString(), decidedBy: person(v.decidedBy, v.decidedByName), decidedAt: v.decidedAt?.toISOString() ?? null, reason: v.reason,
})

const versionColumns = (tx: OrgTx) => tx.fragment`v.version, v.state, v.title, v.description, v.note, v.files, coalesce(v.size_bytes, octet_length(v.file)) as "sizeBytes", v.source, v.written_by as "writtenBy", w.display_name as "writtenByName",
      v.written_at as "writtenAt", v.decided_by as "decidedBy", d.display_name as "decidedByName", v.decided_at as "decidedAt", v.reason
    from studio_text_versions v left join users w on w.id = v.written_by left join users d on d.id = v.decided_by`

export const versionsOf = (tx: OrgTx, id: string): Promise<VersionRow[]> =>
  tx.named('studio.skills.versions')<VersionRow>`select ${versionColumns(tx)} where v.org_id = ${tx.orgId} and v.text_id = ${id} order by v.version desc`

/** What the same person took from the same commit at the same moment, and what still waits as the newest version of its skill. */
export async function waitingWith(tx: OrgTx, { id, version }: { id: string; version: number }, most: number): Promise<Array<{ row: SkillRow; version: VersionRow }>> {
  const rows = await tx.named('studio.skills.waiting_with')<VersionRow & { textId: string }>`
    select v.text_id as "textId", ${versionColumns(tx)}
      join studio_text_versions own on own.org_id = v.org_id and own.text_id = ${id} and own.version = ${version}
    where v.org_id = ${tx.orgId} and v.text_id <> own.text_id and v.written_at = own.written_at and v.written_by is not distinct from own.written_by and v.state = 'waits'
      and v.source->>'repository' = own.source->>'repository' and v.source->>'commit' = own.source->>'commit'
      and not exists (select 1 from studio_text_versions later where later.org_id = v.org_id and later.text_id = v.text_id and later.version > v.version)
    order by lower(v.title), v.text_id limit ${most}`
  const skills = new Map((await skillsAmong(tx, rows.map(({ textId }) => textId))).map((row) => [row.id, row]))
  return rows.flatMap(({ textId, ...one }) => (skills.has(textId) ? [{ row: skills.get(textId)!, version: one }] : []))
}
export async function programsAt(tx: OrgTx, id: string, version: number): Promise<number> {
  const [row] = await tx.named('studio.skills.programs')<{ programs: number }>`select programs from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
  return row!.programs
}

/** The text of a version, and what the look at it has found. */
export async function textAt(tx: OrgTx, id: string, version: number): Promise<{ file: string; sha256: string; notices: StudioSkillNotice[] } | null> {
  const [row] = await tx.named('studio.skills.text')<{ file: string; sha256: string; notices: StudioSkillNotice[] }>`
    select file, sha256, notices from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
  return row ?? null
}

/** The files beside the text, without what is in them. */
export const sumsAt = (tx: OrgTx, id: string, version: number): Promise<Array<{ path: string; sha256: string; sizeBytes: number }>> =>
  tx.named('studio.skills.files')`
    select path, sha256, size_bytes as "sizeBytes" from studio_text_files
    where org_id = ${tx.orgId} and text_id = ${id} and from_version <= ${version} and (to_version is null or to_version > ${version})`

export async function fileAt(tx: OrgTx, id: string, version: number, path: string): Promise<{ content: string; sha256: string; sizeBytes: number } | null> {
  const [row] = await tx.named('studio.skills.file')<{ content: string; sha256: string; sizeBytes: number }>`
    select content, sha256, size_bytes as "sizeBytes" from studio_text_files
    where org_id = ${tx.orgId} and text_id = ${id} and path = ${path} and from_version <= ${version} and (to_version is null or to_version > ${version})`
  return row ?? null
}

/** The bytes of all files beside the texts, of all skills of the organisation, also those that are shut to the person. */
export async function storedBytes(tx: OrgTx): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.skills.stored')<{ bytes: string | number }>`select coalesce(sum(size_bytes), 0) as bytes from studio_text_files where org_id = ${tx.orgId}`)
  return Number(row!.bytes)
}

/** A skill by its name, also one that is shut to the person (`isSeen`: it is not). `sum`: over its newest version. */
export interface NamedSkill {
  id: string
  title: string
  newest: number
  sum: string
  writtenBy: string | null
  isSeen: boolean
}
export async function skillsNamed(tx: OrgTx, names: readonly string[]): Promise<Map<string, NamedSkill>> {
  const seen = new Set((await tx.named('studio.skills.seen')<{ id: string }>`select id from studio_texts where org_id = ${tx.orgId}`).map(({ id }) => id))
  const rows = await forNobody(tx, () => tx.named('studio.skills.named')<Omit<NamedSkill, 'isSeen'> & { name: string }>`
    select t.id, t.name, v.title, v.version as newest, coalesce(v.folder_sha256, v.sha256) as sum, v.written_by as "writtenBy"
    from studio_texts t join lateral (select * from studio_text_versions v where v.org_id = t.org_id and v.text_id = t.id order by v.version desc limit 1) v on true
    where t.org_id = ${tx.orgId} and t.name = any(array(select jsonb_array_elements_text((${{ list: names }}::jsonb)->'list')))`)
  return new Map(rows.map(({ name, ...row }) => [name, { ...row, isSeen: seen.has(row.id) }]))
}

/** The skills with this title whose first version is their only one and was written by this person: a request that comes once more finds its own. */
export function justMadeBy(tx: OrgTx, userId: string, title: string): Promise<Array<{ id: string; name: string; sum: string }>> {
  return tx.named('studio.skills.just_made')`
    select t.id, t.name, coalesce(v.folder_sha256, v.sha256) as sum
    from studio_texts t join studio_text_versions v on v.org_id = t.org_id and v.text_id = t.id and v.version = 1
    where t.org_id = ${tx.orgId} and v.title = ${title} and v.written_by = ${userId}
      and not exists (select 1 from studio_text_versions later where later.org_id = t.org_id and later.text_id = t.id and later.version > 1)
    order by t.id desc limit 20`
}

export async function setDecided(tx: OrgTx, id: string, version: number, { state, userId, at, reason }: { state: 'open' | 'refused'; userId: string; at: Date; reason: string }): Promise<void> {
  await tx.named('studio.skills.decide')`
    update studio_text_versions set state = ${state}, decided_by = ${userId}, decided_at = ${at}, reason = ${reason} where org_id = ${tx.orgId} and text_id = ${id} and version = ${version}`
  if (state === 'open') await tx.named('studio.skills.advance')`update studio_texts set version = ${version} where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether nobody else is in the organisation: then nobody else can look at what the person wrote. */
export async function isAlone(tx: OrgTx, userId: string): Promise<boolean> {
  const [row] = await tx.named('studio.skills.alone')<{ alone: boolean }>`select not exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id <> ${userId}) as alone`
  return row!.alone
}

export async function isMember(tx: OrgTx, userId: string): Promise<boolean> {
  const [row] = await tx.named('studio.skills.member')`select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  return row !== undefined
}

export async function setOwner(tx: OrgTx, id: string, owner: { id: string | null; role: string | null }): Promise<void> {
  await tx.named('studio.skills.set_owner')`update studio_texts set owner_id = ${owner.id}, owner_role = ${owner.role} where org_id = ${tx.orgId} and id = ${id}`
}

export async function setAudience(tx: OrgTx, id: string, audience: 'everybody' | 'projects'): Promise<void> {
  await tx.named('studio.skills.set_audience')`update studio_texts set audience = ${audience} where org_id = ${tx.orgId} and id = ${id}`
}

/** One after the other in an organisation: two people at the same moment cannot both take the last place. */
export async function countProposed(tx: OrgTx): Promise<number> {
  await tx.named('studio.skills.lock_proposed')`select pg_advisory_xact_lock(hashtextextended(${`studio-proposed-texts:${tx.orgId}`}, 0))`
  return (await tx.named('studio.skills.count_proposed')<{ n: number }>`select count(*)::int as n from studio_texts where org_id = ${tx.orgId} and proposed is not null`)[0]!.n
}

export async function setProposed(tx: OrgTx, id: string, proposed: StudioTextRead | null): Promise<void> {
  await tx.named('studio.skills.set_proposed')`update studio_texts set proposed = ${proposed} where org_id = ${tx.orgId} and id = ${id}`
}

/** The projects that may take a skill, by their titles: those that the person sees. */
export const sharesOf = (tx: OrgTx, id: string): Promise<Array<{ id: string; title: string }>> =>
  tx.named('studio.skills.shares')`
    select p.id, p.title from studio_text_shares s join studio_projects p on p.org_id = s.org_id and p.id = s.project_id and p.deleted_at is null
    where s.org_id = ${tx.orgId} and s.text_id = ${id} order by lower(p.title), p.id`

/** Those of the wanted projects that the person sees. */
export const projectsAmong = async (tx: OrgTx, ids: readonly string[]): Promise<Set<string>> =>
  new Set((await tx.named('studio.skills.projects_among')<{ id: string }>`select id from studio_projects where org_id = ${tx.orgId} and branch_of is null and deleted_at is null and id = any(${uuidList(tx, ids)})`).map(({ id }) => id))

/** From now on these projects may take it, beside those that the person does not see. */
export async function setShares(tx: OrgTx, id: string, projects: readonly string[], userId: string, at: Date): Promise<void> {
  await tx.named('studio.skills.end_shares')`
    delete from studio_text_shares s where s.org_id = ${tx.orgId} and s.text_id = ${id} and s.project_id <> all(${uuidList(tx, projects)})
      and s.project_id = any(array(select p.id from studio_projects p where p.org_id = ${tx.orgId}))`
  await tx.named('studio.skills.share')`
    insert into studio_text_shares (org_id, text_id, project_id, shared_by, shared_at)
    select ${tx.orgId}, ${id}, p, ${userId}, ${at} from unnest(${uuidList(tx, projects)}) p on conflict do nothing`
}
