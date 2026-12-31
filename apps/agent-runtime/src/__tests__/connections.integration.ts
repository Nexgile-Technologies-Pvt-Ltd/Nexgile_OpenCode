/** An administrator gives the secret of a connection through HTTP, and calls sign in with it. Then an area for tests, in which nobody needs an identity. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActionResult, RunScope } from '@nexgile/agent-runtime/contracts'
import { activateRelease, getActiveRelease, listTroubles } from '@nexgile/agent-runtime/store'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import type { Off } from './all-parts.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const FOLDER = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const EXAMPLE = new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))]))
const PATH = '/api/v1/areas/finance/connections'
const LEDGER = `${PATH}/ledgerly/secret`
const KEY = DEV_LEDGERLY.apiKeys.clerk

let business: FakeBusiness
let t: TestInstallation
let program: Program
let admin: TestCaller
beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation()])
}, 30_000)
afterEach(async () => {
  await program?.stop()
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

/** A day on which the entries of the package hold. */
const clock = new ManualClock(new Date('2027-01-04T09:00:00Z'))

/** Without the engine, of which one process can have only one. */
async function start({ connections = 'secret: stored', more = '', off }: { connections?: string; more?: string; off?: Off } = {}): Promise<void> {
  const ledgerly = `      ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, ${connections} }\n`
  program = await t.start({ clock, parts: ({ actions }) => [actions] }, t.settings((text) => text.replace('  sales:\n', `    connections:\n${ledgerly}${more}  sales:\n`), off))
  admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
}
const list = async (who = admin) => (await call(program, who, 'GET', PATH)).body
const put = (value: unknown, who = admin, path = LEDGER) => call(program, who, 'PUT', path, { value })

let releaseId: string
/** The package that books in Ledgerly. In real work somebody has read its test report, which is no matter here. */
async function activate(): Promise<void> {
  releaseId = await installedRelease(program, { files: EXAMPLE })
  await program.runtime.store.inArea('finance', async (tx) => {
    const active = (await getActiveRelease(tx, 'refund'))?.releaseId ?? null
    expect(await activateRelease(tx, { releaseId, instead: active, by: 'test', reason: 'test', at: clock.now() })).toEqual({ isActive: true })
  })
}

/** Its workflow books a refund. */
async function book(invoiceId: string): Promise<ActionResult> {
  const { store, gateway } = program.runtime
  const runId = await addTestRun(store, 'finance', { releaseId })
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as Array<Pick<RunScope, 'caseId' | 'releaseDigest'>>
  return gateway.act({ scope: { areaId: 'finance', runId, ...run! }, requestKey: 'book', tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount: '10.00', reason: 'broken' }, agentId: null, forPerson: null, observationIds: [] })
}

test('an administrator gives the value of a stored secret, nobody reads it back, and calls sign in with it from then on', async () => {
  await start({ more: '    forTests: true\n', off: ['connections'] })
  await activate()
  const waits = { name: 'ledgerly', kind: 'http', pausedAt: null, isOfPeople: false, secret: { source: 'stored', kept: null, named: null }, functionSecrets: [] }
  expect(await list()).toEqual({ timeZone: 'Europe/Berlin', isForTests: true, studio: 'https://studio.example.com', connections: [waits], unused: [] })
  expect(await book('inv-1001')).toMatchObject({ kind: 'failed' })

  expect(await put(`${KEY}\n`)).toMatchObject({ status: 200, body: { wasCut: true } })
  const shown = await list()
  expect(shown.connections).toEqual([{ ...waits, secret: { ...waits.secret, kept: { changedBy: { id: admin.id, name: 'Olivia' }, changedAt: clock.now().toISOString(), hasOldKey: false, endsAt: null, oldUntil: null } } }])
  expect(await book('inv-1001')).toMatchObject({ kind: 'done' })

  // a wrong one is used at once too, and what did not happen can be done with the right one
  expect((await put('made-up-wrong-key')).body).toEqual({ wasCut: false })
  const refused = await book('inv-1002')
  expect(refused).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
  expect((await put(KEY)).status).toBe(200)
  expect(await book('inv-1002')).toMatchObject({ kind: 'done' })

  expect((await call(program, admin, 'DELETE', LEDGER)).status).toBe(204)
  expect((await call(program, admin, 'DELETE', LEDGER)).status).toBe(404)
  expect((await list()).connections).toEqual([waits])
  expect(await book('inv-1004')).toMatchObject({ kind: 'failed' })
  const { ledgerly } = business.state() as { ledgerly: { refunds: Array<{ invoiceId: string }> } }
  expect(ledgerly.refunds.map(({ invoiceId }) => invoiceId).filter((id) => /^inv-100[124]$/.test(id))).toEqual(['inv-1001', 'inv-1002'])

  const { store } = program.runtime
  const tables = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  const everything = [t.lines, shown, refused, await store.inArea('finance', (tx) => listTroubles(tx)), ...(await Promise.all(tables.map(({ name }) => t.owner`select x::text as row from ${t.owner(name)} x`)))].map((part) => JSON.stringify(part))
  expect(tables.length).toBeGreaterThan(20)
  expect(everything.some((text) => text.includes('connection.secret_removed'))).toBe(true)
  for (const secret of [KEY, 'made-up-wrong-key']) expect(everything.filter((text) => text.includes(secret))).toEqual([])
  expect(t.lines.filter(({ event }) => event === 'secret_stored' || event === 'secret_removed')).toMatchObject([...Array(3).fill({ event: 'secret_stored', area: 'finance', connection: 'ledgerly', by: admin.id }), { event: 'secret_removed', by: admin.id }])
}, 30_000)

