/**
 * The key provider (PLT-09 step 1): what wraps the organisation data keys and the platform's signing keys. Every
 * provider implements `KeyProvider`; `local` keeps the master key in the environment (`PLATFORM_MASTER_KEY`, with
 * older keys in `PLATFORM_MASTER_KEYS_PREVIOUS` for unwrapping during a rotation). A cloud KMS adapter implements the
 * same interface once D2 chooses a host (docs/cloud/secrets-and-keys.md, "With a cloud KMS").
 *
 * Wrapping is AES-256-GCM with a random 12-byte IV and associated data naming what is wrapped
 * (`org-key:<orgId>:<version>`, `signing-key:<kid>`), so a wrapped key copied to another row does not unwrap.
 * A failure never says more than which key id was needed: no key, value or ciphertext is ever in a message.
 */
import type { KeysConfig } from '../../config.ts'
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
  /** `local`, or the KMS adapter's name. */
  readonly id: string
  /** The key id new wraps use. */
  currentKekId(): string
  /** True when `unwrap` can open a key wrapped under `kekId` (the current key or a previous one). */
  knows(kekId: string): boolean
  wrap(dek: Uint8Array, aad: string): Promise<WrappedKey>
  /** Throws `KeyUnavailableError` for an unknown key id or a failed authentication. */
  unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array>
}

export type KeyUnavailableReason = 'unknown_key' | 'decrypt_failed' | 'missing_key'

/**
 * A key or value that cannot be opened: its master key is not configured, its data key row is missing, or AES-GCM
 * authentication failed (a changed ciphertext, IV, tag or associated data). Answered 503 `unavailable`; never retried
 * with another key, never answered with partial data.
 */
export class KeyUnavailableError extends Error {
  override readonly name = 'KeyUnavailableError'
  constructor(
    readonly reason: KeyUnavailableReason,
    /** The master key id that was needed, for `unknown_key`. */
    readonly kekId?: string,
  ) {
    super(
      reason === 'unknown_key'
        ? `The master key ${kekId ?? '?'} is not configured (PLATFORM_MASTER_KEY or PLATFORM_MASTER_KEYS_PREVIOUS)`
        : reason === 'missing_key'
          ? 'The data key of this value does not exist'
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

/** The provider of `PLATFORM_KEY_PROVIDER` (config.ts has already refused anything but `local`). */
export function createKeyProvider(config: KeysConfig): KeyProvider {
  switch (config.provider) {
    case 'local':
      return new LocalKeyProvider(config.masterKey, config.previousKeys)
  }
}
