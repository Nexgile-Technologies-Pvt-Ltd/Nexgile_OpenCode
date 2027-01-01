/**
 * PRQ-6: the accesses that a runner comes with to this service's own Git address (proxy.ts): short-lived tokens that the platform
 * signs, each for one workspace and one repository. They open nothing else, and the rows are read again for each request, so whatever
 * ends counts at once and not when a token does.
 *
 * - `push`: pushes in the name of one person.
 * - `read`: fetches, with what the organisation's own connection may read.
 * - `bot`: pushes in our bot's name for the people whose work it is, who are asked about first (CTL-5, bot-writes.ts).
 * - `file`: one file of Git LFS, which the server named an address of its own for (large-files.ts).
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import { BOT_PUSH_PEOPLE_MAX, PERSON_PUSH_SECONDS } from '@nexgile/platform-client/internal'
import type { KeyServices } from '../../keys/index.ts'
import type { Place, Worker } from './workspace.ts'

/** Git LFS asks once for many files, and sends them one after the other. */
export const FILE_SECONDS = 3600

interface Claims {
  push: Worker & { repositoryId: string }
  read: Place & { repositoryId: string }
  /** `for`: who wrote what the session works on; none: nobody known. */
  bot: Place & { repositoryId: string; for: string[] }
  /** `userId` null: for reading, or with `for` for a push of our bot. `at`: the address at the Git server; `way`: how it is asked. */
  file: Place & { repositoryId: string; userId: string | null; for?: string[]; at: string; way: string }
}
export type AccessKind = keyof Claims
export type AccessClaims<K extends AccessKind> = Claims[K]

const SECONDS: Record<AccessKind, number> = { push: PERSON_PUSH_SECONDS, read: PERSON_PUSH_SECONDS, bot: PERSON_PUSH_SECONDS, file: FILE_SECONDS }
const typeOf = (kind: AccessKind) => `nexgile-person-${kind}+jwt`
const audienceOf = (kind: AccessKind) => `nexgile-person-${kind}`
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
const MAX_TOKEN = 6_000

export async function signAccess<K extends AccessKind>(keys: Pick<KeyServices, 'signWithPlatformKey'>, issuer: string, kind: K, claims: Claims[K], now: number): Promise<{ token: string; expiresAt: string }> {
  const { orgId, workspaceId, repositoryId, userId = null, for: people, at, way } = claims as Claims['read'] & Partial<Claims['file']>
  const iat = Math.floor(now / 1000)
  const exp = iat + SECONDS[kind]
  const token = await keys.signWithPlatformKey(
    { iss: issuer, aud: audienceOf(kind), ...(userId ? { sub: userId } : {}), org: orgId, ws: workspaceId, repo: repositoryId, ...(people ? { for: [...people] } : {}), ...(at ? { at, way } : {}), iat, exp },
    { typ: typeOf(kind), maxLifetimeSeconds: SECONDS[kind] },
  )
  return { token, expiresAt: new Date(exp * 1000).toISOString() }
}

export async function readAccess<K extends AccessKind>(keys: Pick<KeyServices, 'signing'>, issuer: string, kind: K, token: string, now: number): Promise<Claims[K] | null> {
  if (token.length === 0 || token.length > MAX_TOKEN) return null
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await keys.signing.jwks()), { issuer, audience: audienceOf(kind), typ: typeOf(kind), algorithms: ['EdDSA'], currentDate: new Date(now) })
    const { sub: userId = null, org: orgId, ws: workspaceId, repo: repositoryId, for: people, at, way } = payload
    if (!isId(orgId) || !isId(workspaceId) || !isId(repositoryId) || !(isId(userId) || (userId === null && kind !== 'push'))) return null
    if (people === undefined ? kind === 'bot' : !(Array.isArray(people) && people.length <= BOT_PUSH_PEOPLE_MAX && people.every(isId))) return null
    if (kind === 'file' && !(typeof at === 'string' && typeof way === 'string')) return null
    return { orgId, workspaceId, repositoryId, userId, ...(people ? { for: people } : {}), ...(kind === 'file' ? { at, way } : {}) } as Claims[K]
  } catch {
    return null
  }
}
