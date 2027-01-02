/**
 * The GitHub module's rows (migration 0010_git_github.sql): installations, repositories, webhook deliveries and
 * install attempts. Organisation rows go through `Db.withOrg`; the attempt of the person on the callback through
 * `Db.withUser`; cross-organisation reads through the system tasks of apps/platform-api/src/SYSTEM_DB_USES.md
 * (`git.installation.attach`, `webhook.route`, `git.sync`, `retention.sweep`).
 */
import { sqlState, type Db, type OrgTx, type Tx } from '@nexgile/db'
import type { GitEvent } from '../event-bus.ts'
import type { ReadLimit } from '../../repository-rights/service.ts'
import { tellMainBranch } from '../main-branch-queue.ts'
import { askToReadAgain } from '../read-again-queue.ts'
import { tellRenamed, type EarlierName } from '../renamed.ts'
import { holdsWords } from '../../../text-search/looked-for.ts'

export type GitProviderName = 'github'

export interface InstallationRow {
  id: string
  orgId: string
  provider: string
  externalId: string
  accountLogin: string
  accountType: string
  repositorySelection: 'all' | 'selected' | null
  permissions: Record<string, string>
  suspendedAt: Date | null
  installedBy: string | null
  createdAt: Date
  removedAt: Date | null
}

export interface RepositoryRow {
  id: string
  orgId: string
  installationId: string
  provider: string
  externalId: string
  fullName: string
  defaultBranch: string | null
  private: boolean
  archived: boolean
  htmlUrl: string
  cloneUrl: string
  pushedAt: Date | null
  syncedAt: Date
  removedAt: Date | null
  /** A token connection's push right for this repository (PLT-06); null: from the installation. */
  canPush: boolean | null
}

/** A repository as GitHub describes it (the fields this module keeps). */
export interface GitHubRepoInput {
  externalId: string
  fullName: string
  defaultBranch: string | null
  private: boolean
  archived: boolean
  htmlUrl: string
  cloneUrl: string
  pushedAt: string | null
}

const date = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)))

function installationOf(r: Record<string, unknown>): InstallationRow {
  return {
    id: r.id as string,
    orgId: r.org_id as string,
    provider: r.provider as string,
    externalId: r.external_id as string,
    accountLogin: r.account_login as string,
    accountType: r.account_type as string,
    repositorySelection: (r.repository_selection as 'all' | 'selected' | null) ?? null,
    permissions: (typeof r.permissions === 'string' ? JSON.parse(r.permissions) : (r.permissions ?? {})) as Record<string, string>,
    suspendedAt: date(r.suspended_at),
    installedBy: (r.installed_by as string | null) ?? null,
    createdAt: date(r.created_at)!,
    removedAt: date(r.removed_at),
  }
}

function repositoryOf(r: Record<string, unknown>): RepositoryRow {
  return {
    id: r.id as string,
    orgId: r.org_id as string,
    installationId: r.installation_id as string,
    provider: r.provider as string,
    externalId: r.external_id as string,
    fullName: r.full_name as string,
    defaultBranch: (r.default_branch as string | null) ?? null,
    private: r.private as boolean,
    archived: r.archived as boolean,
    htmlUrl: r.html_url as string,
    cloneUrl: r.clone_url as string,
    pushedAt: date(r.pushed_at),
    syncedAt: date(r.synced_at)!,
    removedAt: date(r.removed_at),
    canPush: (r.can_push as boolean | null | undefined) ?? null,
  }
}

/** The installation is attached to another organisation (or a concurrent attach won the unique index). */
export class AlreadyAttachedError extends Error {
  constructor() {
    super('the installation is attached to another organisation')
    this.name = 'AlreadyAttachedError'
  }
}

// ─── installations ─────────────────────────────────────────────────────────────

/** The row that holds the organisation's imports (DBR-1.2, RPO-17) is no connection to a host: it is not found here. */
export async function getInstallation(tx: OrgTx, id: string): Promise<InstallationRow | null> {
  const rows = await tx.named('git.installation.get')`select * from git_installations where id = ${id} and provider <> 'import'`
  return rows[0] ? installationOf(rows[0]) : null
}

