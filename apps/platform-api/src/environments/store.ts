/**
 * The rows of environments and their builds (MCH-3). A build is changed by whoever holds its claim (advance.ts, copy.ts), with
 * `saveBuild`, which changes nothing once the claim is another's; and by a person who asks for its end (`stop_asked_at` only).
 *
 * The row of an environment is locked before a build of it is made or ended, so its number, its next build and its newest builds have one writer.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ENVIRONMENTS_LIMITS, type EnvironmentBuildCause, type EnvironmentBuildFailure, type EnvironmentBuildState, type PlainResourceClassName, type ResourceClassName } from '@nexgile/platform-client'
import type { StoredCommit, StoredLine, StoredPackage, StoredReading, StoredStep } from './answer.ts'

export interface EnvironmentRow {
  id: string
  name: string | null
  folder: string
  description: string | null
  resourceClass: PlainResourceClassName
  timeZone: string
  rebuild: Array<'nightly' | 'change'>
  watch: string[]
  nextNightAt: Date | null
  wantedAt: Date | null
  wantedCause: EnvironmentBuildCause | null
  wantedRepository: string | null
  wantedPath: string | null
  wantedCommit: string | null
  retries: number
  /** The build that new workspaces keep to (MCH-4); null: the newest good one. */
  pinnedNumber: number | null
  pinnedBy: string | null
  pinnedAt: Date | null
  version: number
  createdBy: string | null
  createdAt: Date
  /** The hidden one of a proposal (propose/, MCH-4): its builds are tries, and nothing starts from them. */
  isTrial: boolean
}

export interface EnvironmentRepositoryRow {
  id: string
  fullName: string
  removed: boolean
}

export interface BuildRow {
  id: string
  environmentId: string
  number: number
  state: EnvironmentBuildState
  cause: EnvironmentBuildCause
  causeRepository: string | null
  causePath: string | null
  causeCommit: string | null
  askedBy: string | null
  askedAt: Date
  resourceClass: PlainResourceClassName
  attempt: number
  workspaceId: string | null
  waitsFor: 'place' | 'host' | null
  phase: string | null
  silentSince: Date | null
  stopAskedAt: Date | null
  commits: StoredCommit[]
  reading: StoredReading | null
  steps: StoredStep[]
  times: Record<string, number>
  errorCode: EnvironmentBuildFailure | null
  errorMessage: string | null
  errorStep: number | null
  logSeq: number
  startedAt: Date | null
  endedAt: Date | null
  bytes: number | null
  diskOf: string | null
  copyRef: string | null
  copyState: 'making' | 'kept' | 'going' | 'gone' | null
  copyTries: number
  isTrial: boolean
}

/** What people called the environment `e`; without that the `name` of its description, as the newest good build read it. */
export const environmentNameOf = (tx: OrgTx) => tx.fragment`coalesce(e.name, (
    select nullif(left(b.reading ->> 'name', ${ENVIRONMENTS_LIMITS.nameChars}::int), '') from environment_builds b where b.org_id = e.org_id and b.environment_id = e.id and b.state = 'good' order by b.number desc limit 1))`

const environmentColumns = (tx: OrgTx) => tx.fragment`
  e.id, ${environmentNameOf(tx)} as name, e.folder, e.description, e.resource_class as "resourceClass", e.time_zone as "timeZone", to_jsonb(e.rebuild) as rebuild, to_jsonb(e.watch) as watch,
  e.next_night_at as "nextNightAt", e.wanted_at as "wantedAt", e.wanted_cause as "wantedCause", e.wanted_repository as "wantedRepository", e.wanted_path as "wantedPath",
  e.wanted_commit as "wantedCommit", e.retries, e.pinned_number as "pinnedNumber", e.pinned_by as "pinnedBy", e.pinned_at as "pinnedAt", e.version, e.created_by as "createdBy", e.created_at as "createdAt", e.is_trial as "isTrial"`

/** Without the reading and the steps, which only the page of one build shows: `whole` has them. */
const buildColumns = (tx: OrgTx, whole = false) => tx.fragment`
  b.id, b.environment_id as "environmentId", b.number, b.state, b.cause, b.cause_repository as "causeRepository", b.cause_path as "causePath", b.cause_commit as "causeCommit",
  b.asked_by as "askedBy", b.asked_at as "askedAt", b.resource_class as "resourceClass", b.attempt, b.workspace_id as "workspaceId", b.waits_for as "waitsFor", b.phase,
  b.silent_since as "silentSince", b.stop_asked_at as "stopAskedAt", b.commits, ${whole ? tx.fragment`b.reading` : tx.fragment`null::jsonb as reading`}, b.steps, b.times,
  b.error_code as "errorCode", b.error_message as "errorMessage", b.error_step as "errorStep", b.log_seq as "logSeq", b.started_at as "startedAt", b.ended_at as "endedAt",
  b.bytes::float8 as bytes, b.disk_of as "diskOf", b.copy_ref as "copyRef", b.copy_state as "copyState", b.copy_tries as "copyTries", b.is_trial as "isTrial"`

