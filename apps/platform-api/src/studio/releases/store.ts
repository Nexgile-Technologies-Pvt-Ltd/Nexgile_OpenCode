/**
 * Releases, test reports and signing keys in the database (STU-8; migration studio_releases.sql says what the rows mean). Rules are in
 * service.ts. Every function runs in the caller's organisation transaction.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { PackageOffer } from '@nexgile/agent-spec/others'
import { digestOfSums } from '@nexgile/agent-spec/release'
import { STUDIO_LINK_LIMITS, type StudioLinkRelease, type StudioLinkSigningKey } from '@nexgile/agent-spec/studio-link'
import { STUDIO_RELEASE_LIMITS as L, type OrgRole, type StudioRelease, type StudioReleaseState, type StudioReportSource, type StudioSigningKey } from '@nexgile/platform-client'
import { memberMay } from '../../authz/own-roles.ts'
import {  uuidList } from '../lists.ts'
import { filesOf, person, type ProjectRow } from '../projects/store.ts'
import { approvesIn } from '../rights.ts'
import { peopleOf } from '../units/people-store.ts'
import { placesOfRelease } from '../ways/store.ts'
import type { CameBack, ChangedBy } from './editors.ts'

// ── releases ─────────────────────────────────────────────────────────────────

export interface ReleaseRow {
  /** The areas that get it, when the step of its branch said so. Null: every Runtime that may have the project. */
  places: Array<{ area: string; runtime: string | null }> | null
  id: string
  projectVersion: number
  package: string
  version: string
  digest: string
  forTests: boolean
  state: StudioReleaseState
  beforeId: string | null
  reportId: string | null
  askedBy: string | null
  askedByName: string | null
  askedToken: string | null
  askedAt: Date
  askedWords: string
  reviewedBy: string | null
  reviewedByName: string | null
  reviewedAt: Date | null
  reviewedWords: string | null
  signedWith: string | null
  keyName: string | null
  publishedBy: string | null
  publishedByName: string | null
  publishedAt: Date | null
  fileDigest: string | null
  fileBytes: number | null
  takenBackBy: string | null
  takenBackByName: string | null
  takenBackAt: Date | null
  takenBackWords: string | null
  /** The release whose files this one signs once more. */
  againOf: string | null
  /** The one that signed these files again after this one. */
  replacedBy: string | null
  /** The project of its branch, and the name of that. Null: the project has never had a second one. */
  projectId: string
  branch: string | null
}

/** `newest`: the digest of the files of the project's newest version. */
/** The files of a published release never change, so a request to sign them again is never about old ones. */
export const releaseJson = (r: ReleaseRow, newest: string): StudioRelease => ({
  id: r.id,
  projectVersion: r.projectVersion,
  package: r.package,
  version: r.version,
  digest: r.digest,
  forTests: r.forTests,
  state: r.state,
  isOutdated: isOpen(r) && r.againOf === null && r.digest !== newest,
  asked: { by: person(r.askedBy, r.askedByName, r.askedToken), at: r.askedAt.toISOString(), words: r.askedWords },
  reviewed: r.reviewedAt ? { by: person(r.reviewedBy, r.reviewedByName), at: r.reviewedAt.toISOString(), words: r.reviewedWords ?? '' } : null,
  published: r.publishedAt ? { by: person(r.publishedBy, r.publishedByName), at: r.publishedAt.toISOString(), key: r.keyName ?? '', file: { digest: r.fileDigest!, bytes: r.fileBytes! } } : null,
  takenBack: r.takenBackAt ? { by: person(r.takenBackBy, r.takenBackByName), at: r.takenBackAt.toISOString(), words: r.takenBackWords ?? '' } : null,
  ...(r.againOf !== null && { againOf: r.againOf }),
  ...(r.state === 'replaced' && r.replacedBy !== null && { replacedBy: r.replacedBy }),
  ...(r.branch !== null && { branch: { id: r.projectId, name: r.branch } }),
  ...(r.places !== null && { places: r.places }),
})

/** It waits for somebody: for the second person, or for the signature. */
export const isOpen = ({ state }: Pick<ReleaseRow, 'state'>): boolean => state === 'asked' || state === 'approved'

