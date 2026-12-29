/**
 * Azure SQL without any password (DAT-3, #2005), in the real program as a process of its own that is killed while it reads: two people see their own rows,
 * and no token stands in the database, in the log or in an answer. The server is a real SQL Server behind a door that looks at the token as Azure
 * does: `bun run test:databases sqlserver`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { type MadeUpAzure, startAzure, startSqlServer, type TestSqlServer } from '@nexgile/agent-runtime/testing'
import { makeCertificates, openTdsDoor, type TdsDoor } from '@nexgile/agent-runtime/testing/servers'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { everyRow } from './killed-letters.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(300_000)

const AREA = '/api/v1/areas/finance'
/** The task asks for 50 runs, so for `KILLS=9`. */
const KILLS = Number(process.env.KILLS ?? 2)
const RUNS_OF_A_PERSON = 3
const approved = 'state: approved\nsource: { kind: database, ref: warehouse, place: shop.tickets }\nowner: role:desk-lead\nvalid: { from: 2026-12-01, until: null }\n'
const texts: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: tickets\nversion: "1.0.0"\ntitle: My tickets\ndescription: Lists the tickets of whoever asks.\nowner: role:desk-lead\n',
  'connections.yaml': 'connections:\n  warehouse: { kind: sql, title: The tickets, access: person }\n',
  'policies/tickets.cedar': 'permit (principal == Workflow::"my-tickets", action == Action::"tickets-of-mine", resource);\npermit (principal is Person, action == Action::"tickets-of-mine", resource);\n',
  'ontology/objects/ticket.yaml': `id: ticket\ntitle: Ticket\nkey: [id]\nfields:\n  id: { title: Number, type: integer }\n  owner: { title: Owner, type: string }\n${approved}`,
  'ontology/reads/tickets-of-mine.yaml': `id: tickets-of-mine\ntitle: Read my tickets\nconnection: warehouse\ncall:\n  table: shop.tickets\n  columns: { id: id, owner: owner }\n  person: row_rules\n  order: [{ column: id, direction: up }]\n  limit: 100\ninput:\n  type: object\n  properties: { request: { type: string } }\n  required: [request]\noutput:\n  type: array\n  items: { type: object, properties: { id: { type: integer }, owner: { type: string } }, required: [id, owner] }\n${approved}`,
  'workflows/my-tickets.yaml': 'id: my-tickets\ntitle: List my tickets\ntime_zone: Europe/Berlin\ncase: { key: "${input.request}" }\ntriggers: [{ id: by-hand, kind: manual }]\ndeadline: 1h\ninput:\n  type: object\n  properties: { request: { type: string, minLength: 1, maxLength: 40, title: Request } }\n  required: [request]\nsteps:\n  - { id: tickets, title: Read the tickets, kind: read, read: tickets-of-mine, with: { request: "${input.request}" } }\n  - { id: again, title: Read them again, kind: read, read: tickets-of-mine, with: { request: "${input.request}" } }\n  - { id: done, title: Done, kind: end, result: listed }\n',
  'tests/mine.yaml': 'id: mine\ntitle: The tickets of one person\nworkflow: my-tickets\nstart: { warehouse: { shop.tickets: [{ id: 1, owner: mia@acme.test }] } }\ninput: { request: R-1 }\nexpect: { result: listed }\n',
}

const suffix = Bun.randomUUIDv7().slice(-10).replaceAll('-', '')
const [database, account, password] = [`tickets_${suffix}`, `agents_${suffix}`, `${Bun.randomUUIDv7()}Aa`]
const people = {} as Record<'mia' | 'ben', TestCaller>
/** What the program and its routes said. */
const heard: string[] = []
let server: TestSqlServer
let azure: MadeUpAzure
let door: TdsDoor
let folder = ''
let settings = ''
let issuer: Bun.Server<undefined>
let t: TestInstallation
let administrator: TestCaller

const addressOf = ({ id }: TestCaller) => `${id}@acme.test`
const call = async ({ url }: Pick<OwnProcess, 'url'>, caller: TestCaller, method: string, path: string, body?: unknown) => {
  const answer = await callProgram({ url } as Program, caller, method, `${AREA}/${path}`, body)
  heard.push(JSON.stringify(answer.body))
  return answer
}

