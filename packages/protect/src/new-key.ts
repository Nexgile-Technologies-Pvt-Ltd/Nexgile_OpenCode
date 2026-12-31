/** New keys for an area, and what is told of one: which kind it is, what it can do, until when, and the half that a partner gets. Never the secret half. */
import { generateKeyPair, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import type { KeyPurpose } from '@nexgile/agent-spec/protect'
import { toText } from './encode.ts'
import { type ProtectKey, readProtectKey } from './keys.ts'
import { makePgpKey, publicPgpKey } from './openpgp/make.ts'
import { ProtectProblem } from './problem.ts'

/** What an area can have made for it. `secret`: 32 random bytes, for AES-256-GCM and for HMAC. */
export const NEW_KEYS = ['secret', 'rsa', 'ed25519', 'openpgp'] as const
export type NewKeyKind = (typeof NEW_KEYS)[number]
/** As long as is asked for until 2030 and later. One with 4,096 bits takes several seconds to make. */
const NEW_RSA_BITS = 3072

export interface NewKey {
  /** Of a key of OpenPGP: whose it is, such as `Acme payroll <payroll@acme.test>`. */
  user?: string | undefined
  at: Date
  /** Of a key of OpenPGP: nobody locks for it after that. Null: it does not run out. */
  until?: Date | null | undefined
}

/** The whole key as text, as an administrator would give it. */
export async function newKeyText(kind: NewKeyKind, { user = '', at, until = null }: NewKey): Promise<string> {
  if (kind === 'secret') return toText(randomBytes(32), 'base64')
  if (kind === 'openpgp') {
    const whose = user.trim()
    if (whose === '' || whose.length > 200 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(whose)) throw new ProtectProblem('key_not_right', 'A key of OpenPGP says whose it is, such as "Acme payroll <payroll@acme.test>", with at most 200 characters.')
    return makePgpKey({ user: whose, at, until, seeds: { sign: randomBytes(32), lock: randomBytes(32) } })
  }
  const pair = kind === 'rsa' ? await promisify(generateKeyPair)('rsa', { modulusLength: NEW_RSA_BITS }) : await promisify(generateKeyPair)('ed25519')
  return pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
}

export interface AboutKey {
  kind: ProtectKey['kind']
  /** Its number, as it stands behind the name in what was locked with it. Nobody finds the key out by it. */
  id: string
  /** Of OpenPGP: all 40 letters, which a partner compares on the phone. Null: `id` is all that is told. */
  fingerprint: string | null
  /** Its secret half is there, so it opens and signs. One of a partner only locks and checks. A key of random bytes is always whole. */
  isWhole: boolean
  can: KeyPurpose[]
  /** Of an RSA key. */
  bits: number | null
  /** Whose it is, as a key of OpenPGP says it. */
  users: string[]
  until: Date | null
  /** What a partner gets. Null: this key has no half that one may give away. */
  publicText: string | null
}

/** Throws `ProtectProblem` when it is no key. */
export async function aboutKey(text: string): Promise<AboutKey> {
  const key = await readProtectKey(text)
  const none = { fingerprint: null, bits: null, users: [], until: null }
  if (key.kind === 'secret') return { ...none, kind: key.kind, id: key.id, isWhole: true, can: [...(key.bytes?.length === 32 ? (['lock'] as const) : []), 'sign'], publicText: null }
  if (key.kind === 'openpgp') {
    const { fingerprint, users, parts } = key.key
    const live = parts.filter(({ isTakenBack }) => !isTakenBack)
    const ends = (['canLock', 'canSign'] as const).flatMap((can) => {
      const able = live.filter((part) => part[can])
      return able.length === 0 || able.some(({ until }) => until === null) ? [] : [Math.max(...able.map(({ until }) => until!.getTime()))]
    })
    return {
      ...none, kind: key.kind, id: key.id, fingerprint, users, isWhole: parts.some(({ privateKey }) => privateKey !== null),
      can: [...(live.some(({ canLock }) => canLock) ? (['lock'] as const) : []), ...(live.some(({ canSign }) => canSign) ? (['sign'] as const) : [])],
      // from the first day on which one of the two is over
      until: ends.length === 0 ? null : new Date(Math.min(...ends)), publicText: await publicPgpKey(text),
    }
  }
  return {
    ...none, kind: key.kind, id: key.id, isWhole: key.privateKey !== null, can: key.kind === 'rsa' ? ['lock', 'sign'] : ['sign'], bits: key.kind === 'rsa' ? key.bits : null, until: key.until,
    publicText: key.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
  }
}
