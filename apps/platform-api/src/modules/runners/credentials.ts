/**
 * Runner credentials (PLT-15 step 1): what a runner instance proves itself with.
 *
 * - Bootstrap token `nrb_<43 base64url characters>` (32 random bytes): made by PLT-07's reconciler for every start
 *   (`issueBootstrapCredential`, just before the provider's `create` or `wake`), valid 10 minutes, single use:
 *   `register` spends it in the transaction that issues the first session token.
 * - Session token `nrs_<43 characters>`: from `register` and `refresh`, valid 24 hours. `refresh` gives a new one and
 *   ends the old one 60 s later, so calls already sent with it finish.
 * - Every token is bound to one runner instance, and through it to one workspace and organisation: the request never
 *   names them. PLT-07's stop, delete and crash handling end every token of the instance (`revokeInstanceCredentials`,
 *   from `stopInstance`), so a token of instance I1 stops working once the workspace runs as I2.
 *
 * Only the SHA-256 of a token is stored (`runner_credentials.token_hash`). A token arrives before its organisation is
 * known, so `findCredential` looks the hash up with the system task `runner.auth`; everything else runs in
 * `Db.withOrg` of the credential's organisation. A token is never logged, audited or put in a job payload.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Db, OrgTx, Tx } from '@nexgile/db'
import type { RunnerAuthRefusal } from '@nexgile/platform-client/internal'

export type CredentialKind = 'bootstrap' | 'session'

export const TOKEN_PREFIX: Record<CredentialKind, string> = { bootstrap: 'nrb_', session: 'nrs_' }

/** A bootstrap token works this long after it was made. */
export const BOOTSTRAP_TTL_MS = 10 * 60_000
/** A session token works this long after it was issued. */
export const SESSION_TTL_MS = 24 * 3_600_000
/** After a refresh, the session token it replaced keeps working this long. */
export const REFRESH_OVERLAP_MS = 60_000

const TOKEN_FORMAT = /^nr[bs]_[A-Za-z0-9_-]{43}$/

/** A new token of `kind`: its prefix and 32 random bytes in base64url (43 characters). */
export function newRunnerToken(kind: CredentialKind): string {
  return `${TOKEN_PREFIX[kind]}${randomBytes(32).toString('base64url')}`
}

/** The kind a token's text says it is, or null when it is not a runner token at all. */
export function runnerTokenKind(token: string): CredentialKind | null {
  if (!TOKEN_FORMAT.test(token)) return null
  return token.startsWith(TOKEN_PREFIX.bootstrap) ? 'bootstrap' : 'session'
}

/** SHA-256 of the token: what `runner_credentials.token_hash` holds. */
export function hashRunnerToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest())
}

/** A credential as `findCredential` reads it, with the state of its runner instance. */
export interface CredentialRow {
  id: string
  orgId: string
  workspaceId: string
  /** `RunnerPrincipal.homeWorkspaceId`. */
  homeWorkspaceId: string
  runnerInstanceId: string
  kind: CredentialKind
  expiresAt: Date
  usedAt: Date | null
  revokedAt: Date | null
  /** When the runner instance stopped (null while it is active). */
  instanceStoppedAt: Date | null
  /** MCH-9: the machine of the organisation on which its workspace lies; null: our cloud. */
  ownMachineId: string | null
}

/**
 * Why `row` cannot be used now as a credential of `want`, or null when it can. A missing row, a token of the other
 * kind and a malformed token are all `token_invalid`. A stopped instance comes first (its tokens were revoked with
 * it), then a spent bootstrap token, then a revoked one, then expiry.
 */
export function credentialProblem(row: CredentialRow | null, want: CredentialKind, now: Date): RunnerAuthRefusal | null {
  if (!row || row.kind !== want) return 'token_invalid'
  if (row.instanceStoppedAt) return 'instance_stopped'
  if (want === 'bootstrap' && row.usedAt) return 'token_used'
  if (row.revokedAt && row.revokedAt.getTime() <= now.getTime()) return 'token_revoked'
  if (row.expiresAt.getTime() <= now.getTime()) return 'token_expired'
  return null
}

interface RawCredential {
  id: string
  org_id: string
  workspace_id: string
  home_workspace_id: string
  runner_instance_id: string
  kind: CredentialKind
  expires_at: Date
  used_at: Date | null
  revoked_at: Date | null
  stopped_at: Date | null
  own_machine_id: string | null
}

function credentialOf(r: RawCredential): CredentialRow {
  return {
    id: r.id,
    orgId: r.org_id,
    workspaceId: r.workspace_id,
    homeWorkspaceId: r.home_workspace_id,
    runnerInstanceId: r.runner_instance_id,
    kind: r.kind,
    expiresAt: new Date(r.expires_at),
    usedAt: r.used_at ? new Date(r.used_at) : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    instanceStoppedAt: r.stopped_at ? new Date(r.stopped_at) : null,
    ownMachineId: r.own_machine_id,
  }
}

