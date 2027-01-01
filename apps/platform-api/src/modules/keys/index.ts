/**
 * Secrets and key management (PLT-09): what other modules use, built once per process from the configuration
 * (`deps.keys`). docs/cloud/secrets-and-keys.md has the key hierarchy, rotation and the runner token contract.
 *
 * For later issues:
 * - `encryptForOrg` / `decryptForOrg` (PLT-05, PLT-06, PLT-18): encrypted columns of an organisation's rows;
 * - `resolveForWorkspace` and `getPlatformSecret` (PLT-15's `secrets` answer, WEB-16);
 * - `createWorkspaceKey`, `workspaceProtectorKey`, `deleteWorkspaceSecrets` (PLT-07, PLT-15, RUN-04);
 * - `signWithPlatformKey` and `signRunnerToken` (PLT-08, PLT-15).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { RunnerTokenSubject } from '@nexgile/platform-client/internal'
import type { JWTPayload } from 'jose'
import type { PlatformConfig, PlatformSecretName } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import { OrgKeyring, type EncryptedValue, type ValueContext } from './crypto.ts'
import { probeKeyProvider } from './kms-providers.ts'
import { createKeyProvider, type CustomersKeys, type KeyProvider } from './provider.ts'
import { UnknownMasterKeyError, unknownMasterKeyIds } from './rotation.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { databaseTime, RunnerClock } from './runner-clock.ts'
import { SecretsService } from './secrets-service.ts'
import { CloudKeys, SigningKeys, type SignOptions } from './signing.ts'
import { WorkspaceKeys, type ProtectorKey, type WorkspaceProtectorKeys } from './workspace-keys.ts'

export interface KeyServices {
  provider: KeyProvider
  keyring: OrgKeyring
  secrets: SecretsService
  workspaceKeys: WorkspaceKeys
  signing: SigningKeys
  /** MCH-13: for the tokens that a customer's cloud checks. */
  identity: CloudKeys
  encryptForOrg(tx: OrgTx, ctx: ValueContext, plaintext: string | Uint8Array): Promise<EncryptedValue>
  decryptForOrg(tx: OrgTx, ctx: ValueContext, value: EncryptedValue): Promise<Uint8Array>
  resolveForWorkspace(orgId: string, workspaceId: string): Promise<Record<string, string>>
  getPlatformSecret(name: PlatformSecretName): string | null
  createWorkspaceKey(orgId: string, workspaceId: string): Promise<ProtectorKey>
  workspaceProtectorKey(orgId: string, workspaceId: string): Promise<WorkspaceProtectorKeys>
  deleteWorkspaceSecrets(orgId: string, workspaceId: string): Promise<{ secrets: number; keys: number }>
  /** OPS-07: a deleted organisation's data keys first (crypto-shredding), then its secrets, protector keys and Git tokens. */
  deleteOrgSecrets(orgId: string): Promise<{ dataKeys: number; secrets: number; workspaceKeys: number; gitTokens: number }>
  signWithPlatformKey(payload: JWTPayload, opts: SignOptions): Promise<string>
  signRunnerToken(subject: RunnerTokenSubject): Promise<string>
  /** The time of the tokens for runners; whoever a runner refuses lets it look (`runner-clock.ts`). */
  runnerClock: RunnerClock
}

export interface KeyServicesOptions {
  config: PlatformConfig
  /** A provider built elsewhere (tests: one on a stand-in); default `createKeyProvider(config.keys)`. */
  provider?: KeyProvider
  /** The customers' own keys (CTL-9), which sign in with the key for the clouds. */
  customers?: (identity: CloudKeys) => CustomersKeys
  db: Db
  logger: Logger
  metrics?: Pick<HttpMetrics, 'secretsDecrypt'>
  now?: () => number
  /** PLT-10's sink (`deps.auditSink`) for the secret and signing key audit rows; a strict one of their own when absent. */
  audit?: AuditSink
}

