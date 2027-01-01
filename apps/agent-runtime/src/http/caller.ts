/** Who calls: a person with a session, a program with an access key, or nobody. And whether they may call a route. */
import { RESTED_DAYS } from '@nexgile/agent-runtime/changes'
import { addAreaEventIn } from '@nexgile/agent-runtime/record'
import { type DoorGrant, findAccessKey, type KeyMemory, type GuardGrant, hiddenClasses, type KeyRole, ownFiles, type ProgramGrant, type ProgramMay, ROLES, sha256, touchAccessKey, type WorkerGrant } from '@nexgile/agent-runtime/store'
import { VISITORS_ROLE } from '@nexgile/agent-runtime/people'
import { hasFeature } from '../features.ts'
import type { Runtime } from '../runtime.ts'
import { HttpError, noteUse } from './errors.ts'
import type { Route } from './routes.ts'

export interface PersonCaller {
  kind: 'person'
  id: string
  name: string
  email: string | null
  /** As the sign-in service has named them last. */
  groups: readonly string[]
  signInId: string
  /** When this session began. */
  signedInAt: Date
  /** The roles in each area: those of the Runtime, and those that packages name. */
  areas: ReadonlyMap<string, ReadonlySet<string>>
  /** The access key of the program that acts in their name with a token of the sign-in service (BLD-11). Left out: they do it themselves, in a browser. */
  through?: string
}

export interface KeyCaller {
  kind: 'access_key'
  id: string
  name: string
  area: string
  role: KeyRole
  /** What the key of an action worker may offer. Null for every other role. */
  worker: WorkerGrant | null
  /** The agent of another kit that comes with this key. Null for every other role. */
  agent: DoorGrant | null
  /** About whom a program reads and writes what agents remember. Null for every other role. */
  memory: KeyMemory | null
  /** Which policies a program may ask with that only asks for checks. Null for every other role. */
  guard: GuardGrant | null
  /** What a key does that was made for one example, and with which workflow or agent. Null for every other role. */
  program: ProgramGrant | null
  /** Who made the key. What it starts counts as started by this person too. */
  madeBy: string
}

export type Caller = PersonCaller | KeyCaller | { kind: 'nobody' }

const proven = new WeakMap<Request, Caller>()
/** For whom the database reads: whoever asks, or somebody without an account who talks with an agent that an administrator has opened for them (#2177). */
export type Reader = Caller | { kind: 'visitor'; area: string }
const hears = new WeakMap<Request, (reader: Reader) => void>()
/** For a door that anyone may knock at, and that finds out by itself who it is: so the log says who that was, and the database shows only what they may see. `inWhoseName`: the person for whom a program asks. */
export function noteCaller(request: Request, caller: Caller, inWhoseName: Caller = caller): void {
  proven.set(request, caller)
  hears.get(request)?.(inWhoseName)
}
/** The same door for people without an account: they have the role of a visitor in this area and are nobody else. */
export const noteVisitor = (request: Request, area: string): void => void hears.get(request)?.({ kind: 'visitor', area })
/** `hear` is called as soon as such a door knows it, before it reads anything for them. */
export const onCaller = (request: Request, hear: (reader: Reader) => void): void => void hears.set(request, hear)
export const notedCaller = (request: Request): Caller | undefined => proven.get(request)

/** The classes of cases that the database shows this caller nothing of (GRD-3), in each area of theirs. A door for everybody works as the Runtime, until it knows who knocks. */
export function hiddenFrom({ classes }: Pick<Runtime, 'classes'>, caller: Reader): string {
  if (caller.kind === 'nobody') return ''
  // no file of theirs is known by who has handed it in: a visitor hands in none
  if (caller.kind === 'visitor') return hiddenClasses([[caller.area, classes.hiddenFrom(caller.area, new Set([VISITORS_ROLE]))]])
  const hidden = hiddenClasses(caller.kind === 'person' ? [...caller.areas].map(([area, roles]) => [area, classes.hiddenFrom(area, roles)] as const) : [[caller.area, classes.hiddenFrom(caller.area, new Set([caller.role]))]])
  return hidden && `${hidden}${ownFiles({ kind: caller.kind === 'person' ? 'person' : 'api', id: caller.id })}`
}

/** Who did it, for the record of an area. */
export function actorOf(caller: Caller): { kind: 'person' | 'access_key'; id: string } {
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  return { kind: caller.kind, id: caller.id }
}