/** Attached installations of the organisation, oldest first. */
export async function listInstallations(tx: OrgTx): Promise<InstallationRow[]> {
  const rows = await tx.named('git.installations.list')`select * from git_installations where removed_at is null and provider <> 'import' order by created_at, id`
  return rows.map(installationOf)
}

/**
 * The organisation an installation is attached to now, across organisations (system task `git.installation.attach`:
 * the check reads only `org_id` and `id`), or null.
 */
export async function attachedOrgOf(db: Db, provider: string, externalId: string): Promise<{ orgId: string; id: string } | null> {
  const rows = await db.system(
    'git.installation.attach',
    (tx) => tx.named('git.installation.attached_org')`select org_id, id from git_installations where provider = ${provider} and external_id = ${externalId} and removed_at is null`,
    { name: 'git.installation.attached_org' },
  )
  return rows[0] ? { orgId: rows[0].org_id as string, id: rows[0].id as string } : null
}

/**
 * The attached installation of a GitHub id, for routing a webhook (system task `webhook.route`), or null. With
 * `includeRemoved`, the most recently removed row when none is attached (a retried `installation.deleted`).
 */
export async function installationForWebhook(db: Db, provider: string, externalId: string, opts: { includeRemoved?: boolean } = {}): Promise<InstallationRow | null> {
  const rows = await db.system(
    'webhook.route',
    (tx) => tx.named('git.installation.route')`
      select * from git_installations where provider = ${provider} and external_id = ${externalId}
        and (${opts.includeRemoved === true} or removed_at is null)
      order by removed_at is null desc, removed_at desc limit 1`,
    { name: 'git.installation.route' },
  )
  return rows[0] ? installationOf(rows[0]) : null
}

/**
 * Every attached, unsuspended installation of these providers (system task `git.sync`, the 6-hourly safety-net syncs):
 * ids only. GitHub's sync by default; PLT-06's token connections have their own.
 */
export async function allAttachedInstallations(db: Db, providers: readonly string[] = ['github']): Promise<Array<{ orgId: string; id: string }>> {
  const list = `{${providers.filter((p) => /^[a-z_]+$/.test(p)).join(',')}}`
  const rows = await db.system(
    'git.sync',
    (tx) => tx.named('git.installations.all')`
      select org_id, id from git_installations where removed_at is null and suspended_at is null and provider = any(${list}::text[]) order by org_id, id`,
    { name: 'git.installations.all' },
  )
  return rows.map((r) => ({ orgId: r.org_id as string, id: r.id as string }))
}

export interface AttachInput {
  provider: GitProviderName
  externalId: string
  accountLogin: string
  accountType: string
  repositorySelection: 'all' | 'selected' | null
  permissions: Record<string, string>
  suspendedAt: Date | null
  installedBy: string
  now: Date
}

/**
 * Attaches the installation to `tx`'s organisation: brings back this organisation's detached row (keeping its id and
 * repositories) or inserts a new one. Throws `AlreadyAttachedError` when another organisation holds it, including a
 * concurrent attach (unique violation 23505 on the attached-rows index, which RLS does not hide).
 */
export async function attachInstallation(tx: OrgTx, input: AttachInput): Promise<{ installation: InstallationRow; reattached: boolean; refreshed: boolean }> {
  const own = await tx.named('git.installation.own')`
    select * from git_installations where provider = ${input.provider} and external_id = ${input.externalId}
    order by removed_at is null desc, created_at desc limit 1 for update`
  if (own[0]) {
    const before = installationOf(own[0])
    const rows = await tx.named('git.installation.reattach')`
      update git_installations set account_login = ${input.accountLogin}, account_type = ${input.accountType},
        repository_selection = ${input.repositorySelection}, permissions = ${input.permissions}::jsonb,
        suspended_at = ${input.suspendedAt}, installed_by = ${input.installedBy}, updated_at = ${input.now}, removed_at = null
      where id = ${before.id} returning *`
    return { installation: installationOf(rows[0]!), reattached: before.removedAt !== null, refreshed: before.removedAt === null }
  }
  const id = Bun.randomUUIDv7()
  try {
    const rows = await tx.named('git.installation.insert')`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, suspended_at, installed_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${input.provider}, ${input.externalId}, ${input.accountLogin}, ${input.accountType}, ${input.repositorySelection},
        ${input.permissions}::jsonb, ${input.suspendedAt}, ${input.installedBy}, ${input.now}, ${input.now})
      returning *`
    return { installation: installationOf(rows[0]!), reattached: false, refreshed: false }
  } catch (err) {
    if (sqlState(err) === '23505' || sqlState((err as { cause?: unknown }).cause) === '23505') throw new AlreadyAttachedError()
    throw err
  }
}

