/** People and programs for tests: each with a session or a key, made in the store without the sign-in service. */
import { addAccessKey, addSignIn, deactivatePerson, type DoorGrant, endSignIn, giveRole, type KeyMemory, type GuardGrant, type KeyRole, type ProgramGrant, putPerson, renamePerson, revokeAccessKey, sha256, type WorkerGrant } from '@nexgile/agent-runtime/store'
import { keyStartOf } from '../http/caller.ts'
import { openApi } from '../http/openapi.ts'
import { type Route, RouteTable } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { cookieName, newSessionToken } from '../sign-in/session.ts'

export interface TestCaller {
  id: string
  /** What the caller sends with each request. A browser says where a request comes from, and a program does not. */
  headers: Record<string, string>
}

const DAY = 86_400_000

/** The newest person of each name in a database: a test that starts the program again goes on in the same one. */
const newest = new Map<string, Map<string, { id: string; email: string }>>()

/**
 * A person with roles by hand, `{ finance: ['auditor'] }`, and a session. Every test has a Mia of its own. The pages say the address behind a name that two
 * people have, so the Mia of the test before gets another name here, unless they shall be two at the same time (`isNamesake`).
 */
export async function addPerson(program: Program, name: string, roles: Record<string, string[]> = {}, session: { endsAt?: Date; ended?: boolean; deactivated?: boolean; /** Of the sign-in service. */ groups?: string[]; email?: string; isNamesake?: true } = {}): Promise<TestCaller> {
  const { store, clock, settings } = program.runtime
  const at = clock.now()
  const people = newest.get(settings.database.url) ?? new Map<string, { id: string; email: string }>()
  newest.set(settings.database.url, people)
  const id = `person-${name.slice(0, 100)}-${crypto.randomUUID().slice(0, 8)}`
  const token = newSessionToken()
  await store.asAdministrator(async (tx) => {
    const email = session.email ?? `${id}@acme.test`
    const before = people.get(name)
    if (before && !session.isNamesake) await renamePerson(tx, before.id, { name: `${name} of before (${before.id})`, email: before.email })
    await putPerson(tx, { id, issuer: settings.signIn?.issuer ?? 'development', subject: id, email, name, at })
    people.set(name, { id, email })
    const startedAt = session.endsAt && session.endsAt <= at ? new Date(session.endsAt.getTime() - DAY) : at
    await addSignIn(tx, { id: `sign-in-${id}`, personId: id, tokenHash: sha256(token), groups: session.groups ?? [], refreshToken: null, at: startedAt, endsAt: session.endsAt ?? new Date(at.getTime() + DAY) })
    if (session.ended) await endSignIn(tx, `sign-in-${id}`, at)
  })
  for (const [area, names] of Object.entries(roles)) await store.inArea(area, async (tx) => {
    for (const role of names) await giveRole(tx, { personId: id, role, by: 'test', at })
  })
  if (session.deactivated) await store.asAdministrator((tx) => deactivatePerson(tx, id, at))
  return { id, headers: { cookie: `${cookieName(settings.address)}=${token}`, origin: settings.address.origin } }
}

/** `worker`: what the key of an action worker may offer. `agent`: the agent of another kit that the key is for. `clientId`: it is no key, and the program comes from the sign-in service. */
export async function addKey(program: Program, area: string, role: KeyRole, more: { endsAt?: Date; revoked?: boolean; worker?: WorkerGrant; agent?: DoorGrant; memory?: KeyMemory; guard?: GuardGrant; program?: ProgramGrant; madeBy?: string; name?: string; clientId?: string } = {}): Promise<TestCaller> {
  const { store, clock } = program.runtime
  const at = clock.now()
  const id = `key-${crypto.randomUUID()}`
  const key = `${keyStartOf(role)}${newSessionToken()}`
  const madeAt = more.endsAt && more.endsAt <= at ? new Date(more.endsAt.getTime() - DAY) : at
  await store.inArea(area, async (tx) => {
    await addAccessKey(tx, { id, name: more.name ?? `${role} of ${area}`, hash: sha256(key), start: more.clientId === undefined ? key.slice(0, 10) : '', role, clientId: more.clientId ?? null, worker: more.worker ?? null, agent: more.agent ?? null, memory: more.memory ?? (role === 'memory' ? { read: ['customer', 'person', 'case', 'area'], write: ['customer', 'person', 'case', 'area'] } : null), guard: more.guard ?? (role === 'guard' ? { policies: null, perMinute: null } : null), program: more.program ?? null, by: more.madeBy ?? 'test', at: madeAt, endsAt: more.endsAt ?? new Date(at.getTime() + DAY) })
    if (more.revoked) await revokeAccessKey(tx, id, { by: 'test', at })
  })
  return { id, headers: { authorization: `Bearer ${key}` } }
}

export const NOBODY: TestCaller = { id: '', headers: {} }

const TABLE = new RouteTable(ROUTES)
/** The statuses that the description of the API names for a route. */
const describedOf = (route: Route): string[] => Object.values(openApi([route]).paths as Record<string, Record<string, { responses: object }>>).flatMap((methods) => Object.values(methods).flatMap(({ responses }) => Object.keys(responses)))
const DESCRIBED = new Map(ROUTES.map((route) => [route.id, describedOf(route)]))

/** Whoever writes a program against the API sees every answer in its description. So no test can meet one that does not stand there. */
export function described(method: string, path: string, status: number): void {
  const found = TABLE.find(method, path.split('?')[0]!)
  if (!found || 'allow' in found || DESCRIBED.get(found.route.id)!.includes(String(status))) return
  throw new Error(`${found.route.id} answers ${status}, and its description does not say so. Add it to "errors" or "answer" of the route.`)
}

/** `body`: sent as JSON; bytes as the file of a release; a `Blob` with its own type. */
export async function call(program: Program, caller: TestCaller, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const sent = body === undefined ? {} : body instanceof Blob ? { type: body.type, body } : body instanceof Uint8Array ? { type: 'application/gzip', body: Uint8Array.from(body) } : { type: 'application/json', body: JSON.stringify(body) }
  const response = await fetch(`${program.url}${path}`, { method, headers: { ...caller.headers, ...(sent.type ? { 'content-type': sent.type } : {}), ...headers }, body: sent.body, redirect: 'manual' })
  described(method, path, response.status)
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') && !response.headers.get('content-type')?.startsWith('application/jsonl') ? JSON.parse(text) : text, headers: response.headers }
}
