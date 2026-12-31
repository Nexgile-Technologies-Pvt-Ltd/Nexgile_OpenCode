/**
 * A memory service of the company's own, through HTTP and with the parts of the program at work (REM-2, #2166): the check before it is connected, what
 * it may lack, and trying it again. What such a service can do wrong: packages/adk/src/cli/__tests__/check-memory.test.ts, and what the Runtime then
 * does: packages/agent-runtime/src/agent-memory/service/__tests__.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { madeUpOwnMemory, type MadeUpOwnOptions } from '@nexgile/agent-runtime/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

type Body = Record<string, unknown>
const PATH = '/api/v1/areas/finance/memory-service'
const DAY = 86_400_000
/** What the service does wrong now. */
const options: MadeUpOwnOptions = {}
const own = madeUpOwnMemory(options)
let t: TestInstallation
let program: Program
let ann: TestCaller
let adam: TestCaller

const finance = (more: string) => (text: string): string => withFeatures('memory', 'settings')(text).replace(/^( {2}finance:\n)/m, `$1${more}`)
const PARTS: NonNullable<Parameters<TestInstallation['start']>[0]>['parts'] = ({ memoryServices, areaSettingsPart }) => [areaSettingsPart, memoryServices]
beforeAll(async () => {
  await own.service.open()
  t = await createInstallation(finance('    connectionHosts: [127.0.0.1]\n'))
  program = await t.start({ parts: PARTS, fetch: undefined })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator', 'operator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await own.service.close()
})

const at = async (caller = ann) => (await call(program, caller, 'GET', PATH)).body
const changeNow = async (): Promise<number | null> => (await at()).offers.find(({ id }: { id: string }) => id === 'own').change
const connect = async (more: Body = {}) => call(program, adam, 'PUT', `${PATH}/own`, { address: own.service.url, key: { value: own.key }, textsLeaveTheNetwork: true, replaces: await changeNow(), reason: 'The memory of the whole company is there.', ...more })
const back = async () => call(program, adam, 'POST', '/api/v1/areas/finance/settings/memoryServices.own/back', { to: 0, replaces: await changeNow(), reason: 'It stays here.', knows: ['has_moved'] })
const again = (caller = adam) => call(program, caller, 'POST', `${PATH}/own/try`, {})
const keep = (texts: string[]) => {
  const { store, clock, content, settings } = program.runtime
  return fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', texts.map((text) => ({ package: 'refund', agent: 'helper', about: { field: 'customer_id', value: 'C-1' }, text, keepMs: 90 * DAY })))
}
async function become(state: string | null): Promise<any> {
  for (const last = Date.now() + 20_000; ; await Bun.sleep(50)) {
    const now = await at()
    if ((now.service?.state ?? null) === state) return now
    if (Date.now() > last) throw new Error(`It did not become so: ${JSON.stringify(now.service)}`)
  }
}
const shown = () => own.shown().map(({ text }) => text).toSorted()
const linesOf = (tried: { lines: Array<{ id: string; is: string }> }, is: string) => tried.lines.filter((line) => line.is === is).map(({ id }) => id)

beforeEach(async () => {
  for (const name of Object.keys(options)) delete options[name as keyof MadeUpOwnOptions]
  own.does.isFull = false
  own.service.fault = 'none'
  if ((await at()).service) {
    if ((await at()).service.state !== 'leaving') expect((await back()).status).toBe(200)
    await become(null)
  }
  await t.owner`delete from agent_memories where area_id = 'finance'`
  own.kept.clear()
}, 60_000)

