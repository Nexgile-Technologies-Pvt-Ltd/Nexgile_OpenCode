/**
 * The `aws-kms` key provider (PLT-20 M1): AWS KMS `Encrypt` and `Decrypt` with a symmetric key, through the AWS SDK.
 * `NEXGILE_CLOUD=aws` makes it the default.
 *
 * - The key id (`kek_id`) is the key's ARN (`arn:aws:kms:<region>:<account>:key/<id>`), never an alias: an alias can
 *   be moved to another key, and `kek_id` must name the key that wrapped a row. The region is the ARN's.
 * - The associated data is the encryption context `{ "nexgile:aad": <aad> }`, so KMS refuses a wrapped key copied to
 *   another row; the key policy can require it (`kms:EncryptionContextKeys`). `Decrypt` names the key (`KeyId`), so a
 *   ciphertext of another key is refused (`IncorrectKeyException`) rather than opened with whatever key it names.
 * - The wrapped key is KMS's ciphertext blob (it carries the key material version: automatic rotation needs nothing
 *   here); the IV and tag columns stay empty.
 * - Credentials come from the SDK's default chain: EKS Pod Identity in a pod (`AWS_CONTAINER_CREDENTIALS_FULL_URI`),
 *   `AWS_ACCESS_KEY_ID` against LocalStack. `PLATFORM_KMS_ENDPOINT` points the client elsewhere (LocalStack, or a VPC
 *   endpoint's own DNS name).
 * - Each attempt has `KMS_CALL_TIMEOUT_MS`; the SDK's standard retry makes at most `KMS_ATTEMPTS` attempts (throttling,
 *   5xx and network failures only).
 *
 * Failures: `InvalidCiphertextException` and `IncorrectKeyException` are `decrypt_failed`; anything else (access,
 * a disabled or deleted key, throttling, no answer) is `provider_unavailable` with the error's name as its code. The
 * SDK's own message never leaves this file.
 */
import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms'
import { sdkWay } from '../installation/way-out.ts'
import { KMS_ATTEMPTS, KMS_CALL_TIMEOUT_MS, fetchCodeOf } from './kms-http.ts'
import { AWS_KMS_KEY_ARN } from './kms-ids.ts'
import { KeyUnavailableError, type KeyProvider, type WrappedKey } from './provider.ts'

/** The encryption context's one key: the associated data PLT-09 binds every wrapped key to. */
export const AWS_KMS_CONTEXT_KEY = 'nexgile:aad'

export { AWS_KMS_KEY_ARN }

/** The region of a key ARN, or null when it is not one. */
export function awsKmsRegionOf(arn: string): string | null {
  return AWS_KMS_KEY_ARN.exec(arn)?.[1] ?? null
}

export interface AwsKmsOptions {
  /** PLATFORM_KMS_ENDPOINT, or null for the region's own endpoint. */
  endpoint: string | null
  timeoutMs?: number
  /** One client per region (tests pass a client of their own). */
  clientFor?: (region: string) => KMSClient
}

const DECRYPT_FAILED = new Set(['InvalidCiphertextException', 'IncorrectKeyException'])

const CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

/**
 * The service's error code: the SDK's error name, or the wire `__type` when the SDK could not map it to its class (a
 * second copy of `@smithy/core` in node_modules does that, naming every error `Error`).
 */
export function awsKmsErrorCode(err: unknown): string {
  const e = err as { name?: unknown; __type?: unknown } | null
  const name = e?.name
  if (typeof name === 'string' && CODE.test(name) && name !== 'Error') return name === 'AbortError' ? 'timeout' : name
  const wire = typeof e?.__type === 'string' ? (e.__type.split('#').at(-1) ?? '').split(':')[0] : ''
  if (wire && CODE.test(wire)) return wire
  return fetchCodeOf(err)
}
const codeOf = awsKmsErrorCode

/** One KMS key as a provider (`kms-providers.ts` chains the current key and the previous ones). */
export class AwsKmsKey implements KeyProvider {
  readonly id = 'aws-kms'
  private readonly client: KMSClient
  private readonly timeoutMs: number

