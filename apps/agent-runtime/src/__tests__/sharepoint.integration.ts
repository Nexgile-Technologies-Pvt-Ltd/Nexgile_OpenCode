/**
 * Documents of SharePoint in the running program (KDL-2): two people connect their own accounts at the made-up Microsoft and start the same
 * workflow. Each gets what they may read, a right that ends in the middle of a run counts in the same run, and no log has a word of a document.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { hasOpenssl, openCompany, type Company } from '@nexgile/agent-runtime/testing'
import { DEV_SHAREPOINT, startFakeDocuments, type FakeDocuments } from '../../../../infra/dev/fake-documents.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const { clientId, secret } = DEV_SHAREPOINT.forPeople
const MICROSOFT = 'https://login.microsoftonline.com/fabrikam.onmicrosoft.test/oauth2/v2.0'
const SITE = 'https://fabrikam.sharepoint.com/sites/procedures'

const HEAD = `state: approved
source: { kind: document, ref: handbook }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const files: Record<string, string> = {
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody looks\nworkflow: look\ninput: { case: A-1, question: refunds }\nmust: true\nexpect: { result: looked }\n',
  'connections.yaml': 'connections:\n  handbook: { kind: sharepoint, title: Handbook, access: person }\n',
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
    properties:
      title: { type: string }
      address: { type: string }
      version: { type: string }
      changed_at: { type: string }
      place: { type: string }
      text: { type: string }
      is_read: { type: boolean }
    required: [title, address, version, place, text, is_read]
${HEAD}`,
  'workflows/look.yaml': `id: look
title: Look something up twice
time_zone: Europe/Berlin
case: { key: "\${input.case}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { case: { type: string, maxLength: 100 }, question: { type: string, maxLength: 500 } }, required: [case, question] }
steps:
  - { id: before, title: Look, kind: read, read: handbook, with: { question: "\${input.question}" } }
  - { id: pause, title: Go on, kind: ask, to: role:finance-lead, question: Go on?, form: [{ id: note, label: Note, kind: text, required: true, max_length: 100 }], deadline: 2d }
  - { id: after, title: Look again, kind: read, read: handbook, with: { question: "\${input.question}" } }
  - { id: end, title: End, kind: end, result: looked }
deadline: 30d
`,
  'policies/handbook.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\n',
}

const PROXY_LOGIN = 'runtime:made-up-word'

let docs: FakeDocuments
let company: Company
let door: Bun.Server<undefined>
let t: TestInstallation
let program: Program
type Library = ReturnType<ReturnType<FakeDocuments['graph']['site']>['library']>
let library: Library
let other: Library
let cases = 0
/** Every token that Microsoft gave to the program. */
const tokens: string[] = []
const accounts = { mia: 'member@acme.test', victor: 'viewer@acme.test' } as const
const people = {} as Record<keyof typeof accounts, TestCaller>