/**
 * Marks the installation and its repositories removed, once: a second call (a retried job) changes nothing and
 * answers the same `removedAt` and repositories, with `first: false`.
 */
export async function removeInstallation(tx: OrgTx, id: string, at: Date): Promise<{ removedAt: Date; repositoryIds: string[]; first: boolean } | null> {
  const cur = await tx.named('git.installation.lock')`select removed_at from git_installations where id = ${id} for update`
  if (!cur[0]) return null
  const first = cur[0].removed_at === null
  const removedAt = first ? at : date(cur[0].removed_at)!
  if (first) await tx.named('git.installation.remove')`update git_installations set removed_at = ${removedAt}, updated_at = ${at} where id = ${id}`
  await tx.named('git.repositories.remove_all')`update repositories set removed_at = ${removedAt} where installation_id = ${id} and removed_at is null`
  return { removedAt, repositoryIds: await removedRepositoryIds(tx, id, removedAt), first }
}

/** The installation's repositories marked removed at exactly `removedAt` (one removal: the hooks job reads them). */
export async function removedRepositoryIds(tx: OrgTx, installationId: string, removedAt: Date): Promise<string[]> {
  const rows = await tx.named('git.repositories.removed_at')`select id from repositories where installation_id = ${installationId} and removed_at = ${removedAt} order by id`
  return rows.map((r) => r.id as string)
}

/**
 * Claims the installation's sync slot for a person's sync request: at most one every `minSeconds`, across every API
 * instance (the update locks the row). Answers when the next request may come when the slot is taken.
 */
export async function claimSyncRequest(tx: OrgTx, id: string, at: Date, minSeconds: number): Promise<{ claimed: true } | { claimed: false; retryAt: Date }> {
  const rows = await tx.named('git.installation.claim_sync')`
    update git_installations set sync_requested_at = ${at}
    where id = ${id} and removed_at is null
      and (sync_requested_at is null or sync_requested_at <= ${at}::timestamptz - make_interval(secs => ${minSeconds}))
    returning id`
  if (rows.length > 0) return { claimed: true }
  const cur = await tx.named('git.installation.sync_requested_at')`select sync_requested_at from git_installations where id = ${id}`
  const last = date(cur[0]?.sync_requested_at ?? null) ?? at
  return { claimed: false, retryAt: new Date(last.getTime() + minSeconds * 1000) }
}

/** Suspends or unsuspends an attached installation. False when it was already in that state (a retried job) or is removed. */
export async function setInstallationSuspended(tx: OrgTx, id: string, suspendedAt: Date | null, at: Date): Promise<boolean> {
  const rows = await tx.named('git.installation.suspend')`
    update git_installations set suspended_at = ${suspendedAt}, updated_at = ${at}
    where id = ${id} and removed_at is null and (suspended_at is null) <> (${suspendedAt}::timestamptz is null) returning id`
  return rows.length > 0
}

export async function updateInstallationDetails(
  tx: OrgTx,
  id: string,
  fields: { permissions?: Record<string, string>; repositorySelection?: 'all' | 'selected' | null; accountLogin?: string },
  at: Date,
): Promise<void> {
  const cur = await getInstallation(tx, id)
  if (!cur) return
  await tx.named('git.installation.update')`
    update git_installations set permissions = ${fields.permissions ?? cur.permissions}::jsonb,
      repository_selection = ${fields.repositorySelection === undefined ? cur.repositorySelection : fields.repositorySelection},
      account_login = ${fields.accountLogin ?? cur.accountLogin}, updated_at = ${at}
    where id = ${id}`
}

