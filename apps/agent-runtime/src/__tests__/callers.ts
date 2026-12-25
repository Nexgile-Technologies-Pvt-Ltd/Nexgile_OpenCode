/** People and programs for tests: each with a session or a key, made in the store without the sign-in service. */
import { addAccessKey, addSignIn, deactivatePerson, type DoorGrant, endSignIn, giveRole, type KeyRole, putPerson, revokeAccessKey, sha256, type WorkerGrant } from '@nexgile/agent-runtime/store'
import { keyStartOf } from '../http/caller.ts'
import type { Program } from '../program.ts'
import { cookieName, newSessionToken } from '../sign-in/session.ts'

export interface TestCaller {
  id: string
  /** What the caller sends with each request. A browser says where a request comes from, and a program does not. */
  headers: Record<string, string>
}

const DAY = 86_400_000

/** A person with roles by hand, `{ finance: ['auditor'] }`, and a session. */
export async function addPerson(program: Program, name: string, roles: Record<string, string[]> = {}, session: { endsAt?: Date; ended?: boolean; deactivated?: boolean } = {}): Promise<TestCaller> {
  const { store, clock, settings } = program.runtime
  const at = clock.now()
  const id = `person-${name.slice(0, 100)}-${crypto.randomUUID().slice(0, 8)}`
  const token = newSessionToken()
  await store.asAdministrator(async (tx) => {
    await putPerson(tx, { id, issuer: settings.signIn?.issuer ?? 'development', subject: id, email: `${id}@acme.test`, name, at })
    const startedAt = session.endsAt && session.endsAt <= at ? new Date(session.endsAt.getTime() - DAY) : at
    await addSignIn(tx, { id: `sign-in-${id}`, personId: id, tokenHash: sha256(token), groups: [], refreshToken: null, at: startedAt, endsAt: session.endsAt ?? new Date(at.getTime() + DAY) })
    if (session.ended) await endSignIn(tx, `sign-in-${id}`, at)
  })
  for (const [area, names] of Object.entries(roles)) await store.inArea(area, async (tx) => {
    for (const role of names) await giveRole(tx, { personId: id, role, by: 'test', at })
  })
  if (session.deactivated) await store.asAdministrator((tx) => deactivatePerson(tx, id, at))
  return { id, headers: { cookie: `${cookieName(settings.address)}=${token}`, origin: settings.address.origin } }
}

/** `worker`: what the key of an action worker may offer. `agent`: the agent of another kit that the key is for. */
export async function addKey(program: Program, area: string, role: KeyRole, more: { endsAt?: Date; revoked?: boolean; worker?: WorkerGrant; agent?: DoorGrant } = {}): Promise<TestCaller> {
  const { store, clock } = program.runtime
  const at = clock.now()
  const id = `key-${crypto.randomUUID()}`
  const key = `${keyStartOf(role)}${newSessionToken()}`
  const madeAt = more.endsAt && more.endsAt <= at ? new Date(more.endsAt.getTime() - DAY) : at
  await store.inArea(area, async (tx) => {
    await addAccessKey(tx, { id, name: `${role} of ${area}`, hash: sha256(key), start: key.slice(0, 10), role, worker: more.worker ?? null, agent: more.agent ?? null, by: 'test', at: madeAt, endsAt: more.endsAt ?? new Date(at.getTime() + DAY) })
    if (more.revoked) await revokeAccessKey(tx, id, { by: 'test', at })
  })
  return { id, headers: { authorization: `Bearer ${key}` } }
}

export const NOBODY: TestCaller = { id: '', headers: {} }

/** `body`: sent as JSON; bytes as the file of a release; a `Blob` with its own type. */
export async function call(program: Program, caller: TestCaller, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const sent = body === undefined ? {} : body instanceof Blob ? { type: body.type, body } : body instanceof Uint8Array ? { type: 'application/gzip', body: Uint8Array.from(body) } : { type: 'application/json', body: JSON.stringify(body) }
  const response = await fetch(`${program.url}${path}`, { method, headers: { ...caller.headers, ...(sent.type ? { 'content-type': sent.type } : {}), ...headers }, body: sent.body, redirect: 'manual' })
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text, headers: response.headers }
}
