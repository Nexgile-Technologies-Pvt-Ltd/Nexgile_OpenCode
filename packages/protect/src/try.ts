/**
 * "Try it" of a step `protect` (STP-1): the way there and back with made-up keys, so that somebody sees what a partner gets, and a partner can send what
 * their program makes before anybody has a real key. The keys come out of their names (`made-up.ts`), so a try opens nothing that anybody protects.
 */
import { isLocking, type LockWay, type ProtectDoes, type ProtectWay, type SignatureForm, type SignatureProblem, type SignWay } from '@nexgile/agent-spec/protect'
import type { ProtectLayout } from '@nexgile/agent-spec/schema'
import { canBeWritten, inOrder, lockAes } from './aes.ts'
import { asText, collected, once, utf8 } from './encode.ts'
import { readProtectKey } from './keys.ts'
import { madeUpKeyText, madeUpPublicText } from './made-up.ts'
import { signLetter } from './openpgp/messages.ts'
import { ProtectProblem } from './problem.ts'
import { type Checked, checkText, type KeyRing, lockFile, lockValue, type Locking, openFile, openValue, readSignedLetter, readSignedText, type Signing, signText } from './protect.ts'

const madeUp = new Map<string, Promise<KeyRing>>()
/** So many made-up keys stay at hand. To make one of RSA takes a while. */
const MOST_MADE_UP = 200

/** The key that a name has in tests and in tries, always the same one. */
export function madeUpRing(name: string, way: ProtectWay): Promise<KeyRing> {
  const id = `${way} ${name}`
  let ring = madeUp.get(id)
  if (!ring) {
    ring = readProtectKey(madeUpKeyText(name, way)).then((key) => ({ name, keys: [key] }))
    if (madeUp.size >= MOST_MADE_UP) madeUp.delete(madeUp.keys().next().value!)
    madeUp.set(id, ring)
  }
  return ring
}

export interface StepToTry {
  do: ProtectDoes
  way: ProtectWay
  key: string
  more_keys?: readonly string[] | undefined
  sign_with?: string | undefined
  signed_by?: string | undefined
  layout?: ProtectLayout | undefined
}
export interface ToTry {
  step: StepToTry
  /** The bytes that are locked or signed. For "decrypt" and "check": what the other side has begun with. */
  clear: Uint8Array
  /** They are a file with this name. Null: they are a text. */
  file: string | null
  boundTo: string | null
  /** Only for "check": the signature stands around the text, and not beside it. */
  isInside: boolean
  /** Only for "decrypt" and "check": what the other side has made with the made-up key. Null: it is made here, out of `clear`. */
  theirs: Uint8Array | null
}
export interface Tried {
  /** What was locked or signed, as it goes to the other side, or as it came from there. */
  made: Uint8Array
  /** What came out in the end. Null: a signature that stands beside its text has nothing in it, or it is not right. */
  clear: Uint8Array | null
  /** Null: nobody looked at a signature. */
  signature: { valid: boolean; problem: SignatureProblem | null } | null
  signedBy: string[]
}

export async function tryStep(what: ToTry, now: Date): Promise<Tried> {
  return isLocking(what.step.do) ? tryLock(what, now) : trySign(what, now)
}

const ringsOf = ({ key, more_keys = [], way }: StepToTry): Promise<KeyRing[]> => Promise.all([key, ...more_keys].map((name) => madeUpRing(name, way)))
const namesOf = ({ signatures }: Pick<Checked, 'signatures'>): string[] => [...new Set(signatures.flatMap(({ key, problem }) => (key === null || problem !== null ? [] : [key.slice(0, key.lastIndexOf('.'))])))].sort()

