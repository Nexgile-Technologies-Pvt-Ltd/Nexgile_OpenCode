/**
 * Builds the KMS key providers of PLT-20 from the configuration (`PLATFORM_KEY_PROVIDER`, `PLATFORM_KMS_*`): one
 * provider per configured key, chained so the current key wraps and every key (and the local master keys of
 * `PLATFORM_MASTER_KEYS_PREVIOUS`) unwraps what it wrapped. `probeKeyProvider` is startup's check that the current key
 * can be used, so a deployment with a wrong key id or missing permission stops at once instead of failing requests.
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { KeyProviderKind, KmsConfig } from '../../config.ts'
import { workloadIdentityCredentials } from '../storage/azure-blob-store.ts'
import { awsKmsKeys } from './aws-kms.ts'
import { AzureKeyVaultKey } from './azure-key-vault.ts'
import { GcpKmsKey, gcpMetadataTokens } from './gcp-kms.ts'
import { ociConfigFileCredentials, okeWorkloadIdentity, OciVaultKey } from './oci-vault.ts'
import { KeyChain, KeyUnavailableError, type CreateKeyProviderOptions, type KeyProvider } from './provider.ts'

/** The chain of `kind` for `kms`: its current key, its previous keys, then `local` (older local master keys). */
export function createKmsKeyChain(kind: Exclude<KeyProviderKind, 'local'>, kms: KmsConfig, local: readonly KeyProvider[], options: CreateKeyProviderOptions = {}): KeyProvider {
  const ids = [kms.keyId, ...kms.previousKeyIds]
  const f = options.fetch
  let keys: KeyProvider[]
  switch (kind) {
    case 'aws-kms':
      keys = awsKmsKeys(ids, { endpoint: kms.endpoint })
      break
    case 'gcp-kms': {
      const tokens = gcpMetadataTokens(kms.gcpMetadataHost)
      keys = ids.map((id) => new GcpKmsKey(id, { endpoint: kms.endpoint, tokens, ...(f ? { fetch: f } : {}) }))
      break
    }
    case 'azure-key-vault': {
      const a = kms.azure
      if (!a) throw new TypeError('createKmsKeyChain: azure-key-vault needs the AZURE_* workload identity settings')
      const credentials = workloadIdentityCredentials({ tenantId: a.tenantId, clientId: a.clientId, federatedTokenFile: a.federatedTokenFile, authorityHost: a.authorityHost, ...(f ? { fetch: f } : {}) })
      keys = ids.map((id) => new AzureKeyVaultKey(id, { credentials, ...(f ? { fetch: f } : {}), ...(options.now ? { now: options.now } : {}) }))
      break
    }
    case 'oci-vault': {
      const o = kms.oci
      if (!o || !kms.endpoint) throw new TypeError('createKmsKeyChain: oci-vault needs PLATFORM_KMS_ENDPOINT and its auth settings')
      const credentials = o.auth === 'workload-identity' ? okeWorkloadIdentity({ ...(f ? { fetch: f } : {}) }) : ociConfigFileCredentials({ file: o.configFile, profile: o.profile })
      const endpoint = kms.endpoint
      keys = ids.map((id) => new OciVaultKey(id, { cryptoEndpoint: endpoint, credentials, ...(f ? { fetch: f } : {}) }))
      break
    }
  }
  return new KeyChain(kind, keys[0] as KeyProvider, [...keys.slice(1), ...local])
}

/** What a failed probe says: the key id and a short code, never a value. */
export class KeyProviderProbeError extends Error {
  override readonly name = 'KeyProviderProbeError'
  constructor(
    readonly provider: string,
    readonly kekId: string,
    readonly reason: string,
  ) {
    super(
      `The key provider ${provider} cannot use its current key ${kekId} (${reason}): check PLATFORM_KMS_KEY_ID, that the key is enabled, and the service identity's permission on it (see docs/cloud/secrets-and-keys.md)`,
    )
  }
}

/**
 * Wraps and unwraps 32 random bytes with the current key, under associated data no row uses. Throws
 * `KeyProviderProbeError` when that fails or answers other bytes; answers the time it took (ms).
 */
export async function probeKeyProvider(provider: KeyProvider): Promise<number> {
  const started = performance.now()
  const sample = new Uint8Array(randomBytes(32))
  const aad = `probe:${randomUUID()}`
  try {
    const wrapped = await provider.wrap(sample, aad)
    const back = await provider.unwrap(wrapped, aad)
    if (back.length !== sample.length || !timingSafeEqual(back, sample)) throw new KeyProviderProbeError(provider.id, provider.currentKekId(), 'round_trip_mismatch')
  } catch (err) {
    if (err instanceof KeyProviderProbeError) throw err
    if (err instanceof KeyUnavailableError) throw new KeyProviderProbeError(provider.id, provider.currentKekId(), err.code ? `${err.reason}: ${err.code}` : err.reason)
    throw new KeyProviderProbeError(provider.id, provider.currentKekId(), 'error')
  } finally {
    sample.fill(0)
  }
  return performance.now() - started
}