  constructor(
    readonly arn: string,
    client: KMSClient,
    timeoutMs = KMS_CALL_TIMEOUT_MS,
  ) {
    if (!AWS_KMS_KEY_ARN.test(arn)) throw new TypeError('AwsKmsKey: the key id must be a KMS key ARN')
    this.client = client
    this.timeoutMs = timeoutMs
  }

  currentKekId(): string {
    return this.arn
  }

  kekIds(): string[] {
    return [this.arn]
  }

  knows(kekId: string): boolean {
    return kekId === this.arn
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    let out: { CiphertextBlob?: Uint8Array; KeyId?: string }
    try {
      out = await this.client.send(new EncryptCommand({ KeyId: this.arn, Plaintext: dek, EncryptionContext: { [AWS_KMS_CONTEXT_KEY]: aad } }), {
        abortSignal: AbortSignal.timeout(this.timeoutMs * KMS_ATTEMPTS),
      })
    } catch (err) {
      throw new KeyUnavailableError('provider_unavailable', this.arn, codeOf(err))
    }
    if (!(out.CiphertextBlob instanceof Uint8Array) || out.CiphertextBlob.length === 0) throw new KeyUnavailableError('provider_unavailable', this.arn, 'encrypt_malformed')
    // KMS answers the key ARN; anything else means the request reached another key than the one this row will name.
    if (out.KeyId !== undefined && out.KeyId !== this.arn) throw new KeyUnavailableError('provider_unavailable', this.arn, 'encrypt_other_key')
    return { kekId: this.arn, ciphertext: new Uint8Array(out.CiphertextBlob), iv: new Uint8Array(0), tag: new Uint8Array(0) }
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    if (wrapped.kekId !== this.arn) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    if (wrapped.ciphertext.length === 0 || wrapped.iv.length !== 0 || wrapped.tag.length !== 0) throw new KeyUnavailableError('decrypt_failed')
    let out: { Plaintext?: Uint8Array; KeyId?: string }
    try {
      out = await this.client.send(new DecryptCommand({ KeyId: this.arn, CiphertextBlob: wrapped.ciphertext, EncryptionContext: { [AWS_KMS_CONTEXT_KEY]: aad } }), {
        abortSignal: AbortSignal.timeout(this.timeoutMs * KMS_ATTEMPTS),
      })
    } catch (err) {
      const code = codeOf(err)
      if (DECRYPT_FAILED.has(code)) throw new KeyUnavailableError('decrypt_failed')
      throw new KeyUnavailableError('provider_unavailable', this.arn, code)
    }
    if (!(out.Plaintext instanceof Uint8Array)) throw new KeyUnavailableError('provider_unavailable', this.arn, 'decrypt_malformed')
    if (out.KeyId !== undefined && out.KeyId !== this.arn) throw new KeyUnavailableError('decrypt_failed')
    const plaintext = new Uint8Array(out.Plaintext)
    out.Plaintext.fill(0)
    return plaintext
  }
}

/** A KMS client of `region` with the time limits and retry above. */
export function awsKmsClient(
  region: string,
  // CTL-9: a sign-in to a customer's account instead of the service's own
  options: Pick<AwsKmsOptions, 'endpoint' | 'timeoutMs'> & { credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken: string } },
): KMSClient {
  const timeout = options.timeoutMs ?? KMS_CALL_TIMEOUT_MS
  return new KMSClient({
    region,
    ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    ...(options.credentials && { credentials: options.credentials }),
    maxAttempts: KMS_ATTEMPTS,
    retryMode: 'standard',
    ...sdkWay({ requestTimeout: timeout, connectionTimeout: Math.min(timeout, 3_000) }),
  })
}

/** Providers for `arns` (the current key first), one client per region. */
export function awsKmsKeys(arns: readonly string[], options: AwsKmsOptions): AwsKmsKey[] {
  const clients = new Map<string, KMSClient>()
  const clientFor = options.clientFor ?? ((region: string) => awsKmsClient(region, options))
  return arns.map((arn) => {
    const region = awsKmsRegionOf(arn)
    if (!region) throw new TypeError('awsKmsKeys: every key id must be a KMS key ARN')
    let client = clients.get(region)
    if (!client) {
      client = clientFor(region)
      clients.set(region, client)
    }
    return new AwsKmsKey(arn, client, options.timeoutMs)
  })
}