beforeAll(async () => {
  if (!hasOpenssl) return
  docs = await startFakeDocuments({ port: 0 })
  const site = docs.graph.site('/sites/procedures', 'Procedures')
  library = site.library('Documents')
  library.permissions('', [{ everyoneExceptExternal: true }])
  other = docs.graph.site('/sites/salaries', 'Salaries').library('Documents')
  other.permissions('', [{ everyoneExceptExternal: true }])
  other.addFile('Pay.md', '# Pay\n\nThe refunds MARKER-OTHER-SITE of a manager.')

  // the program goes its real way: through the proxy of the company, with TLS, to the names of Microsoft. Nothing leaves this machine
  company = (await openCompany({ names: ['graph.microsoft.com', 'login.microsoftonline.com', 'fabrikam.sharepoint.com'], login: PROXY_LOGIN }))!
  door = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: company.server,
    async fetch(request) {
      const { host, pathname, search } = new URL(request.url)
      const body = await request.arrayBuffer()
      const answer = await docs.server.ask(`https://${host}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body.byteLength > 0 ? { body } : {}) })
      if (pathname.endsWith('/token')) {
        const { access_token, refresh_token } = (await answer.clone().json()) as Record<string, string>
        tokens.push(...[access_token, refresh_token].filter((token) => token !== undefined))
      }
      return answer
    },
  })
  company.leadTo(door.port!)

  t = await createInstallation((text) => `${text}network: { proxy: "${company.address}", proxyLogin: { env: PROXY_LOGIN }, certificates: [${company.dir}/ca.pem] }\n`.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    connections:
      handbook:
        kind: sharepoint
        settings:
          sites: ["${SITE}"]
          sign_in: { person: { authorize_url: "${MICROSOFT}/authorize", token_url: "${MICROSOFT}/token", client_id: ${clientId}, scope: offline_access Sites.Read.All, client_in: body } }
        secret: { env: HANDBOOK_CLIENT }
    roles:
      administrator: { people: [owner@acme.test] }
`))
  // the proxy is a setting of the whole process, and this file has one of its own
  Object.assign(process.env, t.env, { HANDBOOK_CLIENT: secret, PROXY_LOGIN })
  program = await t.start({ fetch: quietSignInService, env: process.env as Record<string, string> })
  await activate(program, files)
  const admin = await addPerson(program, 'Olivia', { finance: ['administrator'] })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await call(program, admin, 'PUT', `${AREA}/identities/workflow/orders/look`, { sponsor: admin.id, until: day, connections: { handbook: 'handbook' } })).status).toBe(200)
  for (const [name, account] of Object.entries(accounts) as Array<[keyof typeof accounts, string]>) {
    people[name] = await addPerson(program, name, { finance: ['operator', 'finance-lead'] })
    await connect(people[name], account)
  }
})
afterAll(async () => {
  await t?.drop()
  await door?.stop(true)
  company?.close()
  await docs?.server.stop()
})
/** The browser of this person goes to Microsoft, agrees there and comes back. */
async function connect(person: TestCaller, account: string): Promise<void> {
  const { status, headers } = await call(program, person, 'POST', `${AREA}/my-connections/handbook/connect`)
  expect([status, headers.get('location')!.startsWith(`${MICROSOFT}/authorize?`)]).toEqual([303, true])
  const back = new URL(docs.graph.asPerson.agree(headers.get('location')!, docs.graphPeople.get(account)!))
  const attempt = headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const done = await call(program, { ...person, headers: { ...person.headers, cookie: `${person.headers.cookie}; ${attempt}` } }, 'GET', `/connect/callback${back.search}`)
  expect([done.status, String(done.body).includes('Your account is connected')]).toEqual([200, true])
}

