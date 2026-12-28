/** An area with ready connections to the made-up Todoist, on a real PostgreSQL, with the pages and calls as the program makes them. */
import { createHash, randomBytes } from 'node:crypto'
import { DEV_TODOIST, type FakeApps, PEOPLE, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import type { Clock, JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { peopleWorld, type PeopleWorld } from '../../../people/__tests__/world.ts'
import type { RuntimeKeys } from '../../../record/index.ts'
import type { OldSecret } from '../../../secrets/index.ts'
import { type AreaTx, putConnection, putSecret } from '../../../store/index.ts'
import type { ConsentDeps } from '../../consent.ts'
import { type Connectors, connectorsOf } from '../../index.ts'
import { AreaAccess } from '../index.ts'

export const KEY = { current: 'k1', keys: new Map([['k1', new Uint8Array(32).fill(1)]]) } satisfies RuntimeKeys
export const TODOIST_PAGE = 'https://app.todoist.com/app/settings/integrations/app-management'
const REDIRECT = 'http://127.0.0.1:4150/connect/callback'
const TOKEN_PATH = '/oauth/access_token'

export interface AreaWorld extends Pick<PeopleWorld, 'sql' | 't'> {
  people: PeopleWorld
  apps: FakeApps
  clock: Clock & Pick<PeopleWorld['clock'], 'forward'>
  /** What was asked at the token service, by the kind of the grant, and what the API was asked. */
  asked: string[]
  calls: string[]
  /** What the token service answers in place of its own answer. */
  instead: ((init: RequestInit) => Response | Promise<Response>) | null
  /** The secrets by their names. */
  secrets: Record<string, string>
  /** The ones before that go on beside them. */
  before: Record<string, OldSecret>
  access: AreaAccess
  deps: ConsentDeps
  /** Writes a connection as the settings file would, with a secret of its own. */
  put(name: string, settings?: JsonObject, area?: string): Promise<void>
  /** Settings of a connection on which an administrator agrees. */
  consent(more?: JsonObject): JsonObject
  /** What the browser of an administrator does: the page of the service, a yes with this account there, and the way back. */
  agree(account: string, options?: { connection?: string; by?: string; via?: AreaAccess }): Promise<string>
  /** The way to the service and back, without its end: the code and its verifier. */
  codeOf(account: string, options?: { connection?: string; via?: AreaAccess }): Promise<{ code: string; verifier: string }>
  connectors(via?: AreaAccess): Connectors
  /** The open tasks that this connection sees, or why there is no answer. */
  tasks(connection?: string, options?: { forPerson?: string | null; via?: AreaAccess; area?: string }): Promise<string[] | string>
  make(title: string, connection?: string): Promise<string>
  events(): Promise<Array<[type: string, by: string | null, details: JsonObject]>>
  inArea<T>(work: (tx: AreaTx) => Promise<T>, area?: string): Promise<T>
  reset(): Promise<void>
  drop(): Promise<void>
}

export async function areaWorld(): Promise<AreaWorld> {
  const people = await peopleWorld()
  const apps = await startFakeApps({ port: 0, now: () => people.clock.now() })
  const clock: AreaWorld['clock'] = {
    now: () => people.clock.now(),
    forward: (ms) => people.clock.forward(ms),
    // whoever waits moves the clock
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      people.clock.at = Math.max(people.clock.at, time.getTime())
    },
  }
  const send: Fetch = async (address, init) => {
    const { pathname } = new URL(String(address))
    if (!pathname.endsWith(TOKEN_PATH)) {
      w.calls.push(`${init?.method} ${pathname.replace('/api.todoist.com/api/v1', '')}`)
      return fetch(address, init)
    }
    w.asked.push(new URLSearchParams(String(init?.body)).get('grant_type')!)
    return w.instead ? w.instead(init!) : fetch(address, init)
  }
  const deps: ConsentDeps = {
    store: people.t.store, keys: KEY, clock, fetch: send, redirectUri: REDIRECT,
    secretOf: (_, name) => (Object.hasOwn(w.secrets, name) ? Promise.resolve({ value: w.secrets[name]!, old: w.before[name] ?? null }) : Promise.reject(new Error('the place of the secret'))),
  }
  const callOf = (connection: string, area: string, forPerson: string | null, operation: JsonObject, input: JsonObject) => ({ areaId: area, connection, operation: { app: 'todoist', version: '1', ...operation }, input, outputSchema: null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
  const failed = (outcome: Exclude<ToolOutcome, { kind: 'done' }>): string => `${outcome.kind} ${outcome.code}`

  const w: AreaWorld = {
    people, apps, clock, deps, sql: people.sql, t: people.t, asked: [], calls: [], instead: null, secrets: {}, before: {}, access: new AreaAccess(deps),
    consent: (more = {}) => ({ app: 'todoist', sign_in: { area: { client_id: DEV_TODOIST.clientId } }, made_up: apps.url, ...more }),
    put: (name, settings = w.consent(), area = 'finance') =>
      people.t.store.inArea(area, async (tx) => {
        await putSecret(tx, { name, source: 'environment', reference: name.toUpperCase(), by: 'olivia', at: clock.now() })
        await putConnection(tx, { name, kind: 'app', settings, secret: name, by: 'olivia', at: clock.now() })
      }),
    async codeOf(account, { connection = 'to-dos', via = w.access } = {}) {
      const verifier = randomBytes(32).toString('base64url')
      const url = await via.begin('finance', connection, { state: 's-1', challenge: createHash('sha256').update(verifier).digest('base64url') })
      const back = await fetch(`${url}&as=${account}`, { redirect: 'manual' })
      const fields = new URL(back.headers.get('location')!).searchParams
      if (fields.get('state') !== 's-1' || !fields.has('code')) throw new Error(`The service says ${fields}`)
      return { code: fields.get('code')!, verifier }
    },
    async agree(account, { connection = 'to-dos', by = 'olivia', via = w.access } = {}) {
      return (await via.complete('finance', connection, by, await w.codeOf(account, { connection, via }))).kind
    },
    connectors: (via = w.access) => connectorsOf({ store: people.t.store, secretOf: deps.secretOf, accounts: via, fetch: send }),
    async tasks(connection = 'to-dos', { forPerson = null, via, area = 'finance' } = {}) {
      const connector = (await w.connectors(via).of(area, connection))!
      const outcome = await connector.read(callOf(connection, area, forPerson, { action: 'find-tasks', limit: 50 }, { filter: 'all' }))
      return outcome.kind === 'done' ? (outcome.output as Array<{ title: string }>).map(({ title }) => title).sort() : failed(outcome)
    },
    async make(title, connection = 'to-dos') {
      const connector = (await w.connectors().of('finance', connection))!
      const outcome = await connector.write({ ...callOf(connection, 'finance', null, { action: 'make-task', key_sent_as: 'connection' }, { title }), key: `run-1/${title}`, attemptId: `attempt ${title}` })
      return outcome.kind === 'done' ? 'done' : failed(outcome)
    },
    events: async () => ((await people.sql`select type, actor_id, details from area_events where type like 'connection.%' order by number`) as Array<{ type: string; actor_id: string | null; details: JsonObject }>).map(({ type, actor_id, details }) => [type, actor_id, details]),
    inArea: (work, area = 'finance') => people.t.store.inArea(area, work),
    async reset() {
      Object.assign(w, { asked: [], calls: [], instead: null, secrets: { 'to-dos': DEV_TODOIST.clientSecret, notes: DEV_TODOIST.clientSecret }, before: {}, access: new AreaAccess(deps) })
      apps.reset()
      for (const table of ['area_access', 'connection_looks', 'identity_connections', 'area_events', 'troubles', 'connections']) await people.sql.unsafe(`delete from ${table}`)
      await w.put('to-dos')
    },
    async drop() {
      await apps.stop()
      await people.drop()
    },
  }
  return w
}
/** What a made-up person has in their list at the start. */
export const startOf = (key: string): string[] => ['Call the supplier', `Private note of ${PEOPLE.find((one) => one.key === key)!.name}`, 'Räder & Reifen bestellen 🚲'].sort()
