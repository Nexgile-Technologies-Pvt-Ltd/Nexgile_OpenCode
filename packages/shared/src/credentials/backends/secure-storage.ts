/**
 * Secure Storage Backend
 *
 * Stores credentials in an encrypted file at ~/.nexgile-opencode/credentials.enc
 * Uses AES-256-GCM for authenticated encryption.
 *
 * Two ways to protect the file (issue #10):
 *
 * 1. OS keychain (desktop app, the default when available). The desktop app
 *    registers an OsSecretProtector backed by Electron safeStorage (macOS
 *    Keychain, Windows DPAPI, Linux Secret Service/KWallet). The payload is
 *    encrypted with the OS-held key and header flag FLAG_OS_PROTECTED is set.
 * 2. Machine key (fallback). AES-256-GCM with a key derived by PBKDF2 from the
 *    OS hardware UUID (macOS IOPlatformUUID, Windows MachineGuid, Linux
 *    machine-id). Used when no OS secret store is available, e.g. Linux without
 *    a keyring, or outside the desktop app.
 *
 * Migration: a machine-key file is re-encrypted with the OS keychain the first
 * time it is read while a protector is registered, so no credential has to be
 * entered again. If the file is keychain-protected but the keychain is not
 * available (locked keyring, different desktop session), the store is "locked":
 * reads return nothing and writes are refused, so saved credentials are never
 * overwritten. A keychain-protected file that cannot be decrypted is moved
 * aside (credentials.enc.unreadable-<time>), not deleted.
 *
 * File format:
 *   [Header - 64 bytes]
 *   ├── Magic: "CRAFT01\0" (8 bytes)
 *   ├── Flags: uint32 LE (4 bytes) - bit 0: FLAG_OS_PROTECTED
 *   ├── Salt: 32 bytes (PBKDF2 salt; unused when OS-protected)
 *   ├── Reserved: 20 bytes
 *   [Encrypted Payload, machine key]
 *   ├── IV: 12 bytes (random per write)
 *   ├── Auth Tag: 16 bytes (GCM authentication)
 *   └── Ciphertext: variable (encrypted JSON)
 *   [Encrypted Payload, OS-protected]
 *   └── safeStorage ciphertext of the JSON (format owned by Electron)
 */

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  pbkdf2Sync,
  createHash,
} from 'crypto';
import { execSync } from 'child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync, copyFileSync, chmodSync, renameSync } from 'fs';
import { hostname, userInfo, homedir } from 'os';
import { join, dirname } from 'path';

import type { CredentialBackend } from './types.ts';
import type { CredentialId, StoredCredential } from '../types.ts';
import { credentialIdToAccount, accountToCredentialId } from '../types.ts';
import { CONFIG_DIR, PREVIOUS_CONFIG_DIR_NAME } from '../../config/paths.ts';
import { getOsSecretProtector, getOsProtectionUnavailableReason, onOsSecretProtectorChange, type OsProtectionUnavailableReason } from '../os-protection.ts';
import { debug } from '../../utils/debug.ts';

// File location
const CREDENTIALS_FILE = join(CONFIG_DIR, 'credentials.enc');

// One-time migration: upstream v0.13.5 always stored credentials in the default
// config dir (then <home>/<PREVIOUS_CONFIG_DIR_NAME>) even when the config-dir env
// override was set. Copy on first start so credentials survive. This names the old
// default on purpose: the current one (~/.nexgile-opencode) is never where that
// version wrote, and reading it would copy the person's real credentials into every
// other config dir (a test's, a second instance's).
const LEGACY_CREDENTIALS_FILE = join(homedir(), PREVIOUS_CONFIG_DIR_NAME, 'credentials.enc');
function migrateCredentialsIfNeeded(): void {
  if (CREDENTIALS_FILE === LEGACY_CREDENTIALS_FILE) return;
  if (existsSync(CREDENTIALS_FILE) || !existsSync(LEGACY_CREDENTIALS_FILE)) return;
  try {
    mkdirSync(dirname(CREDENTIALS_FILE), { recursive: true, mode: 0o700 });
    copyFileSync(LEGACY_CREDENTIALS_FILE, CREDENTIALS_FILE);
    chmodSync(CREDENTIALS_FILE, 0o600);
  } catch {
    // Best-effort: proceed with empty store rather than crashing startup.
  }
}

// File format constants
const MAGIC_BYTES = Buffer.from('CRAFT01\0');
const HEADER_SIZE = 64;
const MAGIC_SIZE = 8;
const FLAGS_SIZE = 4;
const SALT_SIZE = 32;
const IV_SIZE = 12;
const AUTH_TAG_SIZE = 16;
const KEY_SIZE = 32;

