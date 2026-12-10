/**
 * The `gcp-kms` key provider (PLT-20 M2): Cloud KMS `encrypt` and `decrypt` with a symmetric key, through its REST
 * API, with workload identity and no static key. `NEXGILE_CLOUD=gcp` makes it the default.
 *
 * - The key id (`kek_id`) is the crypto key's resource name
 *   (`projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>`), never a version: `encrypt` uses the key's primary
 *   version, and the ciphertext names the version that made it, so `decrypt` needs no version and Cloud KMS's own
 *   rotation (every 90 days, infra/tofu) needs nothing here. Old versions must stay enabled while rows use them.
 * - The associated data is Cloud KMS's additional authenticated data, so a wrapped key copied to another row does not
 *   decrypt (400 `INVALID_ARGUMENT`).
 * - Every request and answer carries CRC32C checksums (Google's data integrity guidance): the request's are checked by
 *   Cloud KMS (`verified*Crc32c`), the answer's here. A mismatch is treated as no answer and tried again.
 * - Credentials: an access token from the GKE metadata server (`GCE_METADATA_HOST`, else metadata.google.internal);
 *   the Kubernetes service account's Google service account needs `roles/cloudkms.cryptoKeyEncrypterDecrypter` on the
 *   key. `PLATFORM_KMS_ENDPOINT` replaces `https://cloudkms.googleapis.com` (a stand-in, a Private Service Connect name).
 *
 * Failures: 400 `INVALID_ARGUMENT` on `decrypt` is `decrypt_failed`; anything else (403, 404, a disabled version's
 * `FAILED_PRECONDITION`, 429, no answer) is `provider_unavailable` with the status and Google's status name.
 */
import { GcsCredentialError, metadataCredentials, type GcsCredentials } from '../storage/gcs-store.ts'
import { b64, fromB64, KMS_CALL_TIMEOUT_MS, kmsCall, safeCode, unavailableFor, type KmsRequest } from './kms-http.ts'
import { GCP_KMS_KEY_NAME } from './kms-ids.ts'
import { KeyUnavailableError, type KeyProvider, type WrappedKey } from './provider.ts'

export const GCP_KMS_ENDPOINT = 'https://cloudkms.googleapis.com'

export { GCP_KMS_KEY_NAME }

/** Where the token comes from (the GKE metadata server in a pod). */
export interface GcpTokenSource {
  token(): Promise<string>
}

