/**
 * The record of a signature (SGN-11): how its moment is printed, and the seal that shows a change somebody made to it in
 * the database. Pure.
 *
 * The seal is an HMAC over everything that is printed, the texts and the sign-in, with a key of this installation (the one
 * that seals confirmed rules, RUL-2). Whoever can write to the database but does not have the key cannot give a changed row
 * a seal that fits. `seal_key` names the key, so a check can say that a key is gone rather than that the row was changed.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SignInWay, SpecPhase } from '@nexgile/platform-client'

/** A text that was signed. */
export interface SignedText {
  documentId: string
  versionId: string
  revision: number
  sha256: string
}
/** DSI-1: an API contract signed with the design. */
export interface SignedContract extends SignedText {
  name: string
}

export interface SignatureRecord {
  id: string
  orgId: string
  specId: string
  phase: SpecPhase
  approvalId: string
  printedName: string
  guestDomain: string | null
  /** SGN-8: whom a deputy signed for. */
  signedFor: string | null
  meaning: string
  signedAt: Date
  signedLocal: string
  timeZone: string
  method: SignInWay
  provedAt: Date
  sessionId: string
  text: SignedText
  contracts: SignedContract[]
}

export type SealKeys = readonly [Uint8Array, ...Uint8Array[]]

const partsOf = (t: SignedText) => [t.documentId, t.versionId, t.revision, t.sha256]

/** What the seal covers, in this order for ever: a change of it needs another first word. */
const sealedText = (r: SignatureRecord): string =>
  JSON.stringify([
    'nexgile approval signature 1',
    r.id, r.orgId, r.specId, r.phase, r.approvalId,
    r.printedName, r.guestDomain, r.signedFor, r.meaning,
    r.signedAt.toISOString(), r.signedLocal, r.timeZone, r.method, r.provedAt.toISOString(), r.sessionId,
    partsOf(r.text),
    r.contracts.map((c) => [c.name, ...partsOf(c)]),
  ])

const macOf = (key: Uint8Array, text: string): Buffer => createHmac('sha256', key).update(text, 'utf8').digest()
const nameOf = (key: Uint8Array): string => macOf(key, 'nexgile approval signature key').toString('hex').slice(0, 16)

export const sealOf = (keys: SealKeys, record: SignatureRecord): { seal: Buffer; sealKey: string } => ({ seal: macOf(keys[0], sealedText(record)), sealKey: nameOf(keys[0]) })

/** Whether the record is as it was sealed; `unknown` when none of the keys here sealed it. */
export function sealState(keys: SealKeys, record: SignatureRecord, seal: Uint8Array, sealKey: string): 'intact' | 'changed' | 'unknown' {
  const key = keys.find((k) => nameOf(k) === sealKey)
  if (!key) return 'unknown'
  return seal.length === 32 && timingSafeEqual(seal, macOf(key, sealedText(record))) ? 'intact' : 'changed'
}

/** `at` on the clock of `timeZone` with its offset, `2026-12-23T20:56:12+05:30`; null for a zone that does not exist. */
export function localMoment(at: Date, timeZone: string): string | null {
  let parts: Record<string, string>
  try {
    const format = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' })
    parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]))
  } catch {
    return null
  }
  const offset = /^(?:GMT|UTC)(?:([+-])(\d{2}):(\d{2}))?/.exec(parts.timeZoneName ?? '')
  if (!offset) return null
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset[1] ?? '+'}${offset[2] ?? '00'}:${offset[3] ?? '00'}`
}

/** `2026-12-23 20:56:12 +05:30 (Asia/Kolkata)`: the same in every file, whatever its language. */
export const printedMoment = (s: { signedLocal: string; timeZone: string }): string => `${s.signedLocal.slice(0, 10)} ${s.signedLocal.slice(11, 19)} ${s.signedLocal.slice(19)} (${s.timeZone})`
