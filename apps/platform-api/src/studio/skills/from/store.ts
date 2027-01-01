/**
 * Where skills came from, in the database (BLD-7; migration 0575_studio_skill_sources.sql says what the rows mean). Every function runs in the caller's
 * organisation transaction, but `claimDue`, which looks over all organisations for the job.
 */
import { forNobody, type OrgTx, type Tx } from '@nexgile/db'
import type { StudioOwnChanges, StudioSkillFollows, StudioSkillLicence, StudioSkillRef, StudioSourceProblem } from '@nexgile/platform-client'
import { isOpenOrg } from '../../../authz/halted.ts'
import type { GitAbilities } from '../../../specs/repo-sync/open-git.ts'
import { uuidList } from '../../lists.ts'
import { filesAt } from '../../texts/store.ts'
import type { HostKind } from './address.ts'
import { withUpstream, type SkillFiles } from './versus.ts'

export interface Source {
  id: string
  /** The page of the repository. */
  address: string
  name: string
  host: HostKind | null
  cloneUrl: string | null
  abilities: GitAbilities | null
  repositoryId: string | null
  lookedAt: Date | null
  tries: number
  problem: StudioSourceProblem | null
  problemSince: Date | null
  problemTo: string | null
  namedAt: Date | null
}
/** A newer version, as the last look saw it. */
export interface Newer {
  commit: string
  tag: string | null
  sum: string
  since: string
  files: number
  lines: number
  own: StudioOwnChanges
  /** The version of the library that it was compared with. */
  ownOf: number
  marked: number
}
export interface Follow {
  textId: string
  sourceId: string
  ref: StudioSkillRef
  folder: string
  newestCommit: string | null
  newestSum: string | null
  newer: Newer | null
  leftSum: string | null
  problem: StudioSourceProblem | null
  problemSince: Date | null
}

const SOURCE = (tx: OrgTx) => tx.fragment`id, address, name, host, clone_url as "cloneUrl", abilities, repository_id as "repositoryId", looked_at as "lookedAt", tries, problem, problem_since as "problemSince", problem_to as "problemTo", named_at as "namedAt"`