const releasesWith = (tx: OrgTx) => tx.fragment`
  r.id, r.project_version as "projectVersion", r.package, r.version, r.digest, r.for_tests as "forTests", r.state, r.before_id as "beforeId", r.report_id as "reportId",
  r.asked_by as "askedBy", a.display_name as "askedByName", api_token_name(r.org_id, r.asked_token_id) as "askedToken", r.asked_at as "askedAt", r.asked_words as "askedWords",
  r.reviewed_by as "reviewedBy", v.display_name as "reviewedByName", r.reviewed_at as "reviewedAt", r.reviewed_words as "reviewedWords", r.signed_with as "signedWith", k.name as "keyName",
  r.published_by as "publishedBy", p.display_name as "publishedByName", coalesce(r.signed_again_at, r.published_at) as "publishedAt", r.file_digest as "fileDigest", r.file_bytes as "fileBytes",
  r.taken_back_by as "takenBackBy", t.display_name as "takenBackByName", r.taken_back_at as "takenBackAt", r.taken_back_words as "takenBackWords",
  r.again_of as "againOf", (select n.id from studio_releases n where r.state = 'replaced' and n.org_id = r.org_id and n.again_of = r.id and n.signed_again_at is not null) as "replacedBy",
  r.project_id as "projectId", (select b.branch_name from studio_projects b where b.org_id = r.org_id and b.id = r.project_id and b.branch_name is not null) as branch,
  (select jsonb_agg(jsonb_build_object('area', e.value->>'area', 'runtime', q.name) order by e.ordinality) from jsonb_array_elements(r.places) with ordinality e left join studio_runtimes q on q.org_id = r.org_id and q.id::text = e.value->>'runtimeId') as places
  from studio_releases r left join studio_signing_keys k on k.org_id = r.org_id and k.id = r.signed_with
    left join users a on a.id = r.asked_by left join users v on v.id = r.reviewed_by left join users p on p.id = r.published_by left join users t on t.id = r.taken_back_by`

/** The newest first, those before the release `before` only, of all branches of the project. */
export function listReleases(tx: OrgTx, projectId: string, before: string | null, limit: number): Promise<ReleaseRow[]> {
  return tx.named('studio.releases.list')<ReleaseRow>`
    with own as (select coalesce(branch_of, id) as main from studio_projects where org_id = ${tx.orgId} and id = ${projectId})
    select ${releasesWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = any(array(select p.id from own join studio_projects p on p.org_id = ${tx.orgId} and (p.id = own.main or p.branch_of = own.main))) and (${before}::uuid is null or r.id < ${before}::uuid)
    order by r.id desc limit ${limit}`
}

export async function findRelease(tx: OrgTx, projectId: string, id: string): Promise<ReleaseRow | null> {
  const [row] = await tx.named('studio.releases.get')<ReleaseRow>`select ${releasesWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = ${id}`
  return row ?? null
}

/** The requests that wait for somebody: one for the real work, one to sign something again and one for tests at most. */
export function openReleases(tx: OrgTx, projectId: string): Promise<ReleaseRow[]> {
  return tx.named('studio.releases.open')<ReleaseRow>`select ${releasesWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.state in ('asked', 'approved') order by r.id desc`
}

export interface Published {
  id: string
  /** The project of its branch. */
  projectId: string
  projectVersion: number
  version: string
  digest: string
}
/** What is published of a project for the real work, the newest version of the project last. */
export function publishedOf(tx: OrgTx, projectId: string): Promise<Published[]> {
  return tx.named('studio.releases.published')<Published>`
    select id, project_id as "projectId", project_version as "projectVersion", version, digest from studio_releases
    where org_id = ${tx.orgId} and project_id = ${projectId} and state = 'published' and not for_tests order by project_version, id`
}

/** The release that a new branch goes on from (BLD-8): the last one of the version that it was made from, or of the one that this branch was made from. */
export async function publishedBefore(tx: OrgTx, projectId: string): Promise<Published | null> {
  const [row] = await tx.named('studio.releases.published_before')<Published>`
    with recursive back as (
      select made_from as id, made_from_version as version, 1 as far from studio_branches where org_id = ${tx.orgId} and project_id = ${projectId} and made_from is not null
      union all select b.made_from, b.made_from_version, back.far + 1 from back join studio_branches b on b.org_id = ${tx.orgId} and b.project_id = back.id where b.made_from is not null)
    select r.id, r.project_id as "projectId", r.project_version as "projectVersion", r.version, r.digest
    from back join studio_releases r on r.org_id = ${tx.orgId} and r.project_id = back.id and r.state = 'published' and not r.for_tests and r.project_version <= back.version
    order by back.far, r.project_version desc, r.id desc limit 1`
  return row ?? null
}
/** What Runtimes have of a branch, or of the one from which it was made. */
export const lastPublished = async (tx: OrgTx, projectId: string): Promise<Published | null> => (await publishedOf(tx, projectId)).at(-1) ?? (await publishedBefore(tx, projectId))

