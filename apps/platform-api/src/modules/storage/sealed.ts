/**
 * Files that the platform encrypts itself (CTL-9), before they go into the object storage: those of an organisation whose data lies under its own key. Each file has
 * a key of its own, which is encrypted with the organisation's data key (`object_seals`), so a file opens only as long as the organisation's key does.
 *
 * In the storage a file is a row of pieces of 64 KiB, each with a fresh nonce in front of it and the tag of AES-256-GCM behind it. What each piece is bound to says
 * which file, which part of the upload and which piece of it, so none can be taken from elsewhere, left out or put in another place. How long the whole is comes
 * from the database, so a file that was cut off is noticed too. Any range can be read without the rest: where each piece lies follows from the length.
 *
 * A file that comes in parts is encrypted part by part, as each arrives; `object_seals` says how long each one is.
 */
import type { OrgTx } from '@nexgile/db'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { randomBytes } from 'node:crypto'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { aeadOpen, aeadSeal } from '../keys/aead.ts'
import { bytes, type OrgKeyring } from '../keys/crypto.ts'
import type { KeyServices } from '../keys/index.ts'
import type { ByteRange } from './object-store.ts'

export const PIECE_BYTES = 64 * 1024
const NONCE = 12
const TAG = 16
const EXTRA = NONCE + TAG
export const FILE_KEY_LABEL = 'object-file'

/** What the key of one file is, and how it came. */
export interface FileSeal {
  orgId: string
  objectId: string
  key: Uint8Array
  /** How long each part is, in their order; null: it came in one. */
  parts: number[] | null
}

const sealedPart = (length: number): number => length + Math.ceil(length / PIECE_BYTES) * EXTRA
/** The parts of a file of `length` bytes. */
const partsOf = (seal: Pick<FileSeal, 'parts'>, length: number): readonly number[] => seal.parts ?? [length]
/** How long a file of `length` bytes is in the storage; null: its parts are not those of a file of this length. */
export function sealedLength(seal: Pick<FileSeal, 'parts'>, length: number): number | null {
  const parts = partsOf(seal, length)
  return parts.reduce((sum, one) => sum + one, 0) === length ? parts.reduce((sum, one) => sum + sealedPart(one), 0) : null
}

const aad = (seal: FileSeal, part: number, piece: number): string => `object:${seal.orgId}:${seal.objectId}:${part}:${piece}`

/** Gathers what comes into blocks of the length that `next` asks for; the last one is what is left. */
function inBlocks(next: () => number, each: (block: Uint8Array, out: (bytes: Uint8Array) => void, isLast: boolean) => void, end?: () => void): TransformStream<Uint8Array, Uint8Array> {
  let waiting: Uint8Array[] = []
  let size = 0
  const take = (length: number): Uint8Array => {
    const all = waiting.length === 1 ? waiting[0]! : new Uint8Array(Buffer.concat(waiting))
    waiting = all.byteLength > length ? [all.subarray(length)] : []
    size -= length
    return all.subarray(0, length)
  }
  return new TransformStream({
    transform(chunk, controller) {
      waiting.push(chunk)
      size += chunk.byteLength
      for (let want = next(); want > 0 && size >= want; want = next()) each(take(want), (out) => controller.enqueue(out), false)
    },
    flush(controller) {
      if (size > 0) each(take(size), (out) => controller.enqueue(out), true)
      end?.()
    },
  })
}

/** Encrypts one part (from 1) of a file as it passes. */
export function sealing(seal: FileSeal, part = 1): TransformStream<Uint8Array, Uint8Array> {
  let piece = 0
  return inBlocks(
    () => PIECE_BYTES,
    (plain, out) => {
      const { iv, ciphertext, tag } = aeadSeal(seal.key, plain, aad(seal, part, piece++))
      out(new Uint8Array(Buffer.concat([iv, ciphertext, tag])))
    },
  )
}

export class SealedFileError extends Error {
  override readonly name = 'SealedFileError'
  constructor(why: 'changed' | 'cut_off') {
    super(why === 'changed' ? 'A file in the storage is not the one that was written' : 'A file in the storage ends too early')
  }
}

interface Piece {
  part: number
  piece: number
  /** Where it begins in the file, and how long it is there. */
  from: number
  length: number
  /** Where it begins in the storage. */
  at: number
}

/** The pieces of a file from the one that holds `offset` on. */
function* piecesFrom(parts: readonly number[], offset: number): Generator<Piece, null> {
  let from = 0
  let at = 0
  for (const [index, length] of parts.entries()) {
    if (offset < from + length)
      for (let piece = Math.max(0, Math.floor((offset - from) / PIECE_BYTES)); piece * PIECE_BYTES < length; piece++)
        yield { part: index + 1, piece, from: from + piece * PIECE_BYTES, length: Math.min(PIECE_BYTES, length - piece * PIECE_BYTES), at: at + piece * (PIECE_BYTES + EXTRA) }
    from += length
    at += sealedPart(length)
  }
  return null
}