export async function findSource(tx: OrgTx, id: string): Promise<Source | null> {
  const [row] = await tx.named('studio.skills.source')<Source>`select ${SOURCE(tx)} from studio_skill_sources where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** The row of this repository. Somebody has just read it, so nothing is wrong with it. */
export async function putSource(tx: OrgTx, s: Pick<Source, 'address' | 'name' | 'host' | 'cloneUrl' | 'abilities' | 'repositoryId'> & { at: Date; next: Date }): Promise<string> {
  const [row] = await tx.named('studio.skills.put_source')<{ id: string }>`
    insert into studio_skill_sources (id, org_id, address, name, host, clone_url, abilities, repository_id, next_at, looked_at, named_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${s.address}, ${s.name}, ${s.host}, ${s.cloneUrl}, ${s.abilities}::jsonb, ${s.repositoryId}, ${s.next}, ${s.at}, ${s.at})
    on conflict (org_id, address) do update set name = excluded.name, host = excluded.host, clone_url = coalesce(excluded.clone_url, studio_skill_sources.clone_url), abilities = coalesce(excluded.abilities, studio_skill_sources.abilities),
      repository_id = excluded.repository_id, looked_at = excluded.looked_at, named_at = excluded.named_at, tries = 0, problem = null, problem_since = null, problem_to = null
    returning id`
  return row!.id
}

/** What the skill follows from now on. It stands where it was just taken. */
export async function putFollow(tx: OrgTx, f: { textId: string; sourceId: string; ref: StudioSkillRef; folder: string; commit: string; sum: string }): Promise<void> {
  await tx.named('studio.skills.put_follow')`
    insert into studio_skill_follows (org_id, text_id, source_id, ref_kind, ref_name, folder, newest_commit, newest_sum)
    values (${tx.orgId}, ${f.textId}, ${f.sourceId}, ${f.ref.kind}, ${f.ref.name}, ${f.folder}, ${f.commit}, ${f.sum})
    on conflict (org_id, text_id) do update set source_id = excluded.source_id, ref_kind = excluded.ref_kind, ref_name = excluded.ref_name, folder = excluded.folder,
      newest_commit = excluded.newest_commit, newest_sum = excluded.newest_sum, newer = null, left_sum = null, problem = null, problem_since = null`
}

const FOLLOW = (tx: OrgTx) => tx.fragment`f.text_id as "textId", f.source_id as "sourceId", jsonb_build_object('kind', f.ref_kind, 'name', f.ref_name) as ref, f.folder, f.newest_commit as "newestCommit", f.newest_sum as "newestSum", f.newer, f.left_sum as "leftSum", f.problem, f.problem_since as "problemSince"`

export async function findFollow(tx: OrgTx, textId: string): Promise<Follow | null> {
  const [row] = await tx.named('studio.skills.follow')<Follow>`select ${FOLLOW(tx)} from studio_skill_follows f where f.org_id = ${tx.orgId} and f.text_id = ${textId}`
  return row ?? null
}

/** The version that stands, of a skill that follows a source: the newest one that nobody has refused. */
export interface Standing {
  name: string
  /** The newest number of all, and the version that stands. */
  newest: number
  version: number
  /** The version that came from the source last, on which it stands. Null: none that is kept. */
  origin: number | null
  originCommit: string | null
  /** The sums of all that ever came from there, also of what was refused. */
  sums: string[]
}
const STANDING = (tx: OrgTx) => tx.fragment`
  t.name, (select max(n.version) from studio_text_versions n where n.org_id = t.org_id and n.text_id = t.id) as newest, v.version, o.version as origin, o.source->>'commit' as "originCommit",
  coalesce((select jsonb_agg(c.origin_sum) from studio_text_versions c where c.org_id = t.org_id and c.text_id = t.id and c.origin = c.version and c.origin_sum is not null), '[]') as sums
  from studio_texts t
    join lateral (select e.version, e.origin from studio_text_versions e where e.org_id = t.org_id and e.text_id = t.id order by (e.state <> 'refused') desc, e.version desc limit 1) v on true
    left join studio_text_versions o on o.org_id = t.org_id and o.text_id = t.id and o.version = v.origin`

export async function standingOf(tx: OrgTx, textId: string): Promise<Standing | null> {
  const [row] = await tx.named('studio.skills.standing')<Standing>`select ${STANDING(tx)} where t.org_id = ${tx.orgId} and t.id = ${textId}`
  return row ?? null
}

/** All skills that follow a source, with where they stand. */
export const followsAt = (tx: OrgTx, sourceId: string): Promise<Array<Follow & { standing: Standing }>> =>
  forNobody(tx, async () => {
    const follows = await tx.named('studio.skills.follows')<Follow>`select ${FOLLOW(tx)} from studio_skill_follows f where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} order by f.text_id`
    const rows = await tx.named('studio.skills.standings')<Standing & { id: string }>`select t.id, ${STANDING(tx)} where t.org_id = ${tx.orgId} and t.id = any(${uuidList(tx, follows.map(({ textId }) => textId))})`
    const standing = new Map(rows.map((row) => [row.id, row]))
    return follows.flatMap((follow) => (standing.has(follow.textId) ? [{ ...follow, standing: standing.get(follow.textId)! }] : []))
  })

/** All files of a version with its text, as the library has them. */
export async function filesWithText(tx: OrgTx, textId: string, version: number): Promise<{ files: SkillFiles; upstream: Array<{ path: string; content: string | null }> | null; licence: StudioSkillLicence | null } | null> {
  const [row] = await tx.named('studio.skills.version_files')<{ file: string; upstream: Array<{ path: string; content: string | null }> | null; licence: StudioSkillLicence | null }>`
    select file, upstream, source->'licence' as licence from studio_text_versions where org_id = ${tx.orgId} and text_id = ${textId} and version = ${version}`
  if (!row) return null
  return { files: new Map([['SKILL.md', row.file], ...(await filesAt(tx, textId, version)).map(({ path, content }): [string, string] => [path, content])]), upstream: row.upstream, licence: row.licence }
}

/** What a newer version is compared with: the files that stand here, and those that came from the source last. */
export async function sidesOf(tx: OrgTx, textId: string, { version, origin }: Pick<Standing, 'version' | 'origin'>): Promise<{ base: SkillFiles; mine: SkillFiles; licence: StudioSkillLicence | null }> {
  const mine = (await filesWithText(tx, textId, version))!
  const came = origin === null ? null : origin === version ? mine : await filesWithText(tx, textId, origin)
  return { mine: mine.files, base: came ? withUpstream(came.files, came.upstream) : new Map(), licence: came?.licence ?? null }
}

// ── what a look found ────────────────────────────────────────────────────────

export interface SourceLooked extends Pick<Source, 'problem' | 'problemSince' | 'problemTo' | 'tries' | 'lookedAt' | 'namedAt' | 'cloneUrl' | 'abilities'> {
  next: Date
}
export async function keepSource(tx: OrgTx, id: string, s: SourceLooked): Promise<void> {
  await tx.named('studio.skills.keep_source')`
    update studio_skill_sources set problem = ${s.problem}, problem_since = ${s.problemSince}, problem_to = ${s.problemTo}, tries = ${s.tries}, looked_at = ${s.lookedAt}, named_at = ${s.namedAt}, clone_url = ${s.cloneUrl},
      abilities = ${s.abilities}::jsonb, next_at = ${s.next}
    where org_id = ${tx.orgId} and id = ${id}`
}
/** Unless somebody took a version, or left one, while the look went on. */
export async function keepFollow(tx: OrgTx, before: Follow, f: Pick<Follow, 'newestCommit' | 'newestSum' | 'newer' | 'problem' | 'problemSince'>): Promise<void> {
  await tx.named('studio.skills.keep_follow')`
    update studio_skill_follows set newest_commit = ${f.newestCommit}, newest_sum = ${f.newestSum}, newer = ${f.newer}::jsonb, problem = ${f.problem}, problem_since = ${f.problemSince}
    where org_id = ${tx.orgId} and text_id = ${before.textId} and source_id = ${before.sourceId} and newest_commit is not distinct from ${before.newestCommit} and left_sum is not distinct from ${before.leftSum}`
}

/** This newer version is not for them. */
export async function leaveNewer(tx: OrgTx, textId: string, sum: string): Promise<void> {
  await tx.named('studio.skills.leave_newer')`update studio_skill_follows set left_sum = ${sum}, newer = null where org_id = ${tx.orgId} and text_id = ${textId}`
}
/** Nobody looks there for this skill any more. */
export async function stopFollowing(tx: OrgTx, textId: string): Promise<boolean> {
  return (await tx.named('studio.skills.stop_following')`delete from studio_skill_follows where org_id = ${tx.orgId} and text_id = ${textId} returning text_id`).length > 0
}
/** A source that no skill follows. */
export async function forgetSource(tx: OrgTx, id: string): Promise<void> {
  // held by a statement of its own: one that waited here for a skill that has just begun to follow would delete what it follows, and with it that it does
  await forNobody(tx, () => tx.named('studio.skills.hold_source')`select from studio_skill_sources where org_id = ${tx.orgId} and id = ${id} for update`)
  await forNobody(tx, () => tx.named('studio.skills.forget_source')`
    delete from studio_skill_sources s where s.org_id = ${tx.orgId} and s.id = ${id} and not exists (select 1 from studio_skill_follows f where f.org_id = s.org_id and f.source_id = s.id)`)
}
/** These skills follow another source, which is the same repository with its name of today. */
export async function moveFollows(tx: OrgTx, from: string, to: string, textIds: readonly string[]): Promise<void> {
  await tx.named('studio.skills.move_follows')`update studio_skill_follows set source_id = ${to} where org_id = ${tx.orgId} and source_id = ${from} and text_id = any(${uuidList(tx, textIds)})`
}
/** The next look comes soon. */
export async function lookSoon(tx: OrgTx, textId: string, at: Date): Promise<void> {
  await tx.named('studio.skills.look_soon')`
    update studio_skill_sources s set next_at = least(s.next_at, ${at}) from studio_skill_follows f where s.org_id = ${tx.orgId} and f.org_id = s.org_id and f.source_id = s.id and f.text_id = ${textId} and f.newer is not null`
}

// ── for the page ─────────────────────────────────────────────────────────────

/** The columns of `StudioSkillInfo.follows` beside a text `t`. */
export interface FollowColumns {
  follow: { repository: string; url: string; host: HostKind | null; isConnected: boolean; ref: StudioSkillRef; folder: string; newer: Newer | null; stands: number | null; ownProblem: StudioSourceProblem | null; problem: StudioSourceProblem | null; to: string | null } | null
  lookedAt: Date | null
  ownProblemSince: Date | null
  sourceProblemSince: Date | null
}
export const followColumns = (tx: OrgTx) => tx.fragment`
  case when fs.id is not null then jsonb_build_object('repository', fs.name, 'url', fs.address, 'host', fs.host, 'isConnected', fs.repository_id is not null, 'ref', jsonb_build_object('kind', fo.ref_kind, 'name', fo.ref_name), 'folder', fo.folder, 'newer', fo.newer,
    'stands', case when fo.newer is not null then (select e.version from studio_text_versions e where e.org_id = t.org_id and e.text_id = t.id order by (e.state <> 'refused') desc, e.version desc limit 1) end,
    'ownProblem', fo.problem, 'problem', fs.problem, 'to', fs.problem_to) end as follow, fs.looked_at as "lookedAt", fo.problem_since as "ownProblemSince", fs.problem_since as "sourceProblemSince"`
export const followJoin = (tx: OrgTx) => tx.fragment`left join studio_skill_follows fo on fo.org_id = t.org_id and fo.text_id = t.id left join studio_skill_sources fs on fs.org_id = fo.org_id and fs.id = fo.source_id`

/** What keeps everybody from looking comes before what is strange about one skill, and that before a new name. */
const SHUT: ReadonlySet<StudioSourceProblem> = new Set(['away', 'busy', 'gone', 'not_allowed', 'not_connected'])

export function followJson({ follow, lookedAt, ownProblemSince, sourceProblemSince }: FollowColumns): StudioSkillFollows | null {
  if (follow === null) return null
  const { newer, stands, ownProblem, problem, to, ...rest } = follow
  const ofSource = problem && { code: problem, since: sourceProblemSince!.toISOString(), to }
  const ofSkill = ownProblem && { code: ownProblem, since: ownProblemSince!.toISOString(), to: null }
  return {
    ...rest, lookedAt: lookedAt?.toISOString() ?? null,
    newer: newer && { commit: newer.commit, tag: newer.tag, since: newer.since, files: newer.files, lines: newer.lines, own: newer.ownOf === stands ? newer.own : null, marked: newer.marked },
    problem: ofSource && SHUT.has(ofSource.code) ? ofSource : ofSkill ?? ofSource,
  }
}

// ── for the job ──────────────────────────────────────────────────────────────

export interface Due {
  orgId: string
  id: string
}
/** Organisations with a source that somebody has to look at. */
export async function dueOrganizations(tx: Tx, at: Date): Promise<string[]> {
  const rows = await tx.named('studio.skills.due_organizations')<{ id: string }>`
    select s.org_id as id from studio_skill_sources s where s.next_at <= ${at} and ${isOpenOrg(tx, tx.fragment`s.org_id`)} group by s.org_id order by min(s.next_at), s.org_id`
  return rows.map(({ id }) => id)
}
/** Those that wait longest. Until `until` nobody else takes them. */
export const claimDue = (tx: Tx, organizations: readonly string[], at: Date, until: Date, limit: number): Promise<Due[]> =>
  tx.named('studio.skills.claim_due')<Due>`
    with due as materialized (select org_id, id from studio_skill_sources where org_id = any(array(select jsonb_array_elements_text((${{ organizations }}::jsonb)->'organizations')::uuid)) and next_at <= ${at} order by next_at, id limit ${limit} for update skip locked)
    update studio_skill_sources s set next_at = ${until} from due where s.org_id = due.org_id and s.id = due.id returning s.org_id as "orgId", s.id`