/** What every access key begins with, so that a person and a scanner for secrets know it. */
export const KEY_START = 'nxr_'
/**
 * How the key of an agent of another kit begins. A program from before the open door knows only `nxr_` and answers 401 to this one. Else
 * such a program, running beside a newer one during an upgrade, would take the role that it does not know for one that may read.
 */
export const AGENT_KEY_START = 'nxd_'
/** How the key of a program begins that only asks the agents of an area over the protocol A2A. It has a name of its own for the same reason. */
export const CALLER_KEY_START = 'nxa_'
/** How the key of a program begins that only reads what agents cost, for the same reason. */
export const COSTS_KEY_START = 'nxc_'
/** How the key of a program begins that adds to what agents remember and does nothing else, for the same reason. */
export const MEMORY_KEY_START = 'nxm_'
/** How the key of a program begins that only asks for the checks of texts and of tool calls (GRD-6), for the same reason. */
export const GUARD_KEY_START = 'nxg_'
/** How the key of a program begins that does what one example needs, with one workflow or agent (TLK-3), for the same reason. */
export const PROGRAM_KEY_START = 'nxp_'
const KEY = /^nx[rdacmgp]_[A-Za-z0-9_-]{43}$/
/** How a key of this role begins. */
const STARTS: Partial<Record<KeyRole, string>> = { agent: AGENT_KEY_START, caller: CALLER_KEY_START, costs: COSTS_KEY_START, memory: MEMORY_KEY_START, guard: GUARD_KEY_START, program: PROGRAM_KEY_START }
export const keyStartOf = (role: KeyRole): string => STARTS[role] ?? KEY_START
const KNOWN_ROLES: ReadonlySet<string> = new Set([...ROLES, 'worker', ...Object.keys(STARTS)])
/** The time of the last use is written at most this often. */
const TOUCH_MS = 60_000

/** The key of the header `Authorization: Bearer nxr_…` (`nxd_…` for an agent of another kit). Null: there is no such header. */
export async function keyCaller(runtime: Runtime, header: string | null): Promise<KeyCaller | null> {
  if (header === null) return null
  const key = /^Bearer +(\S+)$/i.exec(header)?.[1] ?? ''
  const known = KEY.test(key) ? await callerByHash(runtime, sha256(key)) : null
  // a key that begins as the keys of another kind do was not made by this program, and one with a role that it does not know may nothing here
  const found = known && KNOWN_ROLES.has(known.role) && key.startsWith(keyStartOf(known.role)) ? known : null
  // one answer for a wrong, an old and a revoked key: only who has a list of the keys is told which
  if (!found) throw new HttpError('not_signed_in', 'This access key is not known here, or it has ended.', { headers: { 'www-authenticate': 'Bearer' } })
  return found
}

/** The program with this hash, when its row still holds. */
export async function callerByHash({ store, clock, whole, settings }: Pick<Runtime, 'store' | 'clock' | 'whole' | 'settings'>, hash: string): Promise<KeyCaller | null> {
  const now = clock.now()
  const found = await store.asAdministrator((tx) => findAccessKey(tx, hash, now), 'access_key')
  if (!found) return null
  // an action worker works for runs that are at work, and those are never held up
  if (whole && found.role !== 'worker') {
    whole.askForCall()
    whole.countCall()
  }
  if (!found.lastUsedAt || now.getTime() - found.lastUsedAt.getTime() > TOUCH_MS) {
    await noteUse(() => store.asAdministrator(async (tx) => {
      const last = found.lastUsedAt ?? found.createdAt
      const isFirst = await touchAccessKey(tx, found.area, found.id, now, found.lastUsedAt)
      if (!isFirst || now.getTime() - last.getTime() < RESTED_DAYS * 86_400_000 || !hasFeature(settings, found.area, 'changes_overview')) return
      await addAreaEventIn(tx, found.area, clock, { type: 'key.used_again', v: 1, actor: { kind: 'access_key', id: found.id }, details: { id: found.id, last: last.toISOString() } })
    }, 'access_key.used'))
  }
  return { kind: 'access_key', id: found.id, name: found.name, area: found.area, role: found.role, worker: found.worker, agent: found.agent, memory: found.memory, guard: found.guard, program: found.program, madeBy: found.createdBy }
}

