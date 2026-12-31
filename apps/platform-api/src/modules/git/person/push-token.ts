/**
 * PRQ-6: the access that a runner pushes with in the name of a person: a short-lived token that the platform signs, for one person
 * in one workspace and one repository. It opens nothing but this service's own Git address (proxy.ts), which reads the rows again
 * for each request, so whatever ends counts at once and not when the token does.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import { PERSON_PUSH_SECONDS } from '@nexgile/platform-client/internal'
import type { KeyServices } from '../../keys/index.ts'
import type { Worker } from './workspace.ts'

const TYP = 'nexgile-person-push+jwt'
const AUDIENCE = 'nexgile-person-push'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface PushClaims extends Worker {
  repositoryId: string
}

export async function signPushToken(keys: Pick<KeyServices, 'signWithPlatformKey'>, issuer: string, c: PushClaims, now: number): Promise<{ token: string; expiresAt: string }> {
  const iat = Math.floor(now / 1000)
  const exp = iat + PERSON_PUSH_SECONDS
  const token = await keys.signWithPlatformKey({ iss: issuer, aud: AUDIENCE, sub: c.userId, org: c.orgId, ws: c.workspaceId, repo: c.repositoryId, iat, exp }, { typ: TYP, maxLifetimeSeconds: PERSON_PUSH_SECONDS })
  return { token, expiresAt: new Date(exp * 1000).toISOString() }
}

export async function readPushToken(keys: Pick<KeyServices, 'signing'>, issuer: string, token: string, now: number): Promise<PushClaims | null> {
  if (token.length === 0 || token.length > 2_048) return null
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await keys.signing.jwks()), { issuer, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(now) })
    const { sub: userId, org: orgId, ws: workspaceId, repo: repositoryId } = payload
    const claims = { userId, orgId, workspaceId, repositoryId }
    return Object.values(claims).every((id) => typeof id === 'string' && UUID.test(id)) ? (claims as PushClaims) : null
  } catch {
    return null
  }
}
