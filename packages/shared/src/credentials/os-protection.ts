/**
 * OS secret store hook for credential encryption (issue #10).
 *
 * The desktop app registers a protector backed by Electron `safeStorage`
 * (macOS Keychain, Windows DPAPI, Linux Secret Service / KWallet) at startup.
 * The credentials file is then encrypted with a key that the OS keeps, instead
 * of a key derived from the machine ID.
 *
 * Processes without Electron (tests, the out-of-scope headless server) never
 * register one and keep the machine-bound file encryption.
 *
 * The cloud runner (RUN-04) registers `nexgile-cloud`, whose key the platform
 * holds. Its `decrypt` throws `OsProtectorKeyUnavailableError` for every
 * failure, and it sets `failClosed`, so the store is locked (nothing read,
 * every write refused) instead of moved aside and started empty: a runner
 * given a wrong or rotated key never drops the saved provider keys.
 */

export interface OsSecretProtector {
  /** Which OS store protects the key, e.g. "keychain", "dpapi", "gnome_libsecret". */
  readonly name: string;
  encrypt(plaintext: string): Buffer;
  decrypt(ciphertext: Buffer): string;
  /**
   * Lock instead of deleting a file the store cannot parse (bad magic, too short, or a machine-key
   * file that does not decrypt). The desktop's protector leaves it unset, so its behaviour is unchanged.
   */
  readonly failClosed?: boolean;
}

/**
 * Thrown by `decrypt` when the key the file needs is not available right now (an unknown key id, a
 * key the platform has not given, or a file that fails authentication with every key the protector
 * has). The file is kept as it is and the store is locked; any other error moves the file aside.
 */
export class OsProtectorKeyUnavailableError extends Error {
  constructor(message = 'the key that protects the saved credentials is not available') {
    super(message);
    this.name = 'OsProtectorKeyUnavailableError';
  }
}

/** Why no OS protector is in use (shown in Settings). */
export type OsProtectionUnavailableReason =
  | 'not-registered' // not running in the desktop app
  | 'no-secret-store' // OS store missing or locked (e.g. Linux without a keyring)
  | 'disabled' // turned off with NEXGILE_CREDENTIAL_STORE=file
  | 'key-unavailable'; // a protector is registered, but the file needs a key it does not have (RUN-04)

let protector: OsSecretProtector | null = null;
let unavailableReason: OsProtectionUnavailableReason = 'not-registered';
const listeners = new Set<() => void>();

/** Register (or clear) the OS protector. Clears credential caches so the next read re-checks the file. */
export function setOsSecretProtector(next: OsSecretProtector | null, reason: OsProtectionUnavailableReason = 'no-secret-store'): void {
  protector = next;
  unavailableReason = next ? 'not-registered' : reason;
  for (const listener of listeners) listener();
}

export function getOsSecretProtector(): OsSecretProtector | null {
  return protector;
}

export function getOsProtectionUnavailableReason(): OsProtectionUnavailableReason | null {
  return protector ? null : unavailableReason;
}

/** Internal: lets the file backend drop its cache when the protector changes. */
export function onOsSecretProtectorChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
