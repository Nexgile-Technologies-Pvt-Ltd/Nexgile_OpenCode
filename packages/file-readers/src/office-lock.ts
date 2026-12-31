/**
 * Office files with a password (DRD-13). A `.docx`, `.xlsx` or `.pptx` file with one is an OLE file with the real file
 * encrypted in its stream `EncryptedPackage` ([MS-OFFCRYPTO]): `openOffice` gives that file back, in memory only. Office
 * writes two kinds, "agile" since 2010 and "standard" in 2007. A file under rights management (Microsoft Purview) looks
 * the same but has its key on the company's server, so it is only named.
 *
 * Old Office and OpenDocument files with a password are recognised (`oldFileNeedsPassword`), not opened.
 */
import CFB from 'cfb'
import { createDecipheriv, createHash } from 'node:crypto'
import { type FileBytes, wholeOf } from './bytes.ts'
import { hasStream } from './file-kind.ts'
import { FileLocked } from './locked.ts'
import { readPart } from './office-package.ts'
import { attribute, descendants, parseXml, type XmlDocument } from './xml.ts'

const isOle = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0

/** Excel encrypts a workbook that is only protected against changes with this password, and opens it without asking. */
const EXCEL_DEFAULT = 'VelvetSweatshop'

const SEGMENT = 4096
const STANDARD_ROUNDS = 50_000

/** What each key of an agile file is for, as the format says it. */
const VERIFIER_INPUT = Buffer.from('fea7d2763b4b9e79', 'hex')
const VERIFIER_VALUE = Buffer.from('d7aa0f6d3061344e', 'hex')
const KEY_VALUE = Buffer.from('146e0be7abacd0d6', 'hex')

const uint32 = (value: number) => {
  const out = Buffer.alloc(4)
  out.writeUInt32LE(value)
  return out
}

/** Cut to `length` bytes, or filled up to it. */
const sized = (bytes: Buffer, length: number) => (bytes.byteLength >= length ? bytes.subarray(0, length) : Buffer.concat([bytes, Buffer.alloc(length - bytes.byteLength, 0x36)]))

function stream(file: CFB.CFB$Container, name: string): Buffer | null {
  const content = CFB.find(file, name)?.content
  return content ? Buffer.from(content as Uint8Array) : null
}

/** The password hashed over and over, which makes guessing slow. */
function hashed(algorithm: string, salt: Buffer, password: string, rounds: number): Buffer {
  let hash = createHash(algorithm).update(salt).update(password, 'utf16le').digest()
  for (let i = 0; i < rounds; i++) hash = createHash(algorithm).update(uint32(i)).update(hash).digest()
  return hash
}

