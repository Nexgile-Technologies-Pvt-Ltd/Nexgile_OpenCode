/**
 * Who looks, for an app that may know it (SHW-1): the header `X-Nexgile-Visitor`, a JWT (EdDSA) with the visitor's name, sent only for an address that
 * was made with `namesVisitors`, after the person read that this app learns their name. The app checks it with the keys at
 * `<its address>/.nexgile/keys.json`: `iss` is the platform, `aud` this address alone.
 *
 * `sub` is the same for the same person at the same address, and another one at every other address: apps cannot find out together who somebody is. No
 * email address is in it.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { SigningKeys } from '../keys/signing.ts'

export const VISITOR_TOKEN_TYP = 'nexgile-preview-visitor+jwt'
export const VISITOR_TOKEN_SECONDS = 300

export const visitorId = (previewId: string, userId: string): string => createHash('sha256').update(`preview:${previewId}:${userId}`).digest('hex').slice(0, 32)

export function signVisitor(signing: Pick<SigningKeys, 'sign'>, of: { issuer: string; origin: string; previewId: string; person: { id: string; name: string } }): Promise<string> {
  return signing.sign({ iss: of.issuer, aud: of.origin, sub: visitorId(of.previewId, of.person.id), name: of.person.name, jti: randomUUID() }, { typ: VISITOR_TOKEN_TYP, maxLifetimeSeconds: VISITOR_TOKEN_SECONDS })
}