const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC32C (Castagnoli) of `bytes`, as Cloud KMS's `*Crc32c` fields want it. */
export function crc32c(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = (CRC32C_TABLE[(crc ^ (bytes[i] as number)) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** An int64 field of Cloud KMS's JSON (a string, or a number from a stand-in). */
const int64 = (value: unknown): number | null => (typeof value === 'string' && /^\d{1,20}$/.test(value) ? Number(value) : typeof value === 'number' && Number.isInteger(value) ? value : null)

export interface GcpKmsOptions {
  /** PLATFORM_KMS_ENDPOINT, or null for Cloud KMS's own. */
  endpoint: string | null
  tokens: GcpTokenSource
  fetch?: typeof fetch
  timeoutMs?: number
}

/** The metadata server's tokens (`GCE_METADATA_HOST` names another host, for a stand-in). */
export function gcpMetadataTokens(metadataHost: string | null): GcpTokenSource {
  const creds: GcsCredentials = metadataCredentials({ ...(metadataHost ? { metadataOrigin: `http://${metadataHost}` } : {}) })
  return { token: () => creds.token() }
}

/** One Cloud KMS crypto key as a provider. */
export class GcpKmsKey implements KeyProvider {
  readonly id = 'gcp-kms'
  private readonly endpoint: string

  constructor(
    readonly name: string,
    private readonly options: GcpKmsOptions,
  ) {
    if (!GCP_KMS_KEY_NAME.test(name)) throw new TypeError('GcpKmsKey: the key id must be a crypto key name (projects/…/cryptoKeys/…)')
    this.endpoint = (options.endpoint ?? GCP_KMS_ENDPOINT).replace(/\/+$/, '')
  }

  currentKekId(): string {
    return this.name
  }

  kekIds(): string[] {
    return [this.name]
  }

  knows(kekId: string): boolean {
    return kekId === this.name
  }

  private request(method: 'encrypt' | 'decrypt', body: Record<string, unknown>): () => Promise<KmsRequest> {
    return async () => {
      let token: string
      try {
        token = await this.options.tokens.token()
      } catch (err) {
        throw new KeyUnavailableError('provider_unavailable', this.name, err instanceof GcsCredentialError ? `credentials_${err.reason}`.slice(0, 64) : 'credentials_error')
      }
      return {
        method: 'POST',
        url: `${this.endpoint}/v1/${this.name}:${method}`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
    }
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    const aadBytes = new TextEncoder().encode(aad)
    const body = { plaintext: b64(dek), additionalAuthenticatedData: b64(aadBytes), plaintextCrc32c: String(crc32c(dek)), additionalAuthenticatedDataCrc32c: String(crc32c(aadBytes)) }
    for (let integrity = 0; integrity < 2; integrity++) {
      const res = await kmsCall({ fetch: this.options.fetch, request: this.request('encrypt', body), kekId: this.name, timeoutMs: this.options.timeoutMs ?? KMS_CALL_TIMEOUT_MS })
      const err = (res.json?.error ?? null) as { status?: unknown } | null
      if (res.status !== 200) throw unavailableFor(this.name, res.status, safeCode(err?.status))
      const j = res.json ?? {}
      const ciphertext = fromB64(j.ciphertext)
      const version = typeof j.name === 'string' ? j.name : ''
      // The answer must be for this key, and Cloud KMS must have checked what it received.
      if (!version.startsWith(`${this.name}/cryptoKeyVersions/`)) throw new KeyUnavailableError('provider_unavailable', this.name, 'encrypt_other_key')
      if (!ciphertext || ciphertext.length === 0 || j.verifiedPlaintextCrc32c !== true || j.verifiedAdditionalAuthenticatedDataCrc32c !== true || int64(j.ciphertextCrc32c) !== crc32c(ciphertext)) {
        continue
      }
      return { kekId: this.name, ciphertext, iv: new Uint8Array(0), tag: new Uint8Array(0) }
    }
    throw new KeyUnavailableError('provider_unavailable', this.name, 'integrity_check_failed')
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    if (wrapped.kekId !== this.name) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    if (wrapped.ciphertext.length === 0 || wrapped.iv.length !== 0 || wrapped.tag.length !== 0) throw new KeyUnavailableError('decrypt_failed')
    const aadBytes = new TextEncoder().encode(aad)
    const body = {
      ciphertext: b64(wrapped.ciphertext),
      additionalAuthenticatedData: b64(aadBytes),
      ciphertextCrc32c: String(crc32c(wrapped.ciphertext)),
      additionalAuthenticatedDataCrc32c: String(crc32c(aadBytes)),
    }
    for (let integrity = 0; integrity < 2; integrity++) {
      const res = await kmsCall({ fetch: this.options.fetch, request: this.request('decrypt', body), kekId: this.name, timeoutMs: this.options.timeoutMs ?? KMS_CALL_TIMEOUT_MS })
      const status = safeCode(((res.json?.error ?? null) as { status?: unknown } | null)?.status)
      if (res.status === 400 && status === 'INVALID_ARGUMENT') throw new KeyUnavailableError('decrypt_failed')
      if (res.status !== 200) throw unavailableFor(this.name, res.status, status)
      const plaintext = fromB64(res.json?.plaintext ?? '')
      if (!plaintext || int64(res.json?.plaintextCrc32c) !== crc32c(plaintext)) continue
      return plaintext
    }
    throw new KeyUnavailableError('provider_unavailable', this.name, 'integrity_check_failed')
  }
}
