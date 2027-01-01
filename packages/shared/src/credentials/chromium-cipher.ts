/**
 * How Chromium encrypts with the key that the system keeps (its `os_crypt`, Electron's `safeStorage`): AES-128-CBC with a key made from a
 * password on macOS (1003 rounds) and Linux (1 round), AES-256-GCM with the key itself on Windows. The desktop app reads other browsers'
 * cookies with it (issue #74), and the program for the terminal reads and writes the app's own saved keys (CLI-1, #2370).
 */
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'crypto';

const SALT = 'saltysalt';
const CBC_IV = Buffer.alloc(16, 0x20);
const NONCE_SIZE = 12;
const TAG_SIZE = 16;

export const MAC_ROUNDS = 1003;
export const LINUX_ROUNDS = 1;

export function deriveCbcKey(password: string, iterations: number): Buffer {
  return pbkdf2Sync(password, SALT, iterations, 16, 'sha1');
}

export function encryptCbc(plain: Buffer, key: Buffer, prefix = 'v10'): Buffer {
  const cipher = createCipheriv('aes-128-cbc', key, CBC_IV);
  return Buffer.concat([Buffer.from(prefix), cipher.update(plain), cipher.final()]);
}

export function encryptGcm(plain: Buffer, key: Buffer, nonce: Buffer = randomBytes(NONCE_SIZE), prefix = 'v10'): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from(prefix), nonce, body, cipher.getAuthTag()]);
}

/** `body` is what follows the three signs of the version. Null: not with this key (CBC may give garbage instead: look at what comes out). */
export function decryptCbc(body: Buffer, key: Buffer): Buffer | null {
  if (body.length === 0 || body.length % 16 !== 0) return null;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, CBC_IV);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    return null;
  }
}

export function decryptGcm(body: Buffer, key: Buffer): Buffer | null {
  if (body.length < NONCE_SIZE + TAG_SIZE) return null;
  try {
    const nonce = body.subarray(0, NONCE_SIZE);
    const tag = body.subarray(body.length - TAG_SIZE);
    // The tag length is fixed, so a shortened tag never authenticates (Semgrep gcm-no-tag-length, OPS-05)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_SIZE });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body.subarray(NONCE_SIZE, body.length - TAG_SIZE)), decipher.final()]);
  } catch {
    return null;
  }
}
