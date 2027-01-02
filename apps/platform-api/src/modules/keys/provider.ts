/**
 * The key provider (PLT-09 step 1, PLT-20): what wraps the organisation data keys and the platform's signing keys.
 * Every provider implements `KeyProvider`:
 *
 * - `local` keeps the master key in the environment (`PLATFORM_MASTER_KEY`, with older keys in
 *   `PLATFORM_MASTER_KEYS_PREVIOUS` for unwrapping during a rotation). Development, test and staging only: production
 *   refuses it (PLT-20 step 4).
 * - `aws-kms`, `gcp-kms`, `azure-key-vault` and `oci-vault` (PLT-20) wrap with the cloud's key service, so the master
 *   key never leaves its HSM. The key id (`kek_id`) is the cloud's own id of the key (`PLATFORM_KMS_KEY_ID`); older
 *   keys stay known for unwrapping (`PLATFORM_KMS_KEY_IDS_PREVIOUS`), and so do local master keys in
 *   `PLATFORM_MASTER_KEYS_PREVIOUS`, which is how a deployment moves from `local` to a KMS (`keys.ts rotate-master`).
 *   `kms-providers.ts` builds them; each cloud's file says how it binds the associated data.
 *
 * Wrapping binds associated data naming what is wrapped (`org-key:<orgId>:<version>`, `signing-key:<kid>`), so a
 * wrapped key copied to another row does not unwrap. A failure never says more than which key id was needed and a
 * short code: no key, value or ciphertext is ever in a message.
 */
import type { OrgTx } from '@nexgile/db'
import type { KeysConfig } from '../../config.ts'
import { createKmsKeyChain } from './kms-providers.ts'
import { aeadOpen, aeadSeal } from './aead.ts'
import { kekIdOf } from './kek-id.ts'

export { kekIdOf } from './kek-id.ts'

export interface WrappedKey {
  kekId: string
  ciphertext: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
}

export interface KeyProvider {
  /** `local`, or the KMS provider's name (`aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault`). */
  readonly id: string
  /** The key id new wraps use. */
  currentKekId(): string
  /** True when `unwrap` can open a key wrapped under `kekId` (the current key or a previous one). */
  knows(kekId: string): boolean
  /** Ids of every key this provider can unwrap with, the current one first. */
  kekIds(): string[]
  wrap(dek: Uint8Array, aad: string): Promise<WrappedKey>
  /** Throws `KeyUnavailableError` for an unknown key id, a failed authentication or a key service that cannot be used. */
  unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array>
}

/**
 * - `unknown_key`: the key id is not configured;
 * - `decrypt_failed`: authentication failed (a changed ciphertext, IV, tag or associated data, or another key's);
 * - `missing_key`: the data key row does not exist;
 * - `provider_unavailable`: the key service did not answer, throttled, or refused the call (access, a disabled key):
 *   nothing is wrong with the value, and a later try may work;
 * - `own_key_refused`, `own_key_no_answer`: the organisation's own key (CTL-9) said no, or nothing. `code` is the fault of its check.
 */
export type KeyUnavailableReason = 'unknown_key' | 'decrypt_failed' | 'missing_key' | 'provider_unavailable' | 'own_key_refused' | 'own_key_no_answer'

/** The organisation's own key is why: nothing is wrong with the platform, and it concerns that organisation alone. */
export const isOwnKeyAway = (err: unknown): err is KeyUnavailableError & { readonly reason: 'own_key_refused' | 'own_key_no_answer' } => isKeyUnavailable(err) && (err.reason === 'own_key_refused' || err.reason === 'own_key_no_answer')

/**
 * The keys of customers in their own cloud accounts (CTL-9, modules/customer-keys). A data key that lies under one was wrapped with it first and with the platform's
 * own around that, so each of the two is needed to open it, and the platform's own can be changed without the customer's.
 */
export interface CustomersKeys {
  /** The customer's key for a new data key of the transaction's organisation; null: with the platform's own only. */
  forNew(tx: OrgTx): Promise<string | null>
  wrap(tx: OrgTx, keyId: string, dek: Uint8Array, aad: string): Promise<Uint8Array>
  /** With the organisation's id alone it works for a key that is in memory, and waits until the key service has answered. In a transaction it waits for a moment only. */
  unwrap(tx: OrgTx | string, keyId: string, packed: Uint8Array, aad: string): Promise<Uint8Array>
  forget(orgId: string): void
  forgetAll(): void
}

/**
 * A key or value that cannot be opened: its master key is not configured, its data key row is missing, or AES-GCM
 * authentication failed (a changed ciphertext, IV, tag or associated data). Answered 503 `unavailable`; never retried
 * with another key, never answered with partial data.
 */