export async function findPublished(tx: OrgTx, id: string): Promise<Published | null> {
  const [row] = await tx.named('studio.releases.find_published')<Published>`select id, project_id as "projectId", project_version as "projectVersion", version, digest from studio_releases where org_id = ${tx.orgId} and id = ${id} and project_id is not null`
  return row ?? null
}

/** A number that the organisation gave a package, and the project that it was released from. */
export interface ReleasedNumber {
  id: string
  version: string
  digest: string
  forTests: boolean
  isTakenBack: boolean
  /** The report that it was signed with. Null: it has none, or Studio does not keep it any more. */
  reportId: string | null
  /** When it was signed, the last time. */
  publishedAt: Date
  /** It was released from the project that is asked about, whichever branch it came from. */
  isOurs: boolean
  /** From the very branch that is asked about. */
  isHere: boolean
  /** The title of the project. Null: the project is deleted, or `isShut`. */
  project: string | null
  /** Its project is there, and shut to the person who asks: they hear that the number is taken, and not by what. */
  isShut: boolean
}
/** Every number that the organisation gave a package, also one that was taken back. The first one is what Runtimes have now: the newest that is still published. */
export async function numbersOf(tx: OrgTx, name: string, projectId: string): Promise<ReleasedNumber[]> {
  // a number is taken in the whole organisation, also by a project that is shut to the person
  const rows = await forNobody(tx, () => tx.named('studio.releases.numbers')<Omit<ReleasedNumber, 'project' | 'isShut'> & { projectId: string | null }>`
    select r.id, r.version, r.digest, r.for_tests as "forTests", r.state = 'taken_back' as "isTakenBack", r.report_id as "reportId", coalesce(r.signed_again_at, r.published_at) as "publishedAt", coalesce(r.project_id = ${projectId}, false) as "isHere",
      coalesce(coalesce(p.branch_of, p.id) = studio_main_project(${projectId}::uuid), false) as "isOurs", case when p.deleted_at is null then p.id end as "projectId"
    from studio_releases r left join studio_projects p on p.org_id = r.org_id and p.id = r.project_id
    where r.org_id = ${tx.orgId} and r.package = ${name} and r.state in ('published', 'taken_back')
    order by r.state = 'published' desc, r.published_at desc, r.id desc`)
  const ids = [...new Set(rows.flatMap((row) => row.projectId ?? []))]
  const seen = ids.length === 0 ? [] : await tx.named('studio.releases.titles')<{ id: string; title: string }>`select id, title from studio_projects where org_id = ${tx.orgId} and id = any(${uuidList(tx, ids)})`
  const titles = new Map(seen.map(({ id, title }) => [id, title]))
  return rows.map(({ projectId: from, ...row }) => ({ ...row, project: (from && titles.get(from)) ?? null, isShut: from !== null && !titles.has(from) }))
}

/** Releases of projects that are shut to the person who asks: the digests, and the names of packages that nothing else has. For what Runtimes say of the packages that they have. */
export async function shutReleases(tx: OrgTx): Promise<{ digests: ReadonlySet<string>; packages: ReadonlySet<string> }> {
  const [shut] = await tx.named('studio.releases.shut')<{ digests: string[]; packages: string[] }>`select to_jsonb(digests) as digests, to_jsonb(packages) as packages from studio_releases_shut()`
  return { digests: new Set(shut!.digests), packages: new Set(shut!.packages) }
}

/** One signature at a time in an organisation, so that two projects never give one number to different files. */
export async function lockNumbers(tx: OrgTx): Promise<void> {
  await tx.named('studio.releases.lock_numbers')`select pg_advisory_xact_lock(hashtextextended(${`studio-releases:${tx.orgId}`}, 0))`
}

export interface NewRelease {
  id: string
  projectVersion: number
  package: string
  version: string
  digest: string
  forTests: boolean
  /** For a release that is only for tests: nobody has to approve it. */
  statement: Uint8Array | null
  beforeId: string | null
  userId: string
  /** The API token through which they ask. */
  tokenId: string | null
  at: Date
  words: string
  /** The published release whose files are signed once more. It goes where that one goes. */
  againOf?: string
}