test('is offered without a company behind it, checked, connected under the name of its host, tried again and brought back', async () => {
  await keep(['Has a dog.', 'Pays with an invoice.'])
  const offer = (await at()).offers.find(({ id }: { id: string }) => id === 'own')
  expect(offer).toMatchObject({ title: 'Own service', vendor: null, keyAt: null, needsAddress: true, mayLack: true, whyNot: null, promises: { owner: 'there', area: 'there', ownFacts: null } })
  const answer = await connect()
  expect([answer.status, answer.body]).toEqual([200, { state: 'connected', foundAfterMs: null }])
  const { service } = await become('used')
  const host = new URL(own.service.url).host
  expect(service).toMatchObject({ title: host, address: own.service.url, without: [], key: 'kept', isBroken: false, counts: { there: 2 }, tried: { problem: null, message: null, slowestMs: expect.any(Number) } })
  expect([linesOf(service.tried, 'ok').length, service.tried.lines.length]).toEqual([15, 15])
  // nothing of the check has stayed there, and the memory of the area is as it was
  expect([shown(), own.kept.size]).toEqual([['Has a dog.', 'Pays with an invoice.'], 2])
  const found = (await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=invoice')).body
  expect(found.entries.map(({ text }: { text: string }) => text)).toEqual(['Pays with an invoice.'])

  // somebody has changed something there
  options.takesAnyKey = true
  const tried = await again()
  expect([tried.status, tried.body.problem, linesOf(tried.body, 'wrong')]).toEqual([200, 'wrong', ['wrong_key', 'no_key']])
  expect(tried.body.message).toContain('must be 401')
  expect((await at()).service.tried).toEqual(tried.body)
  expect([shown(), (await at()).service.state]).toEqual([['Has a dog.', 'Pays with an invoice.'], 'used'])
  options.takesAnyKey = false
  // two presses are one trial
  const before = own.service.asked.length
  const one = await again()
  const ofOne = own.service.asked.length - before
  const [first, second] = await Promise.all([again(), again()])
  expect([one.body.problem, first!.body.at === second!.body.at]).toEqual([null, true])
  expect(own.service.asked.length - before - ofOne).toBeLessThan(ofOne * 1.5)
  expect((await again(ann)).status).toBe(403)

  // the key is in no answer, no event, no setting and no line of the log
  expect(JSON.stringify([await at(), tried.body, await t.owner`select details from area_events`, await t.owner`select value from area_settings`, await t.owner`select tried from memory_services`, await t.owner`select * from secrets`, t.lines])).not.toContain(own.key)
  expect((await back()).status).toBe(200)
  expect((await become(null)).last).toMatchObject({ title: host, deleted: 2, left: null })
  expect([shown(), (await at()).entries, (await again()).status]).toEqual([[], 2, 404])
}, 60_000)

test('one that mixes two owners is not taken: every mistake is named at once, and nothing leaves', async () => {
  await keep(['Has a dog.'])
  Object.assign(options, { mixesOwners: true, takesAnyKey: true })
  const before = own.service.asked.length
  const answer = await connect()
  expect([answer.status, answer.body.error.reason, answer.body.error.fields[0].field]).toEqual([400, 'wrong', 'address'])
  const lines = answer.body.error.fields.slice(1)
  expect(lines.map(({ field, code }: { field: string; code: string }) => `${field} ${code}`)).toEqual(['check.owners wrong', 'check.wrong_key wrong', 'check.no_key wrong'])
  expect(lines[0].message).toBe('"list" shows one owner an entry of another one')
  expect([(await at()).service, own.kept.size, JSON.stringify(own.service.asked.slice(before)).includes('Has a dog.')]).toEqual([null, 0, false])
}, 60_000)

test('a call that is missing is named before, and somebody says that it is fine; when it is there one day, it is used without giving the key again', async () => {
  await keep(['Has a dog.'])
  options.without = ['find', 'list', 'forget']
  const refused = await connect()
  expect([refused.status, refused.body.error.reason]).toEqual([400, 'lacks'])
  const lines: Array<{ field: string; code: string; message: string }> = refused.body.error.fields.slice(1)
  expect(lines.map(({ field, code }) => `${field} ${code}`)).toEqual(['check.find missing', 'check.list missing', 'check.forget missing', 'check.pages missing'])
  expect(lines[1]!.message).toContain('It does not see what somebody else adds there')
  // one that is not named yet is asked for again
  expect((await connect({ without: ['find'] })).body.error.fields[0].message).toBe('It does not have the call "list". The Runtime asks for each entry by its id. It does not see what somebody else adds there, so it cannot delete that with a person either. It does not have the call "forget". The Runtime deletes the entries of a person one by one.')
  for (const without of [['write'], ['find', 'find']]) expect((await connect({ without })).status).toBe(400)
  expect((await at()).service).toBeNull()

  expect((await connect({ without: ['find', 'list', 'forget'] })).status).toBe(200)
  const { service } = await become('used')
  expect(service).toMatchObject({ without: ['find', 'list', 'forget'], promises: { area: 'here' }, counts: { there: 1 } })
  expect((await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=dog')).body.entries).toHaveLength(1)

  delete options.without
  const withAll = await connect({ key: undefined })
  expect([withAll.status, withAll.body.state]).toEqual([200, 'connected'])
  expect((await at()).service).toMatchObject({ state: 'used', without: [], key: 'kept', promises: { area: 'there' } })
  // to another place the key that is kept here does not go
  const other = await connect({ key: undefined, address: 'https://127.0.0.1:1', without: ['find'] })
  expect([other.status, other.body.error.reason]).toEqual([409, 'in_use'])
}, 60_000)

test('without a key, at an address that the area does not allow, or where nobody answers, nothing is connected', async () => {
  for (const [more, reason, field] of [
    [{ key: undefined }, 'unusable', 'key'], [{ key: { value: 'schlüssel-1' } }, 'unusable', 'key'], [{ key: { value: 'another-one' } }, 'key', 'key'], [{ address: 'https://10.0.0.7' }, undefined, 'value.address'], [{ address: undefined }, undefined, 'value.address'],
    [{ address: 'http://127.0.0.1:1' }, 'away', 'address'], [{ textsLeaveTheNetwork: false }, undefined, 'textsLeaveTheNetwork'],
  ] as ReadonlyArray<readonly [Body, string | undefined, string]>) {
    const { status, body } = await connect(more)
    expect([more, status, body.error.fields?.[0]?.field]).toEqual([more, 400, field])
    if (reason !== undefined) expect(body.error.reason).toBe(reason)
  }
  own.service.fault = { status: 500, body: { message: own.key } }
  const broken = await connect()
  expect([broken.status, JSON.stringify(broken.body).includes(own.key)]).toEqual([400, false])
  expect((await at()).service).toBeNull()
}, 60_000)

test('with a certificate of the own authority of the company: it is reached when the settings of the Runtime name the authority, and the page says so when they do not', async () => {
  const { ca, server } = await testCertificates()
  const secure = Bun.serve({
    port: 0, hostname: 'localhost', tls: { key: server.key, cert: server.cert },
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const answer = await fetch(`${own.service.url}${pathname}${search}`, { method: request.method, headers: { authorization: request.headers.get('authorization') ?? '', 'content-type': 'application/json' }, body: request.body === null ? undefined : await request.text() })
      return new Response(await answer.text(), { status: answer.status, headers: { 'content-type': 'application/json' } })
    },
  })
  const address = `https://localhost:${secure.port}`
  const connected = async (network: string) => {
    const other = await createInstallation((text) => `${finance('    connectionHosts: [localhost]\n')(text)}${network}`)
    try {
      await Bun.write(`${other.folder}/ca.pem`, ca)
      const there = await other.start({ parts: PARTS, fetch: undefined })
      const admin = await addPerson(there, 'Ada', { finance: ['administrator'] })
      return await call(there, admin, 'PUT', `${PATH}/own`, { address, key: { value: own.key }, textsLeaveTheNetwork: true, replaces: null, reason: 'The memory of the whole company is there.' })
    } finally {
      await other.drop()
    }
  }
  try {
    const [refused, taken] = [await connected('network: { insideHosts: [localhost] }\n'), await connected('network: { insideHosts: [localhost], certificates: [./ca.pem] }\n')]
    expect([refused.status, refused.body.error.reason, refused.body.error.fields[0]]).toEqual([400, 'away', { field: 'address', message: expect.stringMatching(/^The certificate of this address is not trusted \([A-Z_]+\)\. For a company's own certificate authority, add its certificate to the settings of the network\.$/) }])
    expect([taken.status, taken.body]).toEqual([200, { state: 'connected', foundAfterMs: null }])
  } finally {
    await secure.stop(true)
  }
}, 60_000)
