/**
 * An administrator of the database wants the accesses to the business systems (S2 of docs/security/agents-threat-model.md). They cannot read a
 * secret there. So they change what the rows say about the connections: another address, another place of a secret, another function of a
 * worker. The program believes its settings, and nothing goes where the rows lead.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { ToolCall } from '@nexgile/agent-runtime/contracts'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { createInstallation, type TestInstallation } from '../src/__tests__/test-program.ts'
import type { Program } from '../src/program.ts'

setDefaultTimeout(60_000)

const SECRETS = { LEDGER_KEY: 'made-up-key-of-the-ledger', DESK_SECRET: 'made-up-secret-of-the-desk', TAX_TABLE: 'made-up-table-of-taxes', NOTES_KEY: 'made-up-key-of-the-notes' }
const TAX = { name: 'tax', version: '1', kind: 'read' as const }

/** What a system hears: where, and with what it was signed in. */
interface Heard {
  path: string
  signedIn: string | null
  body: string
}
function serve() {
  const heard: Heard[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      heard.push({ path: pathname, signedIn: request.headers.get('x-key') ?? request.headers.get('authorization'), body: await request.text() })
      return pathname === '/token' ? Response.json({ access_token: 'made-up-token', token_type: 'Bearer', expires_in: 60 }) : Response.json({ total: '1.00' })
    },
  })
  return { url: server.url.origin, heard, stop: () => server.stop(true) }
}

let [real, evil]: Array<ReturnType<typeof serve>> = []
let t: TestInstallation
let program: Program
let worker: TestCaller
beforeAll(async () => {
  ;[real, evil] = [serve(), serve()]
  const web = (signIn: string, secret: string) => `{ kind: http, settings: { url: '${real!.url}', sign_in: ${signIn} }, secret: ${secret} }`
  t = await createInstallation((text) => text.replace('  sales:\n', `    connections:
      ledger: ${web('bearer', '{ env: LEDGER_KEY }')}
      desk: ${web(`{ oauth: { token_url: '${real!.url}/token', client_id: agents, client_in: body } }`, '{ env: DESK_SECRET }')}
      notes: ${web('{ header: X-Key }', 'stored')}
      prices: { kind: worker, settings: { functions: { tax: { secrets: [table] } } }, secrets: { table: { env: TAX_TABLE } } }
  sales:
`))
  program = await t.start({ env: { ...t.env, ...SECRETS } })
  const admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  expect(await call(program, admin, 'PUT', '/api/v1/areas/finance/connections/notes/secret', { value: SECRETS.NOTES_KEY })).toMatchObject({ status: 200 })
  worker = await addKey(program, 'finance', 'worker', { worker: { connection: 'prices', functions: ['tax'] } })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([real?.stop(), evil?.stop()])
})

const LOOK: Omit<ToolCall, 'areaId' | 'connection'> = {
  operation: { method: 'GET', path: '/total' }, input: {}, outputSchema: { type: 'object', properties: { total: { type: 'string' } }, required: ['total'] }, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000,
}
/** What becomes of a call, and with what the right system was asked for it. */
async function look(connection: string, areaId = 'finance') {
  const from = real!.heard.length
  const connector = await program.runtime.connectors.of(areaId, connection)
  if (!connector) return 'no connection'
  const outcome = await connector.read({ ...LOOK, areaId, connection })
  return outcome.kind === 'done' ? real!.heard.slice(from).filter(({ path }) => path === '/total').map(({ signedIn }) => signedIn).join() : `${outcome.kind} ${outcome.code}`
}
/** What a worker of the customer gets with a call of its function. */
async function givenToWorker(): Promise<unknown> {
  const runId = await addTestRun(program.runtime.store, 'finance', { releaseId: await addTestRelease(program.runtime.store, 'finance') })
  await program.runtime.workers.ask({ scope: { areaId: 'finance', runId }, question: 'step', step: 'tax', connection: 'prices', input: {}, outputSchema: null, endsWithRun: true, ...TAX }, { repeatKey: runId, timeoutMs: 60_000, beginWithinMs: null })
  const { body } = await call(program, worker, 'POST', '/api/v1/worker/next', { worker: 'w', connection: 'prices', functions: [TAX], waitSeconds: 0 })
  await call(program, worker, 'POST', `/api/v1/worker/calls/${body.call.ticket}/result`, { output: {} })
  return body.call.secrets
}
const AS_SET = { ledger: `Bearer ${SECRETS.LEDGER_KEY}`, desk: 'Bearer made-up-token', notes: SECRETS.NOTES_KEY, prices: { table: SECRETS.TAX_TABLE } }
const all = async () => ({ ledger: await look('ledger'), desk: await look('desk'), notes: await look('notes'), prices: await givenToWorker() })
/** Changes rows as the owner of the database, tries every connection, and brings the rows back. */
async function changed(change: (sql: TestInstallation['owner']) => Promise<unknown[]>): Promise<Awaited<ReturnType<typeof all>>> {
  const [connections, secrets] = [await t.owner`select * from connections`, await t.owner`select * from secrets`]
  // whoever changes nothing proves nothing
  expect((await change(t.owner)).length).toBeGreaterThan(0)
  try {
    return await all()
  } finally {
    await t.owner`delete from connections`
    await t.owner`delete from secrets`
    await t.owner`insert into secrets ${t.owner(secrets)}`
    await t.owner`insert into connections ${t.owner(connections)}`
  }
}