test('nobody else gives one, and what cannot be right is refused without the value in the answer', async () => {
  await start({ more: '      tools: { kind: mcp, settings: { url: https://tools.example.com/mcp, sign_in: bearer }, secret: { env: TOOLS_TOKEN } }\n' })
  const others = await Promise.all([addPerson(program, 'Otto', { finance: ['operator', 'builder', 'auditor'] }), addPerson(program, 'Sam', { sales: ['administrator'] }), addKey(program, 'finance', 'administrator')])
  for (const [index, who] of others.entries()) {
    for (const [method, body] of [['PUT', { value: 'MARKER' }], ['DELETE', undefined]] as const) expect((await call(program, who, method, LEDGER, body)).status).toBe(index === 1 ? 404 : 403)
  }
  // a page of another site has the cookie and not the origin
  expect((await call(program, { ...admin, headers: { ...admin.headers, origin: 'https://evil.example.com' } }, 'PUT', LEDGER, { value: 'MARKER' })).status).toBe(403)

  expect(await put('MARKER', admin, `${PATH}/tools/secret`)).toMatchObject({ status: 409, body: { error: { reason: 'not_stored', message: expect.stringContaining('The settings of the installation say where') } } })
  expect((await put('MARKER', admin, `${PATH}/nothing/secret`)).status).toBe(404)
  for (const value of ['', '\n', `MARKER${'x'.repeat(65_536)}`, 7, null, { text: 'MARKER' }]) {
    const answer = await put(value)
    expect(answer).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'value' }] } } })
    expect(JSON.stringify(answer.body)).not.toContain('MARKER')
  }
  expect((await call(program, admin, 'PUT', LEDGER, { value: 'MARKER', name: 'other' })).status).toBe(400)
  expect((await list()).connections[0]).toMatchObject({ name: 'ledgerly', secret: { source: 'stored', kept: null } })
  expect(JSON.stringify(t.lines)).not.toContain('MARKER')
}, 30_000)

test('in an area for tests nobody needs an identity, and in every other one nothing leaves without it', async () => {
  const missing = async () => (await call(program, admin, 'GET', '/api/v1/areas/finance/identities')).body.missing.map(({ kind, id }: { kind: string; id: string }) => `${kind} ${id}`)
  await start()
  expect((await put(KEY)).status).toBe(200)
  await activate()
  expect(await missing()).toEqual(['agent letter-reader', 'workflow refund'])
  expect(await book('inv-1011')).toMatchObject({ kind: 'refused', code: 'no_access' })
  await program.stop()

  await start({ more: '    forTests: true\n' })
  expect(await missing()).toEqual([])
  expect(await book('inv-1011')).toMatchObject({ kind: 'done' })
}, 30_000)

