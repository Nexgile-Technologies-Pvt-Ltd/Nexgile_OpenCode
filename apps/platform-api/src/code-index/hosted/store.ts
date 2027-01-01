/**
 * The rows of the code index on the platform (WIS-1, migration 0751). One row of `hosted_code_indexes` for each connected repository says what is wanted
 * and how far it is; `hosted_code_files` names the files that are searched. Every function runs in a transaction of the organisation.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CodePackKind } from '@nexgile/shared/protocol'

export type HostedState = 'waiting' | 'working' | 'ready' | 'failed' | 'off' | 'over_limit'
export type HostedStep = 'place' | 'starting' | 'cloning' | 'indexing' | 'writing' | 'storing'
export type HostedScope = 'all' | 'picked'

/** Builds of one repository begin at least this long after the one before ended: a push each minute makes no build each minute. */
export const BETWEEN_BUILDS_MS = 2 * 60_000
/** A push waits this long for the next one: whoever pushes twice in a row gets one build. */
export const AFTER_PUSH_MS = 5_000

export interface HostedRow {
  repositoryId: string
  choice: 'in' | 'out' | null
  state: HostedState
  doing: CodePackKind | null
  step: HostedStep | null
  wantedCommit: string | null
  wantedAt: Date | null
  buildingCommit: string | null
  buildingAt: Date | null
  ask: string | null
  begunAt: Date | null
  heardAt: Date | null
  workspaceId: string | null
  uploadId: string | null
  uploadObjectId: string | null
  dueAt: Date | null
  tries: number
  error: string | null
  graphError: string | null
  changedAt: Date
}