/** The credential of a token, whatever its organisation (`Db.system('runner.auth')`), or null. */
export async function findCredential(db: Db, token: string): Promise<CredentialRow | null> {
  const hash = hashRunnerToken(token)
  const rows = await db.system(
    'runner.auth',
    (tx: Tx) => tx.named('runners.credential_find')<RawCredential>`
      select c.id, c.org_id, c.workspace_id, coalesce(w.thread_of, w.id) as home_workspace_id, c.runner_instance_id, c.kind, c.expires_at, c.used_at, c.revoked_at, i.stopped_at, w.own_machine_id
      from runner_credentials c join runner_instances i on i.org_id = c.org_id and i.id = c.runner_instance_id
      join workspaces w on w.org_id = c.org_id and w.id = c.workspace_id
      where c.token_hash = ${Buffer.from(hash)}`,
    { name: 'runners.credential_find' },
  )
  return rows[0] ? credentialOf(rows[0]) : null
}

/** The credential `id` of the transaction's organisation, locked until the transaction ends (register, refresh). */
export async function lockCredential(tx: OrgTx, id: string): Promise<CredentialRow | null> {
  const rows = await tx.named('runners.credential_lock')<RawCredential>`
    select c.id, c.org_id, c.workspace_id, coalesce(w.thread_of, w.id) as home_workspace_id, c.runner_instance_id, c.kind, c.expires_at, c.used_at, c.revoked_at, i.stopped_at, w.own_machine_id
    from runner_credentials c join runner_instances i on i.org_id = c.org_id and i.id = c.runner_instance_id
    join workspaces w on w.org_id = c.org_id and w.id = c.workspace_id
    where c.org_id = ${tx.orgId} and c.id = ${id}
    for update of c`
  return rows[0] ? credentialOf(rows[0]) : null
}

export interface NewCredential {
  workspaceId: string
  runnerInstanceId: string
  kind: CredentialKind
  token: string
  at: Date
}

/** Stores a token's credential in `tx`; it expires after its kind's time. Returns the row id. */
export async function insertCredential(tx: OrgTx, c: NewCredential): Promise<{ id: string; expiresAt: Date }> {
  const id = Bun.randomUUIDv7()
  const expiresAt = new Date(c.at.getTime() + (c.kind === 'bootstrap' ? BOOTSTRAP_TTL_MS : SESSION_TTL_MS))
  await tx.named('runners.credential_insert')`
    insert into runner_credentials (id, org_id, workspace_id, runner_instance_id, kind, token_hash, expires_at, created_at)
    values (${id}, ${tx.orgId}, ${c.workspaceId}, ${c.runnerInstanceId}, ${c.kind}, ${Buffer.from(hashRunnerToken(c.token))}, ${expiresAt}, ${c.at})`
  return { id, expiresAt }
}

/**
 * The bootstrap credential of a starting instance (PLT-07's reconciler, just before `create` or `wake`). Committed in
 * a transaction of its own, so the runner can register as soon as it starts, while the reconciler's step still holds
 * the workspace row.
 */
export async function issueBootstrapCredential(db: Db, orgId: string, c: Omit<NewCredential, 'kind'>): Promise<void> {
  await db.withOrg(orgId, (tx) => insertCredential(tx, { ...c, kind: 'bootstrap' }), { name: 'runners.credential_bootstrap' })
}

/** `register` spent the bootstrap credential. */
export async function markCredentialUsed(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('runners.credential_used')`update runner_credentials set used_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** The credential stops working at `until` (or earlier, when it already ends before). */
export async function revokeCredentialAt(tx: OrgTx, id: string, until: Date): Promise<void> {
  await tx.named('runners.credential_revoke')`
    update runner_credentials set revoked_at = least(coalesce(revoked_at, ${until}), ${until}) where org_id = ${tx.orgId} and id = ${id}`
}

/** Every credential of a runner instance stops working now (its runner stopped, was deleted or crashed). */
export async function revokeInstanceCredentials(tx: OrgTx, runnerInstanceId: string, at: Date): Promise<number> {
  const rows = await tx.named('runners.credential_revoke_instance')<{ id: string }>`
    update runner_credentials set revoked_at = least(coalesce(revoked_at, ${at}), ${at})
    where org_id = ${tx.orgId} and runner_instance_id = ${runnerInstanceId} and (revoked_at is null or revoked_at > ${at})
    returning id`
  return rows.length
}

/** The instance spent its bootstrap token in a successful `register` (the readiness check `registered`). */
export async function isRegistered(tx: OrgTx, runnerInstanceId: string): Promise<boolean> {
  const rows = await tx.named('runners.credential_registered')<{ registered: boolean }>`
    select exists (
      select 1 from runner_credentials
      where org_id = ${tx.orgId} and runner_instance_id = ${runnerInstanceId} and kind = 'bootstrap' and used_at is not null
    ) as registered`
  return rows[0]?.registered === true
}