// ─── repositories ──────────────────────────────────────────────────────────────

export interface RepositoryListOptions {
  query?: string
  installationId?: string
  /** Of this host. */
  provider?: string
  limit: number
  /** CTL-5: only what the person may read at the Git host; null or absent: every one. */
  readable?: ReadLimit | null
  /** The `[pushedAt or null, id]` of the last item of the previous page. */
  after?: { pushedAt: string | null; id: string }
}

/** Repositories of Git hosts, not removed (an import is listed by its project only, DBR-1.2, RPO-17), newest push first (never-pushed ones last), then by id. One more than `limit` is read. */
export async function listRepositories(tx: OrgTx, opts: RepositoryListOptions): Promise<RepositoryRow[]> {
  const afterTime = opts.after ? (opts.after.pushedAt ?? '-infinity') : null
  const afterId = opts.after?.id ?? null
  const rows = await tx.named('git.repositories.list')`
    select r.* from repositories r
    where removed_at is null and provider <> 'import' ${opts.readable ? tx.fragment`and ${opts.readable.mayRead(tx)}` : tx.fragment``}
      and (${opts.installationId ?? null}::uuid is null or installation_id = ${opts.installationId ?? null}::uuid)
      and (${opts.provider ?? null}::text is null or provider = ${opts.provider ?? null}::text)
      and ${holdsWords(tx, tx.fragment`full_name`, opts.query)}
      and (${afterTime}::timestamptz is null
           or (coalesce(pushed_at, '-infinity'::timestamptz), id) < (${afterTime}::timestamptz, ${afterId}::uuid))
    order by coalesce(pushed_at, '-infinity'::timestamptz) desc, id desc
    limit ${opts.limit + 1}`
  return rows.map(repositoryOf)
}

export async function getRepository(tx: OrgTx, id: string): Promise<RepositoryRow | null> {
  const rows = await tx.named('git.repository.get')`select * from repositories where id = ${id}`
  return rows[0] ? repositoryOf(rows[0]) : null
}

/** The organisation's repositories with these ids (removed ones included, so callers can say why). */
export async function repositoriesByIds(tx: OrgTx, ids: readonly string[]): Promise<RepositoryRow[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('git.repositories.by_ids')`
    select r.* from repositories r where r.id = any(array(select distinct x.id::uuid from jsonb_array_elements_text((${{ ids }}::jsonb)->'ids') as x(id)))`
  return rows.map(repositoryOf)
}

/** The repository row of a GitHub repository id in this organisation, attached or not. */
export async function repositoryByExternalId(tx: OrgTx, provider: string, externalId: string): Promise<RepositoryRow | null> {
  const rows = await tx.named('git.repository.by_external')`select * from repositories where provider = ${provider} and external_id = ${externalId}`
  return rows[0] ? repositoryOf(rows[0]) : null
}

/**
 * Inserts or updates the installation's repositories as GitHub describes them (a repository that was removed comes
 * back). Returns how many rows were added and how many changed (rows whose fields are the same count as neither).
 * A host whose list does not say when a repository was pushed to (Azure DevOps, a Git server) gives none: the time a
 * webhook or the look reported (repository-heads.ts) stays then.
 *
 * `at` is when the host was asked, or when its event was received: a row that was changed or removed after it is left as it is.
 *
 * What the project knows of the code is read again (read-again.ts) for a repository that comes back, that has another default branch, or, on
 * GitHub, that was pushed to since the last push the App told of. What was kept with a name or an address follows another one (renamed.ts), and what was kept with the
 * name of the default branch too (main-branch.ts).
 */