const ask = (person: TestCaller, method: string, path: string, body?: unknown) => call(program, person, method, `${AREA}${path}`, body)
async function start(person: TestCaller, question: string): Promise<string> {
  const { status, body } = await ask(person, 'POST', '/workflows/look/runs', { input: { case: `case-${++cases}`, question }, inMyName: true })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
async function comesTo(person: TestCaller, runId: string, state: string): Promise<void> {
  let run: any
  await until(`the run is ${state}`, async () => (run = (await ask(person, 'GET', `/runs/${runId}`)).body).state === state, 15_000).catch(async (err: Error) => {
    throw new Error(`${err.message}. It is ${run.state}: ${JSON.stringify((await ask(person, 'GET', `/runs/${runId}/events`)).body.events.slice(-3))}`)
  })
}
/** Answers the question of the step `pause`, so that the same run looks a second time. */
async function goOn(person: TestCaller, runId: string): Promise<void> {
  const { waitsFor } = (await ask(person, 'GET', `/runs/${runId}`)).body
  expect((await ask(person, 'POST', `/questions/${waitsFor[0].id}/answer`, { answer: { note: 'Yes.' } })).body).toMatchObject({ outcome: 'taken' })
}
/** What the run got from the handbook, in the order of its reads: the title and the text of each part. */
async function gotBy(person: TestCaller, runId: string): Promise<string[][]> {
  const { events } = (await ask(person, 'GET', `/runs/${runId}/events`)).body
  return events.flatMap(({ event }: any) => (event.type === 'action.done' ? [event.output.map(({ title, text }: any) => `${title}: ${text}`)] : []))
}

test.skipIf(!hasOpenssl)('two people ask the same question, and each run gets what its person may read, and nothing of a site that no setting names', async () => {
  library.addFile('Refunds.md', '# Refunds\n\nMARKER-ALL: refunds are paid within 14 days.')
  library.addFile('Refunds for managers.md', '# Refunds\n\nMARKER-MIA: refunds above 500 need a manager.')
  library.permissions('Refunds for managers.md', [{ person: docs.graphPeople.get(accounts.mia)! }])
  const before = docs.server.requests

  const [hers, his] = await Promise.all([start(people.mia, 'refunds'), start(people.victor, 'refunds')])
  await Promise.all([comesTo(people.mia, hers, 'waiting'), comesTo(people.victor, his, 'waiting')])
  const everybody = 'Refunds.md: MARKER-ALL: refunds are paid within 14 days.'
  expect((await gotBy(people.mia, hers)).map((texts) => texts.sort())).toEqual([['Refunds for managers.md: MARKER-MIA: refunds above 500 need a manager.', everybody]])
  expect(await gotBy(people.victor, his)).toEqual([[everybody]])
  // the search of Microsoft knows the other site: both people may read it
  expect(docs.server.requests).toBeGreaterThan(before)
  const everywhere = JSON.stringify([await ask(people.mia, 'GET', `/runs/${hers}/events`), await ask(people.victor, 'GET', `/runs/${his}/events`)].map(({ body }) => body))
  expect(everywhere).toContain('MARKER-ALL')
  expect(everywhere).not.toContain('MARKER-OTHER-SITE')
  expect(docs.server.seen.map(({ path }) => decodeURIComponent(path)).filter((path) => path.includes(other.id))).toEqual([])
})

test.skipIf(!hasOpenssl)('what a run has read for a person is for them and for auditors: another operator reads that it was read, and no word of it', async () => {
  library.addFile('Salaries.md', '# Salaries\n\nMARKER-SALARY: the team lead gets 4711.')
  library.permissions('Salaries.md', [{ person: docs.graphPeople.get(accounts.mia)! }])
  const run = await start(people.mia, 'salaries')
  await comesTo(people.mia, run, 'waiting')
  await goOn(people.mia, run)
  await comesTo(people.mia, run, 'done')
  const olga = await addPerson(program, 'Olga', { finance: ['auditor'] })
  const wholeFor = async (person: TestCaller) => JSON.stringify(await Promise.all(['', '/events', '/export'].map(async (path) => (await ask(person, 'GET', `/runs/${run}${path}`)).body)))
  expect(await wholeFor(people.victor)).not.toContain('MARKER-SALARY')
  const { events } = (await ask(people.victor, 'GET', `/runs/${run}/events`)).body
  expect(events.flatMap(({ event, values }: any) => (event.type === 'action.done' ? [[values, event.output]] : []))).toEqual(Array(2).fill(['other_person', null]))
  for (const person of [people.mia, olga]) expect(await wholeFor(person)).toContain('MARKER-SALARY')
})

test.skipIf(!hasOpenssl)('a right that ends in the middle of a run counts at the next read of the same run', async () => {
  library.addFile('Travel.md', '# Travel\n\nMARKER-TRAVEL: a hotel costs up to 120.')
  library.addFile('Travel for managers.md', '# Travel\n\nMARKER-FIRST: a manager travels in the first class.')
  library.permissions('Travel for managers.md', [{ person: docs.graphPeople.get(accounts.mia)! }])
  const run = await start(people.mia, 'travel')
  await comesTo(people.mia, run, 'waiting')
  // the search needs its time to notice, and the file itself knows it at once
  docs.graph.asPerson.index.hold()
  try {
    library.permissions('Travel for managers.md', [{ person: docs.graphPeople.get(accounts.victor)! }])
    await goOn(people.mia, run)
    await comesTo(people.mia, run, 'done')
  } finally {
    docs.graph.asPerson.index.catchUp()
  }
  const [first, second] = await gotBy(people.mia, run)
  expect(first!.sort()).toEqual(['Travel for managers.md: MARKER-FIRST: a manager travels in the first class.', 'Travel.md: MARKER-TRAVEL: a hotel costs up to 120.'])
  expect(second).toEqual(['Travel.md: MARKER-TRAVEL: a hotel costs up to 120.'])
})

test.skipIf(!hasOpenssl)('consent that somebody took back at Microsoft lets the run wait, until they connect again', async () => {
  library.addFile('Parking.md', '# Parking\n\nMARKER-PARKING: the garage is open until ten.')
  const run = await start(people.mia, 'parking')
  await comesTo(people.mia, run, 'waiting')
  docs.graph.asPerson.takeBackConsent(docs.graphPeople.get(accounts.mia)!, clientId)
  docs.graph.revokeTokens()
  await goOn(people.mia, run)
  // the question goes to nobody else
  await until('the run asks for the account', async () => (await ask(people.mia, 'GET', `/runs/${run}`)).body.waitsFor?.[0]?.role === `person:${people.mia.id}`)
  // the other person is not asked: their account is as good as before
  const his = await start(people.victor, 'parking')
  await comesTo(people.victor, his, 'waiting')
  expect(await gotBy(people.victor, his)).toEqual([['Parking.md: MARKER-PARKING: the garage is open until ten.']])

  await connect(people.mia, accounts.mia)
  await comesTo(people.mia, run, 'done')
  expect(await gotBy(people.mia, run)).toEqual(Array(2).fill(['Parking.md: MARKER-PARKING: the garage is open until ten.']))
})

test.skipIf(!hasOpenssl)('no log has a word of a document, a question, a token or a secret, also when documents cannot be read and the search fails', async () => {
  library.addFile('Lockers.md', '# Lockers\n\nMARKER-LOCKERS: the key is at the desk.')
  library.addFile('Lockers.xlsx', new Uint8Array([80, 75, 3, 4]))
  const broken = library.addFile('Lockers of the garage.md', '# Lockers\n\nMARKER-GARAGE: there are twelve.')
  const works = docs.server.fail({ path: `/items/${broken}/content`, times: Infinity }, { kind: 'status', status: 500 })
  const run = await start(people.mia, 'lockers MARKERQUESTION')
  await comesTo(people.mia, run, 'waiting')
  const [first] = await gotBy(people.mia, run)
  expect(first).toHaveLength(2)
  expect(first).toContain('Lockers.md: MARKER-LOCKERS: the key is at the desk.')
  expect(first!.filter((text) => text.includes('its text could not be read'))).toHaveLength(1)
  const { events } = (await ask(people.mia, 'GET', `/runs/${run}/events`)).body
  expect(events.find(({ event }: any) => event.type === 'action.done').event.notes).toEqual(['One document was found whose text could not be read.', 'One more document was found, and it was not given out (server_error). Another try may bring it.'])
  works()

  docs.server.fail({ path: '/search/query', times: Infinity }, { kind: 'status', status: 500 })
  await goOn(people.mia, run)
  await comesTo(people.mia, run, 'failed')
  docs.server.clearFaults()
  // the words of a question are searched in small letters
  const log = JSON.stringify(t.lines).toLowerCase()
  expect(tokens.length).toBeGreaterThanOrEqual(4)
  for (const word of ['MARKER', ...tokens, secret, PROXY_LOGIN, PROXY_LOGIN.split(':')[1]!]) expect(log).not.toContain(word.toLowerCase())
})