function decrypted(cipher: string, key: Buffer, iv: Buffer | null, data: Buffer): Buffer {
  const decipher = createDecipheriv(cipher, key, iv).setAutoPadding(false)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

/** What an agile file says of a cipher: of the file itself (`keyData`), or of the key that the password opens. */
function agileCipher(xml: XmlDocument, name: string) {
  const element = descendants(xml).find((e) => e.localName === name)
  const number = (key: string) => Number(attribute(element, key))
  const binary = (key: string) => Buffer.from(attribute(element, key), 'base64')
  if (attribute(element, 'cipherAlgorithm') !== 'AES' || attribute(element, 'cipherChaining') !== 'ChainingModeCBC') throw new Error('an unknown cipher')
  return { hash: attribute(element, 'hashAlgorithm'), keyBytes: number('keyBits') / 8, blockBytes: number('blockSize'), hashBytes: number('hashSize'), salt: binary('saltValue'), rounds: number('spinCount'), binary }
}

/** The file inside an agile file, or null for a wrong password. */
function openAgile(xml: XmlDocument, encrypted: Buffer, password: string): Buffer | null {
  const lock = agileCipher(xml, 'encryptedKey')
  const cipher = `aes-${lock.keyBytes * 8}-cbc`
  const base = hashed(lock.hash, lock.salt, password, lock.rounds)
  const open = (purpose: Buffer, data: Buffer) => decrypted(cipher, sized(createHash(lock.hash).update(base).update(purpose).digest(), lock.keyBytes), sized(lock.salt, lock.blockBytes), data)
  const input = open(VERIFIER_INPUT, lock.binary('encryptedVerifierHashInput')).subarray(0, lock.salt.byteLength)
  const value = open(VERIFIER_VALUE, lock.binary('encryptedVerifierHashValue')).subarray(0, lock.hashBytes)
  if (!createHash(lock.hash).update(input).digest().equals(value)) return null
  const key = open(KEY_VALUE, lock.binary('encryptedKeyValue')).subarray(0, lock.keyBytes)

  const file = agileCipher(xml, 'keyData')
  const parts: Buffer[] = []
  for (let at = 0; at < encrypted.byteLength; at += SEGMENT) {
    const iv = sized(createHash(file.hash).update(file.salt).update(uint32(at / SEGMENT)).digest(), file.blockBytes)
    parts.push(decrypted(`aes-${file.keyBytes * 8}-cbc`, key, iv, encrypted.subarray(at, at + SEGMENT)))
  }
  return Buffer.concat(parts)
}

/** The file inside a standard file, or null for a wrong password. */
function openStandard(info: Buffer, encrypted: Buffer, password: string): Buffer | null {
  const headerBytes = info.readUInt32LE(8)
  const keyBytes = info.readUInt32LE(12 + 16) / 8
  const verifier = info.subarray(12 + headerBytes)
  const saltBytes = verifier.readUInt32LE(0)
  const base = createHash('sha1').update(hashed('sha1', verifier.subarray(4, 4 + saltBytes), password, STANDARD_ROUNDS)).update(uint32(0)).digest()
  const half = (fill: number) => {
    const block = Buffer.alloc(64, fill)
    base.forEach((byte, i) => (block[i]! ^= byte))
    return createHash('sha1').update(block).digest()
  }
  const key = Buffer.concat([half(0x36), half(0x5c)]).subarray(0, keyBytes)
  const open = (data: Buffer) => decrypted(`aes-${keyBytes * 8}-ecb`, key, null, data)
  const input = open(verifier.subarray(4 + saltBytes, 20 + saltBytes))
  const value = open(verifier.subarray(24 + saltBytes, 56 + saltBytes)).subarray(0, 20)
  return createHash('sha1').update(input).digest().equals(value) ? open(encrypted) : null
}

/**
 * The file inside an Office file with a password; the bytes themselves for every other file. `FileLocked` for a missing or
 * wrong password, and for a file under rights management.
 */
export function openOffice<Bytes extends FileBytes>(file: Bytes, password: string | null): Bytes | Uint8Array {
  if (!isOle(file.subarray(0, 4))) return file
  const bytes = wholeOf(file)
  if (hasStream(bytes, ['\tDRMContent'])) throw new FileLocked('rights_protected')
  if (!hasStream(bytes, ['EncryptedPackage'])) return bytes
  const ole = CFB.read(bytes, { type: 'buffer' })
  const info = stream(ole, 'EncryptionInfo')
  const encrypted = stream(ole, 'EncryptedPackage')
  if (!info) {
    if (ole.FileIndex.some((entry) => entry.name.startsWith('DRMEncrypted'))) throw new FileLocked('rights_protected')
    throw new Error('an encrypted file without its key')
  }
  if (!encrypted) throw new Error('an encrypted file without content')
  const isAgile = info.readUInt32LE(0) === 0x00040004
  const whole = encrypted.subarray(8)
  const content = whole.subarray(0, whole.byteLength - (whole.byteLength % 16))
  const open = (word: string) => (isAgile ? openAgile(parseXml(info.toString('utf8', 8)), content, word) : openStandard(info, content, word))
  const opened = open(password ?? EXCEL_DEFAULT)
  if (!opened) throw new FileLocked(password === null ? 'needs_password' : 'wrong_password')
  return new Uint8Array(opened.subarray(0, encrypted.readUInt32LE(0)))
}

const MANIFEST_MAX_BYTES = 1024 * 1024
const FILE_PASS = 0x2f
/** The records of a workbook before its first sheet begins; the one about a password is among the first of them. */
const RECORDS = 64

function workbookNeedsPassword(workbook: Buffer): boolean {
  for (let [at, records] = [0, 0]; at + 4 <= workbook.byteLength && records < RECORDS; records++) {
    if (workbook.readUInt16LE(at) === FILE_PASS) return true
    at += 4 + workbook.readUInt16LE(at + 2)
  }
  return false
}

/** Whether an old Office or OpenDocument file that could not be read has a password; it throws for a damaged one. */
export function oldFileNeedsPassword(bytes: Uint8Array): boolean {
  if (!isOle(bytes)) {
    const manifest = readPart(bytes, 'META-INF/manifest.xml', MANIFEST_MAX_BYTES)
    return manifest !== null && Buffer.from(manifest).includes('encryption-data')
  }
  const file = CFB.read(bytes, { type: 'buffer' })
  const document = stream(file, 'WordDocument')
  if (document) return (document.readUInt16LE(10) & 0x0100) !== 0
  const workbook = stream(file, 'Workbook') ?? stream(file, 'Book')
  if (workbook) return workbookNeedsPassword(workbook)
  return stream(file, 'Current User')?.readUInt32LE(12) === 0xf3d1c4df
}