export async function upsertRepositories(tx: OrgTx, installationId: string, provider: string, repos: readonly GitHubRepoInput[], at: Date): Promise<{ added: number; updated: number; ids: string[] }> {
  if (repos.length === 0) return { added: 0, updated: 0, ids: [] }
  const rows = repos.map((r) => ({
    id: Bun.randomUUIDv7(),
    external_id: r.externalId,
    full_name: r.fullName,
    default_branch: r.defaultBranch,
    private: r.private,
    archived: r.archived,
    html_url: r.htmlUrl,
    clone_url: r.cloneUrl,
    pushed_at: r.pushedAt,
  }))
  const out = await tx.named('git.repositories.upsert')`
    with input as (
      select * from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as v(id uuid, external_id text, full_name text, default_branch text,
        private boolean, archived boolean, html_url text, clone_url text, pushed_at timestamptz)
    ), old as (
      select r.external_id, r.full_name, r.default_branch, r.private, r.archived, r.html_url, r.clone_url, r.pushed_at, r.removed_at, r.installation_id
      from repositories r join input i on r.external_id = i.external_id and r.provider = ${provider}
    )
    insert into repositories as t (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, pushed_at, synced_at)
    select i.id, ${tx.orgId}, ${installationId}, ${provider}, i.external_id, i.full_name, i.default_branch, i.private, i.archived, i.html_url, i.clone_url, i.pushed_at, ${at}
    from input i
    on conflict (provider, external_id, org_id) do update set
      installation_id = excluded.installation_id, full_name = excluded.full_name, default_branch = coalesce(excluded.default_branch, t.default_branch),
      private = excluded.private, archived = excluded.archived, html_url = excluded.html_url, clone_url = excluded.clone_url,
      pushed_at = coalesce(excluded.pushed_at, t.pushed_at), synced_at = excluded.synced_at, removed_at = null,
      earlier_branch = case when excluded.default_branch <> t.default_branch then t.default_branch else t.earlier_branch end,
      earlier_branch_until = case when excluded.default_branch <> t.default_branch then excluded.synced_at else t.earlier_branch_until end
      where greatest(t.synced_at, t.removed_at) <= excluded.synced_at
    returning t.id, t.external_id, (xmax = 0) as inserted,
      exists (select 1 from old o where o.external_id = t.external_id and (o.full_name, o.default_branch, o.private, o.archived, o.html_url, o.clone_url, o.pushed_at, o.installation_id)
        is not distinct from (t.full_name, t.default_branch, t.private, t.archived, t.html_url, t.clone_url, t.pushed_at, t.installation_id) and o.removed_at is null) as same,
      exists (select 1 from old o where o.external_id = t.external_id
        and (o.removed_at is not null or o.default_branch <> t.default_branch or (${provider} = 'github' and o.pushed_at < t.pushed_at))) as "codeMoved",
      (select json_build_object('id', t.id, 'fullName', o.full_name, 'htmlUrl', o.html_url) from old o
        where o.external_id = t.external_id and (o.full_name, o.html_url) is distinct from (t.full_name, t.html_url)) as "earlier",
      (select o.default_branch from old o where o.external_id = t.external_id and o.default_branch <> t.default_branch) as "earlierBranch"`
  let added = 0
  let updated = 0
  for (const r of out) {
    if (r.inserted) added += 1
    else if (!r.same) updated += 1
  }
  await askToReadAgain(tx, out.filter((r) => r.codeMoved).map((r) => r.id as string), at)
  await tellRenamed(tx, out.flatMap((r) => (r.earlier ? [r.earlier as EarlierName] : [])), at)
  await tellMainBranch(tx, out.flatMap((r) => (r.earlierBranch ? [{ id: r.id as string, branch: r.earlierBranch as string }] : [])), at)
  return { added, updated, ids: out.map((r) => r.id as string) }
}

/**
 * Marks the installation's repositories that are not in `keep` (GitHub ids) removed, as far as nothing newer than `at`, when the
 * host was asked, is known of them. Returns their ids.
 */
export async function removeMissingRepositories(tx: OrgTx, installationId: string, keep: readonly string[], at: Date): Promise<string[]> {
  const rows = await tx.named('git.repositories.remove_missing')`
    update repositories set removed_at = ${at}
    where installation_id = ${installationId} and removed_at is null and synced_at <= ${at}
      and not (external_id = any (select jsonb_array_elements_text((${{ keep }}::jsonb)->'keep')))
    returning id`
  return rows.map((r) => r.id as string)
}

/**
 * Marks these repositories (GitHub ids) of the installation removed at `at`. Returns the ones marked now (those
 * already removed keep their time, and those that came back after it stay).
 */
