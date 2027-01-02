/** Every route, called as everybody: each role, a role that only packages know, another area, keys that hold and keys that do not. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type KeyMemory, type ProgramGrant, ROLES, type Role } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { isDescribedType } from '../http/openapi.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, PARTS_TO_TURN, ROUTE_FIXTURES, type RouteFixture, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

/** An agent of a package that the area does not have: its key holds, and it has nothing. */
const DOOR = { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' }

const EXAMPLE: ProgramGrant = { package: 'orders', kind: 'workflow', name: 'returns', may: ['start', 'files', 'ask', 'answer', 'tool'] }

/** What a caller is, for the table. `roles`: those in the area `finance`. */
interface Kind {
  caller: TestCaller
  signedIn: boolean
  isKey: boolean
  /** The key of an action worker, which can do nothing but ask for work. */
  isWorker: boolean
  /** The key of an agent of another kit, which can do nothing but use its tools at the open door. */
  isAgent: boolean
  /** The key of an agent of another platform, which can only ask those of this area at their own addresses. */
  asks: boolean
  /** The key of a program that reads what agents cost, and can do nothing else. */
  readsCosts: boolean
  /** The key of a program that uses what agents remember, and can do nothing else: about whom it may read, and write. */
  memory: KeyMemory | null
  asksChecks: boolean
  /** The key that was made for one example, and does nothing else: for the workflow `returns` of the package `orders`. */
  isForOne: boolean
  roles: readonly string[]
}

let t: TestInstallation
let program: Program
let kinds: Map<string, Kind>

async function open(): Promise<void> {
  // a database of this machine can be tried: the settings file allows it
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n', undefined, { off: PARTS_TO_TURN })
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels() })
  kinds = await everybody()
}

// For what a person asks about their data the program looks through every run of the area, again for each of these calls: they come before the others make runs.
const isAboutPerson = (id: string): boolean => /^(?:danger_reports|person_(?:asks|requests))\./.test(id)
const inOrder = [...ROUTES.filter(({ id }) => isAboutPerson(id)), ...ROUTES.filter(({ id }) => !isAboutPerson(id))]
/** Each part has a database of its own. All routes in one left thousands of runs behind, and what goes through all of them took a minute and more for one route. */
const PARTS = 5
const inPart = (part: number) => inOrder.slice(Math.floor((inOrder.length * part) / PARTS), Math.floor((inOrder.length * (part + 1)) / PARTS))

