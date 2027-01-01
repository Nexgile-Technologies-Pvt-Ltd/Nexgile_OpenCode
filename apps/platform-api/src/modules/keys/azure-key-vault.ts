/**
 * The `azure-key-vault` key provider (PLT-20 M2): Azure Key Vault `wrapKey` and `unwrapKey` (RSA-OAEP-256) with an RSA
 * key, through its REST API, with Entra Workload ID and no secret. `NEXGILE_CLOUD=azure` makes it the default.
 *
 * - The key id (`kek_id`) is the key's versionless identifier (`https://<vault>.vault.azure.net/keys/<name>`, or a
 *   Managed HSM's `https://<hsm>.managedhsm.azure.net/keys/<name>`), as infra/tofu's `kms` module hands it out.
 * - `wrapKey` takes no associated data, so the data key is sealed with AES-256-GCM under a fresh 32-byte content key
 *   with the associated data (and the key version) bound, and only that content key is wrapped by Key Vault. The
 *   wrapped key column holds a small envelope: format byte 1, the key version that wrapped, the wrapped content key and
 *   the sealed data key; the IV and tag columns hold the inner seal's.
 * - New wraps use the key's current version, read from Key Vault (`GET keys/<name>`) and kept for ten minutes, so a
 *   rotation (yearly, infra/tofu) is picked up without a restart; `unwrapKey` uses the version the envelope names, so
 *   rows wrapped before a rotation keep opening while that version is enabled.
 * - Credentials: AKS workload identity's variables (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_FEDERATED_TOKEN_FILE`,
 *   `AZURE_AUTHORITY_HOST`); the identity needs *Key Vault Crypto User* on the key (or a Managed HSM's
 *   *Managed HSM Crypto User*): get, wrapKey and unwrapKey.
 *
 * Failures: 400 or 404 on `unwrapKey` (a version this key does not have), or a seal that does not open, is
 * `decrypt_failed`; anything else (401, 403, a disabled key, 429, no answer) is `provider_unavailable` with the
 * status and Key Vault's error code.
 */
import { randomBytes } from 'node:crypto'
import { AzureCredentialError, type AzureCredentials } from '../storage/azure-blob-store.ts'
import { AEAD_KEY_BYTES, aeadOpen, aeadSeal } from './aead.ts'
import { b64url, fromB64, KMS_CALL_TIMEOUT_MS, kmsCall, safeCode, unavailableFor, type KmsRequest } from './kms-http.ts'
import { AZURE_DEV_KEY_ID, AZURE_KEY_ID } from './kms-ids.ts'
import { KeyUnavailableError, type KeyProvider, type WrappedKey } from './provider.ts'

export const AZURE_KEY_VAULT_API_VERSION = '7.4'
export const AZURE_WRAP_ALG = 'RSA-OAEP-256'
/** How long the key's current version is used before Key Vault is asked again. */
export const AZURE_KEY_VERSION_TTL_MS = 10 * 60_000
/** How long a known current version is still used while Key Vault cannot be asked. */
export const AZURE_KEY_VERSION_STALE_MS = 24 * 60 * 60_000
const ENVELOPE_FORMAT = 1

export { AZURE_DEV_KEY_ID, AZURE_KEY_ID }

/** The Entra scope of `keyId`'s service. */
export function azureKeyVaultScope(keyId: string): string {
  const host = new URL(keyId).hostname
  if (host.endsWith('.managedhsm.azure.net')) return 'https://managedhsm.azure.net/.default'
  if (host.endsWith('.vault.azure.cn')) return 'https://vault.azure.cn/.default'
  if (host.endsWith('.vault.usgovcloudapi.net')) return 'https://vault.usgovcloudapi.net/.default'
  return 'https://vault.azure.net/.default'
}

export interface AzureKeyVaultOptions {
  credentials: AzureCredentials
  fetch?: typeof fetch
  timeoutMs?: number
  now?: () => number
}

const VERSION = /^[A-Za-z0-9]{1,64}$/