test('whoever runs the area asks whether a database works, question by question, and nothing of the password is in the answer', async () => {
  const TEST = `${PATH}/warehouse/test`
  const { hostname, port, pathname } = new URL(t.env.DB_OWNER_URL!)
  const password = `Reader-${crypto.randomUUID()}`
  const [reader, writer] = ['reads', 'writes'].map((name) => `nexgile_test_${name}_${crypto.randomUUID().slice(0, 8)}`)
  const settings = (user: string) => `      ${user === reader ? 'warehouse' : 'other'}: { kind: sql, settings: { system: postgresql, host: "${hostname.replace(/^\[|\]$/g, '')}", port: ${port}, database: "${pathname.slice(1)}", user: ${user}, tls: off }, secret: stored }\n`
  await t.owner.unsafe(`create role ${reader} login password '${password}'; create role ${writer} login password '${password}'; create table test_prices (id int); grant select on test_prices to ${reader}; grant select, insert on test_prices to ${writer}`)
  try {
    const more = settings(reader!) + settings(writer!)
    await start({ more, off: ['connections'] })
    // the switch is off, so the address is not there
    expect((await call(program, admin, 'POST', TEST)).status).toBe(404)
    await program.stop()
    await start({ more: `${more}    features: [connections]\n` })
    const [otto, aud, sam] = [await addPerson(program, 'Otto', { finance: ['operator'] }), await addPerson(program, 'Aud', { finance: ['auditor', 'builder'] }), await addPerson(program, 'Sam', { sales: ['administrator'] })]

    expect(await call(program, otto, 'POST', TEST)).toMatchObject({ status: 200, body: { ok: false, version: null, steps: [], code: 'no_settings', message: 'The connection "warehouse" has no secret yet: nobody has stored one, or its place is empty.' } })
    expect((await put(password, admin, `${PATH}/warehouse/secret`)).status).toBe(200)
    const [first, second] = await Promise.all([call(program, otto, 'POST', TEST), call(program, otto, 'POST', TEST)])
    expect(first.body).toEqual(second.body)
    expect(first.body).toMatchObject({
      ok: true, version: expect.stringMatching(/^PostgreSQL 1\d/),
      steps: [{ question: 'reached', state: 'yes' }, { question: 'certificate', state: 'not_tested' }, { question: 'sign_in', state: 'yes' }, { question: 'can_read', state: 'yes' }, { question: 'no_write', state: 'yes' }],
    })
    expect((await put(password, admin, `${PATH}/other/secret`)).status).toBe(200)
    expect((await call(program, otto, 'POST', `${PATH}/other/test`)).body).toMatchObject({ ok: false, steps: [{}, {}, {}, { state: 'yes' }, { question: 'no_write', state: 'no', code: 'too_many_rights', message: expect.stringContaining('create role') }] })
    // the server of a developer may take every password, and no server takes a role that may not sign in
    await t.owner.unsafe(`alter role ${reader} nologin`)
    const wrong = await call(program, otto, 'POST', TEST)
    expect(wrong.body).toMatchObject({ ok: false, steps: [{ state: 'yes' }, {}, { question: 'sign_in', state: 'no', code: 'no_login' }, { state: 'not_tested' }, { state: 'not_tested' }] })

    // a service with HTTP is asked in the same way
    expect((await put(KEY)).status).toBe(200)
    expect((await call(program, otto, 'POST', `${PATH}/ledgerly/test`)).body).toMatchObject({ ok: true, steps: [{ state: 'yes' }, {}, { question: 'sign_in', code: 'not_proven' }, { question: 'can_read', code: 'no_test_path' }, {}] })
    expect((await call(program, admin, 'DELETE', LEDGER)).status).toBe(204)
    expect((await call(program, otto, 'POST', `${PATH}/ledgerly/test`)).body).toMatchObject({ ok: false, code: 'no_settings', steps: [], message: expect.stringContaining('has no secret yet') })
    expect((await call(program, otto, 'POST', `${PATH}/nothing/test`)).status).toBe(404)
    expect((await call(program, aud, 'POST', TEST)).status).toBe(403)
    expect((await call(program, sam, 'POST', TEST)).status).toBe(404)
    expect((await t.owner`select count(*)::int as n from information_schema.tables where table_name like 'nexgile_write%'`)[0].n).toBe(0)
    expect(JSON.stringify([t.lines, first, wrong])).not.toContain(password)
    expect(t.lines.filter(({ event, connection }) => event === 'connection_tested' && connection === 'warehouse').at(-1)).toMatchObject({ area: 'finance', by: otto.id, ok: false })
  } finally {
    await program.stop()
    await t.owner.unsafe(`drop table test_prices; drop owned by ${reader}, ${writer}; drop role ${reader}, ${writer}`)
  }
}, 30_000)