export interface HostedFile {
  repositoryId: string
  kind: CodePackKind
  objectId: string
  keyEncrypted: Uint8Array
  commit: string
  version: number
  files: number
  filesTotal: number
  bytes: number
  pushedAt: Date | null
  builtAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  repository_id as "repositoryId", choice, state, doing, step, wanted_commit as "wantedCommit", wanted_at as "wantedAt", building_commit as "buildingCommit",
  building_at as "buildingAt", ask, begun_at as "begunAt", heard_at as "heardAt", workspace_id as "workspaceId", upload_id as "uploadId", upload_object_id as "uploadObjectId", due_at as "dueAt", tries, error,
  graph_error as "graphError", changed_at as "changedAt"`

export const readScope = async (tx: OrgTx): Promise<HostedScope> => {
  const [row] = await tx.named('hosted_code.scope')<{ scope: HostedScope }>`select code_index_scope as scope from org_git_settings where org_id = ${tx.orgId}`
  return row?.scope ?? 'all'
}

/** False: it was so already. */
export async function writeScope(tx: OrgTx, scope: HostedScope, userId: string | null, at: Date): Promise<boolean> {
  const { count = 0 } = await tx.named('hosted_code.scope_put')`
    insert into org_git_settings as s (org_id, code_index_scope, updated_by, updated_at) values (${tx.orgId}, ${scope}, ${userId}, ${at})
    on conflict (org_id) do update set code_index_scope = excluded.code_index_scope, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where s.code_index_scope is distinct from excluded.code_index_scope`
  return count > 0
}

/** One change of what is indexed at a time in an organisation: the choices, the sweep and the limit of the plan. */
export const lockChoices = async (tx: OrgTx): Promise<void> => {
  await tx.named('hosted_code.lock')`select pg_advisory_xact_lock(hashtextextended(${`hosted-code:${tx.orgId}`}, 0))`
}

export async function readRow(tx: OrgTx, repositoryId: string, opts: { lock?: boolean } = {}): Promise<HostedRow | null> {
  const [row] = await tx.named('hosted_code.row')<HostedRow>`
    select ${COLUMNS(tx)} from hosted_code_indexes where org_id = ${tx.orgId} and repository_id = ${repositoryId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export const readRows = (tx: OrgTx): Promise<HostedRow[]> => tx.named('hosted_code.rows')<HostedRow>`select ${COLUMNS(tx)} from hosted_code_indexes where org_id = ${tx.orgId}`

/** The files of these repositories (null: of all) whose bytes are there. */
export async function readFiles(tx: OrgTx, repositoryIds: readonly string[] | null, kind: CodePackKind | null = null): Promise<HostedFile[]> {
  const rows = await tx.named('hosted_code.files')<Omit<HostedFile, 'bytes'> & { bytes: string | number }>`
    select repository_id as "repositoryId", kind, object_id as "objectId", key_encrypted as "keyEncrypted", commit_sha as commit, version, files, files_total as "filesTotal", bytes,
      pushed_at as "pushedAt", built_at as "builtAt"
    from hosted_code_files where org_id = ${tx.orgId} and object_id is not null
      and (${repositoryIds === null} or repository_id = any(${`{${(repositoryIds ?? []).join(',')}}`}::uuid[])) and (${kind}::text is null or kind = ${kind})`
  return rows.map((r) => ({ ...r, bytes: Number(r.bytes), keyEncrypted: new Uint8Array(r.keyEncrypted) }))
}

/** A connected repository as a question sees it. */
export interface AskedRepository {
  id: string
  fullName: string
  provider: 'github' | 'gitlab' | 'generic' | 'azure_devops' | 'bitbucket' | 'import'
  htmlUrl: string
  defaultBranch: string | null
  /** Null: nobody looked at it yet. */
  state: HostedState | null
  /** The index that is searched; null while there is none. */
  index: { commit: string; builtAt: Date; files: number; filesTotal: number; /** Something newer was pushed, and is not in it yet. */ isBehind: boolean } | null
}

/** The connected repositories by name; `ids`: only those. */
export async function askedRepositories(tx: OrgTx, ids: readonly string[] | null): Promise<AskedRepository[]> {
  const rows = await tx.named('hosted_code.asked')<Omit<AskedRepository, 'index'> & { commit: string | null; builtAt: Date; files: number; filesTotal: number; isBehind: boolean }>`
    select r.id, r.full_name as "fullName", r.provider, r.html_url as "htmlUrl", r.default_branch as "defaultBranch", h.state, f.commit_sha as commit, f.built_at as "builtAt", f.files, f.files_total as "filesTotal",
      coalesce(h.wanted_at is not null or h.building_at is not null or h.state = 'failed', false) as "isBehind"
    from repositories r left join hosted_code_indexes h on h.org_id = r.org_id and h.repository_id = r.id
      left join hosted_code_files f on f.org_id = r.org_id and f.repository_id = r.id and f.kind = 'index' and f.object_id is not null
    where r.org_id = ${tx.orgId} and r.removed_at is null and (${ids === null} or r.id = any(${`{${(ids ?? []).join(',')}}`}::uuid[])) order by r.full_name collate "C", r.id`
  return rows.map(({ commit, builtAt, files, filesTotal, isBehind, ...r }) => ({ ...r, index: commit === null ? null : { commit, builtAt, files, filesTotal, isBehind } }))
}

// ---- for the page ----

export interface HostedView {
  repositoryId: string
  fullName: string
  provider: AskedRepository['provider']
  htmlUrl: string
  /** False: it was connected a moment ago, and no row knows it yet. */
  hasRow: boolean
  state: HostedState
  choice: 'in' | 'out' | null
  step: HostedStep | null
  isBehind: boolean
  error: string | null
  graphError: string | null
  dueAt: Date | null
  index: { commit: string; pushedAt: Date | null; builtAt: Date; files: number; filesTotal: number; bytes: number; hasGraph: boolean } | null
}

const stateOf = (tx: OrgTx, scope: HostedScope) => tx.fragment`coalesce(h.state, ${scope === 'all' ? 'waiting' : 'off'})`

/** The connected repositories by name, with what the platform has of them. */
export async function listIndexes(
  tx: OrgTx,
  o: { scope: HostedScope; limit: number; after?: { fullName: string; id: string } | null; query?: string; /** `wanted`: every state but `off`. */ state?: HostedState | 'wanted'; repositoryId?: string },
): Promise<HostedView[]> {
  const like = o.query === undefined ? null : `%${o.query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`
  const state = o.state === undefined || o.state === 'wanted' ? null : o.state
  const rows = await tx.named('hosted_code.list')<Omit<HostedView, 'index'> & { commit: string | null; pushedAt: Date | null; builtAt: Date; files: number; filesTotal: number; bytes: string | number; graphBytes: string | number | null }>`
    select r.id as "repositoryId", r.full_name as "fullName", r.provider, r.html_url as "htmlUrl", h.repository_id is not null as "hasRow", ${stateOf(tx, o.scope)} as state, h.choice, h.step,
      h.wanted_at is not null or h.building_at is not null as "isBehind", h.error, h.graph_error as "graphError", h.due_at as "dueAt",
      f.commit_sha as commit, f.pushed_at as "pushedAt", f.built_at as "builtAt", f.files, f.files_total as "filesTotal", f.bytes, g.bytes as "graphBytes"
    from repositories r left join hosted_code_indexes h on h.org_id = r.org_id and h.repository_id = r.id
      left join hosted_code_files f on f.org_id = r.org_id and f.repository_id = r.id and f.kind = 'index' and f.object_id is not null
      left join hosted_code_files g on g.org_id = r.org_id and g.repository_id = r.id and g.kind = 'graph' and g.object_id is not null
    where r.org_id = ${tx.orgId} and r.removed_at is null and (${o.repositoryId ?? null}::uuid is null or r.id = ${o.repositoryId ?? null}::uuid)
      and (${like}::text is null or lower(r.full_name) like ${like}) and (${state}::text is null or ${stateOf(tx, o.scope)} = ${state}) and (${o.state !== 'wanted'} or ${stateOf(tx, o.scope)} <> 'off')
      and (${o.after == null} or (r.full_name collate "C", r.id) > (${o.after?.fullName ?? ''} collate "C", ${o.after?.id ?? null}::uuid))
    order by r.full_name collate "C", r.id limit ${o.limit}`
  return rows.map(({ commit, pushedAt, builtAt, files, filesTotal, bytes, graphBytes, ...row }) => ({
    ...row, index: commit === null ? null : { commit, pushedAt, builtAt, files, filesTotal, bytes: Number(bytes) + Number(graphBytes ?? 0), hasGraph: graphBytes !== null },
  }))
}

export async function countStates(tx: OrgTx, scope: HostedScope): Promise<Record<HostedState, number>> {
  const rows = await tx.named('hosted_code.counts')<{ state: HostedState; n: number }>`
    select ${stateOf(tx, scope)} as state, count(*)::int as n from repositories r left join hosted_code_indexes h on h.org_id = r.org_id and h.repository_id = r.id
    where r.org_id = ${tx.orgId} and r.removed_at is null group by 1`
  return { waiting: 0, working: 0, ready: 0, failed: 0, off: 0, over_limit: 0, ...Object.fromEntries(rows.map((r) => [r.state, r.n])) }
}

/** Repositories that have an index, or are getting one. */
export async function heldIndexes(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('hosted_code.held')<{ n: number }>`select count(*)::int as n from hosted_code_indexes where org_id = ${tx.orgId} and state not in ('off', 'over_limit')`
  return row?.n ?? 0
}

// ---- what is wanted ----

export interface Connected {
  id: string
  fullName: string
}

/** The connected repositories in the order in which the plan has room for them: the ones that were picked by hand first, then the oldest. */
export const connectedRepositories = (tx: OrgTx): Promise<Array<Connected & { choice: 'in' | 'out' | null; state: HostedState | null; isKeptOut: boolean }>> =>
  tx.named('hosted_code.connected')<Connected & { choice: 'in' | 'out' | null; state: HostedState | null; isKeptOut: boolean }>`
    select r.id, r.full_name as "fullName", h.choice, h.state,
      coalesce(h.state = 'failed' and h.error = 'kept_out', false) and not exists (select 1 from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id) as "isKeptOut"
    from repositories r left join hosted_code_indexes h on h.org_id = r.org_id and h.repository_id = r.id
    where r.org_id = ${tx.orgId} and r.removed_at is null order by (h.choice is not distinct from 'in') desc, r.id`

/** Those that have a row, but are not connected any more. */
export const removedRepositories = async (tx: OrgTx): Promise<string[]> =>
  (await tx.named('hosted_code.removed')<{ id: string }>`
    select h.repository_id as id from hosted_code_indexes h join repositories r on r.org_id = h.org_id and r.id = h.repository_id where h.org_id = ${tx.orgId} and r.removed_at is not null`).map((r) => r.id)

/** Answers what was on its way into the storage. */
export async function dropRow(tx: OrgTx, repositoryId: string): Promise<{ uploadId: string; objectId: string } | null> {
  const [row] = await tx.named('hosted_code.row_drop')<{ uploadId: string | null; objectId: string | null }>`
    delete from hosted_code_indexes where org_id = ${tx.orgId} and repository_id = ${repositoryId} returning upload_id as "uploadId", upload_object_id as "objectId"`
  return row?.uploadId && row.objectId ? { uploadId: row.uploadId, objectId: row.objectId } : null
}

/** Whether a repository is to have an index: what was said of it by name, else what holds for all. */
export const isWanted = (scope: HostedScope, choice: 'in' | 'out' | null): boolean => choice === 'in' || (choice === null && scope === 'all')

/** Puts the row of a repository where the choices and the rules want it. A new index is due at once. */
export async function putState(tx: OrgTx, repositoryId: string, target: 'waiting' | 'off' | 'over_limit' | 'kept_out', at: Date): Promise<void> {
  const [state, error] = target === 'kept_out' ? ['failed', target] : [target, null]
  const due = target === 'waiting' ? at : null
  await tx.named('hosted_code.put')`
    insert into hosted_code_indexes as h (org_id, repository_id, state, error, due_at, changed_at) values (${tx.orgId}, ${repositoryId}, ${state}, ${error}, ${due}, ${at})
    on conflict (org_id, repository_id) do update set state = excluded.state, due_at = excluded.due_at, changed_at = excluded.changed_at, doing = null, step = null, ask = null, tries = 0,
      error = excluded.error, graph_error = null, wanted_commit = null, wanted_at = null, building_commit = null, building_at = null, workspace_id = null, claim = null, claimed_until = null`
}

export async function writeChoice(tx: OrgTx, repositoryId: string, choice: 'in' | 'out' | null, at: Date): Promise<void> {
  await tx.named('hosted_code.choice')`
    insert into hosted_code_indexes as h (org_id, repository_id, choice, state, changed_at) values (${tx.orgId}, ${repositoryId}, ${choice}, 'off', ${at})
    on conflict (org_id, repository_id) do update set choice = excluded.choice, changed_at = excluded.changed_at`
}

/** Takes the files of a repository away. Answers the objects that go with them. */
export async function dropFiles(tx: OrgTx, repositoryId: string): Promise<string[]> {
  const rows = await tx.named('hosted_code.files_drop')<{ objectId: string | null }>`
    delete from hosted_code_files where org_id = ${tx.orgId} and repository_id = ${repositoryId} returning object_id as "objectId"`
  return rows.flatMap((r) => (r.objectId ? [r.objectId] : []))
}

/** A push to the default branch. A build that runs goes on; the next one is of the newest push. */
export async function notePush(tx: OrgTx, repositoryId: string, commit: string, at: Date): Promise<boolean> {
  const rows = await tx.named('hosted_code.push')`
    update hosted_code_indexes h set wanted_commit = ${commit}, wanted_at = coalesce(h.wanted_at, ${at}), tries = 0, changed_at = ${at},
      due_at = case when h.ask is not null then h.due_at else greatest(${new Date(at.getTime() + AFTER_PUSH_MS)}::timestamptz, ${betweenBuilds(tx)}) end
    where h.org_id = ${tx.orgId} and h.repository_id = ${repositoryId} and h.state not in ('off', 'over_limit') and h.building_commit is distinct from ${commit}
      and not exists (select 1 from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id and f.kind = 'index' and f.commit_sha = ${commit} and f.object_id is not null)
    returning 1`
  return rows.length > 0
}

/** The moment before which no build of `h` begins again. */
const betweenBuilds = (tx: OrgTx) => tx.fragment`
  (select max(f.built_at) + make_interval(secs => ${BETWEEN_BUILDS_MS / 1000}) from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id)`

/** Somebody wants it now: no waiting for the next push, and what failed is tried again. False: it is being made already. */
export async function askNow(tx: OrgTx, repositoryId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('hosted_code.ask_now')`
    update hosted_code_indexes set due_at = ${at}, tries = 0, error = null, state = case when state = 'failed' then 'waiting' else state end, wanted_at = coalesce(wanted_at, ${at}), changed_at = ${at}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and ask is null and state not in ('off', 'over_limit') returning 1`
  return rows.length > 0
}

// ---- over all organisations (code_index.hosted_settle) ----

/** Organisations where something was connected or removed that no row knows yet, and those whose rules for our cloud (MCH-10) were changed after `since`. */
export const orgsToSettle = async (db: Db, since: Date): Promise<string[]> =>
  (await db.system(
    'code_index.hosted',
    (tx) => tx.named('hosted_code.orgs_to_settle')<{ id: string }>`
      select distinct r.org_id as id from repositories r join organizations o on o.id = r.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        left join hosted_code_indexes h on h.org_id = r.org_id and h.repository_id = r.id where (r.removed_at is null) = (h.repository_id is null)
      union select p.org_id from own_machine_pools p join organizations o on o.id = p.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        where p.updated_at >= ${since} or p.removed_at >= ${since}`,
    { name: 'hosted_code.orgs_to_settle' },
  )).map((r) => r.id)

/** Organisations that have rows, and those that have machines. */
export const orgsWithIndexes = async (db: Db): Promise<{ indexed: string[]; machines: string[] }> =>
  db.system(
    'code_index.hosted',
    async (tx) => {
      const rows = await tx.named('hosted_code.orgs')<{ id: string; indexed: boolean }>`
        select distinct h.org_id as id, true as indexed from hosted_code_indexes h join organizations o on o.id = h.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
        union all select distinct w.org_id, false from workspaces w where w.kind = 'code_index' and w.desired_state <> 'deleted' and w.state <> 'deleted'`
      return { indexed: rows.filter((r) => r.indexed).map((r) => r.id), machines: rows.filter((r) => !r.indexed).map((r) => r.id) }
    },
    { name: 'hosted_code.orgs' },
  )

/** Bytes that no row names any more, because the repository went with everything of it. Older than an hour, so none of a transaction that has not ended. */
export const filesOfNobody = (db: Db, before: Date, limit: number): Promise<Array<{ orgId: string; id: string }>> =>
  db.system(
    'code_index.hosted',
    (tx) => tx.named('hosted_code.files_of_nobody')<{ orgId: string; id: string }>`
      select o.org_id as "orgId", o.id from objects o where o.class = 'code_index' and o.state = 'ready' and o.created_at < ${before} and not exists (select 1 from hosted_code_files f where f.object_id = o.id)
      order by o.created_at limit ${limit}`,
    { name: 'hosted_code.files_of_nobody' },
  )

/** An index whose bytes are gone (a restore of the database alone) is made again. */
export async function askForLost(tx: OrgTx, at: Date): Promise<number> {
  const rows = await tx.named('hosted_code.lost')`
    update hosted_code_indexes h set due_at = ${at}, wanted_at = coalesce(h.wanted_at, ${at}), changed_at = ${at} where h.org_id = ${tx.orgId} and h.ask is null and h.state = 'ready' and h.due_at is null
      and not exists (select 1 from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id and f.kind = 'index' and f.object_id is not null) returning 1`
  return rows.length
}

/** After a release reads code in another way, the files of before are answered from until there are new ones. `madeBefore`: a machine may still be of the release before. */
export async function askForOlder(tx: OrgTx, version: number, at: Date, madeBefore: Date): Promise<number> {
  const rows = await tx.named('hosted_code.older')`
    update hosted_code_indexes h set due_at = ${at}, wanted_at = coalesce(h.wanted_at, ${at}), changed_at = ${at} where h.org_id = ${tx.orgId} and h.ask is null and h.state = 'ready' and h.due_at is null
      and exists (select 1 from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id and f.kind = 'index' and f.version < ${version} and f.built_at < ${madeBefore}) returning 1`
  return rows.length
}

/** A file that is there and that no program here can open is made again, when it was made before `madeBefore`. */
export async function askAgain(tx: OrgTx, { repositoryId, objectId }: Pick<HostedFile, 'repositoryId' | 'objectId'>, at: Date, madeBefore: Date): Promise<void> {
  await tx.named('hosted_code.again')`
    update hosted_code_indexes h set due_at = ${at}, wanted_at = coalesce(h.wanted_at, ${at}), changed_at = ${at}
    where h.org_id = ${tx.orgId} and h.repository_id = ${repositoryId} and h.ask is null and h.state = 'ready' and h.due_at is null
      and exists (select 1 from hosted_code_files f where f.org_id = h.org_id and f.repository_id = h.repository_id and f.object_id = ${objectId} and f.built_at < ${madeBefore})`
}

// ---- the work ----

export interface HostedPlace {
  orgId: string
  repositoryId: string
}

/** Rows whose time has come and that nobody has, over all organisations, oldest first. */
export const dueRows = (db: Db, at: Date, limit = 100): Promise<HostedPlace[]> =>
  db.system(
    'code_index.hosted',
    (tx) => tx.named('hosted_code.due')<HostedPlace>`
      select h.org_id as "orgId", h.repository_id as "repositoryId" from hosted_code_indexes h join organizations o on o.id = h.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
      where h.due_at <= ${at} and (h.claimed_until is null or h.claimed_until < ${at}) order by h.due_at limit ${limit}`,
    { name: 'hosted_code.due' },
  )

export class ClaimLostError extends Error {
  override name = 'ClaimLostError'
}

/** The row for this process alone, until `ms` have passed. Null: it is not due any more, or somebody has it. */
export async function claimRow(tx: OrgTx, repositoryId: string, at: Date, ms: number): Promise<{ row: HostedRow; claim: string } | null> {
  const claim = crypto.randomUUID()
  const [row] = await tx.named('hosted_code.claim')<HostedRow>`
    update hosted_code_indexes set claim = ${claim}, claimed_until = ${new Date(at.getTime() + ms)}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and due_at <= ${at} and (claimed_until is null or claimed_until < ${at}) returning ${COLUMNS(tx)}`
  return row ? { row, claim } : null
}

/** Notes the parts that are on their way into the storage, so that whoever takes the row from a worker that was killed can drop them. */
export async function keepUpload(tx: OrgTx, repositoryId: string, claim: string, upload: { uploadId: string; objectId: string }, until: Date): Promise<void> {
  const rows = await tx.named('hosted_code.upload_keep')`
    update hosted_code_indexes set upload_id = ${upload.uploadId}, upload_object_id = ${upload.objectId}, claimed_until = ${until}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and claim = ${claim} returning 1`
  if (rows.length === 0) throw new ClaimLostError('another worker has this index')
}

export async function keepClaim(tx: OrgTx, repositoryId: string, claim: string, until: Date): Promise<void> {
  const rows = await tx.named('hosted_code.claim_keep')`
    update hosted_code_indexes set claimed_until = ${until} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and claim = ${claim} returning 1`
  if (rows.length === 0) throw new ClaimLostError('another worker has this index')
}

export type HostedChanges = Partial<Omit<HostedRow, 'repositoryId' | 'choice' | 'changedAt' | 'dueAt' | 'wantedCommit' | 'wantedAt'>>

/**
 * Stores a step and gives the row back. `dueAt`: a moment, or null for "when something is wanted": at once when a push came meanwhile, but not sooner than
 * `BETWEEN_BUILDS_MS` after the last build. `takesWanted`: this step begins with the newest push. `givesBack`: the build failed, so what it was for is wanted again.
 * `has`: the commit that is stored now; the push of it, when it came while the machine was at work, has been answered with it.
 */
export async function saveRow(
  tx: OrgTx,
  { row, claim }: { row: HostedRow; claim: string },
  changes: HostedChanges,
  dueAt: Date | null,
  at: Date,
  more: { takesWanted?: true; givesBack?: true; has?: string } = {},
): Promise<void> {
  const n = { ...row, ...changes }
  const isAnswered = tx.fragment`(${more.takesWanted === true} or (${more.has ?? null}::text is not null and h.wanted_commit = ${more.has ?? null}::text))`
  const rows = await tx.named('hosted_code.save')`
    update hosted_code_indexes h set state = ${n.state}, doing = ${n.doing}, step = ${n.step}, ask = ${n.ask}, begun_at = ${n.begunAt}, heard_at = ${n.heardAt}, workspace_id = ${n.workspaceId}, upload_id = ${n.uploadId}, upload_object_id = ${n.uploadObjectId},
      tries = ${n.tries}, error = ${n.error}, graph_error = ${n.graphError}, building_commit = ${n.buildingCommit}, building_at = ${n.buildingAt}, claim = null, claimed_until = null, changed_at = ${at},
      wanted_commit = case when ${isAnswered} then null when ${more.givesBack === true} then coalesce(h.wanted_commit, ${row.buildingCommit}) else h.wanted_commit end,
      wanted_at = case when ${isAnswered} then null when ${more.givesBack === true} then least(h.wanted_at, ${row.buildingAt}) else h.wanted_at end,
      due_at = case when ${dueAt !== null} then ${dueAt}::timestamptz when h.wanted_at is not null then greatest(${at}::timestamptz, ${betweenBuilds(tx)}) end
    where h.org_id = ${tx.orgId} and h.repository_id = ${row.repositoryId} and h.claim = ${claim} returning 1`
  if (rows.length === 0) throw new ClaimLostError('another worker has this index')
}

/** Puts a new file in the place of the one before, which is answered. The claim must still hold: two builds never store both. */
export async function putFile(tx: OrgTx, { row, claim }: { row: HostedRow; claim: string }, file: Omit<HostedFile, 'repositoryId'>): Promise<{ objectId: string | null; commit: string } | null> {
  const [held] = await tx.named('hosted_code.file_lock')`select 1 from hosted_code_indexes where org_id = ${tx.orgId} and repository_id = ${row.repositoryId} and claim = ${claim} for update`
  if (!held) throw new ClaimLostError('another worker has this index')
  const [before] = await tx.named('hosted_code.file_before')<{ objectId: string | null; commit: string }>`
    select object_id as "objectId", commit_sha as commit from hosted_code_files where org_id = ${tx.orgId} and repository_id = ${row.repositoryId} and kind = ${file.kind}`
  await tx.named('hosted_code.file_put')`
    insert into hosted_code_files as f (org_id, repository_id, kind, object_id, key_encrypted, commit_sha, version, files, files_total, bytes, pushed_at, built_at)
    values (${tx.orgId}, ${row.repositoryId}, ${file.kind}, ${file.objectId}, ${file.keyEncrypted}, ${file.commit}, ${file.version}, ${file.files}, ${file.filesTotal}, ${file.bytes}, ${file.pushedAt}, ${file.builtAt})
    on conflict (org_id, repository_id, kind) do update set object_id = excluded.object_id, key_encrypted = excluded.key_encrypted, commit_sha = excluded.commit_sha, version = excluded.version,
      files = excluded.files, files_total = excluded.files_total, bytes = excluded.bytes, pushed_at = excluded.pushed_at, built_at = excluded.built_at`
  return before ?? null
}

/** How many builds the machine has at work now. */
export async function atWorkIn(tx: OrgTx, workspaceId: string): Promise<number> {
  const [row] = await tx.named('hosted_code.at_work')<{ n: number }>`select count(*)::int as n from hosted_code_indexes where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and ask is not null`
  return row?.n ?? 0
}

/** Whether something is to be done in the organisation before `until`. */
export async function hasWork(tx: OrgTx, until: Date): Promise<boolean> {
  const rows = await tx.named('hosted_code.has_work')`select 1 from hosted_code_indexes where org_id = ${tx.orgId} and (ask is not null or due_at < ${until}) limit 1`
  return rows.length > 0
}

/** The one that waits longest is looked at now: a place in the machine is free. */
export async function callNext(tx: OrgTx, at: Date): Promise<void> {
  await tx.named('hosted_code.next')`
    update hosted_code_indexes set due_at = ${at} where org_id = ${tx.orgId} and repository_id = any(array(
      select repository_id from hosted_code_indexes where org_id = ${tx.orgId} and state = 'waiting' and step = 'place' and ask is null and claim is null and due_at > ${at}
      order by coalesce(wanted_at, changed_at), repository_id limit 1 for update skip locked))`
}