beforeAll(async () => {
  issuer = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ issuer: `${issuer.url.origin}/issuer`, authorization_endpoint: `${issuer.url.origin}/issuer/authorize`, token_endpoint: `${issuer.url.origin}/issuer/token`, jwks_uri: `${issuer.url.origin}/issuer/keys` }) })
  ;[server, folder, azure] = await Promise.all([startSqlServer(), makeCertificates(), startAzure({ tenant: 'acme.test', audiences: ['https://database.windows.net'], roles: ['database'], takesKeys: false })])
  const at = new URL(server.urlOf(database))
  const file = (name: string) => readFileSync(join(folder, name), 'utf8')
  door = await openTdsDoor({ server: { host: at.hostname, port: Number(at.port || 1433) }, certificate: { cert: file('server.pem'), key: file('server.key') }, azure })
  const connection = { system: 'sqlserver', host: 'localhost', port: door.port, database, sign_in: 'machine', person_setting: 'app.person', ca: file('ca.pem') }
  t = await createInstallation((text) =>
    (settings = withFeatures('connections')(`${text}network: { noProxy: [127.0.0.1, localhost] }\n`)
      .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connectionHosts: [localhost]\n    connections:\n      warehouse: { kind: sql, settings: ${JSON.stringify(connection)} }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  Object.assign(t.env, azure.appEnv)
  const program = await t.start({ env: t.env, fetch: undefined })
  administrator = await addPerson(program, 'Ada', { finance: ['administrator', 'operator', 'auditor'] })
  for (const name of ['mia', 'ben'] as const) people[name] = await addPerson(program, name, { finance: ['operator'] })

  await server.script('master', `create database [${database}]\nGO\ncreate login [${account}] with password = '${password}'`)
  await server.script(database, [
    `create user [${account}] for login [${account}]`, 'create schema shop', 'create schema rules',
    'create table shop.tickets (id int primary key, owner varchar(100) not null)',
    `insert into shop.tickets values ${Array.from({ length: 12 }, (_, one) => `(${one + 1}, '${addressOf(one % 3 === 0 ? people.ben : people.mia)}')`).join(', ')}`,
    "create function rules.own(@owner varchar(100)) returns table with schemabinding as return select 1 as is_own where @owner = cast(session_context(N'app.person') as varchar(100))",
    'create security policy rules.tickets add filter predicate rules.own(owner) on shop.tickets with (state = on)',
    `grant select on shop.tickets to [${account}]; grant view definition on object::rules.tickets to [${account}]`,
  ].join('\nGO\n'))
  const identity = { clientId: crypto.randomUUID(), name: 'nexgile-agents', tenant: 'acme.test', roles: ['database'] }
  azure.identities.push(identity)
  door.accounts.set(identity.clientId, { user: account, password })

  const release = await installedRelease(program, { files: new Map(Object.entries(texts).map(([path, text]) => [path, new TextEncoder().encode(text)])), version: '1.0.0' })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const did = [
    await callProgram(program, administrator, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'It is tested' }),
    await callProgram(program, administrator, 'PUT', `${AREA}/identities/workflow/tickets/my-tickets`, { sponsor: administrator.id, until: day, connections: { warehouse: 'warehouse' } }),
  ]
  expect(did.map(({ status, body }) => [status, body.error])).toEqual([[200, undefined], [200, undefined]])
  await program.stop()
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await door?.close()
  await Promise.all([azure?.close(), issuer?.stop(true)])
  await server?.script('master', `alter database [${database}] set single_user with rollback immediate; drop database [${database}]; drop login [${account}]`)
  await server?.stop()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

test(`${KILLS} killed programs in the middle of ${KILLS * RUNS_OF_A_PERSON * 2} runs of two people: each run is done once, with the rows of its own person`, async () => {
  let program = await startProcess(t, settings)
  const tried = await call(program, administrator, 'POST', 'connections/warehouse/test')
  expect(tried.body).toMatchObject({ ok: true, steps: [{ state: 'yes' }, { state: 'yes' }, { state: 'yes' }, { state: 'yes' }, { question: 'no_write', state: 'yes' }] })
  const runs = new Map<string, TestCaller>()
  const owners = new Set(Object.values(people))
  for (let kill = 0; kill < KILLS; kill++) {
    const mine = await Promise.all([...owners].flatMap((person) => Array.from({ length: RUNS_OF_A_PERSON }, async (_, at) => {
      const { status, body } = await call(program, person, 'POST', 'workflows/my-tickets/runs', { input: { request: `R-${kill}-${at}-${person.id.slice(-8)}` }, inMyName: true })
      expect([status, body.error]).toEqual([201, undefined])
      runs.set(body.runId as string, person)
      return body.runId as string
    })))
    await Bun.sleep(30 + (kill * 97) % 400)
    await killProcess(program)
    program = await startProcess(t, settings)
    await until('all runs are over', async () => (await Promise.all(mine.map(async (run) => (await call(program, runs.get(run)!, 'GET', `runs/${run}`)).body.state))).every((state) => state === 'done'), 60_000).catch(async (error: Error) => {
      const { events } = (await call(program, administrator, 'GET', `runs/${mine[0]}/events?limit=500`)).body as { events: Array<{ event: Record<string, any> }> }
      throw new Error(`${error.message}: ${JSON.stringify(events.slice(-3))}`)
    })
  }
  expect(runs.size).toBe(KILLS * RUNS_OF_A_PERSON * 2)
  for (const [run, person] of runs) {
    const { events } = (await call(program, administrator, 'GET', `runs/${run}/events?limit=500`)).body as { events: Array<{ event: Record<string, any> }> }
    const all = events.map(({ event }) => event)
    expect([run, ...all.filter(({ type }) => type === 'step.finished').map(({ step }) => step), all.filter(({ type }) => type === 'run.finished').length]).toEqual([run, 'tickets', 'again', 'done', 1])
    // a read whose answer came in the moment of the kill is asked once more, and the record shows both answers
    const answers = all.filter(({ type }) => type === 'action.done')
    expect([answers.length >= 2, answers.length <= 4]).toEqual([true, true])
    const own = person === people.ben ? [1, 4, 7, 10] : [2, 3, 5, 6, 8, 9, 11, 12]
    for (const { output } of answers) expect(output).toEqual(own.map((id) => ({ id, owner: addressOf(person) })))
  }
  // the machine proves itself again after each start
  expect(azure.given.length).toBeGreaterThanOrEqual(KILLS)
  heard.push(...program.lines.map((line) => JSON.stringify(line)))
  await killProcess(program, 'SIGTERM')
})

test('no token and no password stands in the database, in the log or in an answer', async () => {
  const secrets = [...azure.given, azure.appEnv.IDENTITY_HEADER!, password]
  expect(azure.given.length).toBeGreaterThan(0)
  const found = (text: string) => secrets.some((secret) => text.includes(secret) || text.includes(secret.split('.')[1] ?? secret))
  let rows = 0
  for await (const { table, text } of everyRow(t.owner)) { rows++; if (found(text)) throw new Error(`${table} holds one`) }
  expect(rows).toBeGreaterThan(100)
  expect(heard.filter(found)).toEqual([])
  expect(/ warehouse: .*/.exec(settings)![0]).not.toMatch(/secret|password/i)
})
