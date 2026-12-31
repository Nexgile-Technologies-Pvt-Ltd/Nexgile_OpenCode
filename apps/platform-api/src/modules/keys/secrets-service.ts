/**
 * Secrets at organisation and workspace scope (PLT-09 steps 4 and 5), and the service other issues call.
 *
 * - `list`, `put`, `remove` run in the binder's organisation transaction (`orgScope(ctx).tx`) and write their audit
 *   rows through PLT-10's `AuditSink` in it (`secret.created`, `secret.updated`, `secret.deleted`: the name as
 *   `label`, scope, kind; never the value or the hint).
 * - `put` serialises writes of one scope (an advisory lock), so the limits hold and two creates of one name with
 *   `If-None-Match: *` give one 201 and one 412; the insert is `on conflict do nothing` as well.
 * - `resolveOrgSecrets` (SAG-04's webhook headers): organisation secrets by name, in the caller's transaction, expired
 *   ones left out; it sets `last_used_at` on what it returns.
 * - `resolveForWorkspace`: the organisation's secrets shared with workspaces plus the workspace's own, the workspace's
 *   winning on equal names, expired ones left out; it sets `last_used_at` on what it returns. A workspace that an agent of
 *   the platform works in (a project's, Studio's) gets none of the organisation's: whoever may ask that agent, a Viewer or
 *   a guest too, could have a command print them in a form that the mask of secrets does not know. A value that fails to
 *   decrypt fails the whole call (`KeyUnavailableError`, 503): never partial data. `resolveWithVersion` (PLT-15's
 *   `secrets` answer) returns them with the platform secrets apart (`platformEnv`, never for commands) and the
 *   `secretsVersion` of the same moment, in the caller's transaction.
 * - `deleteWorkspaceSecrets` (PLT-07's volume deletion): the workspace's own secrets and its protector keys, which
 *   makes credentials left on its volume unreadable; idempotent.
 * - `getPlatformSecret`: the platform secrets of the environment (config.ts `PLATFORM_SECRET_NAMES`).
 *
 * Plaintext values live only inside the call that needs them: never logged, never in a job payload, never in an
 * answer of the public API.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { matchesGlob } from '@nexgile/shared/managed-settings/match'
import {
  SECRET_HINT_MIN_LENGTH,
  SECRETS_PER_ORG,
  SECRETS_PER_WORKSPACE,
  type SecretKind,
  type SecretMeta,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { createAuditSink, type AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig, PlatformSecretName } from '../../config.ts'
import { PLATFORM_SECRET_NAMES } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { bytes, ORG_KEY_ROTATED, type OrgKeyring } from './crypto.ts'

export type SecretScope = { scope: 'org' } | { scope: 'workspace'; workspaceId: string }

export interface SecretActor {
  userId: string
  requestId: string
  ip: string
  userAgent: string | null
}

export interface PutSecretInput {
  value: string
  kind: SecretKind
  shareWithWorkspaces?: boolean
  /** The machines that build environments get it (MCH-3): only an environment variable of the organisation. Left out keeps it on a replace. */
  forBuilds?: boolean
  /** RFC 3339; null removes the expiry; left out keeps it on a replace. */
  expiresAt?: string | null
}

export interface SecretLimits {
  perWorkspace: number
  perOrg: number
}

interface SecretRow {
  id: string
  name: string
  kind: SecretKind
  share_with_workspaces: boolean
  for_builds: boolean
  value_hint: string | null
  created_at: Date
  updated_at: Date
  last_used_at: Date | null
  expires_at: Date | null
}

const SECRET_LABEL = 'secret'
const iso = (d: Date | null) => (d ? d.toISOString() : null)

export function secretMeta(r: SecretRow): SecretMeta {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    shareWithWorkspaces: r.share_with_workspaces,
    forBuilds: r.for_builds,
    valueHint: r.value_hint,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    lastUsedAt: iso(r.last_used_at),
    expiresAt: iso(r.expires_at),
  }
}

/**
 * The last 4 characters (code points) of a value of at least 16 characters; null otherwise. Of a key file, the last 4
 * before its "-----END …-----" line, which is the same for every key.
 */
export function valueHintOf(value: string): string | null {
  const chars = [...value.trimEnd().replace(/\n-----END [^\n]*-----$/, '').trimEnd()]
  return chars.length >= SECRET_HINT_MIN_LENGTH ? chars.slice(-4).join('') : null
}