export class KeyUnavailableError extends Error {
  override readonly name = 'KeyUnavailableError'
  constructor(
    readonly reason: KeyUnavailableReason,
    /** The master key id that was needed, for `unknown_key` (and the key a `provider_unavailable` call used). */
    readonly kekId?: string,
    /** For `provider_unavailable`: a short code of what the key service answered (`ThrottlingException`, `status_503`, `timeout` …). */
    readonly code?: string,
  ) {
    super(
      reason === 'unknown_key'
        ? `The master key ${kekId ?? '?'} is not configured (PLATFORM_KMS_KEY_ID, PLATFORM_KMS_KEY_IDS_PREVIOUS, PLATFORM_MASTER_KEY or PLATFORM_MASTER_KEYS_PREVIOUS)`
        : reason === 'missing_key'
          ? 'The data key of this value does not exist'
          : reason === 'provider_unavailable'
            ? `The key service cannot be used now (${code ?? 'error'})`
            : reason === 'own_key_refused' || reason === 'own_key_no_answer'
              ? `The organisation's own key cannot be used now (${code ?? 'error'})`
              : 'A key or value failed to decrypt',
    )
  }
}

export function isKeyUnavailable(err: unknown): err is KeyUnavailableError {
  return err instanceof KeyUnavailableError
}

/** The `local` provider: the master key and the previous keys from the environment. */
export class LocalKeyProvider implements KeyProvider {
  readonly id = 'local'
  private readonly current: { id: string; key: Uint8Array }
  private readonly keys = new Map<string, Uint8Array>()

  constructor(masterKey: Uint8Array, previousKeys: readonly Uint8Array[] = []) {
    if (masterKey.length !== 32) throw new TypeError('LocalKeyProvider: the master key must be 32 bytes')
    this.current = { id: kekIdOf(masterKey), key: masterKey }
    this.keys.set(this.current.id, masterKey)
    for (const key of previousKeys) {
      if (key.length !== 32) throw new TypeError('LocalKeyProvider: every previous key must be 32 bytes')
      const id = kekIdOf(key)
      if (!this.keys.has(id)) this.keys.set(id, key)
    }
  }

  currentKekId(): string {
    return this.current.id
  }

  /** Ids of every key this provider can unwrap with, the current one first. */
  kekIds(): string[] {
    return [...this.keys.keys()]
  }

  knows(kekId: string): boolean {
    return this.keys.has(kekId)
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    const sealed = aeadSeal(this.current.key, dek, aad)
    return { kekId: this.current.id, ...sealed }
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    const key = this.keys.get(wrapped.kekId)
    if (!key) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    try {
      return aeadOpen(key, wrapped, aad)
    } catch {
      throw new KeyUnavailableError('decrypt_failed')
    }
  }
}

/**
 * One provider made of several: `current` wraps; any of them unwraps a key wrapped under one of its ids. A KMS
 * provider is a chain of one provider per configured key (the current one, then `PLATFORM_KMS_KEY_IDS_PREVIOUS`), with
 * the local master keys of `PLATFORM_MASTER_KEYS_PREVIOUS` last, so rows a deployment wrapped before it moved to a KMS
 * stay readable until `rotate-master` has re-wrapped them.
 */
export class KeyChain implements KeyProvider {
  constructor(
    readonly id: string,
    private readonly current: KeyProvider,
    private readonly others: readonly KeyProvider[] = [],
  ) {}

  currentKekId(): string {
    return this.current.currentKekId()
  }

  kekIds(): string[] {
    return [...new Set([this.current, ...this.others].flatMap((p) => p.kekIds()))]
  }

  knows(kekId: string): boolean {
    return this.owner(kekId) !== undefined
  }

  wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    return this.current.wrap(dek, aad)
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    const owner = this.owner(wrapped.kekId)
    if (!owner) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    return owner.unwrap(wrapped, aad)
  }

  private owner(kekId: string): KeyProvider | undefined {
    if (this.current.knows(kekId)) return this.current
    return this.others.find((p) => p.knows(kekId))
  }
}

export interface CreateKeyProviderOptions {
  /** The KMS providers' HTTP client (tests: a stand-in's). */
  fetch?: typeof fetch
  now?: () => number
}

/** The provider of `PLATFORM_KEY_PROVIDER` (config.ts has already checked its settings). */
export function createKeyProvider(config: KeysConfig, options: CreateKeyProviderOptions = {}): KeyProvider {
  switch (config.provider) {
    case 'local':
      return new LocalKeyProvider(config.masterKey, config.previousKeys)
    default: {
      if (!config.kms) throw new TypeError(`createKeyProvider: ${config.provider} has no KMS settings`)
      const local = config.previousKeys.length > 0 ? [new LocalKeyProvider(config.previousKeys[0] as Uint8Array, config.previousKeys.slice(1))] : []
      return createKmsKeyChain(config.provider, config.kms, local, options)
    }
  }
}