export async function insertRelease(tx: OrgTx, projectId: string, r: NewRelease): Promise<void> {
  const places = await placesOfRelease(tx, projectId, r)
  await tx.named('studio.releases.insert')`
    insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, before_id, statement, asked_by, asked_token_id, asked_at, asked_words, again_of, places)
    values (${r.id}, ${tx.orgId}, ${projectId}, ${r.projectVersion}, ${r.package}, ${r.version}, ${r.digest}, ${r.forTests}, ${r.statement ? 'approved' : 'asked'}, ${r.beforeId}, ${r.statement}, ${r.userId}, ${r.tokenId}, ${r.at}, ${r.words}, ${r.againOf ?? null}, nullif((${{ places }}::jsonb)->'places', 'null'))`
}

export async function setReviewed(tx: OrgTx, id: string, to: { state: 'approved' | 'refused'; userId: string; at: Date; words: string; reportId: string | null; statement: Uint8Array | null }): Promise<void> {
  await tx.named('studio.releases.review')`
    update studio_releases set state = ${to.state}, reviewed_by = ${to.userId}, reviewed_at = ${to.at}, reviewed_words = ${to.words}, report_id = ${to.reportId}, statement = ${to.statement}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function setWithdrawn(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.releases.withdraw')`update studio_releases set state = 'withdrawn' where org_id = ${tx.orgId} and id = ${id}`
}

export async function statementOf(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.releases.statement')<{ statement: Uint8Array | null }>`select statement from studio_releases where org_id = ${tx.orgId} and id = ${id}`
  return row?.statement ? new Uint8Array(row.statement) : null
}

/** Its files are signed again: this signature stays in the list of the project, and no Runtime hears of it any more. False: it is not published. */
export async function setReplaced(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('studio.releases.replace')<{ id: string }>`update studio_releases set state = 'replaced' where org_id = ${tx.orgId} and id = ${id} and state = 'published' returning id`
  return rows.length > 0
}

/** One that signs something again is as old as the first signature: a later version stays the newer one. */
export async function setPublished(tx: OrgTx, id: string, to: { userId: string; at: Date; keyId: string; statement: Uint8Array; archive: Uint8Array; digest: string; offers: readonly PackageOffer[] }): Promise<void> {
  await tx.named('studio.releases.publish')`
    update studio_releases set state = 'published', published_by = ${to.userId},
      published_at = coalesce((select f.published_at from studio_releases f where f.org_id = studio_releases.org_id and f.id = studio_releases.again_of), ${to.at}),
      signed_again_at = case when again_of is not null then ${to.at}::timestamptz end, signed_with = ${to.keyId}, statement = ${to.statement}, file_digest = ${to.digest}, file_bytes = ${to.archive.length},
      offers = nullif(${{ offers: to.offers }}::jsonb->'offers', '[]')
    where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('studio.releases.keep_file')`insert into studio_release_files (org_id, release_id, archive) values (${tx.orgId}, ${id}, ${to.archive})`
}

export async function setTakenBack(tx: OrgTx, id: string, to: { userId: string; at: Date; words: string }): Promise<void> {
  await tx.named('studio.releases.take_back')`
    update studio_releases set state = 'taken_back', taken_back_by = ${to.userId}, taken_back_at = ${to.at}, taken_back_words = ${to.words} where org_id = ${tx.orgId} and id = ${id}`
}

export async function readArchive(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.releases.file')<{ archive: Uint8Array }>`select archive from studio_release_files where org_id = ${tx.orgId} and release_id = ${id}`
  return row ? new Uint8Array(row.archive) : null
}

/** Of the releases that were taken back, this many have room in the list for the connected Runtimes. */
export const LISTED_TAKEN_BACK = 1_500

/**
 * The releases `r` that a Runtime hears of (ORG-3). One of a unit gets what the projects of its unit, below it and above it have published,
 * those of the whole organisation among them; one of the whole organisation gets everything. One that goes to some areas alone (BLD-9) is heard by
 * their Runtimes. What was taken back is told to each of them: a project or a Runtime may have been in another unit when the release was put to work.
 */
