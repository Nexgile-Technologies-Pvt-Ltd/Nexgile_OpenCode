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
 */

export interface OsSecretProtector {
  /** Which OS store protects the key, e.g. "keychain", "dpapi", "gnome_libsecret". */
  readonly name: string;
  encrypt(plaintext: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

/** Why no OS protector is in use (shown in Settings). */
export type OsProtectionUnavailableReason =
  | 'not-registered' // not running in the desktop app
  | 'no-secret-store' // OS store missing or locked (e.g. Linux without a keyring)
  | 'disabled'; // turned off with NEXGILE_CREDENTIAL_STORE=file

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
