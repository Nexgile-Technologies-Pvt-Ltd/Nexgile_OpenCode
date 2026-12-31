/** Who may call over gRPC (BLD-11): with an access key, with a certificate that is joined to one, and with a token of the company's sign-in service, for a program or for a person. */
import { X509Certificate } from 'node:crypto'
import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { status } from '@grpc/grpc-js'
import { revokeAccessKey } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../../program.ts'
import { addKey, addPerson, call, type TestCaller } from '../../__tests__/callers.ts'
import { CLOCKS_DIFFER_S } from '../../sign-in/service.ts'
import { activate } from '../../__tests__/orders.ts'
import { WORKFLOWS } from '../../__tests__/programs-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from '../../__tests__/test-program.ts'
import { until } from '../../__tests__/test-runs.ts'
import { TokenService } from '../../__tests__/token-service.ts'
import { servicesText } from '../beside.ts'
import { CALLS } from '../calls.ts'
import { type Came, type Certificate, type Company, company, freePorts, grpcPart, type Json, type Port, TestClient } from './grpc-world.ts'

setDefaultTimeout(60_000)

let c: Company
let service: TokenService
let t: TestInstallation
let program: Program
let ports: Port
let lena: TestCaller
const clients: TestClient[] = []
/** Every access key and token that was sent here. */
const sent = new Set<string>()
/** What each refusal said. */
const words: string[] = []
const clientOf = (certificate?: Certificate, who?: TestCaller): TestClient => {
  if (who?.headers.authorization) sent.add(who.headers.authorization.slice('Bearer '.length))
  const one = new TestClient(ports.port, { ca: c.ca, ...(certificate && { certificate }), ...(who && { who }) })
  clients.push(one)
  return one
}
const told = ({ code, trailers, words: said }: Came) => (words.push(said, JSON.stringify(trailers)), [status[code], trailers['nexgile-code'], trailers['nexgile-reason']].filter((one) => one !== undefined).join(' '))
const START = (order: string, workflow = 'returns') => ({ area: 'finance', workflow, input: { order } })
const as = (token: string): TestCaller => {
  sent.add(token)
  return { id: 'token', headers: { authorization: `Bearer ${token}` } }
}
const requests = (): number => t.lines.filter(({ event }) => event === 'request').length

beforeAll(async () => {
  ;[c, service, ports] = await Promise.all([company(), TokenService.start(), freePorts()])
  const joined = [
    '{ area: finance, key: ERP, certificate: "spiffe://acme.test/erp" }', '{ area: finance, key: Letters, certificate: letters.acme.test }', '{ area: finance, key: Portal, client: shop }',
    '{ area: sales, key: Till, certificate: "spiffe://acme.test/till" }', '{ area: sales, key: Shop, client: web-shop }',
  ]
  t = await createInstallation((sound) => `${service.settings(withFeatures('programs')(sound))}${grpcPart(ports, c, { isMutual: true, programs: joined, more: '  reflection: true\n' })}`)
  program = await t.start({ fetch: undefined })
  await activate(program, WORKFLOWS)
  lena = await addPerson(program, 'Lena', { finance: ['finance-lead', 'operator'] })
})
afterAll(async () => {
  for (const one of clients) one.close()
  await t?.drop()
  await service?.stop()
  await c?.remove()
})