const heardBy = (tx: OrgTx, runtimeId: string) => tx.fragment`
  r.org_id = ${tx.orgId} and (r.state = 'taken_back' or (r.state = 'published' and (r.places is null or r.places @> jsonb_build_array(jsonb_build_object('runtimeId', ${runtimeId}::text))) and r.project_id not in (
    select p.id from studio_runtimes t join org_units its on its.org_id = t.org_id and its.id = t.unit_id
      join studio_projects p on p.org_id = t.org_id join org_units u on u.org_id = p.org_id and u.id = p.unit_id
    where t.org_id = ${tx.orgId} and t.id = ${runtimeId} and u.id <> all(its.path) and its.id <> all(u.path))))`

/**
 * The list for one of the connected Runtimes, always in the same order. The same files can be released twice, first for tests: the release for
 * the real work is the one that they get then.
 *
 * A Runtime refuses a longer list than `STUDIO_LINK_LIMITS` says, and an organisation can have more releases. What was taken back comes
 * first, or a Runtime would go on with it: all of it, or the last `LISTED_TAKEN_BACK`. Then the newest release of each package, so that a
 * package with many releases pushes out no other one. Then what is left: first the releases for the real work, and of those the newest.
 *
 * `areas`: those of this Runtime that get it, when the step of its branch says so (../ways/). The same files can come from two steps, and go to the areas of both.
 */
export async function listForRuntimes(tx: OrgTx, runtimeId: string): Promise<StudioLinkRelease[]> {
  // the time in the statement of a release is that of its approval. Who gets it is read once and put into one object,
  // not looked up for each of the 2,000: that took seconds, also as a join when PostgreSQL counts on one row
  const rows = await tx.named('studio.releases.for_runtimes')<Omit<StudioLinkRelease, 'forTests' | 'signedAt' | 'areas'> & { forTests: boolean; signedAt: string | null; areas: string[] | null }>`
    with one as (
      select distinct on (digest) id, package, version, digest, for_tests, state, published_at, taken_back_at, file_digest, file_bytes, signed_again_at is not null as is_again, reviewed_at from studio_releases r
      where ${heardBy(tx, runtimeId)} order by digest, for_tests, id),
    ranked as (
      select *, row_number() over (partition by state order by taken_back_at desc, id desc) as nth,
        row_number() over (partition by state, package, for_tests order by published_at desc, id desc) > 1 as has_newer from one),
    listed as (
      select * from ranked where state = 'published' or nth <= ${LISTED_TAKEN_BACK}
      order by state = 'taken_back' desc, has_newer, for_tests, published_at desc, id desc limit ${STUDIO_LINK_LIMITS.releases}),
    somewhere as (
      select r.digest, coalesce(jsonb_agg(distinct e.value->>'area') filter (where e.value->>'runtimeId' = ${runtimeId}::text), '[]') as areas from studio_releases r cross join lateral jsonb_array_elements(r.places) e
      where r.places is not null and ${heardBy(tx, runtimeId)}
        and r.digest not in (select o.digest from studio_releases o where o.org_id = ${tx.orgId} and o.places is null and o.state in ('published', 'taken_back')) group by r.digest)
    select package, version, digest, json_build_object('digest', file_digest, 'bytes', file_bytes) as file, state, case when is_again then to_char(reviewed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end as "signedAt", for_tests as "forTests",
      (select jsonb_object_agg(s.digest, s.areas) from somewhere s) -> listed.digest as areas from listed order by id`
  return rows.map(({ forTests, signedAt, areas, ...row }) => ({ ...row, ...(signedAt !== null && { signedAt }), ...(forTests && { forTests }), ...(areas !== null && { areas }) }))
}

/**
 * A release that was signed stays, and one that was taken back stays taken back. So the two numbers say whether the list is another one, with
 * the sum of the ids for a project that comes into the unit while another one leaves it, and for files that are signed again. A key is only ever
 * replaced by a new one, so their number says whether they are others.
 */
export async function markOfList(tx: OrgTx, runtimeId: string): Promise<string> {
  const [row] = await tx.named('studio.releases.mark')<{ all: number; back: number; ids: string; keys: number }>`
    select (select count(*)::int from studio_signing_keys k where k.org_id = ${tx.orgId}) as keys, count(*)::int as all, count(*) filter (where r.state = 'taken_back')::int as back, coalesce(sum(hashtextextended(r.id::text, 0)), 0)::text as ids from studio_releases r where ${heardBy(tx, runtimeId)}`
  return `${row!.all} ${row!.back} ${row!.ids} ${row!.keys}`
}

