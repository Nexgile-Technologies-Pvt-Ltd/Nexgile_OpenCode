/** What the parts of OpenPGP call their keys and curves. */
import { createHash, type KeyObject } from 'node:crypto'
import { joined, number } from '../encode.ts'

export const ALGO = { rsa: 1, rsaLock: 2, rsaSign: 3, elgamal: 16, dsa: 17, ecdh: 18, ecdsa: 19, eddsa: 22, x25519: 25, x448: 26, ed25519: 27, ed448: 28 } as const

/** The curves by the name that the format has for them. */
export const CURVES = {
  '2b060104019755010501': { name: 'X25519', size: 32 },
  '2b06010401da470f01': { name: 'Ed25519', size: 32 },
  '2a8648ce3d030107': { name: 'P-256', size: 32 },
  '2b81040022': { name: 'P-384', size: 48 },
  '2b81040023': { name: 'P-521', size: 66 },
} as const
export type CurveId = keyof typeof CURVES

/** What is right for one key alone: the first one, or one below it. */
export interface PgpPart {
  /** 40 letters. The last 16 are its number. */
  fingerprint: string
  algo: number
  curve: CurveId | null
  /** Of a key for Diffie-Hellman: the hash and the cipher with which its session key is wrapped. */
  wraps: { hash: number; cipher: number } | null
  /** The packet of the public key, over which others sign. */
  body: Uint8Array
  madeAt: Date
  publicKey: KeyObject
  privateKey: KeyObject | null
  /** The numbers of an RSA key are so long, in bytes. */
  size: number
  canLock: boolean
  canSign: boolean
  /** Null: it does not run out. */
  until: Date | null
  isTakenBack: boolean
}
export interface PgpKey {
  /** The fingerprint of the first key. */
  fingerprint: string
  users: string[]
  parts: PgpPart[]
}

export const numberOf = ({ fingerprint }: Pick<PgpPart, 'fingerprint'>): string => fingerprint.slice(-16)

/** A key as others sign it, and as its fingerprint is made. */
export const overKey = (body: Uint8Array): Uint8Array => joined(new Uint8Array([0x99]), number(body.length, 2), body)
export const fingerprintOf = (body: Uint8Array): string => createHash('sha1').update(overKey(body)).digest('hex')
