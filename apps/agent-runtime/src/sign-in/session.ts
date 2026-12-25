/**
 * The session of a person: a random text in a cookie, of which the database keeps the hash. Its roles are read anew for each request, so
 * a role that ends does not outlive the request that is running.
 */
import { randomBytes } from 'node:crypto'
import { findSignIn, rolesInAreas, sha256, touchSignIn } from '@nexgile/agent-runtime/store'
import type { PersonCaller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import type { Settings } from '../settings.ts'

/** The time when a person was last here is written at most this often. */
const TOUCH_MS = 60_000

type Address = Settings['address']

/** `__Secure-`: a browser takes a cookie of this name only over https and with `Secure`. */
export const cookieName = ({ secure }: Address): string => (secure ? '__Secure-nexgile-agents' : 'nexgile-agents')

/**
 * `HttpOnly`: no script reads it. `SameSite=Lax`: another site cannot send it with a request that changes something, and a link in an email
 * still opens the page signed in. The path keeps it from other tools behind the same host.
 */
export function cookie(address: Address, name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=${address.path || '/'}; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${address.secure ? '; Secure' : ''}`
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

export const newSessionToken = (): string => randomBytes(32).toString('base64url')

/** The person of the session in the cookie. Null: there is none, it is over, or its person was turned off. */
export async function sessionCaller(runtime: Runtime, request: Request): Promise<PersonCaller | null> {
  const token = readCookie(request, cookieName(runtime.settings.address))
  if (!token || token.length > 200) return null
  const now = runtime.clock.now()
  return runtime.store.asAdministrator(async (tx) => {
    const signIn = await findSignIn(tx, sha256(token), now)
    if (!signIn) return null
    if (now.getTime() - signIn.lastSeenAt.getTime() > TOUCH_MS) await touchSignIn(tx, signIn.id, { at: now })
    const areas = new Map<string, Set<string>>()
    for (const { area, role } of await rolesInAreas(tx, signIn.personId)) areas.set(area, (areas.get(area) ?? new Set()).add(role))
    const { id, name, email } = signIn.person
    return { kind: 'person', id, name, email, signInId: signIn.id, areas }
  }, 'session')
}