/** Only what everybody may know: the public parts, and never who keeps the private one. */
export async function keysForRuntimes(tx: OrgTx): Promise<StudioLinkSigningKey[]> {
  return (await listKeys(tx)).slice(0, STUDIO_LINK_LIMITS.signingKeys).map(({ name, publicKey, replacedAt }) => ({ name, publicKey, replacedAt: replacedAt?.toISOString() ?? null }))
}

export async function archiveForRuntimes(tx: OrgTx, runtimeId: string, digest: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.releases.file_for_runtimes')<{ archive: Uint8Array | null }>`
    select f.archive from studio_releases r left join studio_release_files f on f.org_id = r.org_id and f.release_id = r.id
    where r.digest = ${digest} and ${heardBy(tx, runtimeId)} order by r.for_tests, r.id limit 1`
  return row?.archive ? new Uint8Array(row.archive) : null
}

// ── who changed it, and who may approve ──────────────────────────────────────

/**
 * Every version up to this one, but those that changed only notes on the pictures (FLW-8): a release has no note, so whoever answered a question on a
 * picture may still approve it. `not in`: those are read once, also in the plan that PostgreSQL keeps for all projects and that knows nothing of how
 * many versions this one has. Who makes a branch has written nothing in it (BLD-8): the first version of one names those who did.
 */
export function changedBy(tx: OrgTx, projectId: string, upTo: number): Promise<ChangedBy[]> {
  return tx.named('studio.releases.changed_by')<ChangedBy>`
    with only_notes as (
      select version from (
        select from_version as version, path from studio_files where org_id = ${tx.orgId} and project_id = ${projectId}
        union all select to_version, path from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and to_version is not null) f
      group by version having bool_and(path like 'notes/%'))
    select v.version, case when v.version = 1 and exists (select 1 from studio_projects b where b.org_id = v.org_id and b.id = v.project_id and b.branch_of is not null) then 'review' else v.made_by end as "madeBy", v.created_by as "userId", to_jsonb(v.written_by) as "writtenBy", v.restored_from as "restoredFrom" from studio_versions v
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.version <= ${upTo} and v.version not in (select version from only_notes) order by v.version`
}

/** The entries of the map that an approval brought in again after they had been in the package before: their file has a gap between two versions. */
export function cameBack(tx: OrgTx, projectId: string, upTo: number): Promise<CameBack[]> {
  return tx.named('studio.releases.came_back')<CameBack>`
    select f.version, f.gone - 1 as "lastIn", to_jsonb(f.wrote) as wrote from (
      select path, from_version as version, max(to_version) over earlier as gone, array_agg(from_version) over earlier as wrote from studio_files
      where org_id = ${tx.orgId} and project_id = ${projectId} and path like 'ontology/%' and from_version <= ${upTo}
      window earlier as (partition by path order by from_version rows between unbounded preceding and 1 preceding)) f
    where f.gone < f.version and exists (
      select 1 from studio_map_decisions d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.version = f.version and d.decision = 'approve' and f.path = 'ontology/' || d.kind || 's/' || d.entry_id || '.yaml')
    order by f.version, f.path`
}

/** The names of these people. Those who are no members any more have none: nobody of the organisation reads their account. */
export async function namesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('studio.releases.names')<{ id: string; name: string | null }>`
    select id, display_name as name from users where id = any(${uuidList(tx, ids)})`
  return new Map(rows.map(({ id, name }) => [id, name]))
}

/** The rule of a unit that somebody of it approves (ORG-3): those with a place in it or below it. */
const andRules = (tx: OrgTx, writesRules: boolean) => (writesRules ? tx.fragment`and ${memberMay(tx, 'studio.runtime.manage')}` : tx.fragment``)
const andOf = (tx: OrgTx, unitId: string | null) => (unitId === null ? tx.fragment`` : tx.fragment`and m.user_id in ${peopleOf(tx, unitId)}`)

/** Who may approve a release of the project and is none of `without`. `of`: the unit of which it has to be somebody. */
/** `writesRules`: only those who may also write the rules of the organisation. */
export async function othersOf(tx: OrgTx, projectId: string, without: readonly string[], of: string | null, writesRules: boolean): Promise<string[]> {
  const rows = await tx.named('studio.releases.others')<{ id: string }>`
    select m.user_id as id from memberships m where m.org_id = ${tx.orgId} and ${approvesIn(tx, projectId, 'studio.release.approve')} ${andOf(tx, of)} ${andRules(tx, writesRules)}
      and m.user_id <> all(${uuidList(tx, without)})`
  return rows.map(({ id }) => id)
}

/** Who may approve a release of the project, by name. Those of `last` come behind all others. */
export function approversByName(tx: OrgTx, projectId: string, last: readonly string[], of: string | null, writesRules: boolean, limit: number): Promise<Array<{ id: string; name: string | null; role: OrgRole }>> {
  return tx.named('studio.releases.approvers')<{ id: string; name: string | null; role: OrgRole }>`
    select m.user_id as id, u.display_name as name, m.role from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and ${approvesIn(tx, projectId, 'studio.release.approve')} ${andOf(tx, of)} ${andRules(tx, writesRules)}
    order by m.user_id = any(${uuidList(tx, last)}), lower(u.display_name), m.user_id limit ${limit}`
}

// ── test reports ─────────────────────────────────────────────────────────────

export interface ReportRow {
  id: string
  /** The version of the project that the tests were about. */
  projectVersion: number | null
  digest: string
  source: StudioReportSource
  orderId: string | null
  addedBy: string | null
  addedByName: string | null
  /** The API token through which they added it, or started its tests. */
  tokenId: string | null
  addedToken: string | null
  addedAt: Date
  report: Uint8Array
}
export type NewReport = Omit<ReportRow, 'addedByName' | 'addedToken'>

const reportsWith = (tx: OrgTx) => tx.fragment`
  r.id, r.project_version as "projectVersion", r.digest, r.source, r.order_id as "orderId", r.added_by as "addedBy", u.display_name as "addedByName", r.token_id as "tokenId", api_token_name(r.org_id, r.token_id) as "addedToken", r.added_at as "addedAt", r.report from studio_test_reports r left join users u on u.id = r.added_by`
const reportOf = (row: ReportRow | undefined): ReportRow | null => (row ? { ...row, report: new Uint8Array(row.report) } : null)

/**
 * The newest report about these files. It alone counts: tests that failed after others that passed are the truth. The last one that was added
 * is the newest one, because `keepReport` takes none whose tests ran before those of the report that counts.
 */
export async function newestReport(tx: OrgTx, projectId: string, digest: string): Promise<ReportRow | null> {
  const [row] = await tx.named('studio.test_reports.newest')<ReportRow>`
    select ${reportsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.digest = ${digest} order by r.id desc limit 1`
  return reportOf(row)
}

/** The digest of the files of a version, as a report and a release name it. */
export const digestOf = async (tx: OrgTx, project: Pick<ProjectRow, 'id' | 'version'>): Promise<string> =>
  digestOfSums((await filesOf(tx, project.id, project.version)).map(({ path, sizeBytes, sha256 }) => ({ path, bytes: sizeBytes, sha256 })))

/** The report about the newest version, or the last one of an earlier version when nobody has tested the newest one. */
export async function lastReport(tx: OrgTx, project: Pick<ProjectRow, 'id' | 'version'>): Promise<{ report: ReportRow; isNewest: boolean } | null> {
  const newest = await newestReport(tx, project.id, await digestOf(tx, project))
  if (newest) return { report: newest, isNewest: true }
  const [row] = await tx.named('studio.test_reports.last_of_all')<ReportRow>`
    select ${reportsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${project.id} order by r.id desc limit 1`
  const report = reportOf(row)
  return report && { report, isNewest: false }
}

export async function findReport(tx: OrgTx, projectId: string, id: string): Promise<ReportRow | null> {
  const [row] = await tx.named('studio.test_reports.get')<ReportRow>`select ${reportsWith(tx)} where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = ${id}`
  return reportOf(row)
}

/** An id after those of all reports of this project, also when the clock of the server that added the last one is ahead of this one. The caller holds the project. */
export async function nextReportId(tx: OrgTx, projectId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const [last] = await tx.named('studio.test_reports.last')<{ id: string }>`select id from studio_test_reports where org_id = ${tx.orgId} and project_id = ${projectId} order by id desc limit 1`
  if (!last || last.id < id) return id
  return Bun.randomUUIDv7('hex', Number.parseInt(last.id.replaceAll('-', '').slice(0, 12), 16) + 1)
}

/** Keeps a report, and only the newest ones of those that no release needs. */
export async function insertReport(tx: OrgTx, projectId: string, r: NewReport): Promise<void> {
  await tx.named('studio.test_reports.insert')`
    insert into studio_test_reports (id, org_id, project_id, project_version, digest, source, order_id, report, added_by, token_id, added_at)
    values (${r.id}, ${tx.orgId}, ${projectId}, ${r.projectVersion}, ${r.digest}, ${r.source}, ${r.orderId}, ${r.report}, ${r.addedBy}, ${r.tokenId}, ${r.addedAt})`
  await tx.named('studio.test_reports.trim')`
    delete from studio_test_reports t where t.org_id = ${tx.orgId} and t.project_id = ${projectId}
      and not exists (select 1 from studio_releases r where r.org_id = t.org_id and r.report_id = t.id)
      and t.id not in (select id from studio_test_reports where org_id = ${tx.orgId} and project_id = ${projectId} order by id desc limit ${L.reports})`
}

// ── keys and settings ────────────────────────────────────────────────────────

/** A key as everybody sees it. That there is a private one is said, and nothing else of it. */
export interface KeyRow {
  id: string
  name: string
  publicKey: string
  keyId: string
  isHere: boolean
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  replacedAt: Date | null
}

export const keyJson = (k: KeyRow): StudioSigningKey => ({
  id: k.id, name: k.name, heldBy: k.isHere ? 'studio' : 'customer', publicKey: k.publicKey, keyId: k.keyId, createdBy: person(k.createdBy, k.createdByName), createdAt: k.createdAt.toISOString(), replacedAt: k.replacedAt?.toISOString() ?? null,
})

const keysWith = (tx: OrgTx) => tx.fragment`
  k.id, k.name, k.public_key as "publicKey", k.key_id as "keyId", k.private_key_encrypted is not null as "isHere", k.created_by as "createdBy", u.display_name as "createdByName", k.created_at as "createdAt",
  k.replaced_at as "replacedAt" from studio_signing_keys k left join users u on u.id = k.created_by`

/** The key that signs now, and the others, the last replaced one first. */
export function listKeys(tx: OrgTx): Promise<KeyRow[]> {
  return tx.named('studio.signing_keys.list')<KeyRow>`select ${keysWith(tx)} where k.org_id = ${tx.orgId} order by k.replaced_at desc nulls first, k.id desc limit ${L.keys + 1}`
}

export async function activeKey(tx: OrgTx): Promise<KeyRow | null> {
  const [row] = await tx.named('studio.signing_keys.active')<KeyRow>`select ${keysWith(tx)} where k.org_id = ${tx.orgId} and k.replaced_at is null`
  return row ?? null
}

/** The private key as it is stored: encrypted. Only the signature reads it. */
export async function sealedKey(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.signing_keys.sealed')<{ sealed: Uint8Array | null }>`select private_key_encrypted as sealed from studio_signing_keys where org_id = ${tx.orgId} and id = ${id}`
  return row?.sealed ? new Uint8Array(row.sealed) : null
}

/** One change of the keys and of the settings at a time, and no signature meanwhile (`lockNumbers`). */
export async function insertKey(tx: OrgTx, k: { id: string; name: string; publicKey: string; keyId: string; sealed: Uint8Array | null; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.signing_keys.replace')`update studio_signing_keys set replaced_at = ${k.at} where org_id = ${tx.orgId} and replaced_at is null`
  await tx.named('studio.signing_keys.insert')`
    insert into studio_signing_keys (id, org_id, name, public_key, key_id, private_key_encrypted, created_by, created_at)
    values (${k.id}, ${tx.orgId}, ${k.name}, ${k.publicKey}, ${k.keyId}, ${k.sealed}, ${k.userId}, ${k.at})`
}

export async function hasKeyId(tx: OrgTx, keyId: string): Promise<boolean> {
  return (await tx.named('studio.signing_keys.known')`select 1 from studio_signing_keys where org_id = ${tx.orgId} and key_id = ${keyId}`).length > 0
}

export async function reportDays(tx: OrgTx): Promise<number | null> {
  const [row] = await tx.named('studio.release_settings.get')<{ days: number | null }>`select report_days as days from studio_release_settings where org_id = ${tx.orgId}`
  return row?.days ?? null
}

export async function setReportDays(tx: OrgTx, days: number | null): Promise<void> {
  await tx.named('studio.release_settings.set')`
    insert into studio_release_settings (org_id, report_days) values (${tx.orgId}, ${days}) on conflict (org_id) do update set report_days = excluded.report_days`
}
