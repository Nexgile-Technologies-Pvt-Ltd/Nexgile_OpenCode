/**
 * An archive of the kind zip whose files are locked with a password, as one without it. Two ways are in use: the old one of 1989, which every program
 * still writes when nobody says otherwise, and the one of WinZip with AES (its version 1 and 2), which 7-Zip and macOS programs write too. Each file stays packed as it is: only the
 * lock is taken off, so the new archive is hardly smaller, and nothing becomes large in the memory.
 */
import { createCipheriv, createHmac, pbkdf2Sync, timingSafeEqual } from 'node:crypto'
import { type ArchiveFile, crcOf, DEFLATED, filesOfArchive, type LockOfFile, packedOf, STORED, SUM_COMES_LATER, unpacked } from './archive.ts'
import { type FileBytes, together } from './bytes.ts'
import { FileLocked } from './locked.ts'

const AES_HEADS: Readonly<Record<number, { salt: number; key: number }>> = { 1: { salt: 8, key: 16 }, 2: { salt: 12, key: 24 }, 3: { salt: 16, key: 32 } }
const CHECK_BYTES = 2
const SEAL_BYTES = 10
const ROUNDS = 1000
const OLD_HEAD_BYTES = 12
const BLOCK = 16
/** So much is opened at a time. */
const STEP = 64 * 1024

/** The signs of a password as bytes: nearly every program of today writes them in one way, and older ones of Windows in another. */
const wordsOf = (password: string): Buffer[] => {
  const [now, before] = [Buffer.from(password, 'utf8'), Buffer.from(password, 'latin1')]
  return /^[\x20-\x7e]*$/.test(password) || [...password].some((sign) => sign.codePointAt(0)! > 0xff) ? [now] : [now, before]
}

/** What is packed in the file, without the lock. Null: it is another password. */
function openedWith(sealed: Uint8Array, file: ArchiveFile & { lock: LockOfFile }, word: Buffer): Uint8Array | null {
  return file.lock.way === 'aes' ? openAes(sealed, file.lock.strength, word) : openOld(sealed, file.lock.check, word)
}

function openAes(sealed: Uint8Array, strength: number, word: Buffer): Uint8Array | null {
  const { salt, key } = AES_HEADS[strength] ?? { salt: 0, key: 0 }
  const begin = salt + CHECK_BYTES
  const end = sealed.length - SEAL_BYTES
  if (key === 0 || end < begin) throw new TypeError('not a readable zip file')
  const made = pbkdf2Sync(word, sealed.subarray(0, salt), ROUNDS, 2 * key + CHECK_BYTES, 'sha1')
  // these two bytes are there so that nearly every wrong password is known at once
  if (!made.subarray(2 * key).equals(sealed.subarray(salt, begin))) return null
  const packed = sealed.subarray(begin, end)
  const seal = createHmac('sha1', made.subarray(key, 2 * key)).update(packed).digest().subarray(0, SEAL_BYTES)
  if (!timingSafeEqual(seal, sealed.subarray(end))) return null
  return counted(packed, made.subarray(0, key))
}

/** AES in the way in which WinZip counts: from 1, and the lowest byte first. Node counts the other way round. */
function counted(packed: Uint8Array, key: Uint8Array): Uint8Array {
  const out = new Uint8Array(packed.length)
  const cipher = createCipheriv(`aes-${key.length * 8}-ecb`, key, null).setAutoPadding(false)
  const numbers = Buffer.alloc(STEP)
  let number = 1n
  for (let at = 0; at < packed.length; at += STEP) {
    for (let place = 0; place < STEP; place += BLOCK) numbers.writeBigUInt64LE(number++, place)
    const signs = cipher.update(numbers)
    const last = Math.min(STEP, packed.length - at)
    for (let place = 0; place < last; place++) out[at + place] = packed[at + place]! ^ signs[place]!
  }
  return out
}

const SUMS = Uint32Array.from({ length: 256 }, (_, byte) => {
  let sum = byte
  for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  return sum
})
/** One of 256 wrong passwords passes here: whoever goes on holds what comes out against its sum. */
function openOld(sealed: Uint8Array, check: number, word: Buffer): Uint8Array | null {
  if (sealed.length < OLD_HEAD_BYTES) throw new TypeError('not a readable zip file')
  let [one, two, three] = [0x12345678, 0x23456789, 0x34567890]
  const turn = (byte: number): void => {
    one = SUMS[(one ^ byte) & 0xff]! ^ (one >>> 8)
    two = (Math.imul((two + (one & 0xff)) | 0, 134_775_813) + 1) | 0
    three = SUMS[(three ^ (two >>> 24)) & 0xff]! ^ (three >>> 8)
  }
  for (const byte of word) turn(byte)
  const out = new Uint8Array(sealed.length - OLD_HEAD_BYTES)
  for (let at = 0; at < sealed.length; at++) {
    const mixed = (three | 2) & 0xffff
    const byte = sealed[at]! ^ ((Math.imul(mixed, mixed ^ 1) >>> 8) & 0xff)
    turn(byte)
    if (at >= OLD_HEAD_BYTES) out[at - OLD_HEAD_BYTES] = byte
    else if (at === OLD_HEAD_BYTES - 1 && byte !== check) return null
  }
  return out
}

/** What a file in the archive is from now on. Null: as it was. */
export type ChangeInArchive = (file: ArchiveFile, bytesOf: () => Uint8Array) => Promise<Uint8Array | null>

