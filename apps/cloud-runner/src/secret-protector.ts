/**
 * `CloudSecretProtector` (RUN-04 step 4): the credential file's protector on a runner, an
 * `OsSecretProtector` named `nexgile-cloud` whose key the platform holds (PLT-09), so a copy of the
 * volume does not reveal the provider keys without the platform.
 *
 * Its output, after the credential file's 64-byte header:
 *
 *   version (1 byte, = 1) | keyIdLength (1 byte) | keyId (UTF-8) | iv (12 bytes) | ciphertext | authTag (16 bytes)
 *
 * AES-256-GCM with the current data key and a fresh random IV for each write; the additional
 * authenticated data is the workspace id, so a file copied into another workspace's volume does not
 * decrypt there. `decrypt` picks the key by `keyId` among the current and previous keys, and every
 * failure (unknown key id, unknown version, a buffer too short, a failed authentication: a wrong
 * workspace, a tampered or cut file) throws `OsProtectorKeyUnavailableError`. With `failClosed` the
 * store is then locked: never moved aside, never started empty.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'
import { OsProtectorKeyUnavailableError, type OsSecretProtector } from '@nexgile/shared/credentials/os-protection'
import type { DataKeySet } from './data-key.ts'

export const CLOUD_PROTECTOR_NAME = 'nexgile-cloud'
export const CLOUD_PROTECTOR_VERSION = 1
const IV_BYTES = 12
const TAG_BYTES = 16
/** The credential file's header before a protector's output (secure-storage.ts `HEADER_SIZE`). */
export const CREDENTIAL_FILE_HEADER_BYTES = 64
const MAGIC = Buffer.from('CRAFT01\0')
const FLAG_OS_PROTECTED = 0x1

export class CloudSecretProtector implements OsSecretProtector {
  readonly name = CLOUD_PROTECTOR_NAME
  readonly failClosed = true
  private keys: DataKeySet
  private readonly aad: Buffer

  constructor(keys: DataKeySet, workspaceId: string) {
    this.keys = keys
    this.aad = Buffer.from(workspaceId, 'utf8')
  }

  /** The key set in use (a rotation replaces it; the caller zeroes the old one). */
  setKeys(next: DataKeySet): void {
    this.keys = next
  }

  get currentKeyId(): string {
    return this.keys.current.keyId
  }

  hasKey(keyId: string): boolean {
    return this.keys.find(keyId) !== null
  }

  encrypt(plaintext: string): Buffer {
    const { keyId, key } = this.keys.current
    if (this.keys.isZeroed) throw new OsProtectorKeyUnavailableError('the data keys were cleared (the runner is stopping)')
    const id = Buffer.from(keyId, 'utf8')
    if (id.length < 1 || id.length > 255) throw new Error('the key id must be 1 to 255 bytes')
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(this.aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.from([CLOUD_PROTECTOR_VERSION, id.length]), id, iv, ciphertext, cipher.getAuthTag()])
  }

  decrypt(data: Buffer): string {
    const parsed = parsePayload(data)
    if (!parsed) throw new OsProtectorKeyUnavailableError('the credential file is not in the cloud protector\'s format')
    const found = this.keys.find(parsed.keyId)
    if (!found) throw new OsProtectorKeyUnavailableError(`the credential file needs key ${parsed.keyId}, which this runner was not given`)
    try {
      // The tag length is fixed, so a shortened tag never authenticates (Semgrep gcm-no-tag-length, OPS-05)
      const decipher = createDecipheriv('aes-256-gcm', found.key, parsed.iv, { authTagLength: TAG_BYTES })
      decipher.setAAD(this.aad)
      decipher.setAuthTag(parsed.tag)
      return Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]).toString('utf8')
    } catch {
      throw new OsProtectorKeyUnavailableError(`the credential file does not authenticate with key ${parsed.keyId} for this workspace`)
    }
  }
}

interface Payload {
  keyId: string
  iv: Buffer
  ciphertext: Buffer
  tag: Buffer
}

function parsePayload(data: Buffer): Payload | null {
  if (data.length < 2 || data[0] !== CLOUD_PROTECTOR_VERSION) return null
  const idLength = data[1]!
  const start = 2 + idLength
  if (idLength === 0 || data.length < start + IV_BYTES + TAG_BYTES) return null
  return {
    keyId: data.subarray(2, start).toString('utf8'),
    iv: data.subarray(start, start + IV_BYTES),
    ciphertext: data.subarray(start + IV_BYTES, data.length - TAG_BYTES),
    tag: data.subarray(data.length - TAG_BYTES),
  }
}

/**
 * The key id a credential file is encrypted with, from its header (`null` when there is no file, it is
 * not protected, or not in this format). Reads at most the first 330 bytes.
 */
export function readCredentialKeyId(file: string): string | null {
  let fd: number
  try {
    fd = openSync(file, 'r')
  } catch {
    return null
  }
  try {
    const head = Buffer.alloc(CREDENTIAL_FILE_HEADER_BYTES + 2 + 255)
    const n = readSync(fd, head, 0, head.length, 0)
    if (n < CREDENTIAL_FILE_HEADER_BYTES + 2 || !head.subarray(0, MAGIC.length).equals(MAGIC)) return null
    if ((head.readUInt32LE(MAGIC.length) & FLAG_OS_PROTECTED) === 0) return null
    const version = head[CREDENTIAL_FILE_HEADER_BYTES]
    const idLength = head[CREDENTIAL_FILE_HEADER_BYTES + 1]!
    if (version !== CLOUD_PROTECTOR_VERSION || idLength === 0 || n < CREDENTIAL_FILE_HEADER_BYTES + 2 + idLength) return null
    return head.subarray(CREDENTIAL_FILE_HEADER_BYTES + 2, CREDENTIAL_FILE_HEADER_BYTES + 2 + idLength).toString('utf8')
  } finally {
    closeSync(fd)
  }
}