const workspaceOf = (s: SecretScope) => (s.scope === 'workspace' ? s.workspaceId : null)

export interface SecretsServiceOptions {
  db: Db
  keyring: OrgKeyring
  now: () => number
  logger?: Logger
  config: Pick<PlatformConfig, 'platformSecrets' | 'env'>
  limits?: Partial<SecretLimits>
  /** PLT-10's sink (`deps.auditSink`); a strict one of its own when absent (tests). */
  audit?: AuditSink
}

export class SecretsService {
  private readonly db: Db
  private readonly keyring: OrgKeyring
  private readonly now: () => number
  private readonly logger: Logger | undefined
  private readonly audit: AuditSink
  private readonly platformSecrets: Readonly<Record<PlatformSecretName, string | null>>
  /** A hash of the platform secrets that are set (names and values): part of every `secretsVersion`. */
  private readonly platformFingerprint: string
  readonly limits: SecretLimits

  constructor(options: SecretsServiceOptions) {
    this.db = options.db
    this.keyring = options.keyring
    this.now = options.now
    this.logger = options.logger
    this.audit = options.audit ?? createAuditSink({ db: options.db, env: options.config.env, ...(options.logger ? { logger: options.logger } : {}) })
    this.platformSecrets = options.config.platformSecrets
    const fingerprint = createHash('sha256').update('nexgile-platform-secrets-v1\n')
    for (const name of PLATFORM_SECRET_NAMES) {
      const value = this.platformSecrets[name]
      if (value !== null && value !== '') fingerprint.update(`${name}=${value}\n`)
    }
    this.platformFingerprint = fingerprint.digest('base64url').slice(0, 22)
    this.limits = { perWorkspace: options.limits?.perWorkspace ?? SECRETS_PER_WORKSPACE, perOrg: options.limits?.perOrg ?? SECRETS_PER_ORG }
  }

  /** Metadata of every secret of one scope, by name. */
  async list(tx: OrgTx, scope: SecretScope): Promise<SecretMeta[]> {
    const rows = await tx.named('secrets.list')<SecretRow>`
      select id, name, kind, share_with_workspaces, for_builds, value_hint, created_at, updated_at, last_used_at, expires_at
      from secrets where org_id = ${tx.orgId} and scope = ${scope.scope} and workspace_id is not distinct from ${workspaceOf(scope)}
      order by name`
    return rows.map(secretMeta)
  }