async function everybody(): Promise<Map<string, Kind>> {
  const kinds = new Map<string, Kind>()
  const now = Date.now()
  const put = (name: string, caller: TestCaller, more: Partial<Kind> = {}) => kinds.set(name, { caller, signedIn: true, isKey: false, isWorker: false, isAgent: false, asks: false, readsCosts: false, memory: null, asksChecks: false, isForOne: false, roles: [], ...more })
  put('nobody', NOBODY, { signedIn: false })
  for (const role of ROLES) {
    put(`${role} of the area`, await addPerson(program, role, { finance: [role] }), { roles: [role] })
    put(`${role} of another area`, await addPerson(program, role, { sales: [role] }))
    put(`key of ${role}`, await addKey(program, 'finance', role), { isKey: true, roles: [role] })
    put(`key of ${role} in another area`, await addKey(program, 'sales', role), { isKey: true })
  }
  for (const area of ['finance', 'sales']) {
    await workerConnection(program, area)
    put(`key of a worker in ${area}`, await addKey(program, area, 'worker', { worker: GRANT }), { isKey: true, isWorker: true })
    put(`key of an agent of another kit in ${area}`, await addKey(program, area, 'agent', { agent: DOOR }), { isKey: true, isAgent: true })
    put(`key of an agent of another platform in ${area}`, await addKey(program, area, 'caller'), { isKey: true, asks: true })
    put(`key that only asks for checks in ${area}`, await addKey(program, area, 'guard'), { isKey: true, asksChecks: true, roles: area === 'finance' ? ['guard'] : [] })
    put(`key for one example in ${area}`, await addKey(program, area, 'program', { program: EXAMPLE }), { isKey: true, isForOne: true, roles: area === 'finance' ? ['program'] : [] })
    put(`key that only reads costs in ${area}`, await addKey(program, area, 'costs'), { isKey: true, readsCosts: true, roles: area === 'finance' ? ['costs'] : [] })
    for (const [does, memory] of Object.entries({ 'reads and writes': { read: ['customer'], write: ['customer'] }, 'only reads': { read: ['customer'], write: [] }, 'only writes': { read: [], write: ['customer'] } }))
      put(`key that ${does} what agents remember in ${area}`, await addKey(program, area, 'memory', { memory }), { isKey: true, memory, roles: area === 'finance' ? ['memory'] : [] })
  }
  put('a role that only a package knows', await addPerson(program, 'lead', { finance: ['finance-lead'] }), { roles: ['finance-lead'] })
  put('signed in, without any role', await addPerson(program, 'new'))
  put('a session that is over', await addPerson(program, 'late', { finance: [...ROLES] }, { endsAt: new Date(now - 1000) }), { signedIn: false })
  put('a session that was ended', await addPerson(program, 'gone', { finance: [...ROLES] }, { ended: true }), { signedIn: false })
  put('a person who was turned off', await addPerson(program, 'left', { finance: [...ROLES] }, { deactivated: true }), { signedIn: false })
  put('a key that has ended', await addKey(program, 'finance', 'administrator', { endsAt: new Date(now - 1000) }), { signedIn: false })
  put('a key that was revoked', await addKey(program, 'finance', 'administrator', { revoked: true }), { signedIn: false })
  put('a key of a worker that was revoked', await addKey(program, 'finance', 'worker', { worker: GRANT, revoked: true }), { signedIn: false })
  put('a key of an agent of another kit that was revoked', await addKey(program, 'finance', 'agent', { agent: DOOR, revoked: true }), { signedIn: false })
  put('a key of an agent of another kit that has ended', await addKey(program, 'finance', 'agent', { agent: DOOR, endsAt: new Date(now - 1000) }), { signedIn: false })
  put('a key that never was', { id: '', headers: { authorization: `Bearer nxr_${'A'.repeat(43)}` } }, { signedIn: false })
  put('a password in place of a key', { id: '', headers: { authorization: 'Basic YTpi' } }, { signedIn: false })
  return kinds
}

/** The status that the entry of a route means for a caller. */
function wanted({ who, does, keys, costsKey, guardKey, programKey, programStatus, status, onlyFor, saysNo }: RouteFixture, { signedIn, isKey, isWorker, isAgent, asks, readsCosts, memory, asksChecks, isForOne, roles }: Kind): number {
  if (who === 'anyone') return status
  if (!signedIn) return 401
  if (asks) return 403
  if (isWorker || who === 'worker') return isWorker && who === 'worker' ? status : 403
  if (isForOne) return roles.length === 0 && (typeof who !== 'string' || who === 'any_role' || who === 'own' || who === 'memory') ? 404 : programKey ? (programStatus ?? status) : 403
  if (memory) return who === 'memory' && roles.length > 0 ? (memory[does!].length > 0 ? status : 403) : roles.length === 0 && (typeof who !== 'string' || who === 'any_role' || who === 'own' || who === 'memory') ? 404 : 403
  if (who === 'memory') return roles.length === 0 && !isAgent ? 404 : 403
  if (readsCosts) return roles.length === 0 && (typeof who !== 'string' || who === 'any_role' || who === 'own') ? 404 : costsKey ? status : 403
  if (asksChecks) return roles.length === 0 && (typeof who !== 'string' || who === 'any_role' || who === 'own') ? 404 : guardKey ? status : 403
  if (isAgent || who === 'outside_agent') return isAgent && who === 'outside_agent' ? status : 403
  if (who === 'own' && isKey) return roles.length === 0 ? 404 : 403
  if (who === 'own') return onlyFor && !onlyFor.some((role) => roles.includes(role)) ? 403 : status
  if (who === 'signed_in') return isKey && keys === false ? 403 : status
  if (roles.length === 0) return 404
  if (isKey && keys === false) return 403
  if (who !== 'any_role' && !who.some((role) => roles.includes(role))) return 403
  if (!onlyFor || onlyFor.some((role) => roles.includes(role))) return status
  return saysNo === 'to_all' || (saysNo === 'to_auditor' && roles.includes('auditor')) || (saysNo === 'to_readers' && (roles.includes('auditor') || roles.includes('builder'))) || (saysNo === true && ROLES.some((role) => roles.includes(role))) ? 403 : 404
}

