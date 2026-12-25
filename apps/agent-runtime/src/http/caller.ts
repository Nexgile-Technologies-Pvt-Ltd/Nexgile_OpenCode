/** Who calls: a person with a session, a program with an access key, or nobody. And whether they may call a route. */
import { findAccessKey, type KeyRole, sha256, touchAccessKey, type WorkerGrant } from '@nexgile/agent-runtime/store'
import type { Runtime } from '../runtime.ts'
import { HttpError } from './errors.ts'
import type { Route } from './routes.ts'

export interface PersonCaller {
  kind: 'person'
  id: string
  name: string
  email: string | null
  signInId: string
  /** The roles in each area: those of the Runtime, and those that packages name. */
  areas: ReadonlyMap<string, ReadonlySet<string>>
}

export interface KeyCaller {
  kind: 'access_key'
  id: string
  name: string
  area: string
  role: KeyRole
  /** What the key of an action worker may offer. Null for every other role. */
  worker: WorkerGrant | null
  /** Who made the key. What it starts counts as started by this person too. */
  madeBy: string
}

export type Caller = PersonCaller | KeyCaller | { kind: 'nobody' }

/** Who did it, for the record of an area. */
export function actorOf(caller: Caller): { kind: 'person' | 'access_key'; id: string } {
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  return { kind: caller.kind, id: caller.id }
}

/** What every access key begins with, so that a person and a scanner for secrets know it. */
export const KEY_START = 'nxr_'
const KEY = /^nxr_[A-Za-z0-9_-]{43}$/
/** The time of the last use is written at most this often. */
const TOUCH_MS = 60_000

/** The key of the header `Authorization: Bearer nxr_…`. Null: there is no such header. */
export async function keyCaller(runtime: Runtime, header: string | null): Promise<KeyCaller | null> {
  if (header === null) return null
  const key = /^Bearer +(\S+)$/i.exec(header)?.[1] ?? ''
  const now = runtime.clock.now()
  const found = KEY.test(key) ? await runtime.store.asAdministrator((tx) => findAccessKey(tx, sha256(key), now), 'access_key') : null
  // one answer for a wrong, an old and a revoked key: only who has a list of the keys is told which
  if (!found) throw new HttpError('not_signed_in', 'This access key is not known here, or it has ended.', { headers: { 'www-authenticate': 'Bearer' } })
  if (!found.lastUsedAt || now.getTime() - found.lastUsedAt.getTime() > TOUCH_MS) await runtime.store.asAdministrator((tx) => touchAccessKey(tx, found.area, found.id, now), 'access_key.used')
  return { kind: 'access_key', id: found.id, name: found.name, area: found.area, role: found.role, worker: found.worker, madeBy: found.createdBy }
}

/** Throws unless the caller may call the route in this area. */
export function authorize({ who }: Route, caller: Caller, area: string): void {
  if (who.kind === 'anyone') return
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.', { headers: { 'www-authenticate': 'Bearer' } })
  const isWorker = caller.kind === 'access_key' && caller.role === 'worker'
  if (who.kind === 'worker') {
    if (!isWorker) throw new HttpError('forbidden', 'Only an action worker asks for this, with an access key of the role worker.')
    return
  }
  if (isWorker) throw new HttpError('forbidden', 'This access key belongs to an action worker. It can ask for work and do nothing else.')
  const peopleOnly = () => {
    if (who.people && caller.kind !== 'person') throw new HttpError('forbidden', 'Only a person who is signed in may do this, and no access key.')
  }
  if (who.kind === 'signed_in') return peopleOnly()
  const roles: ReadonlySet<string> = caller.kind === 'person' ? (caller.areas.get(area) ?? new Set<string>()) : new Set(caller.area === area ? [caller.role] : [])
  // whoever has nothing to do with an area is not told that it exists
  if (roles.size === 0) throw new HttpError('not_found', 'There is no such area, or you have no role in it.')
  peopleOnly()
  if (who.kind === 'roles' && !who.roles.some((role) => roles.has(role))) throw new HttpError('forbidden', `This needs the role ${who.roles.join(' or ')} in this area.`)
}