/** Header flag: payload is encrypted by the OS secret store (safeStorage). */
export const FLAG_OS_PROTECTED = 0x1;

export const CREDENTIALS_LOCKED_MESSAGE =
  'Saved credentials are protected by the OS keychain, which is not available right now. ' +
  'Unlock your keychain (or sign in to your desktop session) and restart Nexgile Code.';

/** How the credentials file is protected right now (shown in Settings). */
export interface CredentialProtectionStatus {
  /** os-keychain: OS secret store; machine-key: fallback file key; locked: keychain file but no keychain. */
  mode: 'os-keychain' | 'machine-key' | 'locked';
  /** OS store in use, e.g. "keychain", "dpapi", "gnome_libsecret" (os-keychain mode only). */
  store?: string;
  /** Why the OS keychain is not used (machine-key and locked modes). */
  reason?: OsProtectionUnavailableReason;
}

// PBKDF2 iterations (balance security vs startup time)
const PBKDF2_ITERATIONS = 100000;

/**
 * Get stable machine identifier using OS-native hardware UUID.
 * This is far more stable than hostname which can change with network/DHCP.
 * Falls back to username + homedir if hardware UUID unavailable.
 */
function getStableMachineId(): string {
  try {
    if (process.platform === 'darwin') {
      // macOS: IOPlatformUUID - tied to logic board, never changes
      const output = execSync(
        'ioreg -rd1 -c IOPlatformExpertDevice | grep IOPlatformUUID',
        { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
      );
      const match = output.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    } else if (process.platform === 'win32') {
      // Windows: MachineGuid from registry - set at OS install
      const output = execSync(
        'reg query HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography /v MachineGuid',
        { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
      );
      const match = output.match(/MachineGuid\s+REG_SZ\s+(\S+)/);
      if (match?.[1]) return match[1];
    } else {
      // Linux: dbus machine-id - set at OS install
      const machineIdPath = '/var/lib/dbus/machine-id';
      const altPath = '/etc/machine-id';
      if (existsSync(machineIdPath)) {
        return readFileSync(machineIdPath, 'utf-8').trim();
      } else if (existsSync(altPath)) {
        return readFileSync(altPath, 'utf-8').trim();
      }
    }
  } catch {
    // Fall through to fallback
  }

  // Fallback: username + homedir (stable enough for most cases)
  return `${userInfo().username}:${homedir()}`;
}

/** Internal credential store structure */
interface CredentialStore {
  version: 1;
  credentials: Record<string, StoredCredential>;
  metadata: {
    createdAt: number;
    updatedAt: number;
  };
}

export class SecureStorageBackend implements CredentialBackend {
  readonly name = 'secure-storage';
  readonly priority = 100;

  private cachedStore: CredentialStore | null = null;
  private encryptionKey: Buffer | null = null;
  private salt: Buffer | null = null;
  /** The file is OS-protected but no OS protector is registered. */
  private locked = false;

  constructor() {
    // A protector registered after this backend first read the file (app startup
    // order) must take effect: re-read, which also migrates a machine-key file.
    onOsSecretProtectorChange(() => this.clearCache());
  }

  /** How the credentials file is protected right now. Reads the file if needed. */
  getProtectionStatus(): CredentialProtectionStatus {
    this.loadStoreSync();
    const protector = getOsSecretProtector();
    if (this.locked) return { mode: 'locked', reason: getOsProtectionUnavailableReason() ?? undefined };
    if (protector) return { mode: 'os-keychain', store: protector.name };
    return { mode: 'machine-key', reason: getOsProtectionUnavailableReason() ?? undefined };
  }

  async isAvailable(): Promise<boolean> {
    // File backend is always available - we can always write to filesystem
    return true;
  }

  async get(id: CredentialId): Promise<StoredCredential | null> {
    const store = await this.loadStore();
    if (!store) return null;

    const key = credentialIdToAccount(id);
    return store.credentials[key] || null;
  }

  async set(id: CredentialId, credential: StoredCredential): Promise<void> {
    let store = await this.loadStore();

    if (!store) {
      // Initialize new store
      store = {
        version: 1,
        credentials: {},
        metadata: {
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      };
    }

    const key = credentialIdToAccount(id);
    store.credentials[key] = credential;
    store.metadata.updatedAt = Date.now();

    await this.saveStore(store);
  }

  async delete(id: CredentialId): Promise<boolean> {
    return this.deleteSync(id);
  }

  deleteSync(id: CredentialId): boolean {
    const store = this.loadStoreSync();
    if (!store) return false;

    const key = credentialIdToAccount(id);
    if (!(key in store.credentials)) return false;

    delete store.credentials[key];
    store.metadata.updatedAt = Date.now();

    this.saveStoreSync(store);
    return true;
  }

  async list(filter?: Partial<CredentialId>): Promise<CredentialId[]> {
    const store = await this.loadStore();
    if (!store) return [];

    const ids = Object.keys(store.credentials)
      .map(accountToCredentialId)
      .filter((id): id is CredentialId => id !== null);

    if (!filter) return ids;

    return ids.filter((id) => {
      if (filter.type && id.type !== filter.type) return false;
      if (filter.workspaceId && id.workspaceId !== filter.workspaceId) return false;
      if (filter.name && id.name !== filter.name) return false;
      return true;
    });
  }

  // ============================================================
  // Private Methods
  // ============================================================

  private async loadStore(): Promise<CredentialStore | null> {
    return this.loadStoreSync();
  }

  private loadStoreSync(): CredentialStore | null {
    // Return cached store if available
    if (this.cachedStore) return this.cachedStore;

    migrateCredentialsIfNeeded();

    if (!existsSync(CREDENTIALS_FILE)) return null;

    let fileData: Buffer;
    try {
      fileData = readFileSync(CREDENTIALS_FILE);
    } catch {
      return null;
    }

    // Validate magic bytes
    if (fileData.length < HEADER_SIZE || !fileData.subarray(0, MAGIC_SIZE).equals(MAGIC_BYTES)) {
      this.handleCorruptedFile();
      return null;
    }

    // OS-keychain protected file
    const flags = fileData.readUInt32LE(MAGIC_SIZE);
    if (flags & FLAG_OS_PROTECTED) {
      return this.loadOsProtectedStore(fileData);
    }
    this.locked = false;

    // Validate minimum size
    if (fileData.length < HEADER_SIZE + IV_SIZE + AUTH_TAG_SIZE) {
      // File is corrupted, delete and return null
      this.handleCorruptedFile();
      return null;
    }

    // Parse header
    const salt = fileData.subarray(MAGIC_SIZE + FLAGS_SIZE, MAGIC_SIZE + FLAGS_SIZE + SALT_SIZE);
    this.salt = salt;

    // Extract encrypted data
    const encryptedData = fileData.subarray(HEADER_SIZE);

    // Try new stable key first (v2 - hardware UUID based)
    const newKey = this.getEncryptionKey(salt);
    let store = this.tryDecrypt(encryptedData, newKey);

    if (store) {
      this.cachedStore = store;
      // Migration (issue #10): move a machine-key file into the OS keychain
      if (getOsSecretProtector()) {
        try {
          this.saveStoreSync(store);
          debug('[SecureStorage] Migrated credentials to the OS keychain');
        } catch (error) {
          // Keychain refused: keep the machine-key file as it is
          debug(`[SecureStorage] Could not migrate credentials to the OS keychain: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return store;
    }

    // Try legacy key for migration (v1 - included hostname)
    // This handles credentials encrypted with old key derivation
    const legacyKey = this.getLegacyEncryptionKey(salt);
    store = this.tryDecrypt(encryptedData, legacyKey);

    if (store) {
      // Migration: re-save with new stable key so future loads use hardware UUID
      this.cachedStore = store;
      this.saveStoreSync(store);
      return store;
    }

    // Both keys failed - file is truly corrupted
    this.handleCorruptedFile();
    return null;
  }

  /**
   * Attempt to decrypt data with given key.
   * Returns parsed store on success, null on failure.
   */
  private tryDecrypt(encryptedData: Buffer, key: Buffer): CredentialStore | null {
    try {
      const iv = encryptedData.subarray(0, IV_SIZE);
      const authTag = encryptedData.subarray(IV_SIZE, IV_SIZE + AUTH_TAG_SIZE);
      const ciphertext = encryptedData.subarray(IV_SIZE + AUTH_TAG_SIZE);

      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(decrypted.toString('utf8'));
    } catch {
      return null;
    }
  }

  private loadOsProtectedStore(fileData: Buffer): CredentialStore | null {
    const protector = getOsSecretProtector();
    if (!protector) {
      // Keychain file, but no keychain: keep the file, read nothing, refuse writes.
      this.locked = true;
      debug('[SecureStorage] Credentials are keychain-protected but no OS secret store is available (locked)');
      return null;
    }
    this.locked = false;
    try {
      const json = protector.decrypt(fileData.subarray(HEADER_SIZE));
      const store = JSON.parse(json) as CredentialStore;
      this.cachedStore = store;
      return store;
    } catch {
      // The OS key changed or was reset: keep the old file for recovery, start empty.
      this.quarantineUnreadableFile();
      return null;
    }
  }

  private quarantineUnreadableFile(): void {
    try {
      if (existsSync(CREDENTIALS_FILE)) {
        renameSync(CREDENTIALS_FILE, `${CREDENTIALS_FILE}.unreadable-${Date.now()}`);
      }
    } catch {
      // Ignore: a later write replaces it
    }
    this.cachedStore = null;
  }

  private async saveStore(store: CredentialStore): Promise<void> {
    this.saveStoreSync(store);
  }

  private saveStoreSync(store: CredentialStore): void {
    // Ensure directory exists
    if (!existsSync(CONFIG_DIR)) {
      mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    }

    const protector = getOsSecretProtector();
    if (protector) {
      const header = Buffer.alloc(HEADER_SIZE);
      MAGIC_BYTES.copy(header, 0);
      header.writeUInt32LE(FLAG_OS_PROTECTED, MAGIC_SIZE);
      randomBytes(SALT_SIZE).copy(header, MAGIC_SIZE + FLAGS_SIZE);
      const payload = protector.encrypt(JSON.stringify(store));
      writeFileSync(CREDENTIALS_FILE, Buffer.concat([header, payload]), { mode: 0o600 });
      this.locked = false;
      this.cachedStore = store;
      return;
    }
    if (this.locked) {
      // Never replace keychain-protected credentials we cannot read
      throw new Error(CREDENTIALS_LOCKED_MESSAGE);
    }

    // Use existing salt or generate new one
    const salt = this.salt || randomBytes(SALT_SIZE);
    this.salt = salt;

    // Get encryption key
    const key = this.getEncryptionKey(salt);

    // Serialize payload
    const plaintext = Buffer.from(JSON.stringify(store), 'utf8');

    // Generate new IV for each write (critical for GCM security)
    const iv = randomBytes(IV_SIZE);

    // Encrypt
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    // Build header
    const header = Buffer.alloc(HEADER_SIZE);
    MAGIC_BYTES.copy(header, 0);
    header.writeUInt32LE(0, MAGIC_SIZE); // Flags (reserved)
    salt.copy(header, MAGIC_SIZE + FLAGS_SIZE);

    // Combine all parts
    const fileData = Buffer.concat([header, iv, authTag, ciphertext]);

    // Write with restrictive permissions (owner read/write only)
    writeFileSync(CREDENTIALS_FILE, fileData, { mode: 0o600 });
    this.cachedStore = store;
  }

  private getEncryptionKey(salt: Buffer): Buffer {
    if (this.encryptionKey) return this.encryptionKey;

    // New stable machine ID using hardware UUID (v2)
    // This is far more stable than hostname which can change with network/DHCP
    const stableMachineId = createHash('sha256')
      .update(getStableMachineId())
      .update('craft-agent-v2') // Bumped version for new key derivation
      .digest();

    // Derive key using PBKDF2
    this.encryptionKey = pbkdf2Sync(stableMachineId, salt, PBKDF2_ITERATIONS, KEY_SIZE, 'sha256');

    return this.encryptionKey;
  }

  /**
   * Legacy key derivation for migration from v1 (included hostname).
   * Used to decrypt credentials from older versions before re-encrypting with stable key.
   */
  private getLegacyEncryptionKey(salt: Buffer): Buffer {
    const legacyMachineId = createHash('sha256')
      .update(hostname())
      .update(userInfo().username)
      .update(homedir())
      .update('craft-agent-v1')
      .digest();

    return pbkdf2Sync(legacyMachineId, salt, PBKDF2_ITERATIONS, KEY_SIZE, 'sha256');
  }

  private handleCorruptedFile(): void {
    // Delete corrupted file - user will need to re-enter credentials
    try {
      if (existsSync(CREDENTIALS_FILE)) {
        unlinkSync(CREDENTIALS_FILE);
      }
    } catch {
      // Ignore deletion errors
    }
    this.cachedStore = null;
    this.encryptionKey = null;
    this.salt = null;
  }

  /** Clear cached data (for testing or forced refresh) */
  clearCache(): void {
    this.cachedStore = null;
    this.encryptionKey = null;
    this.salt = null;
    this.locked = false;
  }
}
