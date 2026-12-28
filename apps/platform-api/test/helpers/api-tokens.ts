/** API tokens of the people of a test's world, written as the token routes write them (their secret is in the answer only once). */
import type { Person, WorldApp } from './two-orgs.ts'
import type { OrgsWorld } from './two-orgs.ts'
import { insertToken, type ServiceRole } from '../../src/modules/api-tokens/store.ts'

export interface MintedToken {
  id: string
  name: string
  token: string
  /** The headers of a request with it. */
  headers: Record<string, string>
}

/** A token in this organisation: the person's own, or with `service` one that belongs to nobody. */
export async function mintToken(w: Pick<OrgsWorld, 't' | 'clock'>, orgId: string, who: Person, scopes: readonly string[], options: { name?: string; service?: ServiceRole; expiresInMs?: number } = {}): Promise<MintedToken> {
  const at = new Date(w.clock.now)
  const name = options.name ?? `token ${crypto.randomUUID().slice(0, 8)}`
  const { row, token } = await w.t.db.withOrg(orgId, (tx) => insertToken(tx, {
    kind: options.service ? 'service' : 'personal', userId: options.service ? null : who.userId, name, scopes, serviceRole: options.service ?? null,
    createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + (options.expiresInMs ?? 30 * 86_400_000)),
  }))
  return { id: row.id, name, token, headers: { authorization: `Bearer ${token}` } }
}

/** A request with a token and without any cookie. */
export const callWith = (app: Pick<WorldApp, 'call'>, token: Pick<MintedToken, 'headers'>, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.call(null, method, path, body, { ...token.headers, ...headers })
