/**
 * CLI-10: the route of a page that runs for an API token, called by the settings API in the same process (modules/settings-api/call.ts) and by nobody else.
 * Such a route was made for a signed-in person, and asks here who acts. A request that comes over HTTP is never one of these, so a route that takes sessions
 * only goes on to refuse a token.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { ApiTokenPrincipal, RequestContext } from './context.ts'
import { ApiError } from './errors.ts'

interface Acting {
  token: ApiTokenPrincipal
  /** The token may do what the page asks a person to sign in again for. */
  isProtected: boolean
}

const CALLS = new WeakMap<RequestContext, Acting>()
const TOKEN = new AsyncLocalStorage<ApiTokenPrincipal>()

/** Runs the route of a page for a token: `ctx` is the route's own. What it writes to the audit log names the token. */
export function actingFor<T>(ctx: RequestContext, acting: Acting, run: () => Promise<T>): Promise<T> {
  CALLS.set(ctx, acting)
  return TOKEN.run(acting.token, run)
}

/** Who acts on a route that a person uses: the signed-in person, or the one a token of the settings API belongs to (a service token: who made it). */
export function actingPerson(ctx: RequestContext): string {
  if (ctx.principal.kind === 'user') return ctx.principal.userId
  const acting = CALLS.get(ctx)
  if (!acting) throw new ApiError('unauthenticated')
  return acting.token.userId
}

/** Whether somebody acts here who could have opened the page: a signed-in person, or a token of the settings API. */
export const actsAsPerson = (ctx: RequestContext): boolean => ctx.principal.kind === 'user' || CALLS.has(ctx)

/** Whether a token stands in for a fresh sign-in here: null when no token acts. */
export const protectedForToken = (ctx: RequestContext): boolean | null => CALLS.get(ctx)?.isProtected ?? null

/** The token that a change is made with, when a page's own code writes the audit row for the person. */
export function auditedAs<A extends { type: string; id: string | null }>(actor: A, orgId: string | null): A | { type: 'api_token'; id: string } {
  const token = TOKEN.getStore()
  return token && actor.type === 'user' && actor.id === token.userId && orgId === token.orgId ? { type: 'api_token', id: token.tokenId } : actor
}