/** The key services of one process; nothing touches the database until a method is called. */
export function createKeyServices(options: KeyServicesOptions): KeyServices {
  const { config, db, logger } = options
  const now = options.now ?? Date.now
  const provider = options.provider ?? createKeyProvider(config.keys)
  const identity = new CloudKeys({ db, provider, now, logger, ...(options.audit ? { audit: options.audit } : {}) })
  const keyring = new OrgKeyring({ provider, ...(options.customers && { customers: options.customers(identity) }), cacheSeconds: config.keys.dekCacheSeconds, now, logger, ...(options.metrics ? { decryptCounter: options.metrics.secretsDecrypt } : {}) })
  const audit = options.audit
  const secrets = new SecretsService({ db, keyring, now, logger, config, ...(audit ? { audit } : {}) })
  const workspaceKeys = new WorkspaceKeys(db, keyring, now)
  const runnerClock = new RunnerClock(now, databaseTime(db))
  const signing = new SigningKeys({ db, provider, now, logger, ...(audit ? { audit } : {}) })
  return {
    provider,
    keyring,
    secrets,
    workspaceKeys,
    signing,
    identity,
    encryptForOrg: (tx, ctx, plaintext) => keyring.encrypt(tx, ctx, typeof plaintext === 'string' ? new TextEncoder().encode(plaintext) : plaintext),
    decryptForOrg: (tx, ctx, value) => keyring.decrypt(tx, ctx, value),
    resolveForWorkspace: (orgId, workspaceId) => secrets.resolveForWorkspace(orgId, workspaceId),
    getPlatformSecret: (name) => secrets.getPlatformSecret(name),
    createWorkspaceKey: (orgId, workspaceId) => workspaceKeys.createWorkspaceKey(orgId, workspaceId),
    workspaceProtectorKey: (orgId, workspaceId) => workspaceKeys.workspaceProtectorKey(orgId, workspaceId),
    deleteWorkspaceSecrets: (orgId, workspaceId) => secrets.deleteWorkspaceSecrets(orgId, workspaceId),
    deleteOrgSecrets: (orgId) => secrets.deleteOrgSecrets(orgId),
    signWithPlatformKey: (payload, opts) => signing.sign(payload, opts),
    signRunnerToken: (subject) => signing.signRunnerToken(config.publicUrl, subject, runnerClock.now()),
    runnerClock,
  }
}

/**
 * Startup with a database (main.ts): with a KMS provider, check that the current key wraps and unwraps (PLT-20; a
 * wrong key id or a missing permission stops startup naming the key and the service's code); refuse to serve when
 * rows use a master key the provider does not know; make the first signing key on an empty database; and listen for
 * `org_key_rotated`. Returns the listener's stop.
 */
export async function startKeyServices(keys: KeyServices, db: Db, logger: Logger): Promise<{ stop(): Promise<void> }> {
  const probeMs = keys.provider.id === 'local' ? null : await probeKeyProvider(keys.provider)
  const unknown = await unknownMasterKeyIds(db, keys.provider)
  if (unknown.length > 0) throw new UnknownMasterKeyError(unknown, keys.provider.currentKekId(), keys.provider.id)
  await keys.signing.ensureKey()
  const sub = await keys.keyring.subscribeRotations(db)
  logger.info('Keys ready', {
    event: 'keys_ready',
    key_provider: keys.provider.id,
    master_key_id: keys.provider.currentKekId(),
    ...(probeMs !== null ? { kms_probe_ms: Math.round(probeMs) } : {}),
  })
  return { stop: () => sub.unlisten() }
}

export { KeyUnavailableError, isKeyUnavailable } from './provider.ts'
export { UnknownMasterKeyError } from './rotation.ts'
export { KeyProviderProbeError } from './kms-providers.ts'
export type { EncryptedValue, ValueContext } from './crypto.ts'
export type { SignOptions } from './signing.ts'