/** The envelope's parts, or null when it is not one. */
export function parseAzureEnvelope(bytes: Uint8Array): { version: string; wrappedCek: Uint8Array; sealed: Uint8Array } | null {
  if (bytes.length < 4 || bytes[0] !== ENVELOPE_FORMAT) return null
  const vlen = bytes[1] as number
  if (vlen === 0 || bytes.length < 2 + vlen + 2) return null
  const version = Buffer.from(bytes.subarray(2, 2 + vlen)).toString('latin1')
  if (!VERSION.test(version)) return null
  const at = 2 + vlen
  const clen = ((bytes[at] as number) << 8) | (bytes[at + 1] as number)
  if (clen === 0 || bytes.length < at + 2 + clen + 1) return null
  return { version, wrappedCek: bytes.subarray(at + 2, at + 2 + clen), sealed: bytes.subarray(at + 2 + clen) }
}

function envelope(version: string, wrappedCek: Uint8Array, sealed: Uint8Array): Uint8Array {
  const v = Buffer.from(version, 'latin1')
  const out = new Uint8Array(2 + v.length + 2 + wrappedCek.length + sealed.length)
  out[0] = ENVELOPE_FORMAT
  out[1] = v.length
  out.set(v, 2)
  out[2 + v.length] = (wrappedCek.length >> 8) & 0xff
  out[3 + v.length] = wrappedCek.length & 0xff
  out.set(wrappedCek, 4 + v.length)
  out.set(sealed, 4 + v.length + wrappedCek.length)
  return out
}

/** One Key Vault key (all its versions) as a provider. */
export class AzureKeyVaultKey implements KeyProvider {
  readonly id = 'azure-key-vault'
  private readonly scope: string
  private readonly now: () => number
  private current: { version: string; at: number } | null = null
  private pending: Promise<string> | null = null

  constructor(
    readonly keyId: string,
    private readonly options: AzureKeyVaultOptions,
  ) {
    if (!AZURE_KEY_ID.test(keyId) && !AZURE_DEV_KEY_ID.test(keyId)) throw new TypeError('AzureKeyVaultKey: the key id must be a versionless Key Vault key identifier')
    this.scope = azureKeyVaultScope(keyId)
    this.now = options.now ?? Date.now
  }

  currentKekId(): string {
    return this.keyId
  }

  kekIds(): string[] {
    return [this.keyId]
  }

  knows(kekId: string): boolean {
    return kekId === this.keyId
  }

  private request(method: 'GET' | 'POST', url: string, body?: Record<string, unknown>): () => Promise<KmsRequest> {
    return async () => {
      let token: string
      try {
        token = await this.options.credentials.token(this.scope)
      } catch (err) {
        throw new KeyUnavailableError('provider_unavailable', this.keyId, err instanceof AzureCredentialError ? `credentials_${err.reason}`.slice(0, 64) : 'credentials_error')
      }
      return {
        method,
        url: `${url}?api-version=${AZURE_KEY_VAULT_API_VERSION}`,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }
    }
  }

  private call(method: 'GET' | 'POST', url: string, body?: Record<string, unknown>) {
    return kmsCall({ fetch: this.options.fetch, request: this.request(method, url, body), kekId: this.keyId, timeoutMs: this.options.timeoutMs ?? KMS_CALL_TIMEOUT_MS })
  }

  private static errorCode(json: Record<string, unknown> | null): string {
    const error = (json?.error ?? null) as { code?: unknown; innererror?: { code?: unknown } | null } | null
    // `Forbidden` alone does not say whether the right is missing or the key is switched off (`KeyDisabled`)
    return [error?.code, error?.innererror?.code].map(safeCode).filter(Boolean).join('_')
  }