describe('a certificate', () => {
  test('that is joined to an access key is that key, with its rights and in the record, until the key is taken back', async () => {
    const erp = clientOf(c.erp)
    const before = await erp.call('Runs.Start', START('C-1'))
    expect([told(before), before.words]).toEqual(['UNAUTHENTICATED not_signed_in', expect.stringContaining('"ERP"')])
    const key = await addKey(program, 'finance', 'operator', { name: 'ERP' })
    const { runId: run } = await erp.good('Runs.Start', START('C-1'))
    const { startedBy } = (await call(program, lena, 'GET', `/api/v1/areas/finance/runs/${run}`)).body
    expect(JSON.stringify(startedBy)).toContain(key.id)
    // two with one name: nobody can say which one is meant
    const second = await addKey(program, 'finance', 'administrator', { name: 'ERP' })
    expect((await erp.call('Runs.Get', { area: 'finance', run })).words).toContain('two access keys with the name "ERP"')
    await program.runtime.store.inArea('finance', (tx) => revokeAccessKey(tx, second.id, { by: 'test', at: new Date() }))
    expect((await erp.call('Runs.Get', { area: 'finance', run })).code).toBe(status.OK)
    await program.runtime.store.inArea('finance', (tx) => revokeAccessKey(tx, key.id, { by: 'test', at: new Date() }))
    expect(told(await erp.call('Runs.Get', { area: 'finance', run }))).toBe('UNAUTHENTICATED not_signed_in')
    // an area to which it is not joined says the same as one that is not there
    const [other, none] = [await erp.call('Runs.Get', { area: 'sales', run }), await erp.call('Runs.Get', { area: 'nowhere', run })]
    expect([told(other), other.words]).toEqual(['NOT_FOUND not_found', none.words])
  })

  test('of nobody whom the company knows, one that has ended, and none at all are refused before a call is read', async () => {
    const before = requests()
    for (const [name, certificate] of Object.entries({ strange: c.strange, ended: c.ended, none: undefined })) {
      const came = await clientOf(certificate, await addKey(program, 'finance', 'operator')).call('Runs.Start', START('C-2'), { ms: 3_000 })
      expect([name, ['UNAVAILABLE', 'DEADLINE_EXCEEDED'].includes(status[came.code])]).toEqual([name, true])
    }
    expect(requests()).toBe(before)
    // and a program that takes another Runtime for this one finds out
    const wrong = new TestClient(ports.port, { ca: c.strange.cert, certificate: c.erp })
    clients.push(wrong)
    expect(status[(await wrong.call('Runs.Start', START('C-2'), { ms: 2_000 })).code]).toBe('UNAVAILABLE')
  })

  test('lets a tool ask what calls there are when it is joined to a key of any area, also of the last one, and otherwise says that it is not known', async () => {
    const tool = clientOf(c.till)
    expect(await tool.services()).toBe('UNAUTHENTICATED')
    const key = await addKey(program, 'sales', 'operator', { name: 'Till' })
    expect(await tool.services()).toContain('nexgile.runtime.v1.Runs')
    await program.runtime.store.inArea('sales', (tx) => revokeAccessKey(tx, key.id, { by: 'test', at: new Date() }))
    expect([await tool.services(), await clientOf(c.unknown).services()]).toEqual(['UNAUTHENTICATED', 'UNAUTHENTICATED'])
    expect(await clientOf(c.unknown, await addKey(program, 'sales', 'operator')).services()).toContain('nexgile.runtime.v1.Runs')
    // a no is no mistake of the Runtime
    expect(t.lines.filter(({ event }) => event === 'grpc_failed')).toEqual([])
  })

  test('says less than an access key that comes with the call', async () => {
    const [letters, sent] = [await addKey(program, 'finance', 'auditor', { name: 'Letters' }), await addKey(program, 'finance', 'operator')]
    const client = clientOf(c.letters)
    expect(told(await client.call('Runs.Start', START('C-3')))).toBe('PERMISSION_DENIED forbidden')
    const { runId: run } = await client.good('Runs.Start', START('C-3'), { who: sent })
    expect(JSON.stringify((await call(program, lena, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.startedBy)).toContain(sent.id)
    // a wrong key is wrong, whatever the certificate says
    expect(told(await client.call('Runs.Get', { area: 'finance', run }, { who: as('nxr_wrong') }))).toBe('UNAUTHENTICATED not_signed_in')
    expect(letters.id).not.toBe(sent.id)
  })

  test('of the Runtime can be exchanged while it works; a wrong file changes nothing, and the log says it', async () => {
    const shown = async (): Promise<string> => {
      const line = connect({ host: '127.0.0.1', port: ports.port, servername: 'localhost', ca: c.ca, cert: c.erp.cert, key: c.erp.key, ALPNProtocols: ['h2'] })
      await new Promise<void>((done, failed) => void line.once('secureConnect', () => done()).once('error', failed))
      const { subject } = line.getPeerCertificate()
      line.destroy()
      return subject.CN as string
    }
    expect(await shown()).toBe('server')
    const open = clientOf(c.erp, await addKey(program, 'finance', 'operator'))
    const { runId: run } = await open.good('Runs.Start', START('C-4', 'asks'))
    const follows = open.call('Runs.Follow', { area: 'finance', run }, { ms: 5_000 })
    const place = (name: string) => join(c.folder, name)
    // the certificate alone does not fit to the key of before
    await copyFile(place('new-server.pem'), place('server.pem'))
    program.runtime.grpc!.look()
    expect(await shown()).toBe('server')
    expect(t.lines.findLast(({ event }) => event === 'grpc_certificate_wrong')).toMatchObject({ level: 'error', setting: 'grpc.tls.key', message: 'does not belong to the certificate' })
    await copyFile(place('new-server.key'), place('server.key'))
    program.runtime.grpc!.look()
    expect(await shown()).toBe('new-server')
    // whoever was on a line stays there
    expect(status[(await follows).code]).toBe('DEADLINE_EXCEEDED')
    expect((await open.call('Runs.Get', { area: 'finance', run })).code).toBe(status.OK)
  })
})

describe('a token of the sign-in service', () => {
  test('is for a program the access key to which the settings join it', async () => {
    const client = clientOf(c.erp, as(await service.token()))
    expect((await client.call('Runs.Start', START('T-1'))).words).toContain('"Portal"')
    const portal = await addKey(program, 'finance', 'operator', { name: 'Portal' })
    const { runId: run } = await client.good('Runs.Start', START('T-1'))
    expect(JSON.stringify((await call(program, lena, 'GET', `/api/v1/areas/finance/runs/${run}`)).body.startedBy)).toContain(portal.id)
    const carrier = await client.call('Runs.Get', { area: 'finance', run }, { who: as(await service.token({ client_id: 'carrier', sub: 'carrier' })) })
    expect([told(carrier), carrier.words]).toEqual(['NOT_FOUND not_found', expect.stringContaining('"grpc.programs"')])
    for (const token of [await service.token({ aud: 'https://else.acme.test' }), await service.token({}, { lastsS: -60 }), `${(await service.token()).slice(0, -4)}AAAA`, 'a.b.c'])
      expect(told(await client.call('Runs.Get', { area: 'finance', run }, { who: as(token) }))).toBe('UNAUTHENTICATED not_signed_in')
    expect(told(await client.call('Runs.Get', { area: 'sales', run }))).toBe('NOT_FOUND not_found')
    service.isAway = true
    // the keys of the service are known for a while: whoever came before goes on
    expect((await client.call('Runs.Get', { area: 'finance', run })).code).toBe(status.OK)
    service.isAway = false
  })

  test('is for a person this person, with their roles: they answer a question and decide, and an access key cannot', async () => {
    const operator = clientOf(c.erp, await addKey(program, 'finance', 'operator'))
    const { runId: run } = await operator.good('Runs.Start', START('T-2', 'asks'))
    const client = clientOf(c.erp, as(await service.personToken(lena.id)))
    let question = ''
    await until('somebody is asked', async () => (question = (await client.good('Decisions.List', { area: 'finance' })).entries.find((one: Json) => one.run === run)?.id ?? '') !== '')
    const asked = await client.good('Decisions.GetQuestion', { area: 'finance', question })
    expect(JSON.stringify(asked)).toContain('Take back')
    expect(told(await operator.call('Decisions.Answer', { area: 'finance', question, answer: { note: 'a program' } }))).toStartWith('PERMISSION_DENIED')
    await client.good('Decisions.Answer', { area: 'finance', question, answer: { note: 'Es war kaputt „so“.' } })
    expect((await operator.good('Runs.Wait', { area: 'finance', run })).state).toBe('done')
    const { events } = (await call(program, lena, 'GET', `/api/v1/areas/finance/runs/${run}/events`)).body
    const answered = events.find(({ event }: Json) => event.type === 'question.answered')
    expect(answered.actor).toMatchObject({ kind: 'person', id: lena.id })
    // somebody who works here and has no role is as nobody, and somebody who never signed in is told so
    const bo = await addPerson(program, 'Bo')
    expect(told(await client.call('Decisions.List', { area: 'finance' }, { who: as(await service.personToken(bo.id)) }))).toStartWith('NOT_FOUND')
    const strange = await client.call('Decisions.List', { area: 'finance' }, { who: as(await service.personToken('nobody-here')) })
    expect([told(strange), strange.words]).toEqual(['PERMISSION_DENIED forbidden', expect.stringContaining('never signed in here')])
  })

  test('ends a call that stays open when it ends itself', async () => {
    const client = clientOf(c.erp, as(await service.token({}, { lastsS: 4 - CLOCKS_DIFFER_S })))
    const { runId: run } = await client.good('Runs.Start', START('T-3', 'asks'))
    const came = await client.call('Runs.Follow', { area: 'finance', run }, { ms: 20_000 })
    expect([told(came), came.ms < 10_000, came.all.length > 0]).toEqual(['UNAUTHENTICATED not_signed_in', true, true])
    await until('nothing stays open here', () => program.runtime.streams.count === 0)
  })
})

describe('the page of the Console', () => {
  test('hears how the interface stands, which programs of its area are joined and whether their key holds; other areas and roles hear nothing', async () => {
    const anna = await addPerson(program, 'Anna', { finance: ['administrator'], sales: ['administrator'] })
    const till = await addKey(program, 'sales', 'operator', { name: 'Till' })
    const look = async (area = 'sales', who = anna) => await call(program, who, 'GET', `/api/v1/areas/${area}/grpc`)
    const { status: code, body } = await look()
    expect(code).toBe(200)
    expect(body.on).toEqual({
      port: ports.port, certificate: { until: new Date(new X509Certificate(await readFile(`${c.folder}/server.pem`)).validTo).toISOString() }, asksCertificates: true, reflection: true, health: ports.health,
      programs: [{ shows: 'certificate', name: 'spiffe://acme.test/till', key: 'Till', holds: true }, { shows: 'token', name: 'web-shop', key: 'Shop', holds: false }],
    })
    const holds = async () => (await look()).body.on.programs.map((one: Json) => one.holds)
    // two with one name are none, as for a call
    const second = await addKey(program, 'sales', 'auditor', { name: 'Till' })
    expect(await holds()).toEqual([false, false])
    const end = ({ id }: TestCaller) => program.runtime.store.inArea('sales', (tx) => revokeAccessKey(tx, id, { by: 'test', at: new Date() }))
    await end(second)
    expect(await holds()).toEqual([true, false])
    await end(till)
    expect(await holds()).toEqual([false, false])

    expect(body.calls).toHaveLength(CALLS.length)
    expect(body.calls.filter(({ missing }: Json) => missing.length > 0)).toEqual([])
    // how many fields there are changes with every new one, and both have them
    const { rest } = body.calls[0]
    expect(rest).toBeGreaterThan(10)
    expect(body.calls[0]).toEqual({ service: 'Runs', name: 'Start', route: 'POST /api/v1/areas/{area}/workflows/{workflow}/runs', rest, grpc: rest, more: [], missing: [] })
    expect(body.errors).toEqual([{ code: 'too_many', status: 429, grpc: 'RESOURCE_EXHAUSTED' }, { code: 'forbidden', status: 403, grpc: 'PERMISSION_DENIED' }])

    expect((await look('finance')).body.on.programs.map(({ key }: Json) => key)).toEqual(['ERP', 'Letters', 'Portal'])
    expect((await look('finance', lena)).status).toBe(200)
    const bert = await addPerson(program, 'Bert', { finance: ['starter'] })
    expect([(await look('finance', bert)).status, (await look('sales', bert)).status, (await look('sales', { id: 'nobody', headers: {} })).status]).toEqual([403, 404, 401])
  })

  test('hands on the file for programs, the same as in the repository, and its services are those of the file', async () => {
    const response = await fetch(`${program.url}/api/v1/runtime.proto`)
    expect([response.status, response.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="runtime.proto"'])
    const file = await response.text()
    expect(file).toBe(await readFile(`${import.meta.dir}/../../../../../sdks/proto/nexgile/runtime/v1/runtime.proto`, 'utf8'))
    const lines = file.split('\n').filter((line) => /^(service |  rpc )/.test(line))
    expect(servicesText().split('\n').filter((line) => /^(service |  rpc )/.test(line))).toEqual(lines)
  })
})

test('afterwards no access key and no token stands in the database, the log or a refusal, and no text of a case in the log or a refusal', async () => {
  const secrets = [...sent].filter((one) => one.length > 20)
  expect(secrets.length).toBeGreaterThan(8)
  const said = `${JSON.stringify(t.lines)}\n${words.join('\n')}`
  const inCases = ['T-1', 'T-2', 'C-1', 'Take back', 'kaputt', 'a program"']
  expect([...secrets, ...inCases].filter((one) => said.includes(one))).toEqual([])
  const tables = (await t.owner`select format('%I.%I', table_schema, table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ name: string }>
  expect(tables.length).toBeGreaterThan(50)
  const holding: string[] = []
  let withCase = 0
  for (const { name } of tables) {
    const text = ((await t.owner.unsafe(`select t::text as text from ${name} t`)) as Array<{ text: string }>).map((row) => row.text).join('\n')
    if (secrets.some((one) => text.includes(one))) holding.push(name)
    if (text.includes('kaputt')) withCase++
  }
  expect(holding).toEqual([])
  // the search does see what is there
  expect(withCase).toBeGreaterThan(0)
})