export async function removeRepositories(tx: OrgTx, installationId: string, externalIds: readonly string[], at: Date): Promise<string[]> {
  if (externalIds.length === 0) return []
  const rows = await tx.named('git.repositories.remove_some')`
    update repositories set removed_at = ${at}
    where installation_id = ${installationId} and removed_at is null and synced_at <= ${at}
      and external_id = any (select jsonb_array_elements_text((${{ ids: externalIds }}::jsonb)->'ids'))
    returning id`
  return rows.map((r) => r.id as string)
}

/**
 * Keeps what a `repository.*` event says about its repository at `at`, when it was received. Each of these events has the whole
 * repository, and several are worked on at the same time and in any order: one that is older than what the row knows changes
 * nothing, and none brings a repository back that was removed meanwhile. Another default branch is read (read-again.ts), and what was
 * kept with the name follows another one (renamed.ts).
 */
export async function updateRepository(
  tx: OrgTx,
  provider: string,
  externalId: string,
  now: Pick<GitHubRepoInput, 'fullName' | 'defaultBranch' | 'private' | 'archived' | 'htmlUrl' | 'cloneUrl'>,
  at: Date,
): Promise<void> {
  const [row] = await tx.named('git.repository.update')<{ id: string; isOther: boolean | null; branch: string; fullName: string; htmlUrl: string }>`
    update repositories r set full_name = ${now.fullName}, default_branch = coalesce(${now.defaultBranch}::text, r.default_branch), private = ${now.private}, archived = ${now.archived},
      html_url = ${now.htmlUrl}, clone_url = ${now.cloneUrl}, synced_at = ${at},
      earlier_branch = case when before.default_branch <> ${now.defaultBranch}::text then before.default_branch else r.earlier_branch end,
      earlier_branch_until = case when before.default_branch <> ${now.defaultBranch}::text then ${at}::timestamptz else r.earlier_branch_until end
    from (select id, default_branch, full_name, html_url from repositories where org_id = ${tx.orgId} and provider = ${provider} and external_id = ${externalId} for update) before
    where r.org_id = ${tx.orgId} and r.id = before.id and r.synced_at <= ${at}
    returning r.id, before.default_branch <> r.default_branch as "isOther", before.default_branch as branch, before.full_name as "fullName", before.html_url as "htmlUrl"`
  if (row?.isOther) {
    await askToReadAgain(tx, [row.id], at)
    await tellMainBranch(tx, [row], at)
  }
  if (row && (row.fullName !== now.fullName || row.htmlUrl !== now.htmlUrl)) await tellRenamed(tx, [{ id: row.id, fullName: row.fullName, htmlUrl: row.htmlUrl }], at)
}

/** The time of the last push to a repository, from a webhook: never an earlier one than the row has. */
export async function keepPushedAt(tx: OrgTx, repositoryId: string, pushedAt: string): Promise<void> {
  await tx.named('git.repository.pushed')`update repositories set pushed_at = greatest(pushed_at, ${pushedAt}::timestamptz) where id = ${repositoryId}`
}

// ─── install attempts ──────────────────────────────────────────────────────────

export async function createAttempt(tx: OrgTx, stateHash: Uint8Array, userId: string, createdAt: Date, expiresAt: Date, teamAccount?: string): Promise<void> {
  if (teamAccount) {
    await tx.named('git.attempt.reconnect')`
      insert into git_install_attempts (state_hash, org_id, user_id, created_at, expires_at, team_account)
      values (${stateHash}, ${tx.orgId}, ${userId}, ${createdAt}, ${expiresAt}, ${teamAccount.toLowerCase()})`
    return
  }
  await tx.named('git.attempt.create')`
    insert into git_install_attempts (state_hash, org_id, user_id, created_at, expires_at) values (${stateHash}, ${tx.orgId}, ${userId}, ${createdAt}, ${expiresAt})`
}

export interface AttemptRow {
  stateHash: Uint8Array
  teamAccount: string | null
  orgId: string
  userId: string
  createdAt: Date
  expiresAt: Date
  consumedAt: Date | null
}

