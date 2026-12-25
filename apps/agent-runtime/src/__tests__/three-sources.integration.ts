/**
 * What the epic about knowledge and data promises (#1395), in one run of the whole program: an agent decides by a database, by documents of
 * SharePoint and by a service desk. The first two are read with the rights of the person, the desk with the account of the agent. The record
 * keeps what the agent saw of each. When one of them has changed before the write, nothing is written, and the agent looks and decides again.
 *
 * The database is a real PostgreSQL, Microsoft and the desk are made up and answer over HTTP, and the model follows a script.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { hasOpenssl, openCompany, type Company } from '@nexgile/agent-runtime/testing'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import pg from 'pg'
import { DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { DEV_SHAREPOINT, startFakeDocuments, type FakeDocuments } from '../../../../infra/dev/fake-documents.ts'
import { dataIn, startScriptedModel, type ScriptedModelServer, type ToolCall } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const MICROSOFT = 'https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0'
const { clientId, secret } = DEV_SHAREPOINT.forPeople
const { oauth, users: deskUsers } = DEV_SERVICELY

const entry = (kind: string, ref: string) => `state: approved
source: { kind: ${kind}, ref: ${ref} }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const CLAIM = 'claimNo: { type: string }, amount: { type: string, format: decimal, currency: EUR }, status: { type: string }'
const TICKET = 'id: { type: string }, claimNo: { type: string }, state: { type: integer }'
const files: Record<string, string> = {
  'workflows/claim.yaml': `id: claim
title: Decide about a claim
time_zone: Europe/Berlin
case: { key: "\${input.case}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { case: { type: string, maxLength: 100 }, claimNo: { type: string, maxLength: 100 } }, required: [case, claimNo] }
steps:
  - { id: decide, title: Decide, kind: agent, agent: claims-clerk, with: { claimNo: "\${input.claimNo}" } }
  - { id: answer, title: Say it in the ticket, kind: action, action: accept-claim, when: "\${steps.decide.output.accepted}", with: { id: "\${steps.decide.output.ticket}", answer: "\${steps.decide.output.reason}" }, on_failure: stop }
  - { id: way, title: What came of it, kind: choose, branches: [{ id: yes, title: Accepted, when: "\${steps.decide.output.accepted}", steps: [{ id: taken, title: Accepted, kind: end, result: taken }] }], otherwise: { steps: [{ id: refused, title: Not accepted, kind: end, result: refused }] } }
deadline: 30d
`,
  // the two sources that can be read both ways, the other way round
  'workflows/other-way.yaml': `id: other-way
title: Look at a claim
time_zone: Europe/Berlin
case: { key: "\${input.case}" }
triggers: [{ id: other-by-hand, kind: manual }]
input: { type: object, properties: { case: { type: string, maxLength: 100 }, claimNo: { type: string, maxLength: 100 } }, required: [case, claimNo] }
steps:
  - { id: claim, title: Look at the claim, kind: read, read: open-claim, with: { claimNo: "\${input.claimNo}" } }
  - { id: ticket, title: Look at the ticket, kind: read, read: my-ticket, with: { claimNo: "\${input.claimNo}" } }
deadline: 30d
`,
  'agents/claims-clerk.yaml': `id: claims-clerk
title: Decides about claims
description: Looks at the claim, at the handbook and at the ticket.
role: You work in the finance team of a shop.
instructions: Accept a claim that is open, that the handbook allows, and whose ticket is new.
model: main
mode: read
tools: [read:my-claim, read:handbook, read:ticket-of-claim]
input: { type: object, properties: { claimNo: { type: string, maxLength: 100 } }, required: [claimNo] }
output: { type: object, properties: { accepted: { type: boolean }, ticket: { type: string, maxLength: 100 }, reason: { type: string, maxLength: 200 } }, required: [accepted, ticket, reason] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Decides. }\n',
  'connections.yaml': `connections:
  warehouse: { kind: sql, title: Warehouse, access: person }
  handbook: { kind: sharepoint, title: Handbook, access: person }
  desk: { kind: servicenow, title: Service desk, access: itself }
  warehouse-of-agent: { kind: sql, title: Warehouse for the agent, access: itself }
  my-desk: { kind: servicenow, title: Service desk of the person, access: person }
`,
  'ontology/objects/claim.yaml': `id: claim
title: Claim
description: What a customer wants back.
key: [claimNo]
fields:
  claimNo: { type: string, title: Number }
  amount: { type: string, format: decimal, currency: EUR, title: Amount }
  status: { type: string, title: Status }
${entry('service', 'warehouse')}`,
  'ontology/objects/ticket.yaml': `id: ticket
title: Ticket
description: The question to the service desk.
key: [id]
fields:
  id: { type: string, title: Id }
  claimNo: { type: string, title: Number of the claim }
  state: { type: integer, title: State }
${entry('service', 'desk')}`,
  'ontology/reads/my-claim.yaml': `id: my-claim
title: Read my claim
object: claim
connection: warehouse
call: { table: shop.claims, columns: { claimNo: claim_no, amount: amount, status: status }, where: [{ column: claim_no, is: equals, value: "\${input.claimNo}" }], person: row_rules, limit: 2 }
input: { type: object, properties: { claimNo: { type: string, maxLength: 100 } }, required: [claimNo] }
output: { type: array, maxItems: 2, items: { type: object, properties: { ${CLAIM} }, required: [claimNo, amount, status] } }
${entry('service', 'warehouse')}`,
  'ontology/reads/open-claim.yaml': `id: open-claim
title: Read an open claim
object: claim
connection: warehouse-of-agent
call: { table: shop.claims, columns: { claimNo: claim_no, amount: amount, status: status }, where: [{ column: claim_no, is: equals, value: "\${input.claimNo}" }], limit: 2 }
input: { type: object, properties: { claimNo: { type: string, maxLength: 100 } }, required: [claimNo] }
output: { type: array, maxItems: 2, items: { type: object, properties: { ${CLAIM} }, required: [claimNo, amount, status] } }
${entry('service', 'warehouse')}`,
  'ontology/reads/my-ticket.yaml': `id: my-ticket
title: Read my ticket
object: ticket
connection: my-desk
call: { table: incident, columns: { id: sys_id, claimNo: u_invoice_no, state: state }, where: [{ column: u_invoice_no, is: equals, value: "\${input.claimNo}" }], limit: 2 }
input: { type: object, properties: { claimNo: { type: string, maxLength: 100 } }, required: [claimNo] }
output: { type: array, maxItems: 2, items: { type: object, properties: { ${TICKET} }, required: [id, state] } }
${entry('service', 'desk')}`,
  'ontology/reads/handbook.yaml': `id: handbook
title: What the handbook says
connection: handbook
call: { search: "\${input.question}", limit: 5 }
input: { type: object, properties: { question: { type: string, maxLength: 500 } }, required: [question] }
output:
  type: array
  maxItems: 5
  items:
    type: object
    properties: { title: { type: string }, address: { type: string }, version: { type: string }, changed_at: { type: string }, place: { type: string }, text: { type: string }, is_read: { type: boolean } }
    required: [title, address, version, place, text, is_read]
${entry('document', 'handbook')}`,
  'ontology/reads/ticket-of-claim.yaml': `id: ticket-of-claim
title: Read the ticket of a claim
object: ticket
connection: desk
call: { table: incident, columns: { id: sys_id, claimNo: u_invoice_no, state: state }, where: [{ column: u_invoice_no, is: equals, value: "\${input.claimNo}" }], limit: 2 }
input: { type: object, properties: { claimNo: { type: string, maxLength: 100 } }, required: [claimNo] }
output: { type: array, maxItems: 2, items: { type: object, properties: { ${TICKET} }, required: [id, state] } }
${entry('service', 'desk')}`,
  'ontology/reads/ticket.yaml': `id: ticket
title: Read a ticket
object: ticket
connection: desk
call: { table: incident, columns: { id: sys_id, claimNo: u_invoice_no, state: state }, where: [{ column: sys_id, is: equals, value: "\${input.id}" }], limit: 1 }
input: { type: object, properties: { id: { type: string, maxLength: 100 } }, required: [id] }
output: { type: object, properties: { ${TICKET} }, required: [id] }
${entry('service', 'desk')}`,
  'ontology/actions/accept-claim.yaml': `id: accept-claim
title: Accept a claim
object: ticket
connection: desk
call: { table: incident, change: update, record: "\${input.id}", values: { state: 2, comments: "\${input.answer}" } }
input: { type: object, properties: { id: { type: string, maxLength: 100 }, answer: { type: string, maxLength: 200 } }, required: [id, answer] }
key: ["\${input.id}", "\${input.answer}"]
key_sent_as: none
check: { read: ticket, expect: "\${output.state} == 2" }
effect: final
undo: null
limit: { max: none, reason: It moves no money. }
approval: { when: always, by: role:finance-head, deadline: 48h, stand_in: role:finance-lead }
depends_on: [state, claim.amount, claim.status]
${entry('service', 'desk')}`,
  'policies/claims.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody asks\nworkflow: claim\ninput: { case: A-1, claimNo: C1 }\nmust: true\nexpect: { result: taken }\n',
}

const PROXY_LOGIN = 'runtime:made-up-word'
const PASSWORD = `pw-${randomBytes(9).toString('hex')}`
/** At Microsoft and at the desk. */
const accounts = { mia: ['member@acme.test', 'mia.member'], victor: ['viewer@acme.test', 'victor.viewer'] } as const