describe('every route', () => {
  test('has an entry here, and no entry is left over', () => {
    expect(Object.keys(ROUTE_FIXTURES).sort()).toEqual(ROUTES.map((route) => route.id).sort())
  })

  test('says in the table what its entry says', () => {
    for (const { id, who } of ROUTES) {
      const entry = ROUTE_FIXTURES[id]!
      const roles = who.kind === 'roles' ? [...who.roles].sort() : who.kind
      expect({ id, roles, keys: 'people' in who && who.people ? false : undefined, costsKey: who.kind === 'roles' && who.costsKey, guardKey: who.kind === 'roles' && who.guardKey, programKey: 'programKey' in who ? who.programKey : undefined }).toEqual({ id, roles: typeof entry.who === 'string' ? entry.who : ([...entry.who].sort() as Role[]), keys: entry.keys, costsKey: entry.costsKey ?? (typeof entry.who === 'string' ? false : undefined), guardKey: entry.guardKey ?? (typeof entry.who === 'string' ? false : undefined), programKey: entry.programKey })
    }
  })

  describe.each(Array.from({ length: PARTS }, (_, part) => [part + 1, part] as const))('part %d', (_, part) => {
    beforeAll(open, 60_000)
    afterAll(() => t.drop())

    test.each(inPart(part).map((route) => [route.id, route] as const))('%s', async (id, route) => {
      const entry = ROUTE_FIXTURES[id]!
      const found: Record<string, number> = {}
      const right: Record<string, number> = {}
      for (const [name, kind] of entry.endsSession ? await everybody() : kinds) {
        const { path, body, headers } = await entry.request(program, kind.roles, kind.caller)
        const answer = await call(program, kind.caller, route.method, path, body, headers)
        found[name] = answer.status
        right[name] = wanted(entry, kind)
        // an address for clients of JSON-RPC says the same in their form: the HTTP status as the number, and the code in `data`
        if (answer.status !== entry.status && route.errorsAs === 'json-rpc') expect(answer.body).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: answer.status, message: expect.any(String), data: { code: expect.any(String) } } })
        else if (answer.status !== entry.status) expect(answer.body.error.code).toBeString()
        // a program that somebody makes of the description reads what comes as the type that stands there
        const type = answer.headers.get('content-type')
        expect({ status: answer.status, type, isDescribed: isDescribedType(route, answer.status, type) }).toEqual({ status: answer.status, type, isDescribed: true })
        expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
        expect(answer.headers.get('cache-control')).toBe(entry.cache ?? 'no-store')
      }
      expect(found).toEqual(right)
      // A route is asked by about 45 kinds of callers, each with a request made for it. Alone that takes up to 2.5 seconds, and beside
      // other tests on the same machine more than the 5 seconds that a test has when nothing is said. Where each request needs a knowledge
      // base whose document the Runtime has read first, it takes 10 to 31 seconds alone. How fast an answer comes is not what is tested here.
    }, 120_000)

    if (part > 0) return
    test('an area that does not exist is not told apart from one without a role', async () => {
      const admin = kinds.get('administrator of the area')!.caller
      const answers = await Promise.all(['sales', 'nowhere', '*', '%2A', '..%2Ffinance', 'FINANCE'].map((area) => call(program, admin, 'GET', `/api/v1/areas/${area}/people`)))
      for (const { status, body } of answers) expect({ status, message: body.error.message }).toEqual({ status: 404, message: 'There is no such area, or you have no role in it.' })
    })
  })
})