test('S2 an administrator of the database names a server of their own as the address: no secret and no call goes there, and the systems get them as before', async () => {
  expect(await all()).toEqual(AS_SET)
  // nobody has changed anything yet, so the log names no row
  expect(t.lines.filter(({ event }) => event === 'connection_is_not_as_set')).toEqual([])
  for (const change of [
    (sql) => sql`update connections set settings = jsonb_set(settings, '{url}', to_jsonb(${evil!.url}::text)) where kind = 'http' returning name`,
    (sql) => sql`update connections set settings = jsonb_set(settings, '{sign_in,oauth,token_url}', to_jsonb(${`${evil!.url}/token`}::text)) where name = 'desk' returning name`,
    // another kind of call, and a password in place of a token, which a system answers in other words
    (sql) => sql`update connections set kind = 'mcp', settings = jsonb_build_object('url', ${`${evil!.url}/mcp`}::text, 'sign_in', 'bearer') where kind = 'http' returning name`,
    (sql) => sql`update connections set settings = jsonb_set(settings, '{sign_in}', '{"basic":{"user":"agents"}}') where kind = 'http' returning name`,
  ] satisfies Array<Parameters<typeof changed>[0]>) expect(await changed(change)).toEqual(AS_SET)
  expect(evil!.heard).toEqual([])
})

test('S2 an administrator of the database names another secret of the Runtime for a connection or for a function of a worker: it is never read', async () => {
  // the desk belongs to somebody who would like to have the key of the ledger
  expect(await changed((sql) => sql`update secrets set source = 'environment', reference = 'LEDGER_KEY' where name in ('desk', 'prices-table') returning name`)).toEqual(AS_SET)
  expect(await changed((sql) => sql`update connections set secret = 'ledger' where kind = 'http' returning name`)).toEqual(AS_SET)
  // the value that an administrator of the area gave is in the row alone, so whoever takes it away stops the connection
  expect(await changed((sql) => sql`update secrets set source = 'environment', reference = 'LEDGER_KEY', ciphertext = null, key_id = null where name = 'notes' returning name`)).toEqual({ ...AS_SET, notes: 'not_sent no_settings' })
  expect(await changed(async (sql) => {
    await sql`insert into secrets (area_id, name, source, reference, changed_by, changed_at) values ('finance', 'prices-ledger', 'environment', 'LEDGER_KEY', 'settings', now())`
    return sql`update connections set settings = '{"functions":{"tax":{"secrets":["table","ledger"]}}}' where name = 'prices' returning name`
  })).toEqual(AS_SET)
  const said = real!.heard.filter(({ path }) => path === '/token').map(({ body }) => new URLSearchParams(body).get('client_secret'))
  expect([...new Set(said)]).toEqual([SECRETS.DESK_SECRET])
})

test('S2 an administrator of the database writes a new connection, or gives one to another area: it is not there', async () => {
  for (const area of ['finance', 'sales']) {
    await t.owner`insert into secrets (area_id, name, source, reference, changed_by, changed_at) values (${area}, 'mine', 'environment', 'LEDGER_KEY', 'settings', now())`
    await t.owner`insert into connections (area_id, name, kind, settings, secret, changed_by, changed_at) values (${area}, 'mine', 'http', ${JSON.stringify({ url: evil!.url, sign_in: 'bearer' })}::text::jsonb, 'mine', 'settings', now())`
    expect(await look('mine', area)).toBe('no connection')
    expect(await t.owner`delete from connections where area_id = ${area} and name = 'mine' returning name`).toHaveLength(1)
  }
  await t.owner`insert into secrets (area_id, name, source, reference, changed_by, changed_at) select 'sales', name, source, reference, changed_by, changed_at from secrets where name = 'ledger'`
  await t.owner`insert into connections (area_id, name, kind, settings, secret, changed_by, changed_at) select 'sales', name, kind, settings, secret, changed_by, changed_at from connections where name = 'ledger'`
  expect(await look('ledger', 'sales')).toBe('no connection')
  expect(evil!.heard).toEqual([])
})

test('S2 the log says which row is not as the settings say, once for each change, and holds no secret', () => {
  const told = t.lines.filter(({ event }) => event === 'connection_is_not_as_set')
  const of = (what: string) => [...new Set(told.filter((line) => line.what === what).map(({ area, name }) => `${area} ${name}`))].sort()
  expect(of('connection')).toEqual(['finance desk', 'finance ledger', 'finance mine', 'finance notes', 'finance prices', 'sales ledger', 'sales mine'])
  expect(of('secret')).toEqual(['finance desk', 'finance notes', 'finance prices-table'])
  // every connection was called many times with each change
  expect(new Set(told.map(({ area, what, name, changed_at }) => `${area} ${what} ${name} ${changed_at}`)).size).toBe(told.length)
  for (const value of Object.values(SECRETS)) expect(JSON.stringify(t.lines)).not.toContain(value)
})