/**
 * The archive without its lock. `change`: gets every file that is open now, and can put another one in its place: one that has a lock of its own. Null: nothing in it was locked, and nothing was changed.
 * Throws `FileLocked` when this password opens none of its locked files. Files that it does not open stay as they are, and keep their lock.
 */
export async function openArchive(bytes: FileBytes, password: string | null, change: ChangeInArchive = async () => null): Promise<Uint8Array | null> {
  const files = filesOfArchive(bytes)
  const locked = files.filter((file) => file.why === 'password')
  const words = password === null ? [] : wordsOf(password)
  if (password === null && locked.length > 0) throw new FileLocked('needs_password')
  let [isOpened, isChanged] = [false, false]
  const into = new NewArchive()
  for (const file of files) {
    // without a password there is only a look, and no second archive lies in the memory
    if (password === null) {
      if (file.why === null) await change(file, () => unpacked(bytes, file))
      continue
    }
    const own = packedOf(bytes, file)
    const { lock } = file
    const open = file.why !== 'password' ? { packed: own, method: file.method } : lock ? unlockedOf(own, { ...file, lock }, words) : null
    if (open === null) {
      into.add(file, own, { ...file, lock: lock! })
      continue
    }
    const { packed, method } = open
    if (file.why === 'other_way') {
      into.add(file, packed, file)
      continue
    }
    isOpened ||= file.why !== null
    const crc = lock?.way === 'aes' ? null : file.crc
    let whole: Uint8Array | null = null
    const bytesOf = (): Uint8Array => (whole ??= unpacked(packed, { ...file, method, crc, local: null }))
    const other = await change(file, bytesOf)
    isChanged ||= other !== null
    into.add(file, other ?? packed, { method: other ? STORED : method, crc: other || crc === null ? crcOf(other ?? bytesOf()) : crc, size: other?.length ?? file.size })
  }
  if (locked.length > 0 && !isOpened && !isChanged) throw new FileLocked('wrong_password')
  return isOpened || isChanged ? into.end() : null
}

function unlockedOf(sealed: Uint8Array, file: ArchiveFile & { lock: LockOfFile }, words: readonly Buffer[]): { packed: Uint8Array; method: number } | null {
  const { method } = file.lock
  if (method !== STORED && method !== DEFLATED) return null
  for (const word of words) {
    const packed = openedWith(sealed, file, word)
    if (packed === null) continue
    // the seal of AES says already that it is right
    if (file.lock.way === 'aes') return { packed, method }
    try {
      unpacked(packed, { ...file, method, local: null })
      return { packed, method }
    } catch {
      // one of 256 comes so far
    }
  }
  return null
}

interface Written {
  method: number
  crc: number | null
  size: number
  /** It stays locked. */
  lock?: LockOfFile
}
const [HEAD, LINE, END, BEHIND] = [0x04034b50, 0x02014b50, 0x06054b50, 0x08074b50]
const NAME_IS_UNICODE = 0x800
const IS_LOCKED = 0x1
/** 1 January 1980: nobody asks here when a file was changed. */
const FIRST_DAY = 0x0021_0000

/** An archive that is smaller than 4 GB: what comes in here is. */
class NewArchive {
  private readonly pieces: Uint8Array[] = []
  private readonly lines: Uint8Array[] = []
  private at = 0
  private count = 0

  add({ name }: Pick<ArchiveFile, 'name'>, packed: Uint8Array, { method, crc, size, lock }: Written): void {
    const words = new TextEncoder().encode(name)
    const more = lock?.more ?? new Uint8Array(0)
    // a program holds the first bytes of the old way against the time of the file when its sum came later, so that has to stay
    const comesLater = lock ? lock.flags & SUM_COMES_LATER : 0
    const fields = (view: DataView, from: number): void => {
      view.setUint16(from, 20, true)
      view.setUint16(from + 2, NAME_IS_UNICODE | (lock ? IS_LOCKED : 0) | comesLater, true)
      view.setUint16(from + 4, method, true)
      view.setUint32(from + 6, lock?.time ?? FIRST_DAY, true)
      view.setUint32(from + 10, crc ?? 0, true)
      view.setUint32(from + 14, packed.length, true)
      view.setUint32(from + 18, size, true)
      view.setUint16(from + 22, words.length, true)
      view.setUint16(from + 24, more.length, true)
    }
    const head = numbers(30)
    head.setUint32(0, HEAD, true)
    fields(head, 4)
    const line = numbers(46)
    line.setUint32(0, LINE, true)
    line.setUint16(4, 20, true)
    fields(line, 6)
    line.setUint32(42, this.at, true)
    const behind = numbers(comesLater ? 16 : 0)
    if (comesLater) for (const [index, value] of [BEHIND, crc ?? 0, packed.length, size].entries()) behind.setUint32(index * 4, value, true)
    const pieces = [bytesIn(head), words, more, packed, bytesIn(behind)]
    this.pieces.push(...pieces)
    this.lines.push(bytesIn(line), words, more)
    this.at += pieces.reduce((all, { length }) => all + length, 0)
    this.count++
  }

  end(): Uint8Array {
    const list = together(this.lines)
    const end = numbers(22)
    end.setUint32(0, END, true)
    end.setUint16(8, this.count, true)
    end.setUint16(10, this.count, true)
    end.setUint32(12, list.length, true)
    end.setUint32(16, this.at, true)
    return together([...this.pieces, list, bytesIn(end)])
  }
}
const numbers = (bytes: number): DataView => new DataView(new ArrayBuffer(bytes))
const bytesIn = (view: DataView): Uint8Array => new Uint8Array(view.buffer)