  /** The key's current version, from Key Vault every ten minutes (an older one while Key Vault cannot be asked). */
  async currentVersion(): Promise<string> {
    const hit = this.current
    if (hit && this.now() - hit.at < AZURE_KEY_VERSION_TTL_MS) return hit.version
    this.pending ??= this.readCurrentVersion().finally(() => {
      this.pending = null
    })
    try {
      return await this.pending
    } catch (err) {
      if (hit && err instanceof KeyUnavailableError && err.reason === 'provider_unavailable' && this.now() - hit.at < AZURE_KEY_VERSION_STALE_MS) return hit.version
      throw err
    }
  }

  private async readCurrentVersion(): Promise<string> {
    const res = await this.call('GET', this.keyId)
    if (res.status !== 200) throw unavailableFor(this.keyId, res.status, AzureKeyVaultKey.errorCode(res.json))
    const key = (res.json?.key ?? null) as { kid?: unknown } | null
    const attributes = (res.json?.attributes ?? null) as { enabled?: unknown } | null
    const kid = typeof key?.kid === 'string' ? key.kid : ''
    const version = kid.startsWith(`${this.keyId}/`) ? kid.slice(this.keyId.length + 1) : ''
    if (!VERSION.test(version)) throw new KeyUnavailableError('provider_unavailable', this.keyId, 'key_malformed')
    if (attributes?.enabled === false) throw new KeyUnavailableError('provider_unavailable', this.keyId, 'key_disabled')
    this.current = { version, at: this.now() }
    return version
  }

  /** The inner seal's associated data: the caller's, bound to this key and version. */
  private innerAad(version: string, aad: string): string {
    return `azure-key-vault:${this.keyId}/${version}:${aad}`
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    const version = await this.currentVersion()
    const cek = new Uint8Array(randomBytes(AEAD_KEY_BYTES))
    try {
      const sealed = aeadSeal(cek, dek, this.innerAad(version, aad))
      const res = await this.call('POST', `${this.keyId}/${version}/wrapkey`, { alg: AZURE_WRAP_ALG, value: b64url(cek) })
      if (res.status !== 200) {
        // A version disabled since it was read: read the current one again on the next wrap.
        this.current = null
        throw unavailableFor(this.keyId, res.status, AzureKeyVaultKey.errorCode(res.json))
      }
      const wrappedCek = fromB64(res.json?.value)
      if (res.json?.kid !== `${this.keyId}/${version}`) throw new KeyUnavailableError('provider_unavailable', this.keyId, 'wrap_other_key')
      if (!wrappedCek || wrappedCek.length === 0 || wrappedCek.length > 1024) throw new KeyUnavailableError('provider_unavailable', this.keyId, 'wrap_malformed')
      return { kekId: this.keyId, ciphertext: envelope(version, wrappedCek, sealed.ciphertext), iv: sealed.iv, tag: sealed.tag }
    } finally {
      cek.fill(0)
    }
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    if (wrapped.kekId !== this.keyId) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    const parts = parseAzureEnvelope(wrapped.ciphertext)
    if (!parts) throw new KeyUnavailableError('decrypt_failed')
    const res = await this.call('POST', `${this.keyId}/${parts.version}/unwrapkey`, { alg: AZURE_WRAP_ALG, value: b64url(parts.wrappedCek) })
    // 400: the content key does not decrypt with that version; 404: the envelope names a version this key does not
    // have (another key's, or one purged). Either way this row cannot be opened; the key service itself is fine.
    if (res.status === 400 || res.status === 404) throw new KeyUnavailableError('decrypt_failed')
    if (res.status !== 200) throw unavailableFor(this.keyId, res.status, AzureKeyVaultKey.errorCode(res.json))
    const cek = fromB64(res.json?.value)
    if (!cek || cek.length !== AEAD_KEY_BYTES) throw new KeyUnavailableError('decrypt_failed')
    try {
      return aeadOpen(cek, { ciphertext: parts.sealed, iv: wrapped.iv, tag: wrapped.tag }, this.innerAad(parts.version, aad))
    } catch {
      throw new KeyUnavailableError('decrypt_failed')
    } finally {
      cek.fill(0)
    }
  }
}
