/**
 * The example package `freight` in the real program, once for each way to sign in that signs something: with a certificate, with a token, with
 * the signature of AWS and with a signature over what is sent. The system checks each of them strictly (infra/dev/fake-business/yardly-sign-ins.ts).
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness, type World, type YardlyState } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/freight')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const AREA = '/api/v1/areas/finance'
const HOUR = 3_600_000
const { ca, client, signing, issue } = yardlyKeys()
const { token, oauth, aws, signedBody } = YARDLY_SIGN_INS

interface Way {
  name: string
  settings(url: string): Record<string, unknown>
  secret: unknown
  /** What Yardly saw of it. */
  seen: string
}
const shown = { certificate: client.certificate, certificate_key: client.key }
const WAYS: Way[] = [
  { name: 'certificate', settings: () => ({ ca, client_certificate: true, sign_in: 'none' }), secret: shown, seen: 'certificate' },
  { name: 'token', settings: () => ({ sign_in: { signed_token: { algorithm: 'ES256', key_id: signing.ec.id, issuer: token.issuer, audience: token.audience } } }), secret: signing.ec.pem, seen: 'bearer' },
  { name: 'oauth', settings: (url) => ({ sign_in: { oauth: { token_url: url + oauth.tokenPath, client_id: oauth.clientId, signed: { as: 'client', algorithm: 'PS256', key_id: signing.rsa.id } } } }), secret: { key: signing.rsa.pem }, seen: 'bearer' },
  { name: 'aws', settings: (url) => ({ sign_in: { aws: { service: aws.service, region: aws.region, role: aws.role, external_id: aws.externalId, sts_url: url + aws.stsPath } } }), secret: { access_key_id: aws.accessKeyId, secret_access_key: aws.secretAccessKey }, seen: 'aws' },
  {
    name: 'body',
    settings: () => ({ sign_in: { signed_body: { header: 'X-Yardly-Signature', value: 'sha256={signature}', over: '{time}.{number}.{method}.{path_and_query}.{body}', key_id: signedBody.keyId, headers: { 'X-Yardly-Time': '{time}', 'X-Yardly-Number': '{number}', 'X-Yardly-Key': '{key_id}' } } } }),
    secret: signedBody.key,
    seen: 'signed',
  },
]
const textOf = (secret: unknown): string => (typeof secret === 'string' ? secret : JSON.stringify(secret))

let business: FakeBusiness
let world: World
let t: TestInstallation
let operator: TestCaller
let digest = ''

const urlOf = ({ name }: Way): string => (name === 'certificate' ? world.urls.yardly!.replace(business.url, business.tlsUrl!) : world.urls.yardly!)
/** The settings with this one connection. */
const withWay = (way: Way, isOn = true) => (text: string): string =>
  text.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `${isOn ? '    features: [connections]\n' : ''}    connections: { yard: { kind: http, settings: ${JSON.stringify({ url: urlOf(way), ...way.settings(urlOf(way)) })}, secret: { env: YARD_SECRET } } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)
async function start(way: Way): Promise<Program> {
  t.env.YARD_SECRET = textOf(way.secret)
  return t.start({ env: t.env, fetch: undefined }, t.settings(withWay(way)))
}

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0 })
  world = business.openWorld({ yardly: { deliveries: WAYS.map(({ name }) => ({ number: `W-${name}` })) } })
  t = await createInstallation()
  const own = await start(WAYS[0]!)
  operator = await addPerson(own, 'Otto', { finance: ['operator'] })
  const releaseId = await installedRelease(own, { files })
  ;[{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
  await openConnections(own.runtime.store, 'finance', (await own.runtime.releases.load('finance', digest))!)
  const active = await own.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: operator.id }, reason: 'For a test' })
  expect(active.kind === 'refused' ? active.message : '').toBe('')
  await own.stop()
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

test.each(WAYS.map((way) => [way.name, way] as const))('%s: a delivery is moved, and the driver gets a note', async (name, way) => {
  const program = await start(way)
  const call = (method: string, path: string, body?: unknown) => callProgram(program, operator, method, `${AREA}${path}`, body)
  const before = world.calls.length
  const { status, body } = await call('POST', '/workflows/move-delivery/runs', { input: { number: `W-${name}`, day: '2027-05-03', note: 'Bitte klingeln' } })
  expect([status, body.error]).toEqual([201, undefined])
  let state = ''
  await until('the run has ended', async () => ['done', 'failed', 'canceled'].includes((state = (await call('GET', `/runs/${body.runId}`)).body.state)), 60_000)
  expect(state === 'done' ? state : JSON.stringify((await call('GET', `/runs/${body.runId}/events`)).body.events.slice(-3))).toBe('done')
  const { moves, notes } = world.state().yardly as YardlyState
  expect([moves, notes].map((all) => all.filter(({ number }) => number === `W-${name}`).length)).toEqual([1, 1])
  const calls = world.calls.slice(before).filter(({ path }) => !path.endsWith(oauth.tokenPath) && !path.endsWith(aws.stsPath))
  expect(calls.length).toBeGreaterThan(2)
  expect([...new Set<string>(calls.map(({ signIn }) => signIn))]).toEqual([way.seen])
  await program.stop()
})

test('without the switch, the program does not start with one of them, and says what to write', async () => {
  for (const way of WAYS) {
    const said = await settingsError((async () => t.settings(withWay(way, false)))())
    expect(said).toContain('is a new part of connections over HTTP, which is off in this area. Write "features: [connections]" beside "connections" to switch it on')
  }
})

test('the operators read that a certificate ends, from the first look after a start, and a new one takes the entry away', async () => {
  const troubles = async (program: Program) => ((await callProgram(program, operator, 'GET', `${AREA}/troubles`)).body.troubles as Array<{ code: string; about: unknown; message: string }>).filter(({ code }) => code === 'connection.certificate_ends')
  const ending = issue('ending', { from: new Date(Date.now() - 300 * 24 * HOUR), until: new Date(Date.now() + 5 * 24 * HOUR) })
  const program = await start({ ...WAYS[0]!, secret: { certificate: ending.certificate, certificate_key: ending.key } })
  await until('it is said', async () => (await troubles(program)).length > 0)
  expect(await troubles(program)).toEqual([expect.objectContaining({ about: expect.objectContaining({ connection: 'yard', state: 'ends' }), message: expect.stringContaining('ending') })])
  await program.stop()
  const next = await start(WAYS[0]!)
  await until('it is gone', async () => (await troubles(next)).length === 0)
  await next.stop()
})

test('no key, no password and no token stands in the log or in the database', async () => {
  const secrets = [client.key, signing.ec.pem, signing.rsa.pem].map((pem) => pem.split('\n')[2]!).concat(aws.secretAccessKey, signedBody.key)
  const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  expect(tables.length).toBeGreaterThan(50)
  const rows = await Promise.all(tables.map(({ schema, name }) => t.owner.unsafe(`select row_to_json(one)::text as row from "${schema}"."${name}" one`)))
  const all = JSON.stringify([t.lines, rows])
  expect(all).toContain('W-certificate')
  for (const secret of secrets) expect(all.includes(secret)).toBe(false)
  // a token that was signed or given begins like this
  expect(/eyJhbGciOi|Bearer [\w.-]{20}/.exec(all)).toBeNull()
})