/** A key that was made for one example. */
export const isProgramKey = (caller: Caller): caller is KeyCaller & { program: ProgramGrant } => caller.kind === 'access_key' && caller.role === 'program' && caller.program !== null
const DOES: Record<ProgramMay, string> = {
  start: 'start it and read how it ended', files: 'hand in files for it', ask: 'ask for it over the protocol A2A', answer: 'ask for it over the protocol A2A and answer its questions', talk: 'talk with it over the protocol A2A',
  tool: 'use it as a tool over MCP',
}
/** What such a key can do, for whoever sent it somewhere else. It names nothing that the key does not name itself. */
export function notForThisKey({ program: { kind, package: name, name: id, may } }: { program: ProgramGrant }): HttpError {
  return new HttpError('forbidden', `This access key is for the ${kind} "${id}" of the package "${name}" and does nothing else. It may ${may.map((one) => DOES[one]).join(', and ')}.`)
}

export const noSuchArea = (): HttpError => new HttpError('not_found', 'There is no such area, or you have no role in it.')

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
  const isAgent = caller.kind === 'access_key' && caller.role === 'agent'
  if (who.kind === 'outside_agent') {
    if (!isAgent) throw new HttpError('forbidden', 'Only an agent of another kit asks for this, with an access key of the role agent.')
    return
  }
  if (isAgent) throw new HttpError('forbidden', 'This access key belongs to an agent of another kit. It can use its tools at the open door and do nothing else.')
  if (caller.kind === 'access_key' && caller.role === 'caller') throw new HttpError('forbidden', 'This access key belongs to an agent of another platform. It can ask the agents that name it, over the protocol A2A, and do nothing else.')
  if (caller.kind === 'access_key' && (caller.role === 'costs' || caller.role === 'guard')) {
    if (area !== '' && caller.area !== area) throw noSuchArea()
    if (caller.role === 'costs' && !('costsKey' in who && who.costsKey)) throw new HttpError('forbidden', 'This access key can read what agents cost, and do nothing else.')
    if (caller.role === 'guard' && !('guardKey' in who && who.guardKey)) throw new HttpError('forbidden', 'This access key can ask for the checks of texts and of tool calls, and do nothing else.')
    return
  }
  if (isProgramKey(caller)) {
    if (area !== '' && caller.area !== area) throw noSuchArea()
    const rights: readonly ProgramMay[] = 'programKey' in who && who.programKey ? who.programKey : []
    if (!caller.program.may.some((may) => rights.includes(may))) throw notForThisKey(caller)
    return
  }
  const isOfMemory = caller.kind === 'access_key' && caller.role === 'memory'
  if (who.kind === 'memory' || isOfMemory) {
    if (area !== '' && (caller.kind === 'person' ? (caller.areas.get(area)?.size ?? 0) === 0 : caller.area !== area)) throw noSuchArea()
    if (who.kind !== 'memory') throw new HttpError('forbidden', 'This access key can use what agents remember, and do nothing else.')
    if (!isOfMemory) throw new HttpError('forbidden', 'Only a program asks for this, with an access key of the role memory. An administrator makes it.')
    if ((caller.memory?.[who.does] ?? []).length === 0) throw new HttpError('forbidden', who.does === 'write' ? 'This access key may read what agents remember, and write nothing. An administrator makes one that may.' : 'This access key may write what agents remember, and read nothing. An administrator makes one that may.')
    return
  }
  const peopleOnly = () => {
    if ((who.kind !== 'own' && !who.people) || caller.kind === 'person') return
    throw new HttpError('forbidden', 'programKey' in who && who.programKey ? 'Only a person who is signed in may do this, or an access key that an administrator has made for it on the page "Use it from a program".' : 'Only a person who is signed in may do this, and no access key.')
  }
  if (who.kind === 'own' && caller.kind === 'access_key' && caller.area !== area) throw noSuchArea()
  if (who.kind === 'signed_in' || who.kind === 'own') return peopleOnly()
  const roles: ReadonlySet<string> = caller.kind === 'person' ? (caller.areas.get(area) ?? new Set<string>()) : new Set(caller.area === area ? [caller.role] : [])
  // whoever has nothing to do with an area is not told that it exists
  if (roles.size === 0) throw noSuchArea()
  peopleOnly()
  if (who.kind === 'roles' && !who.roles.some((role) => roles.has(role))) throw new HttpError('forbidden', `This needs the role ${who.roles.join(' or ')} in this area.`)
}