async function tryLock({ step, clear, file, boundTo, theirs }: ToTry, now: Date): Promise<Tried> {
  const { way, layout, sign_with, signed_by } = step
  const signer = sign_with ?? signed_by
  const locking: Locking = {
    way: way as LockWay, rings: await ringsOf(step), boundTo, signer: signer === undefined ? null : await madeUpRing(signer, way), now,
    layout: layout ? { as: (layout.as ?? 'base64') as Exclude<SignatureForm, 'jws'>, ...(layout.order && { order: layout.order }) } : null,
  }
  if (file === null) {
    const made = theirs ?? utf8((await lockValue(clear, locking)).text)
    const text = asText(made)
    if (text === null) throw new ProtectProblem('not_locked', 'This is no encrypted text.')
    const opened = await openValue(text, locking)
    return { made, clear: opened.clear, signature: null, signedBy: namesOf(opened) }
  }
  const whole = (bytes: Uint8Array) => ({ size: bytes.length, read: (from: number, to: number) => once(bytes.subarray(from, to)) })
  const made = theirs ?? tagFirst(locking, clear) ?? (await collected(lockFile({ ...whole(clear), name: file }, locking).bytes))!
  let signedBy: string[] = []
  const opened = await collected(openFile(whole(made), locking, (said) => { signedBy = namesOf(said) }))
  return { made, clear: opened, signature: null, signedBy }
}

/** A partner may write the tag of a file before its text, which nobody can do while a large file goes by. Null: the order is another one. */
function tagFirst({ way, layout, boundTo, rings: [ring] }: Locking, clear: Uint8Array): Uint8Array | null {
  const key = ring?.keys[0]
  if (way !== 'aes-256-gcm' || !layout?.order || canBeWritten(layout.order) || key?.kind !== 'secret' || !key.bytes) return null
  return inOrder(lockAes(clear, { key: key.bytes, ...(boundTo !== null && { beside: utf8(boundTo) }) }), layout.order)
}

async function trySign({ step, clear, isInside, theirs }: ToTry, now: Date): Promise<Tried> {
  const { way, layout } = step
  const signing: Signing = { way: way as SignWay, rings: await ringsOf(step), as: layout?.as ?? 'base64', now }
  if (isInside) {
    const text = asText(clear)
    if (text === null && theirs === null) throw new ProtectProblem('not_locked', 'Only a text can stand in a signed letter.')
    const made = theirs ?? utf8(await signLetter(text!, signing.rings.flatMap(({ keys: [key] }) => (key?.kind === 'openpgp' ? [key.key] : [])), now))
    const { text: said, checked } = await readInside(made, signing)
    return { made, clear: checked.valid ? said : null, signature: checked, signedBy: namesOf(checked) }
  }
  const made = theirs ?? utf8((await signText(once(clear), signing)).signature)
  // a signature of OpenPGP can be a file of bytes too
  const checked = await checkText(once(clear), asText(made) ?? made, signing)
  return { made, clear: null, signature: checked, signedBy: namesOf(checked) }
}

async function readInside(made: Uint8Array, signing: Signing): Promise<{ text: Uint8Array; checked: Checked }> {
  const text = asText(made)
  const letter = text === null ? null : await readSignedLetter(text, signing)
  if (letter) return { text: utf8(letter.text), checked: letter.checked }
  let checked: Checked | null = null
  const inside = await collected(readSignedText(once(made), signing, (found) => { checked = found }))
  return { text: inside!, checked: checked! }
}

export interface TheirKey {
  name: string
  /** `both`: it is the same key on both sides. `private`: the other side opens or signs with it. `public`: it encrypts or checks with it. */
  half: 'both' | 'private' | 'public'
  text: string
}
/** The made-up keys that the other side needs for its part of a try. A real private key never goes anywhere. */
export async function theirKeys({ do: does, way, key, more_keys = [], sign_with, signed_by }: StepToTry): Promise<TheirKey[]> {
  const isShared = way === 'aes-256-gcm' || way === 'hmac-sha256'
  const half = async (name: string, isPrivate: boolean): Promise<TheirKey> => ({
    name, half: isShared ? 'both' : isPrivate ? 'private' : 'public', text: isPrivate ? madeUpKeyText(name, way) : await madeUpPublicText(name, way),
  })
  return Promise.all([
    ...[key, ...more_keys].map((name) => half(name, does === 'encrypt' || does === 'check')),
    ...(sign_with === undefined ? [] : [half(sign_with, false)]), ...(signed_by === undefined ? [] : [half(signed_by, true)]),
  ])
}