export async function readEnvironmentRow(tx: OrgTx, environmentId: string, opts: { lock?: boolean } = {}): Promise<EnvironmentRow | null> {
  const [row] = await tx.named('environments.get')<EnvironmentRow>`
    select ${environmentColumns(tx)} from environments e where e.org_id = ${tx.orgId} and e.id = ${environmentId} and e.deleted_at is null ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export const listEnvironmentRows = (tx: OrgTx): Promise<EnvironmentRow[]> => tx.named('environments.list')<EnvironmentRow>`
  select ${environmentColumns(tx)} from environments e where e.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial order by e.created_at, e.id`

/** The main one first. */
export async function repositoriesOfEnvironments(tx: OrgTx, environmentIds: readonly string[]): Promise<Map<string, EnvironmentRepositoryRow[]>> {
  const rows = await tx.named('environments.repositories')<EnvironmentRepositoryRow & { environmentId: string }>`
    select er.environment_id as "environmentId", r.id, r.full_name as "fullName", r.removed_at is not null as removed
    from environment_repositories er join repositories r on r.org_id = er.org_id and r.id = er.repository_id
    where er.org_id = ${tx.orgId} and er.environment_id = any(${uuids(environmentIds)}::uuid[]) order by er.environment_id, er.position`
  const out = new Map<string, EnvironmentRepositoryRow[]>(environmentIds.map((id) => [id, []]))
  for (const { environmentId, ...repository } of rows) out.get(environmentId)?.push(repository)
  return out
}

export const uuids = (ids: readonly string[]): string => `{${ids.join(',')}}`

export async function putRepositories(tx: OrgTx, environmentId: string, repositoryIds: readonly string[]): Promise<void> {
  await tx.named('environments.repositories_clear')`delete from environment_repositories where org_id = ${tx.orgId} and environment_id = ${environmentId}`
  await tx.named('environments.repositories_put')`
    insert into environment_repositories (org_id, environment_id, repository_id, position)
    select ${tx.orgId}, ${environmentId}, r.id, r.at - 1 from unnest(${uuids(repositoryIds)}::uuid[]) with ordinality as r(id, at)`
}

export interface NewBuild {
  cause: EnvironmentBuildCause
  causeRepository?: string | null
  causePath?: string | null
  causeCommit?: string | null
  askedBy?: string | null
  at: Date
}

/**
 * The next build of an environment whose row the caller has locked. Null while one runs: the index allows one. What was wanted is done with it,
 * because each build takes the newest commit.
 */
export async function insertBuild(tx: OrgTx, environmentId: string, build: NewBuild): Promise<BuildRow | null> {
  const [active] = await tx.named('environments.build_active')`select 1 from environment_builds where org_id = ${tx.orgId} and environment_id = ${environmentId} and is_active`
  if (active) return null
  const id = Bun.randomUUIDv7()
  await tx.named('environments.build_insert')`
    with e as (
      update environments set next_number = next_number + 1, wanted_at = null, wanted_cause = null, wanted_repository = null, wanted_path = null, wanted_commit = null,
        retries = case when ${build.cause} = 'retry' then retries else 0 end
      where org_id = ${tx.orgId} and id = ${environmentId} returning next_number - 1 as number, resource_class, is_trial
    )
    insert into environment_builds (org_id, id, environment_id, number, state, cause, cause_repository, cause_path, cause_commit, asked_by, asked_at, resource_class, look_at, is_trial)
    select ${tx.orgId}, ${id}, ${environmentId}, e.number, 'waiting', ${build.cause}, ${build.causeRepository ?? null}, ${build.causePath ?? null}, ${build.causeCommit ?? null},
      ${build.askedBy ?? null}, ${build.at}, e.resource_class, ${build.at}, e.is_trial from e`
  return readBuildRow(tx, id)
}

export async function readBuildRow(tx: OrgTx, buildId: string, opts: { whole?: boolean } = {}): Promise<BuildRow | null> {
  const [row] = await tx.named('environments.build_get')<BuildRow>`
    select ${buildColumns(tx, opts.whole)} from environment_builds b where b.org_id = ${tx.orgId} and b.id = ${buildId}`
  return row ?? null
}

export async function readBuildOfNumber(tx: OrgTx, environmentId: string, number: number, opts: { whole?: boolean } = {}): Promise<BuildRow | null> {
  const [row] = await tx.named('environments.build_of_number')<BuildRow>`
    select ${buildColumns(tx, opts.whole)} from environment_builds b where b.org_id = ${tx.orgId} and b.environment_id = ${environmentId} and b.number = ${number}`
  return row ?? null
}

export async function listBuildRows(tx: OrgTx, environmentId: string, page: { before: number | null; limit: number }): Promise<BuildRow[]> {
  return tx.named('environments.builds')<BuildRow>`
    select ${buildColumns(tx)} from environment_builds b
    where b.org_id = ${tx.orgId} and b.environment_id = ${environmentId} and (${page.before}::int is null or b.number < ${page.before}::int)
    order by b.number desc limit ${page.limit}`
}

/**
 * Of each environment its newest build, and the one that new workspaces start from: the pinned one, or the newest good one whose copy is there. As
 * long as there is a pin no other one is used (choose.ts).
 */
export async function newestBuilds(tx: OrgTx, environmentIds: readonly string[]): Promise<Map<string, { latest: BuildRow | null; used: BuildRow | null }>> {
  const rows = await tx.named('environments.newest_builds')<BuildRow & { isLatest: boolean }>`
    select ${buildColumns(tx)}, b."isLatest" from environments e cross join lateral (
      (select *, true as "isLatest" from environment_builds l where l.org_id = ${tx.orgId} and l.environment_id = e.id order by l.number desc limit 1)
      union all
      (select *, false as "isLatest" from environment_builds u where u.org_id = ${tx.orgId} and u.environment_id = e.id and u.state = 'good' and u.copy_state = 'kept' and (e.pinned_number is null or u.number = e.pinned_number)
        order by u.number desc limit 1)
    ) b where e.org_id = ${tx.orgId} and e.id = any(${uuids(environmentIds)}::uuid[])`
  const out = new Map<string, { latest: BuildRow | null; used: BuildRow | null }>(environmentIds.map((id) => [id, { latest: null, used: null }]))
  for (const { isLatest, ...build } of rows) {
    const of = out.get(build.environmentId)
    if (of) of[isLatest ? 'latest' : 'used'] = build
  }
  return out
}

/** How many workspaces that began with a build of each environment are still there. */
export async function workspacesOfEnvironments(tx: OrgTx, environmentIds: readonly string[]): Promise<Map<string, number>> {
  const rows = await tx.named('environments.workspaces')<{ id: string; n: number }>`
    select b.environment_id as id, count(*)::int as n from workspaces w join environment_builds b on b.org_id = w.org_id and b.id = w.environment_build_id
    where w.org_id = ${tx.orgId} and b.environment_id = any(${uuids(environmentIds)}::uuid[]) and w.desired_state <> 'deleted' and w.state <> 'deleted' group by b.environment_id`
  return new Map(rows.map((r) => [r.id, r.n]))
}

// ---- a build that is worked on ----

export interface BuildPlace {
  orgId: string
  buildId: string
}

/** The builds to look at now, of every organisation. */
export async function dueBuilds(db: Db, at: Date, limit = 200): Promise<BuildPlace[]> {
  return db.system(
    'environments',
    (tx) => tx.named('environments.builds_due')<BuildPlace>`
      select org_id as "orgId", id as "buildId" from environment_builds
      where is_active and look_at <= ${at} and (claimed_until is null or claimed_until < ${at}) order by look_at limit ${limit}`,
    { name: 'environments.builds_due' },
  )
}

/** Takes the build for `ms`; null when it is over, or another worker has it. */
export async function claimBuild(tx: OrgTx, buildId: string, at: Date, ms: number): Promise<{ claim: string; build: BuildRow } | null> {
  const claim = crypto.randomUUID()
  const [row] = await tx.named('environments.build_claim')`
    update environment_builds set claim = ${claim}, claimed_until = ${new Date(at.getTime() + ms)}
    where org_id = ${tx.orgId} and id = ${buildId} and is_active and (claimed_until is null or claimed_until < ${at}) returning id`
  const build = row ? await readBuildRow(tx, buildId, { whole: true }) : null
  return build ? { claim, build } : null
}

/** False when the claim is another's by now. */
export async function keepClaim(tx: OrgTx, buildId: string, claim: string, until: Date): Promise<boolean> {
  const rows = await tx.named('environments.build_keep')`
    update environment_builds set claimed_until = ${until}, look_at = ${until} where org_id = ${tx.orgId} and id = ${buildId} and claim = ${claim} and is_active returning id`
  return rows.length > 0
}

/** What a step changes. An absent field stays as it is. */
export type BuildChanges = Partial<
  Omit<BuildRow, 'id' | 'isTrial' | 'environmentId' | 'number' | 'cause' | 'causeRepository' | 'causePath' | 'causeCommit' | 'askedBy' | 'askedAt' | 'resourceClass' | 'stopAskedAt'>
>

/** The claim was lost: somebody else goes on with the build, and nothing of this step may count. */
export class ClaimLostError extends Error {
  constructor() {
    super('another worker has this build')
    this.name = 'ClaimLostError'
  }
}

/**
 * Stores what a step changed, and gives the build back (`lookAt`: when somebody looks again). Throws when the claim is another's, which takes back
 * everything that the transaction did.
 */
export async function saveBuild(tx: OrgTx, build: BuildRow, claim: string, c: BuildChanges, lookAt: Date): Promise<BuildRow> {
  const n = { ...build, ...c }
  const rows = await tx.named('environments.build_save')`
    update environment_builds set state = ${n.state}, attempt = ${n.attempt}, workspace_id = ${n.workspaceId}, waits_for = ${n.waitsFor}, phase = ${n.phase}, silent_since = ${n.silentSince},
      commits = ${JSON.stringify(n.commits)}::text::jsonb, reading = ${'reading' in c ? tx.fragment`${c.reading ? JSON.stringify(c.reading) : null}::text::jsonb` : tx.fragment`reading`}, steps = ${JSON.stringify(n.steps)}::text::jsonb,
      times = ${JSON.stringify(n.times)}::text::jsonb, error_code = ${n.errorCode}, error_message = ${n.errorMessage}, error_step = ${n.errorStep}, log_seq = ${n.logSeq},
      started_at = ${n.startedAt}, ended_at = ${n.endedAt}, bytes = ${n.bytes}, disk_of = ${n.diskOf}, copy_ref = ${n.copyRef}, copy_state = ${n.copyState}, copy_tries = ${n.copyTries},
      claim = null, claimed_until = null, look_at = ${lookAt}
    where org_id = ${tx.orgId} and id = ${build.id} and claim = ${claim} and is_active returning id`
  if (rows.length === 0) throw new ClaimLostError()
  return n
}

// ---- what a good build holds (MCH-4) ----

export async function putPackages(tx: OrgTx, buildId: string, packages: readonly StoredPackage[] | null): Promise<void> {
  await tx.named('environments.packages_put')`
    update environment_builds set packages = ${packages && JSON.stringify(packages)}::text::jsonb where org_id = ${tx.orgId} and id = ${buildId}`
}

/** Null for a build that did not name them: an older one, or one of an older image. */
export async function readPackages(tx: OrgTx, buildId: string): Promise<StoredPackage[] | null> {
  const [row] = await tx.named('environments.packages')<{ packages: StoredPackage[] | null }>`select packages from environment_builds where org_id = ${tx.orgId} and id = ${buildId}`
  return row?.packages ?? null
}

// ---- the log ----

/** The lines after the ones that are stored, in their order; answers the last number. A line that came before is not stored twice. */
export async function appendLog(tx: OrgTx, build: Pick<BuildRow, 'id' | 'logSeq'>, lines: readonly StoredLine[]): Promise<number> {
  const seen = new Set<number>()
  const fresh = lines.filter((line) => line.seq > build.logSeq && !seen.has(line.seq) && seen.add(line.seq)).sort((a, b) => a.seq - b.seq)
  const last = fresh.at(-1)
  if (!last) return build.logSeq
  await tx.named('environments.log_append')`
    insert into environment_build_log (org_id, build_id, from_seq, to_seq, lines) values (${tx.orgId}, ${build.id}, ${fresh[0]!.seq}, ${last.seq}, ${JSON.stringify(fresh)}::text::jsonb)`
  return last.seq
}

export async function clearLog(tx: OrgTx, buildId: string): Promise<void> {
  await tx.named('environments.log_clear')`delete from environment_build_log where org_id = ${tx.orgId} and build_id = ${buildId}`
}

export async function readLog(tx: OrgTx, buildId: string, after: number, limit: number): Promise<StoredLine[]> {
  const rows = await tx.named('environments.log')<{ line: StoredLine }>`
    select line from environment_build_log l cross join lateral jsonb_array_elements(l.lines) as line
    where l.org_id = ${tx.orgId} and l.build_id = ${buildId} and l.to_seq > ${after} and (line ->> 'seq')::int > ${after}
    order by l.from_seq, (line ->> 'seq')::int limit ${limit}`
  return rows.map((r) => r.line)
}