function attemptOf(r: Record<string, unknown>): AttemptRow {
  return {
    stateHash: new Uint8Array(r.state_hash as Uint8Array),
    teamAccount: (r.team_account as string | null) ?? null,
    orgId: r.org_id as string,
    userId: r.user_id as string,
    createdAt: date(r.created_at)!,
    expiresAt: date(r.expires_at)!,
    consumedAt: date(r.consumed_at),
  }
}

/**
 * The person's attempt with this state hash, or (no state) their unconsumed attempts younger than `since`. Read
 * through `Db.withUser`, so another person's attempt is never visible.
 */
export async function findAttempts(tx: Tx, userId: string, stateHash: Uint8Array | null, since: Date): Promise<AttemptRow[]> {
  const rows = stateHash
    ? await tx.named('git.attempt.by_state')`select * from git_install_attempts where state_hash = ${stateHash} and user_id = ${userId}`
    : await tx.named('git.attempt.open')`
        select * from git_install_attempts where user_id = ${userId} and consumed_at is null and created_at >= ${since} order by created_at desc limit 5`
  return rows.map(attemptOf)
}

/** Marks the attempt used (in the organisation's transaction of the attach). False when it was used meanwhile. */
export async function consumeAttempt(tx: OrgTx, stateHash: Uint8Array, at: Date): Promise<boolean> {
  const rows = await tx.named('git.attempt.consume')`
    update git_install_attempts set consumed_at = ${at} where state_hash = ${stateHash} and consumed_at is null returning state_hash`
  return rows.length > 0
}

/** Deletes attempts that expired more than a day ago (system task `retention.sweep`, with the delivery cleanup). */
export async function cleanupAttempts(db: Db, before: Date): Promise<number> {
  const rows = await db.system('retention.sweep', (tx) => tx.named('git.attempts.cleanup')`delete from git_install_attempts where expires_at < ${before} returning state_hash`, {
    name: 'git.attempts.cleanup',
  })
  return rows.length
}

// ─── webhook deliveries ────────────────────────────────────────────────────────

export type DeliveryStatus = 'queued' | 'running' | 'done' | 'ignored' | 'failed' | 'dead'

export interface DeliveryInput {
  /** PLT-06 stores GitLab's deliveries in the same table, RPO-3.3 Azure DevOps'. */
  provider: GitEvent['provider']
  deliveryId: string
  event: string
  action: string | null
  installationExternalId: string | null
  payload: unknown
  receivedAt: Date
}

/**
 * Stores a delivery: `new` (inserted, attempts 1), `requeued` (it was failed or dead: queued again with the new body,
 * attempts + 1), or `duplicate` (queued, running, done or ignored: nothing changes, no job). System task
 * `webhook.route`; `enqueue` runs in its transaction for `new` and `requeued`.
 */
export async function recordDelivery(
  db: Db,
  input: DeliveryInput,
  /** Enqueues the job in the same transaction, so a stored delivery always has its job. */
  enqueue: (tx: Tx, attempts: number) => Promise<void>,
): Promise<{ outcome: 'new' | 'requeued' | 'duplicate'; attempts: number }> {
  return db.system(
    'webhook.route',
    async (tx) => {
      const inserted = await tx.named('git.delivery.insert')`
        insert into webhook_deliveries (provider, delivery_id, event, action, installation_external_id, received_at, status, attempts, payload)
        values (${input.provider}, ${input.deliveryId}, ${input.event}, ${input.action}, ${input.installationExternalId}, ${input.receivedAt}, 'queued', 1, ${{ body: input.payload }}::jsonb -> 'body')
        on conflict (provider, delivery_id) do nothing
        returning attempts`
      if (inserted[0]) {
        await enqueue(tx, 1)
        return { outcome: 'new' as const, attempts: 1 }
      }
      const requeued = await tx.named('git.delivery.requeue')`
        update webhook_deliveries set status = 'queued', attempts = attempts + 1, last_error = null, event = ${input.event}, action = ${input.action},
          installation_external_id = ${input.installationExternalId}, payload = ${{ body: input.payload }}::jsonb -> 'body'
        where provider = ${input.provider} and delivery_id = ${input.deliveryId} and status in ('failed', 'dead')
        returning attempts`
      if (requeued[0]) {
        await enqueue(tx, requeued[0].attempts as number)
        return { outcome: 'requeued' as const, attempts: requeued[0].attempts as number }
      }
      const cur = await tx.named('git.delivery.get')`select attempts from webhook_deliveries where provider = ${input.provider} and delivery_id = ${input.deliveryId}`
      return { outcome: 'duplicate' as const, attempts: (cur[0]?.attempts as number | undefined) ?? 0 }
    },
    { name: 'git.delivery.record' },
  )
}