/** Where `range` of a file lies in the storage, and how it is opened; null: there is nothing in it. */
export function opening(seal: FileSeal, sizeBytes: number, range?: ByteRange): { range: ByteRange; stream: TransformStream<Uint8Array, Uint8Array> } | null {
  const begin = range?.offset ?? 0
  const end = Math.min(sizeBytes, range ? range.offset + range.length : sizeBytes)
  if (begin >= end) return null
  const parts = partsOf(seal, sizeBytes)
  const first = piecesFrom(parts, begin).next().value
  const last = piecesFrom(parts, end - 1).next().value
  if (!first || !last) throw new SealedFileError('cut_off')
  const pieces = piecesFrom(parts, begin)
  const following = (): Piece | null => {
    const one = pieces.next().value
    return one && one.from < end ? one : null
  }
  let now = following()
  const stream = inBlocks(
    () => (now ? now.length + EXTRA : Infinity),
    (block, out) => {
      if (!now || block.byteLength !== now.length + EXTRA) throw new SealedFileError('cut_off')
      let plain: Uint8Array
      try {
        plain = aeadOpen(seal.key, { iv: block.subarray(0, NONCE), ciphertext: block.subarray(NONCE, block.byteLength - TAG), tag: block.subarray(block.byteLength - TAG) }, aad(seal, now.part, now.piece))
      } catch {
        throw new SealedFileError('changed')
      }
      out(plain.subarray(Math.max(0, begin - now.from), end - now.from))
      now = following()
    },
    () => {
      if (now) throw new SealedFileError('cut_off')
    },
  )
  return { range: { offset: first.at, length: last.at + last.length + EXTRA - first.at }, stream }
}

/** The keys of files in the database. */
export class FileSeals {
  constructor(private readonly keyring: OrgKeyring) {}

  /** Whether a new file of the transaction's organisation is encrypted here. */
  async wanted(tx: OrgTx): Promise<boolean> {
    return (await this.keyring.customers?.forNew(tx)) != null
  }

  newKey(): Uint8Array {
    return new Uint8Array(randomBytes(32))
  }

  async make(tx: OrgTx, objectId: string, now: Date): Promise<FileSeal> {
    const seal: FileSeal = { orgId: tx.orgId, objectId, key: this.newKey(), parts: null }
    await this.keep(tx, seal, now)
    return seal
  }

  async keep(tx: OrgTx, { objectId, key }: FileSeal, now: Date): Promise<void> {
    const sealed = packEncrypted(await this.keyring.encrypt(tx, { label: FILE_KEY_LABEL, id: objectId }, key))
    await tx.named('storage.seal_make')`insert into object_seals (org_id, object_id, key_encrypted, created_at) values (${tx.orgId}, ${objectId}, ${sealed}, ${now})`
  }

  async find(tx: OrgTx, objectId: string): Promise<FileSeal | null> {
    const [row] = await tx.named('storage.seal_find')<{ key: Uint8Array; parts: Array<number | null> | null }>`select key_encrypted as key, to_json(parts) as parts from object_seals where org_id = ${tx.orgId} and object_id = ${objectId}`
    if (!row) return null
    const key = await this.keyring.decrypt(tx, { label: FILE_KEY_LABEL, id: objectId }, unpackEncrypted(bytes(row.key)))
    return { orgId: tx.orgId, objectId, key, parts: row.parts && row.parts.map((length) => length ?? 0) }
  }

  /** A part came, and is so long; the same one again replaces it. */
  async came(tx: OrgTx, objectId: string, part: number, length: number): Promise<void> {
    await tx.named('storage.seal_part')`update object_seals set parts[${part}::int] = ${length}::bigint where org_id = ${tx.orgId} and object_id = ${objectId}`
  }

  async drop(tx: OrgTx, objectId: string): Promise<void> {
    await tx.named('storage.seal_drop')`delete from object_seals where org_id = ${tx.orgId} and object_id = ${objectId}`
  }
}

/** The address of a link to a file that only the platform can open, in place of one of the storage. Its last part is the whole permission, as with theirs. */
export const SEALED_FILES_PATH = '/api/v1/sealed-files/'

export interface FileGrant {
  method: 'GET' | 'PUT'
  orgId: string
  objectId: string
}
const TYP = 'nexgile-sealed-file+jwt'
const AUDIENCE = 'nexgile-sealed-file'
/** No link of any class lives longer. */
const LINK_MOST_SECONDS = 7 * 86_400
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

/** The links, signed with the platform's key. What they open needs the organisation's key, each time. */
export class FileLinks {
  constructor(private readonly keys: Pick<KeyServices, 'signing' | 'signWithPlatformKey'>, private readonly publicUrl: string, private readonly now: () => number) {}

  async url({ method, orgId, objectId }: FileGrant, seconds: number): Promise<string> {
    const iat = Math.floor(this.now() / 1000)
    const token = await this.keys.signWithPlatformKey({ iss: this.publicUrl, aud: AUDIENCE, org: orgId, sub: objectId, m: method, iat, exp: iat + seconds }, { typ: TYP, maxLifetimeSeconds: LINK_MOST_SECONDS })
    return `${this.publicUrl.replace(/\/+$/, '')}${SEALED_FILES_PATH}${token}`
  }

  async read(token: string, method: 'GET' | 'PUT'): Promise<FileGrant | null> {
    if (token.length > 2_000) return null
    try {
      const { payload } = await jwtVerify(token, createLocalJWKSet(await this.keys.signing.jwks()), { issuer: this.publicUrl, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(this.now()) })
      return payload.m === method && isId(payload.org) && isId(payload.sub) ? { method, orgId: payload.org, objectId: payload.sub } : null
    } catch {
      return null
    }
  }
}