  /**
   * Create or replace one secret. `createOnly` (`If-None-Match: *`): 412 when the name exists. Throws 402 at the
   * scope's limit and 400 for a past `expiresAt` or sharing a workspace secret. The name is checked by the caller.
   */
  async put(tx: OrgTx, actor: SecretActor, scope: SecretScope, name: string, input: PutSecretInput, opts: { createOnly?: boolean } = {}): Promise<{ created: boolean; secret: SecretMeta }> {
    const now = new Date(this.now())
    const workspaceId = workspaceOf(scope)
    if (scope.scope === 'workspace' && input.shareWithWorkspaces === true) {
      throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.shareWithWorkspaces', message: 'only organisation secrets can be shared with workspaces' }] })
    }
    if (input.forBuilds === true && (scope.scope !== 'org' || input.kind !== 'env')) {
      throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.forBuilds', message: 'only environment variables of the organisation can be given to the builds of environments' }] })
    }
    let expiresAt: Date | null | undefined
    if (input.expiresAt === null) expiresAt = null
    else if (input.expiresAt !== undefined) {
      expiresAt = new Date(input.expiresAt)
      if (!(expiresAt.getTime() > now.getTime())) {
        throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.expiresAt', message: 'must be in the future' }] })
      }
    }

    // One writer per scope at a time: the count below and the create stay true until commit.
    await tx.named('secrets.lock')`select pg_advisory_xact_lock(hashtextextended(${`secrets:${tx.orgId}:${scope.scope}:${workspaceId ?? '-'}`}, 0))`
    const [existing] = await tx.named('secrets.find')<SecretRow>`
      select id, name, kind, share_with_workspaces, for_builds, value_hint, created_at, updated_at, last_used_at, expires_at
      from secrets where org_id = ${tx.orgId} and scope = ${scope.scope} and workspace_id is not distinct from ${workspaceId} and name = ${name}
      for update`
    if (existing && opts.createOnly) throw preconditionFailed()

    const plaintext = new TextEncoder().encode(input.value)
    const hint = valueHintOf(input.value)
    let row: SecretRow
    if (!existing) {
      const [count] = await tx.named('secrets.count')<{ n: number }>`
        select count(*)::int as n from secrets where org_id = ${tx.orgId} and scope = ${scope.scope} and workspace_id is not distinct from ${workspaceId}`
      const max = scope.scope === 'workspace' ? this.limits.perWorkspace : this.limits.perOrg
      if (Number(count?.n ?? 0) >= max) {
        throw new ApiError('quota_exceeded', `This ${scope.scope === 'workspace' ? 'workspace' : 'organisation'} has ${max} secrets, the most it can hold.`, {
          details: { limit: scope.scope === 'workspace' ? 'secrets_per_workspace' : 'secrets_per_org', max },
        })
      }
      const id = Bun.randomUUIDv7()
      const sealed = await this.keyring.encrypt(tx, { label: SECRET_LABEL, id }, plaintext)
      const inserted = await tx.named('secrets.insert')<SecretRow>`
        insert into secrets (id, org_id, scope, workspace_id, name, kind, share_with_workspaces, for_builds, ciphertext, iv, tag, key_version, value_hint,
          created_by, created_at, updated_at, expires_at)
        values (${id}, ${tx.orgId}, ${scope.scope}, ${workspaceId}, ${name}, ${input.kind}, ${input.shareWithWorkspaces ?? false}, ${input.forBuilds ?? false},
          ${sealed.ciphertext}, ${sealed.iv}, ${sealed.tag}, ${sealed.keyVersion}, ${hint}, ${actor.userId}, ${now}, ${now}, ${expiresAt ?? null})
        on conflict do nothing
        returning id, name, kind, share_with_workspaces, for_builds, value_hint, created_at, updated_at, last_used_at, expires_at`
      if (!inserted[0]) throw preconditionFailed()
      row = inserted[0]
    } else {
      const sealed = await this.keyring.encrypt(tx, { label: SECRET_LABEL, id: existing.id }, plaintext)
      const share = input.shareWithWorkspaces ?? existing.share_with_workspaces
      const forBuilds = input.forBuilds ?? (existing.for_builds && input.kind === 'env')
      const expiry = expiresAt === undefined ? existing.expires_at : expiresAt
      const [updated] = await tx.named('secrets.update')<SecretRow>`
        update secrets set kind = ${input.kind}, share_with_workspaces = ${share}, for_builds = ${forBuilds}, ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, tag = ${sealed.tag},
          key_version = ${sealed.keyVersion}, value_hint = ${hint}, updated_at = ${now}, expires_at = ${expiry}
        where id = ${existing.id}
        returning id, name, kind, share_with_workspaces, for_builds, value_hint, created_at, updated_at, last_used_at, expires_at`
      if (!updated) throw new Error('secrets.update: the locked row is gone')
      row = updated
    }
    plaintext.fill(0)
    const created = !existing
    await this.record(tx, actor, created ? 'secret.created' : 'secret.updated', row.id, {
      label: name,
      scope: scope.scope,
      kind: input.kind,
      ...(workspaceId ? { workspace_id: workspaceId } : {}),
      share_with_workspaces: row.share_with_workspaces,
      ...(row.for_builds ? { for_builds: true } : {}),
    })
    this.logger?.info(created ? 'Secret created' : 'Secret replaced', {
      event: 'secret_written',
      org_id: tx.orgId,
      scope: scope.scope,
      ...(workspaceId ? { workspace_id: workspaceId } : {}),
      name,
      kind: input.kind,
      created,
    })
    return { created, secret: secretMeta(row) }
  }