export interface DeliveryRow {
  provider: string
  deliveryId: string
  event: string
  action: string | null
  installationExternalId: string | null
  status: DeliveryStatus
  attempts: number
  payload: unknown
  receivedAt: Date
}

/** Which of these deliveries arrived here, whatever GitHub heard as an answer (system task `webhook.route`); one whose job ended dead did not. */
export async function deliveriesArrived(db: Db, provider: string, deliveryIds: readonly string[]): Promise<Set<string>> {
  if (deliveryIds.length === 0) return new Set()
  const rows = await db.system(
    'webhook.route',
    (tx) => tx.named('git.deliveries.arrived')<{ id: string }>`
      select delivery_id as id from webhook_deliveries
      where provider = ${provider} and status <> 'dead' and delivery_id in (select jsonb_array_elements_text((${{ ids: deliveryIds }}::jsonb) -> 'ids'))`,
    { name: 'git.deliveries.arrived' },
  )
  return new Set(rows.map((r) => r.id))
}

/** When the last run of a platform job that ended well was over (system task `webhook.route`), or null: finished jobs are kept for some days. */
export async function lastRunOf(db: Db, kind: string): Promise<Date | null> {
  const [row] = await db.system('webhook.route', (tx) => tx.named('git.deliveries.last_run')<{ at: Date | null }>`select max(finished_at) as at from jobs where kind = ${kind} and status = 'done'`, {
    name: 'git.deliveries.last_run',
  })
  return date(row?.at ?? null)
}

/** The delivery, marked running (system task `webhook.route`), or null when it is gone or already finished. */
export async function startDelivery(db: Db, provider: string, deliveryId: string): Promise<DeliveryRow | null> {
  const rows = await db.system(
    'webhook.route',
    (tx) => tx.named('git.delivery.start')`
      update webhook_deliveries set status = 'running'
      where provider = ${provider} and delivery_id = ${deliveryId} and status in ('queued', 'running', 'failed')
      returning provider, delivery_id, event, action, installation_external_id, status, attempts, payload, received_at`,
    { name: 'git.delivery.start' },
  )
  const r = rows[0]
  if (!r) return null
  return {
    provider: r.provider as string,
    deliveryId: r.delivery_id as string,
    event: r.event as string,
    action: (r.action as string | null) ?? null,
    installationExternalId: (r.installation_external_id as string | null) ?? null,
    status: r.status as DeliveryStatus,
    attempts: r.attempts as number,
    payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
    receivedAt: r.received_at as Date,
  }
}

/**
 * Ends the delivery: `done` or `ignored` clear the payload; `failed` keeps it for the retry; `dead` (the job's last
 * attempt) clears it. `error` is stored redacted by the caller, at most 2,000 characters.
 */
export async function finishDelivery(db: Db, provider: string, deliveryId: string, status: 'done' | 'ignored' | 'failed' | 'dead', error: string | null): Promise<void> {
  const keep = status === 'failed'
  await db.system(
    'webhook.route',
    (tx) => tx.named('git.delivery.finish')`
      update webhook_deliveries set status = ${status}, last_error = ${error === null ? null : error.slice(0, 2000)},
        payload = case when ${keep} then payload else null end
      where provider = ${provider} and delivery_id = ${deliveryId}`,
    { name: 'git.delivery.finish' },
  )
}

/** Deletes deliveries received before `before` (14 days, system task `retention.sweep`). */
export async function cleanupDeliveries(db: Db, before: Date): Promise<number> {
  const rows = await db.system('retention.sweep', (tx) => tx.named('git.deliveries.cleanup')`delete from webhook_deliveries where received_at < ${before} returning delivery_id`, {
    name: 'git.deliveries.cleanup',
  })
  return rows.length
}
