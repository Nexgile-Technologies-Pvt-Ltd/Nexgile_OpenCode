/**
 * The session of a person: a random text in a cookie, of which the database keeps the hash. Its roles are read anew for each request, so
 * a role that ends does not outlive the request that is running.
 */
import { randomBytes } from 'node:crypto'
import { findSignIn, rolesInAreas, sha256, touchSignIn } from '@nexgile/agent-runtime/store'
import type { PersonCaller } from '../http/caller.ts'
import { noteUse } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import type { Settings } from '../settings.ts'
import { TOO_OLD_MS } from './checks.ts'

/** The time when a person was last here is written at most this often. */
const TOUCH_MS = 60_000

type Address = Settings['address']

/** Since when somebody has to have done something for their session to hold. Null: nobody asks for it. */
export const usedSince = ({ signIn }: Pick<Settings, 'signIn'>, now: Date): Date | null => (signIn?.idleMinutes ? new Date(now.getTime() - signIn.idleMinutes * 60_000) : null)

/** So many seconds ago whoever sits before the page has pressed a key or moved something, as the page says. */
const IDLE = 'x-runtime-idle'
/**
 * When the person did something last, as this request shows it. A page asks again and again by itself, and that is no use of a session: such a request says
 * since when nobody did anything. Without that word, only a request that changes something counts.
 */
function lastUse(request: Request, now: Date): Date | null {
  const said = request.headers.get(IDLE)
  if (said !== null && /^\d{1,9}$/.test(said)) return new Date(now.getTime() - Number(said) * 1000)
  return request.method === 'GET' || request.method === 'HEAD' ? null : now
}

/**
 * `__Secure-`: a browser takes a cookie of this name only over https and with `Secure`. On a developer's machine, two Runtimes have the same
 * host and two ports, and a browser gives both the same cookies: so the port is in the name.
 */
export const cookieName = ({ secure, origin }: Pick<Address, 'secure' | 'origin'>): string => (secure ? '__Secure-nexgile-agents' : `nexgile-agents-${new URL(origin).port || 80}`)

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

/** The cookies of the request whose names begin with `start`, and how long each is with its name. */
export function cookiesFrom(request: Request, start: string): Array<{ name: string; signs: number }> {
  const all = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim())
  return all.filter((one) => one.startsWith(start)).map((one) => ({ name: one.split('=')[0]!, signs: one.length }))
}

export const newSessionToken = (): string => randomBytes(32).toString('base64url')

/** The person of the session in the cookie. Null: there is none, it is over, or its person was turned off. */
export async function sessionCaller(runtime: Runtime, request: Request): Promise<PersonCaller | null> {
  const token = readCookie(request, cookieName(runtime.settings.address))
  if (!token || token.length > 200) return null
  const { store, clock, signIn } = runtime
  const now = clock.now()
  const since = usedSince(runtime.settings, now)
  const used = since === null ? now : lastUse(request, now)
  const read = async (): Promise<{ caller: PersonCaller; checkedAt: Date; lastSeenAt: Date; canBeAsked: boolean } | null> =>
    store.asAdministrator(async (tx) => {
      const signIn = await findSignIn(tx, sha256(token), now, since)
      if (!signIn) return null
      const areas = new Map<string, Set<string>>()
      for (const { area, role } of await rolesInAreas(tx, signIn.personId, now)) areas.set(area, (areas.get(area) ?? new Set()).add(role))
      const { id, name, email } = signIn.person
      return { caller: { kind: 'person', id, name, email, groups: signIn.groups, signInId: signIn.id, signedInAt: signIn.startedAt, areas }, checkedAt: signIn.checkedAt, lastSeenAt: signIn.lastSeenAt, canBeAsked: signIn.refreshToken !== null }
    }, 'session')
  const session = await read()
  if (!session) return null
  // in a step of its own: where the database takes no changes, the person can still read
  if (used !== null && used.getTime() - session.lastSeenAt.getTime() > TOUCH_MS) await noteUse(() => store.asAdministrator((tx) => touchSignIn(tx, session.caller.signInId, { at: used }), 'session.used'))
  // usually the program has asked long before; after a pause of the program it has not
  if (!signIn || !session.canBeAsked || now.getTime() - session.checkedAt.getTime() <= TOO_OLD_MS) return session.caller
  await signIn.checks.lookNow(session.caller.signInId)
  return (await read())?.caller ?? null
}