let docs: FakeDocuments
let company: Company
let door: Bun.Server<undefined>
let business: FakeBusiness
let model: ScriptedModelServer
let warehouse: TestDatabase
let admin: pg.Client
/** Two accounts of the database: with one the person sees their own claims, with the other the agent sees every open one. */
const [reader, clerk] = ['reader', 'clerk'].map((name) => `claims_${name}_${randomBytes(4).toString('hex')}`) as [string, string]
let t: TestInstallation
let program: Program
let library: ReturnType<ReturnType<FakeDocuments['graph']['site']>['library']>
let head: TestCaller
const people = {} as Record<keyof typeof accounts, TestCaller>
/** What the model was given by its tools, for each answer that it gave. */
const heard: string[][] = []

interface Part { title: string; text: string }
interface Ticket { id: string; state: number }
const listIn = <T>(answer: string): T[] => dataIn(answer) as unknown as T[]

beforeAll(async () => {
  if (!hasOpenssl) return
  ;[docs, business, warehouse] = await Promise.all([startFakeDocuments({ port: 0 }), startFakeBusiness({ port: 0 }), createTestDatabase({ migrate: false, report: false })])
  library = docs.graph.site('/sites/procedures', 'Procedures').library('Documents')
  library.permissions('', [{ everyoneExceptExternal: true }])

  admin = new pg.Client({ connectionString: warehouse.url })
  await admin.connect()
  await admin.query(`
    create role ${reader} login password '${PASSWORD}';
    create role ${clerk} login password '${PASSWORD}';
    create schema shop;
    create table shop.claims (claim_no text primary key, owner text not null, amount numeric(12, 2) not null, status text not null, bank_account text not null default 'MARKER-ACCOUNT');
    alter table shop.claims enable row level security;
    create policy own_claims on shop.claims to ${reader} using (owner = current_setting('app.person', true));
    create policy open_claims on shop.claims to ${clerk} using (status = 'open');
    grant usage on schema shop to ${reader}, ${clerk};
    grant select (claim_no, owner, amount, status) on shop.claims to ${reader}, ${clerk};
  `)

  model = startScriptedModel()
  model.script = ({ input, answers }) => {
    const claimNo = String(input.claimNo)
    const looks: ToolCall[] = [{ tool: 'my-claim', input: { claimNo } }, { tool: 'handbook', input: { question: claimNo } }, { tool: 'ticket-of-claim', input: { claimNo } }]
    if (answers.length === 0) return { calls: looks }
    heard.push(answers)
    const [claim] = listIn<{ amount: string; status: string }>(answers[0]!)
    const limits = listIn<Part>(answers[1]!).flatMap(({ text }) => /up to (\d+)/.exec(text)?.[1] ?? [])
    const [ticket] = listIn<Ticket>(answers[2]!)
    const accepted = claim?.status === 'open' && limits.some((limit) => Number(claim.amount) <= Number(limit)) && ticket?.state === 1
    return { says: { accepted, ticket: ticket?.id ?? 'none', reason: `${claim?.amount ?? 'nothing'} of ${limits.join(' and ') || 'nothing'}` } }
  }

  company = (await openCompany({ names: ['graph.microsoft.com', 'login.microsoftonline.com', 'fabrikam.sharepoint.com'], login: PROXY_LOGIN }))!
  door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: company.server,
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      const body = await request.arrayBuffer()
      return docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body.byteLength > 0 ? { body } : {}) })
    },
  })
  company.leadTo(door.port!)

  const at = new URL(warehouse.url)
  // the made-up desk sends people back to this machine only
  t = await createInstallation((text) => `${text}network: { proxy: "${company.address}", proxyLogin: { env: PROXY_LOGIN }, noProxy: [127.0.0.1], certificates: [${company.dir}/ca.pem] }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`.replace('address: https://tools.example.com/agents', 'address: http://localhost:4150/agents').replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:
      warehouse:
        kind: sql
        settings: { system: postgresql, host: ${at.hostname}, port: ${at.port}, database: ${warehouse.name}, user: ${reader}, tls: "off", person_setting: app.person }
        secret: { env: WAREHOUSE_PASSWORD }
      handbook:
        kind: sharepoint
        settings:
          sites: ["https://fabrikam.sharepoint.com/sites/procedures"]
          sign_in: { person: { authorize_url: "${MICROSOFT}/authorize", token_url: "${MICROSOFT}/token", client_id: ${clientId}, scope: offline_access Sites.Read.All, client_in: body } }
        secret: { env: HANDBOOK_CLIENT }
      desk: { kind: servicenow, settings: { url: "${business.urls.servicely}", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_PASSWORD } }
      warehouse-of-agent:
        kind: sql
        settings: { system: postgresql, host: ${at.hostname}, port: ${at.port}, database: ${warehouse.name}, user: ${clerk}, tls: "off" }
        secret: { env: WAREHOUSE_PASSWORD }
      my-desk:
        kind: servicenow
        settings: { url: "${business.urls.servicely}", sign_in: { person: { authorize_url: "${business.urls.servicely}${oauth.authorizePath}", token_url: "${business.urls.servicely}${oauth.tokenPath}", client_id: ${oauth.clientId}, client_in: body } } }
        secret: { env: DESK_CLIENT }
    roles:
      administrator: { people: [owner@acme.test] }
`))
  // the proxy is a setting of the whole process, and this file has one of its own
  Object.assign(process.env, t.env, { HANDBOOK_CLIENT: secret, PROXY_LOGIN, WAREHOUSE_PASSWORD: PASSWORD, DESK_PASSWORD: deskUsers['svc.agents'].password, DESK_CLIENT: oauth.clientSecret })
  program = await t.start({ fetch: quietSignInService, env: process.env as Record<string, string> })
  await activate(program, files)
  const olivia = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  head = await addPerson(program, 'Hanna', { finance: ['finance-head', 'auditor'] })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const connections = Object.fromEntries(['warehouse', 'handbook', 'desk', 'warehouse-of-agent', 'my-desk'].map((name) => [name, name]))
  for (const who of ['workflow/orders/claim', 'workflow/orders/other-way', 'agent/orders/claims-clerk']) expect((await call(program, olivia, 'PUT', `${AREA}/identities/${who}`, { sponsor: olivia.id, until: day, connections })).status).toBe(200)
  for (const name of ['mia', 'victor'] as const) {
    people[name] = await addPerson(program, name, { finance: ['operator'] })
    await connect(people[name], 'handbook', async (page) => docs.graph.asPerson.agree(page, microsoftIdOf(name)))
    await connect(people[name], 'my-desk', async (page) => (await fetch(`${page}&user=${accounts[name][1]}`, { redirect: 'manual' })).headers.get('location')!)
  }
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([door?.stop(true), model?.stop(), business?.stop(), docs?.server.stop()])
  company?.close()
  await admin?.query([reader, clerk].map((role) => `drop owned by ${role}; drop role ${role}`).join('; '))
  await admin?.end()
  await warehouse?.drop()
})

const microsoftIdOf = (name: keyof typeof accounts) => docs.graphPeople.get(accounts[name][0])!
/** The browser of this person goes to the service of the system, agrees there and comes back. */
async function connect(person: TestCaller, connection: string, agree: (page: string) => Promise<string>): Promise<void> {
  const { status, headers } = await call(program, person, 'POST', `${AREA}/my-connections/${connection}/connect`)
  expect(status).toBe(303)
  const back = new URL(await agree(headers.get('location')!))
  const attempt = headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  expect((await call(program, { ...person, headers: { ...person.headers, cookie: `${person.headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback${back.search}`)).status).toBe(200)
}

const asAdmin = { 'content-type': 'application/json', authorization: `Basic ${btoa(`adam.admin:${deskUsers['adam.admin'].password}`)}` }
async function desk<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T> {
  const answer = await fetch(`${business.urls.servicely}/api/now/table/incident${path}`, { method, headers: asAdmin, ...(body && { body: JSON.stringify(body) }) })
  if (!answer.ok) throw new Error(await answer.text())
  return (answer.status === 204 ? undefined : ((await answer.json()) as { result: T }).result) as T
}
interface Incident { sys_id: string; state: string }

interface Claim { claimNo: string; ticket: string; page: string; run: string }
let count = 0
/** A claim of Mia in the database, a page about it that everybody may read, and its ticket at the desk. */
async function newClaim(): Promise<Omit<Claim, 'run'>> {
  const claimNo = `C${++count}x`
  await admin.query('insert into shop.claims (claim_no, owner, amount, status) values ($1, $2, 120, $3)', [claimNo, addressOf(people.mia), 'open'])
  const page = `Claims ${claimNo}.md`
  library.addFile(page, `# Claims\n\nClaims such as ${claimNo} are paid up to 200 euros.`)
  const { sys_id: ticket } = await desk<Incident>('POST', '', { short_description: 'Where is my money?', u_invoice_no: claimNo })
  return { claimNo, ticket, page }
}
const ask = (person: TestCaller, method: string, path: string, body?: unknown) => call(program, person, method, `${AREA}${path}`, body)
async function start(person: TestCaller, claimNo: string, workflow = 'claim'): Promise<string> {
  const { status, body } = await ask(person, 'POST', `/workflows/${workflow}/runs`, { input: { case: `${claimNo} of ${person.id}`, claimNo }, inMyName: true })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
interface Shown { state: string; waitsFor: Array<{ id: string }> }
const look = async (run: string): Promise<Shown> => (await ask(people.mia, 'GET', `/runs/${run}`)).body
async function eventsOf(person: TestCaller, run: string): Promise<any[]> {
  return (await ask(person, 'GET', `/runs/${run}/events?limit=500`)).body.events
}
/** By the address of their sign-in the database knows whose a claim is (#1548). */
const addressOf = (person: TestCaller): string => `${person.id}@acme.test`
/** Waits for an approval that is not one of these. */
async function asks(run: string, before: string[] = []): Promise<string> {
  let id: string | undefined
  await until('the run asks for an approval', async () => (id = (await look(run)).waitsFor?.map((one) => one.id).find((one) => !before.includes(one))) !== undefined, 20_000).catch(async (err: Error) => {
    throw new Error(`${err.message}: ${JSON.stringify((await eventsOf(head, run)).slice(-4))}`)
  })
  return id!
}
const sayYes = async (approval: string) => expect((await ask(head, 'POST', `/approvals/${approval}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })
/** With which result the run ends. A run that fails has none. */
async function ends(run: string): Promise<string | undefined> {
  await until('the run ends', async () => ['done', 'failed'].includes((await look(run)).state), 20_000)
  return (await eventsOf(head, run)).find(({ event }) => event.type === 'step.finished' && ['taken', 'refused'].includes(event.step))?.event.output.result
}

/** What the reads gave to the agent of this run, each time that it looked. */
const seenIn = (events: any[], tool: string) => {
  const keys = events.filter(({ event }) => event.type === 'action.asked' && event.tool.id === tool).map(({ event }) => event.requestKey)
  return events.filter(({ event }) => event.type === 'action.done' && keys.includes(event.requestKey)).map(({ event }) => event.output)
}
const ticketOf = (claim: Pick<Claim, 'ticket'>) => desk<Incident>('GET', `/${claim.ticket}`)
const NEW = { state: '1', sys_updated_by: 'adam.admin' }
const ANSWERED = { state: '2', sys_updated_by: 'svc.agents' }

describe.skipIf(!hasOpenssl)('the rights with which each source is read', () => {
  test('the database and SharePoint give a person what is theirs, and the desk gives the agent what its own account may read', async () => {
    const claim = await newClaim()
    const secretPage = `Exceptions ${claim.claimNo}.md`
    library.addFile(secretPage, `# Exceptions\n\nMARKER-MIA: claims such as ${claim.claimNo} are paid up to 100 euros.`)
    library.permissions(secretPage, [{ person: microsoftIdOf('mia') }])

    const hers = await start(people.mia, claim.claimNo)
    const approval = await asks(hers)
    // the same question of another person: their agent finds no claim and only the open page, and the ticket all the same
    const his = await start(people.victor, claim.claimNo)
    await until('his run ends', async () => (await ask(people.victor, 'GET', `/runs/${his}`)).body.state === 'done', 20_000)
    const [forMia, forVictor] = await Promise.all([hers, his].map((run) => eventsOf(head, run)))
    const ticket = { id: claim.ticket, claimNo: claim.claimNo, state: 1 }
    expect(seenIn(forMia!, 'my-claim')).toEqual([[{ claimNo: claim.claimNo, amount: '120.00', status: 'open' }]])
    expect(seenIn(forVictor!, 'my-claim')).toEqual([[]])
    expect(seenIn(forMia!, 'handbook').map((parts: Part[]) => parts.map(({ title }) => title).sort())).toEqual([[claim.page, secretPage]])
    expect(seenIn(forVictor!, 'handbook').map((parts: Part[]) => parts.map(({ title }) => title))).toEqual([[claim.page]])
    expect(JSON.stringify(forVictor)).not.toContain('MARKER-MIA')
    for (const events of [forMia!, forVictor!]) expect(seenIn(events, 'ticket-of-claim')).toEqual([[ticket]])

    // nothing is written without a claim, and hers is accepted
    expect((await ask(people.victor, 'GET', `/runs/${his}`)).body.waitsFor ?? []).toEqual([])
    expect(await ticketOf(claim)).toMatchObject(NEW)
    await sayYes(approval)
    expect(await ends(hers)).toEqual('taken')
    expect(await ticketOf(claim)).toMatchObject(ANSWERED)
  })

  test('the other way round: the database gives the agent what its own account may read, and the desk gives a person what is theirs', async () => {
    const [open, closed] = [await newClaim(), await newClaim()]
    await paid(closed)
    const seenBy = async (person: TestCaller, { claimNo }: Pick<Claim, 'claimNo'>) => {
      const run = await start(person, claimNo, 'other-way')
      await until('the run ends', async () => (await ask(person, 'GET', `/runs/${run}`)).body.state === 'done', 20_000)
      const events = await eventsOf(head, run)
      return [seenIn(events, 'open-claim'), seenIn(events, 'my-ticket')]
    }
    const row = { claimNo: open.claimNo, amount: '120.00', status: 'open' }
    // Mia has not opened the ticket and has no role at the desk, Victor is an auditor there. The claim is hers, and that does not matter here
    expect(await seenBy(people.mia, open)).toEqual([[[row]], [[]]])
    expect(await seenBy(people.victor, open)).toEqual([[[row]], [[{ id: open.ticket, claimNo: open.claimNo, state: 1 }]]])
    // the account of the agent may read open claims only
    expect((await seenBy(people.mia, closed))[0]).toEqual([[]])
  })
})

interface Change {
  change(claim: Claim): Promise<unknown>
  /** Which read is different now, for whoever has to approve it. */
  of: string
  /** What the agent decides when it has looked again: the sentence in the ticket, or null when it accepts it no more. */
  then: string | null
}
const paid = ({ claimNo }: Pick<Claim, 'claimNo'>) => admin.query("update shop.claims set status = 'paid' where claim_no = $1", [claimNo])
const pageSays = ({ page, claimNo }: Pick<Claim, 'page' | 'claimNo'>, most: number) => Promise.resolve(library.change(page, `# Claims\n\nClaims such as ${claimNo} are paid up to ${most} euros.`))
const CHANGES: Record<string, Change> = {
  'the database: the claim was paid': { of: 'my-claim', change: paid, then: null },
  'the database: the claim is gone': { of: 'my-claim', change: ({ claimNo }) => admin.query('delete from shop.claims where claim_no = $1', [claimNo]), then: null },
  'the database: the claim belongs to somebody else': { of: 'my-claim', change: ({ claimNo }) => admin.query('update shop.claims set owner = $2 where claim_no = $1', [claimNo, addressOf(people.victor)]), then: null },
  'the database: another amount': { of: 'my-claim', change: ({ claimNo }) => admin.query('update shop.claims set amount = 150 where claim_no = $1', [claimNo]), then: '150.00 of 200' },
  'SharePoint: a new version allows less': { of: 'handbook', change: (claim) => pageSays(claim, 100), then: null },
  'SharePoint: a new version allows more': { of: 'handbook', change: (claim) => pageSays(claim, 300), then: '120.00 of 300' },
  'SharePoint: the person may not read the page any more': { of: 'handbook', change: ({ page }) => Promise.resolve(library.permissions(page, [{ person: microsoftIdOf('victor') }])), then: null },
  'the desk: somebody has cancelled the ticket': { of: 'ticket-of-claim', change: ({ ticket }) => desk('PATCH', `/${ticket}`, { state: 8 }), then: null },
}

describe.skipIf(!hasOpenssl)('what has changed between the reading and the writing stops the write', () => {
  test.each(Object.entries(CHANGES))('%s', async (_, { change, of, then }) => {
    const made = await newClaim()
    const claim = { ...made, run: await start(people.mia, made.claimNo) }
    const approval = await asks(claim.run)
    const asked = await ask(head, 'GET', `/approvals/${approval}`)
    await change(claim)
    const { state: before } = await ticketOf(claim)
    await sayYes(approval)

    if (then !== null) {
      const second = await asks(claim.run, [approval])
      expect((await ask(head, 'GET', `/approvals/${second}`)).body.input).toEqual({ id: claim.ticket, answer: then })
      // the yes to what was there before was not enough
      expect(await ticketOf(claim)).toMatchObject(NEW)
      await sayYes(second)
    }
    expect(await ends(claim.run)).toBe(then === null ? 'refused' : 'taken')
    expect(await ticketOf(claim)).toMatchObject(then === null ? { state: before, sys_updated_by: 'adam.admin' } : ANSWERED)

    // the record has both: what the agent saw when it decided first, and what it saw after that
    const events = await eventsOf(head, claim.run)
    expect(events.filter(({ event }) => event.problem?.code === 'data_changed').length).toBeGreaterThan(0)
    const [first, second, ...more] = seenIn(events, of)
    expect([more, Bun.deepEquals(first, second)]).toEqual([[], false])
    expect(asked.body.seen.find(({ source }: any) => source.id === of).data).toEqual(first)
    expect((await ask(head, 'GET', `/approvals/${approval}`)).body.seen).toEqual(asked.body.seen)
    for (const other of ['my-claim', 'handbook', 'ticket-of-claim'].filter((id) => id !== of)) {
      const [one, again] = seenIn(events, other)
      expect(again).toEqual(one)
    }
  })

  test('a change of what does not count stops nothing, and one of all three is one refusal', async () => {
    const [quiet, loud] = [await newClaim(), await newClaim()]
    const runs = [await start(people.mia, quiet.claimNo), await start(people.mia, loud.claimNo)] as const
    const approvals = [await asks(runs[0]), await asks(runs[1])] as const
    await Promise.all([admin.query("update shop.claims set bank_account = 'another' where claim_no = $1", [quiet.claimNo]), desk('PATCH', `/${quiet.ticket}`, { impact: 1 })])
    await Promise.all([paid(loud), pageSays(loud, 100), desk('PATCH', `/${loud.ticket}`, { state: 8 })])
    expect((await ask(head, 'GET', `/approvals/${approvals[0]}/now`)).body).toMatchObject({ kind: 'same', changes: [] })
    const { seen } = (await ask(head, 'GET', `/approvals/${approvals[1]}`)).body
    const receipts = seen.map(({ receipt }: { receipt: string }) => receipt).sort()
    const now = (await ask(head, 'GET', `/approvals/${approvals[1]}/now`)).body
    expect([now.kind, now.changes.map(({ receipt }: { receipt: string }) => receipt).sort()]).toEqual(['changed', receipts])
    await Promise.all(approvals.map(sayYes))
    expect([await ends(runs[0]), await ends(runs[1])]).toEqual(['taken', 'refused'])
    const refused = (await Promise.all(runs.map((run) => eventsOf(head, run)))).map((events) => events.filter(({ event }) => event.type === 'action.refused').map(({ event }) => event.problem.details.changes.map((one: { observationId: string }) => one.observationId).sort()))
    expect(refused).toEqual([[], [receipts]])
    expect([await ticketOf(quiet), await ticketOf(loud)]).toMatchObject([ANSWERED, { state: '8', sys_updated_by: 'adam.admin' }])
  })
})

test.skipIf(!hasOpenssl)('a year later the record still shows what the agent saw, although nothing of it is there any more', async () => {
  const claim = await newClaim()
  const run = await start(people.mia, claim.claimNo)
  const approval = await asks(run)
  await sayYes(approval)
  expect(await ends(run)).toBe('taken')
  const kept = await Promise.all([eventsOf(head, run), ask(head, 'GET', `/approvals/${approval}`).then(({ body }) => body.seen)])
  // the model got nothing else than what stands in the record
  const said = heard.findLast((answers) => answers[0]!.includes(claim.claimNo))!.map((answer) => listIn(answer))
  expect(['my-claim', 'handbook', 'ticket-of-claim'].map((tool) => seenIn(kept[0], tool))).toEqual(said.map((answer) => [answer]))

  await admin.query('delete from shop.claims where claim_no = $1', [claim.claimNo])
  library.remove(claim.page)
  await desk('DELETE', `/${claim.ticket}`)
  expect(await Promise.all([eventsOf(head, run), ask(head, 'GET', `/approvals/${approval}`).then(({ body }) => body.seen)])).toEqual(kept)
  // the agent asks all three at once, and the page shows them in the order in which they answered
  expect(kept[1].map(({ source, data }: any) => [source.id, data.length]).sort()).toEqual([['handbook', 1], ['my-claim', 1], ['ticket-of-claim', 1]])
  const times = kept[1].map(({ at }: any) => Date.parse(at))
  expect(times).toEqual(times.toSorted((a: number, b: number) => a - b))
  expect(times.some(Number.isNaN)).toBe(false)
})