  /** The secrets of a workspace that did not expire, given to another one of the same owner as well (MCH-4, "Start fresh"). Answers how many. */
  async copyToWorkspace(tx: OrgTx, actor: SecretActor, fromId: string, toId: string): Promise<number> {
    const rows = await tx.named('secrets.copy_from')<{ id: string; name: string; kind: SecretKind; expires_at: Date | null; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
      select id, name, kind, expires_at, ciphertext, iv, tag, key_version from secrets
      where org_id = ${tx.orgId} and scope = 'workspace' and workspace_id = ${fromId} and (expires_at is null or expires_at > ${new Date(this.now())}) order by name`
    const values = await this.decryptRows(tx, rows)
    for (const { name, kind, expires_at } of rows) {
      await this.put(tx, actor, { scope: 'workspace', workspaceId: toId }, name, { value: values[name]!, kind, ...(expires_at ? { expiresAt: new Date(expires_at).toISOString() } : {}) }, { createOnly: true })
    }
    return rows.length
  }

  /** Delete one secret; false when there is none of that name. */
  async remove(tx: OrgTx, actor: SecretActor, scope: SecretScope, name: string): Promise<boolean> {
    const workspaceId = workspaceOf(scope)
    const [row] = await tx.named('secrets.delete')<{ id: string; kind: SecretKind }>`
      delete from secrets where org_id = ${tx.orgId} and scope = ${scope.scope} and workspace_id is not distinct from ${workspaceId} and name = ${name}
      returning id, kind`
    if (!row) return false
    await this.record(tx, actor, 'secret.deleted', row.id, { label: name, scope: scope.scope, kind: row.kind, ...(workspaceId ? { workspace_id: workspaceId } : {}) })
    this.logger?.info('Secret deleted', { event: 'secret_deleted', org_id: tx.orgId, scope: scope.scope, ...(workspaceId ? { workspace_id: workspaceId } : {}), name })
    return true
  }

  /**
   * The version of what `resolveWithVersion` would answer now, in the caller's transaction (PLT-15's heartbeat answer
   * `secretsVersion`): a hash of the ids and change times of the secrets it would choose and of the platform secrets
   * that are set, so it changes when a secret is added, changed, deleted, shared or unshared, or expires, and when a
   * platform secret changes at a restart. Reads no stored value. `only`: the names, or patterns for them, that the sets of rules let the
   * workspace have (CTL-6); null: all.
   */
  async secretsVersion(tx: OrgTx, workspaceId: string, only: readonly string[] | null = null): Promise<string> {
    return this.versionIn(tx, workspaceId, new Date(this.now()), only)
  }

  /**
   * The values a workspace's runner gets: organisation secrets shared with workspaces plus the workspace's own (the
   * workspace's wins on equal names), without expired ones. Sets `last_used_at` on the rows returned.
   */
  async resolveForWorkspace(orgId: string, workspaceId: string): Promise<Record<string, string>> {
    return this.db.withOrg(orgId, (tx) => this.resolveIn(tx, workspaceId, new Date(this.now())), { name: 'secrets.resolve' })
  }

  /**
   * PLT-15's `secrets` answer, in the caller's transaction: `env`, `resolveForWorkspace`'s values (the customer's,
   * for commands); `platformEnv`, the platform secrets that are set under the names the engine reads (the platform's,
   * for the runner's engine only, never for commands; none for the machine of a build); and the `secretsVersion` of that same moment. A workspace or
   * shared organisation secret named like a platform secret is the customer's own and stays in `env`.
   */
  async resolveWithVersion(tx: OrgTx, workspaceId: string, only: readonly string[] | null = null): Promise<{ env: Record<string, string>; platformEnv: Record<string, string>; version: string }> {
    const now = new Date(this.now())
    const version = await this.versionIn(tx, workspaceId, now, only)
    const platformEnv: Record<string, string> = {}
    // No agent works in the machine of a build or of the code index, so nothing of the platform's own goes there.
    const [build] = await tx.named('secrets.is_build')`select 1 from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and kind in ('environment_build', 'code_index')`
    if (!build) for (const name of PLATFORM_SECRET_NAMES) {
      const value = this.platformSecrets[name]
      if (value !== null && value !== '') platformEnv[name] = value
    }
    const env = await this.resolveIn(tx, workspaceId, now)
    return { env: only ? Object.fromEntries(Object.entries(env).filter(([name]) => only.some((entry) => matchesGlob(entry, name)))) : env, platformEnv, version }
  }

  /** What a machine that builds an environment gets (MCH-3), and nothing else: the secrets of the organisation that somebody marked for it. */
  private ofBuild(tx: OrgTx, workspaceId: string) {
    return tx.fragment`(s.scope = 'org' and s.kind = 'env' and s.for_builds
      and exists (select 1 from workspaces b where b.org_id = s.org_id and b.id = ${workspaceId} and b.kind = 'environment_build'))`
  }

  private async versionIn(tx: OrgTx, workspaceId: string, now: Date, only: readonly string[] | null): Promise<string> {
    const rows = await tx.named('secrets.version')<{ id: string; updated_at: Date }>`
      select s.id, s.updated_at from secrets s
      where s.org_id = ${tx.orgId} and (s.expires_at is null or s.expires_at > ${now})
        and ((s.scope = 'workspace' and s.workspace_id = ${workspaceId})
          or (s.scope = 'org' and s.share_with_workspaces
            and not exists (select 1 from workspaces a where a.org_id = ${tx.orgId} and a.id = ${workspaceId} and a.kind <> 'interactive')
            and not exists (
            select 1 from secrets w
            where w.org_id = ${tx.orgId} and w.scope = 'workspace' and w.workspace_id = ${workspaceId} and w.name = s.name
              and (w.expires_at is null or w.expires_at > ${now})))
          or ${this.ofBuild(tx, workspaceId)})
      order by s.id`
    const hash = createHash('sha256')
    for (const r of rows) hash.update(`${r.id}:${new Date(r.updated_at).toISOString()}\n`)
    hash.update(`platform:${this.platformFingerprint}\n`)
    if (only) hash.update(`only:${JSON.stringify(only)}\n`)
    return `sv_${hash.digest('base64url').slice(0, 22)}`
  }

  /**
   * Organisation secrets by name (SAG-04: a webhook header's `secretRef`), in the caller's transaction. A name the
   * organisation has no live secret of is left out of the answer; a value that fails to decrypt fails the call.
   */
  async resolveOrgSecrets(tx: OrgTx, names: readonly string[]): Promise<Record<string, string>> {
    if (names.length === 0) return {}
    const now = new Date(this.now())
    const rows = await tx.named('secrets.resolve_org')<{ id: string; name: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
      update secrets set last_used_at = ${now}
      where org_id = ${tx.orgId} and scope = 'org' and name = any(${`{${names.map((n) => `"${n.replace(/["\\]/g, '')}"`).join(',')}}`}::text[]) and (expires_at is null or expires_at > ${now})
      returning id, name, ciphertext, iv, tag, key_version`
    return this.decryptRows(tx, rows)
  }

  private async decryptRows(tx: OrgTx, rows: ReadonlyArray<{ id: string; name: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const decoder = new TextDecoder()
    for (const r of rows) {
      const plain = await this.keyring.decrypt(tx, { label: SECRET_LABEL, id: r.id }, { ciphertext: bytes(r.ciphertext), iv: bytes(r.iv), tag: bytes(r.tag), keyVersion: Number(r.key_version) })
      out[r.name] = decoder.decode(plain)
      plain.fill(0)
    }
    return out
  }

  private async resolveIn(tx: OrgTx, workspaceId: string, now: Date): Promise<Record<string, string>> {
    const orgId = tx.orgId
    const rows = await tx.named('secrets.resolve')<{ id: string; name: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
      with chosen as (
        select s.id from secrets s
        where s.org_id = ${orgId} and (s.expires_at is null or s.expires_at > ${now})
          and ((s.scope = 'workspace' and s.workspace_id = ${workspaceId})
            or (s.scope = 'org' and s.share_with_workspaces
              and not exists (select 1 from workspaces a where a.org_id = ${orgId} and a.id = ${workspaceId} and a.kind <> 'interactive')
              and not exists (
              select 1 from secrets w
              where w.org_id = ${orgId} and w.scope = 'workspace' and w.workspace_id = ${workspaceId} and w.name = s.name
                and (w.expires_at is null or w.expires_at > ${now})))
            or ${this.ofBuild(tx, workspaceId)})
      )
      update secrets set last_used_at = ${now} where org_id = ${orgId} and id in (select id from chosen)
      returning id, name, ciphertext, iv, tag, key_version`
    return this.decryptRows(tx, rows)
  }

  /**
   * Workspace deletion (PLT-07): deletes the workspace's own secrets and its protector keys, one `secret.deleted`
   * per secret with `reason: 'workspace_deleted'`. Organisation secrets shared with workspaces stay. Idempotent.
   */
  async deleteWorkspaceSecrets(orgId: string, workspaceId: string): Promise<{ secrets: number; keys: number }> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        const secrets = await tx.named('secrets.delete_workspace')<{ id: string; name: string; kind: SecretKind }>`
          delete from secrets where org_id = ${orgId} and scope = 'workspace' and workspace_id = ${workspaceId} returning id, name, kind`
        const keys = await tx.named('keys.workspace_key_delete')`delete from workspace_keys where org_id = ${orgId} and workspace_id = ${workspaceId} returning version`
        for (const s of secrets) {
          await this.audit.record(
            {
              orgId,
              actor: { type: 'system', id: 'workspace.deleted' },
              action: 'secret.deleted',
              target: { type: 'secret', id: s.id },
              outcome: 'success',
              details: { label: s.name, scope: 'workspace', kind: s.kind, workspace_id: workspaceId, reason: 'workspace_deleted' },
            },
            tx,
          )
        }
        if (secrets.length > 0 || keys.length > 0) {
          this.logger?.info('Workspace secrets and keys deleted', { event: 'workspace_secrets_deleted', org_id: orgId, workspace_id: workspaceId, values_deleted: secrets.length, protector_rows_deleted: keys.length })
        }
        return { secrets: secrets.length, keys: keys.length }
      },
      { name: 'secrets.delete_workspace' },
    )
  }

  /**
   * Crypto-shreds a deleted organisation (OPS-07 deletion step 5): its data keys are deleted first, so every value
   * they encrypted (secrets, Git connection tokens, encrypted email data, and the copies inside backups) can no longer
   * be read, and every instance drops its cached keys (`org_key_rotated`); then the rows of its secrets, workspace
   * protector keys and Git connection tokens. Safe to run again. The organisation's own audit rows go with it, so this
   * writes none; the deletion request records the counts.
   */
  async deleteOrgSecrets(orgId: string): Promise<{ dataKeys: number; secrets: number; workspaceKeys: number; gitTokens: number }> {
    const counts = await this.db.withOrg(
      orgId,
      async (tx) => {
        const dataKeys = await tx.named('keys.org_keys_shred')`delete from org_keys where org_id = ${orgId} returning version`
        await tx.named('keys.org_keys_shred_notify')`select pg_notify(${ORG_KEY_ROTATED}, ${orgId})`
        const secrets = await tx.named('secrets.delete_org_all')`delete from secrets where org_id = ${orgId} returning id`
        const workspaceKeys = await tx.named('keys.workspace_keys_delete_org')`delete from workspace_keys where org_id = ${orgId} returning version`
        const gitTokens = await tx.named('git.tokens_delete_org')`delete from git_token_credentials where org_id = ${orgId} returning installation_id`
        return { dataKeys: dataKeys.length, secrets: secrets.length, workspaceKeys: workspaceKeys.length, gitTokens: gitTokens.length }
      },
      { name: 'keys.org_shred' },
    )
    // This instance drops them now; the others on the notification, when the transaction commits.
    this.keyring.drop(orgId)
    this.logger?.info("A deleted organisation's data keys and secrets were deleted", { event: 'org_secrets_shredded', org_id: orgId, data_keys_deleted: counts.dataKeys, values_deleted: counts.secrets, protector_rows_deleted: counts.workspaceKeys, git_tokens_deleted: counts.gitTokens })
    return counts
  }

  /** A platform secret of the environment (OAuth client values for runners); null when it is not set. */
  getPlatformSecret(name: PlatformSecretName): string | null {
    if (!(PLATFORM_SECRET_NAMES as readonly string[]).includes(name)) throw new TypeError(`getPlatformSecret: unknown platform secret ${JSON.stringify(name)}`)
    return this.platformSecrets[name]
  }

  private record<A extends 'secret.created' | 'secret.updated' | 'secret.deleted'>(tx: OrgTx, actor: SecretActor, action: A, secretId: string, details: AuditDetailsOf<A>): Promise<void> {
    return this.audit.record(
      {
        orgId: tx.orgId,
        actor: { type: 'user', id: actor.userId },
        action,
        target: { type: 'secret', id: secretId },
        outcome: 'success',
        requestId: actor.requestId,
        ip: actor.ip,
        userAgent: actor.userAgent,
        details,
      },
      tx,
    )
  }
}

function preconditionFailed(): ApiError {
  return new ApiError('precondition_failed', 'A secret with this name exists; nothing was changed.', { details: { reason: 'secret_exists' } })
}
