/** Programs and people come to our agents with a token of the company's sign-in service, over A2A (OPN-4). */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { deactivatePerson, giveRole, putPerson, setOfferCallers } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { JWTPayload } from 'jose'
import { ALL_ON } from './all-parts.ts'
import { ASKED, type AskedWorld, askedWorld, callerKey, serve } from './asked-world.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'
import { SECRET, strangeKey, TokenService } from './token-service.ts'

setDefaultTimeout(60_000)

let service: TokenService
let w: AskedWorld
let ada: TestCaller
/** Sam starts workflows by hand, and Lena is asked by them. */
let sam: TestCaller
let lena: TestCaller
/** She is asked too, and reads the values of cases. */
let olga: TestCaller
/** The program "shop", as the sign-in service knows it. */
let shop: string

/** `asks` once more, that ends without a result and says so with the words of whoever was asked. */
const DENIES = Object.fromEntries(Object.entries(ASKED).filter(([path]) => /\basks\b/.test(path))
  .map(([path, text]) => [path.replace('asks', 'denies'), text.replaceAll('asks', 'denies').replace('result: taken }', 'result: refused, state: failed, message: "No: ${steps.sure.output.note}" }')]))

const SERVED = ['tells', 'asks', 'waits', 'inner', 'counter', 'denies']

const KEYS = '/api/v1/areas/finance/access-keys'
const addClient = async (id: string, more: object = {}) => await call(w.program, ada, 'POST', KEYS, { name: `The program ${id}`, role: 'caller', client: { id }, endsAt: new Date(Date.now() + 86_400_000).toISOString(), ...more })
const as = (token: string): TestCaller => ({ id: 'token', headers: { authorization: `Bearer ${token}` } })
const forPerson = async ({ id }: TestCaller, client?: string, more?: JWTPayload) => as(await service.personToken(id, client, more))

beforeAll(async () => {
  service = await TokenService.start()
  w = await askedWorld(service.settings, { ...ASKED, ...DENIES, ...workflow({ id: 'counter', triggers: '- { id: by-hand, kind: manual, open_to: [role:shop-floor] }' }) })
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  sam = await addPerson(w.program, 'Sam', { finance: ['shop-floor'] })
  lena = await addPerson(w.program, 'Lena', { finance: ['finance-lead', 'shop-floor'] })
  olga = await addPerson(w.program, 'Olga', { finance: ['finance-lead', 'operator'] })
  const { status, body } = await addClient('shop')
  expect([status, body.key]).toEqual([201, null])
  shop = body.id
  await serve(w.program, SERVED, [{ id: shop, headers: {} }])
})
afterAll(async () => {
  await w?.drop()
  await service?.stop()
})
beforeEach(() => {
  service.isAway = false
})

const message = (data: unknown, more: object = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data }], ...more })
async function rpc(who: TestCaller, address: string, method: string, params: unknown = {}): Promise<{ status: number; result?: any; error?: any }> {
  const { status, body } = await call(w.program, who, 'POST', `/a2a/finance/${address}`, { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0' })
  return { status, result: body.result, error: body.error }
}
const send = (who: TestCaller, address: string, given: object, configuration?: object) => rpc(who, address, 'SendMessage', { message: given, ...(configuration && { configuration }) })
/** 200, or the status with the words. */
const comesIn = async (token: string): Promise<unknown> => {
  const { status, error } = await rpc(as(token), 'tells', 'ListTasks')
  return status === 200 ? 200 : [status, error.message]
}

describe('a program of the sign-in service', () => {
  test('finds in the card where it gets its token, and everything of the protocol holds for it', async () => {
    const { body: card } = await call(w.program, as('none'), 'GET', '/a2a/finance/tells/.well-known/agent-card.json')
    expect(card.securitySchemes).toMatchObject({
      key: { httpAuthSecurityScheme: { scheme: 'Bearer' } }, program: { oauth2SecurityScheme: { flows: { clientCredentials: { tokenUrl: `${service.issuer}/token`, scopes: { 'agents.ask': expect.any(String) } } } } },
      person: { openIdConnectSecurityScheme: { openIdConnectUrl: `${service.issuer}/.well-known/openid-configuration` } },
    })
    expect(card.securityRequirements).toEqual([{ schemes: { key: { list: ['ask'] } } }, { schemes: { program: { list: ['agents.ask'] } } }, { schemes: { person: { list: ['agents.ask'] } } }])
    const other = await callerKey(w.program)
    await serve(w.program, ['tells'], [{ id: shop, headers: {} }, other])
    const result = await w.other('caller_checks', { card: w.cardAt('tells'), sign_in: { client_id: 'shop', client_secret: SECRET }, other_sign_in: { token: other.headers.authorization!.slice(7) }, finishes: { data: { order: 'A-1', note: 'Sent back' } } })
    expect(result.rules.filter(({ ok }: any) => ok !== true)).toEqual([])
  })

  test('starts a run that is written down as its own', async () => {
    const { result: { task } } = await send(as(await service.token()), 'tells', message({ order: 'P-1', note: 'x' }))
    const { startedBy, access } = (await call(w.program, await addPerson(w.program, 'Olga', { finance: ['operator'] }), 'GET', `/api/v1/areas/finance/runs/${task.id}`)).body
    expect(JSON.stringify([startedBy, access])).toContain(shop)
  })

  test('is not here before an administrator has added it, and not any more when it is taken back', async () => {
    const token = await service.token({ sub: 'carrier', client_id: 'carrier' })
    const unknown = [401, 'The sign-in service knows this program, and no administrator of the area has added it here.']
    expect(await comesIn(token)).toEqual(unknown)
    const { body: { id } } = await addClient('carrier')
    expect(await comesIn(token)).toEqual([403, 'This program may not ask this agent. An administrator of the area can allow it.'])
    await serve(w.program, ['tells'], [{ id: shop, headers: {} }, { id, headers: {} }])
    expect(await comesIn(token)).toBe(200)
    expect(await addClient('carrier')).toMatchObject({ status: 409, body: { error: { reason: 'there_already' } } })
    expect((await call(w.program, ada, 'DELETE', `${KEYS}/${id}`)).status).toBe(204)
    expect(await comesIn(token)).toEqual(unknown)
    // the same name again is another program, which nobody has allowed anything
    const again = await addClient('carrier')
    expect([again.status, again.body.id === id]).toEqual([201, false])
    expect((await comesIn(token) as unknown[])[0]).toBe(403)
    const { body: { keys } } = await call(w.program, ada, 'GET', KEYS)
    expect(keys.filter((one: any) => one.clientId === 'carrier').map(({ start, role, revokedAt }: any) => [start, role, revokedAt !== null])).toEqual([['', 'caller', false], ['', 'caller', true]])
    const events = await w.t.owner`select details from area_events where area_id = 'finance' and type = 'key.created' and details::text like '%carrier%'`
    expect(events).toHaveLength(2)
  })

  test('two who add the same one at once add one', async () => {
    const both = await Promise.all([addClient('twice'), addClient('twice'), addClient('twice')])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409, 409])
  })

  test.each<[string, object, string]>([
    ['another role', { role: 'operator' }, 'client'],
    ['an empty name', { client: { id: '' } }, 'client.id'],
    ['a name with a blank', { client: { id: 'the shop' } }, 'client.id'],
    ['one that is too long', { client: { id: 'x'.repeat(301) } }, 'client.id'],
    ['more than its name', { client: { id: 'x', secret: 'y' } }, 'client'],
  ])('is not added with %s', async (_, more, field) => {
    const { status, body } = await addClient('new', more)
    expect([status, body.error.fields.map((one: any) => one.field)]).toEqual([400, [field]])
  })

  // what the services write into the token of a program that comes for itself
  test.each<[string, JWTPayload]>([
    ['RFC 9068', {}],
    ['Okta', { client_id: undefined, cid: 'shop', sub: 'shop', scp: ['agents.ask'] }],
    ['Auth0', { client_id: undefined, azp: 'shop', sub: 'shop@clients', gty: 'client-credentials' }],
    ['Entra ID', { client_id: undefined, azp: 'shop', sub: 'f3a1', oid: 'f3a1', tid: 'tenant', roles: ['Agents.Ask'], ver: '2.0' }],
    ['Entra ID with idtyp', { client_id: undefined, appid: 'shop', sub: 'f3a1', oid: 'f3a1', idtyp: 'app' }],
    ['Keycloak', { client_id: undefined, azp: 'shop', sub: 'd1f0', typ: 'Bearer', preferred_username: 'service-account-shop' }],
  ])('comes in as %s has it', async (_, claims) => {
    expect(await comesIn(await service.token(claims, { header: { typ: 'JWT' } }))).toBe(200)
  })

  test('what does not say clearly that a program came for itself counts as the token of a person, who has to be known', async () => {
    const unknown = [403, 'The person of this token has never signed in here, or does not work here any more. They sign in to this Runtime in a browser once.']
    for (const claims of [
      { client_id: undefined, azp: 'shop', sub: 'd1f0' },
      // somebody with an account of this name, who has a session
      { client_id: undefined, azp: 'shop', sub: 'd1f0', preferred_username: 'service-account-shop', sid: 'a session' },
      { client_id: undefined, azp: 'shop', sub: 'd1f0', preferred_username: 'service-account-other' },
      { client_id: undefined, azp: 'shop', sub: 'f3a1', oid: 'f3a1', scp: 'agents.ask' },
      { client_id: undefined, azp: 'shop', sub: 'other@clients' },
    ]) expect(await comesIn(await service.token(claims))).toEqual(unknown)
  })
})

describe('a token that does not hold', () => {
  test('leads nowhere, and what is said about it holds nothing of it', async () => {
    const good = await service.token()
    const [head, body, signature] = good.split('.') as [string, string, string]
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${body}.`
    const changed = `${head}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), sub: 'root', client_id: 'root' })).toString('base64url')}.${signature}`
    const wrong: Record<string, string> = {
      'no signature': none, 'none at all': `${none}x`, 'changed on the way': changed,
      'another audience': await service.token({ aud: 'https://other.acme.test' }),
      'the audience of the sign-in in a browser': await service.token({ aud: 'agents' }),
      'another issuer': await service.token({ iss: 'https://sign-in.fabrikam.test' }),
      'over since a while': await service.token({ iat: 1, exp: 100 }),
      'not yet': await service.token({ nbf: Math.floor(Date.now() / 1000) + 3600 }),
      'no end': await service.token({ exp: undefined }),
      'a key of somebody else': await service.token({}, { key: await strangeKey() }),
      'a key of somebody else under the name of the right one': await service.token({}, { key: { ...(await strangeKey()), kid: JSON.parse(Buffer.from(head, 'base64url').toString()).kid } }),
      'about who signed in': await service.token({ nonce: 'n' }, { header: { typ: 'JWT' } }),
      'about who signed in, as Keycloak says it': await service.token({ typ: 'ID' }, { header: { typ: 'JWT' } }),
      'to renew others': await service.token({ typ: 'Refresh' }, { header: { typ: 'JWT' } }),
      'that ends a session': await service.token({}, { header: { typ: 'logout+jwt' } }),
      'with a proof that is not looked at here': await service.token({ cnf: { jkt: 'x' } }),
      'for no program': await service.token({ client_id: undefined }),
      'for nobody': await service.token({ sub: undefined }),
    }
    const refusals = new Map<string, unknown>()
    for (const [name, token] of Object.entries(wrong)) refusals.set(name, await comesIn(token))
    expect([...refusals].filter(([, said]) => !Array.isArray(said) || said[0] !== 401)).toEqual([])
    for (const [name, token] of Object.entries(wrong)) expect([name, token.split('.').some((part) => part !== '' && String((refusals.get(name) as unknown[])[1]).includes(part))]).toEqual([name, false])
    expect(await comesIn(good)).toBe(200)
    const lines = JSON.stringify(w.t.lines)
    for (const token of [good, ...Object.values(wrong)]) expect(lines.includes(token.split('.')[1]!)).toBe(false)
  })

  test('is taken nowhere else in the API', async () => {
    const token = as(await service.token())
    for (const path of ['/api/v1/me', '/api/v1/areas/finance/runs', KEYS]) expect((await call(w.program, token, 'GET', path)).status).toBe(401)
  })

  test('with a key that nobody knows does not make this Runtime ask the service again and again', async () => {
    expect(await comesIn(await service.token())).toBe(200)
    service.asked.length = 0
    for (let one = 0; one < 5; one++) expect((await comesIn(await service.token({}, { key: await strangeKey() })) as unknown[])[0]).toBe(401)
    expect(service.asked.filter((path) => path === 'keys').length).toBeLessThanOrEqual(1)
  })
})

describe('in the name of a person', () => {
  test('it starts what this person may start, and the run is theirs', async () => {
    const { result: { task } } = await send(await forPerson(sam), 'tells', message({ order: 'S-1', note: 'x' }))
    expect(task.status.state).toBe('TASK_STATE_COMPLETED')
    const { body: run } = await call(w.program, sam, 'GET', `/api/v1/areas/finance/runs/${task.id}`)
    expect(run.startedBy).toMatchObject({ kind: 'person', id: sam.id })
    // somebody without the role starts nothing here, as on the page
    const vera = await addPerson(w.program, 'Vera', { finance: ['auditor'] })
    expect((await send(await forPerson(vera), 'tells', message({ order: 'S-2', note: 'x' }))).error).toMatchObject({ message: 'This person may not start "Take back an order".' })
  })

  test('it starts what only people start, which no program does for itself', async () => {
    const alone = await send(as(await service.token()), 'counter', message({ order: 'C-1' }))
    expect([alone.status, alone.error.message]).toEqual([403, '"Take back an order" is only started by people. Come with a token of the sign-in service that was made for a person.'])
    expect((await send(await forPerson(sam), 'counter', message({ order: 'C-1' }))).result.task.status.state).toBe('TASK_STATE_COMPLETED')
    // with the part "For programs" a key that a person made is a way too
    const ways = [...(ALL_ON ? [{ schemes: { key: { list: ['ask'] } } }] : []), { schemes: { person: { list: ['agents.ask'] } } }]
    expect((await call(w.program, NOBODY, 'GET', '/a2a/finance/counter/.well-known/agent-card.json')).body.securityRequirements).toEqual(ways)
  })

  test('nobody sees the tasks of another person, nor the program those of a person', async () => {
    const { result: { task } } = await send(await forPerson(sam), 'tells', message({ order: 'S-3', note: 'x' }))
    for (const who of [await forPerson(lena), as(await service.token())]) {
      expect((await rpc(who, 'tells', 'GetTask', { id: task.id })).error).toMatchObject({ code: -32001 })
      expect((await rpc(who, 'tells', 'ListTasks')).result.tasks.map(({ id }: any) => id)).not.toContain(task.id)
    }
    expect((await rpc(await forPerson(sam), 'tells', 'GetTask', { id: task.id })).result.id).toBe(task.id)
  })

  test('whoever is asked by the run answers there, and nobody else does', async () => {
    const hers = await forPerson(lena)
    const { result: { task } } = await send(hers, 'asks', message({ order: 'S-4' }))
    expect(task.status).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED', message: { parts: [{ text: expect.stringContaining('Take back S-4?') }, { data: { title: 'Is it sure?', form: { required: ['note'] } } }] } })
    expect((await rpc(hers, 'asks', 'ListTasks', { status: 'TASK_STATE_INPUT_REQUIRED' })).result.tasks.map(({ id }: any) => id)).toEqual([task.id])
    const wrong = await send(hers, 'asks', message({ other: 'Yes' }, { taskId: task.id }))
    expect(wrong.error.code).toBe(-32602)
    const given = message({ note: 'She saw it.' }, { taskId: task.id, contextId: task.contextId })
    const { result: { task: over } } = await send(hers, 'asks', given)
    // her roles let her answer, and not read the values of cases: as on the page
    expect(over).toMatchObject({ id: task.id, status: { state: 'TASK_STATE_COMPLETED', message: { parts: [{ text: 'It has a result, and this caller may not read the values of this case. Whoever looks after it here can.' }] } } })
    expect(over.artifacts).toBeUndefined()
    // the same message once more answers nothing twice
    expect((await send(hers, 'asks', given)).result.task.status.state).toBe('TASK_STATE_COMPLETED')
    // Sam started his own, and is not the one who is asked
    const his = (await send(await forPerson(sam), 'asks', message({ order: 'S-5' }), { returnImmediately: true })).result.task
    await until('somebody is asked', async () => (await rpc(await forPerson(sam), 'asks', 'GetTask', { id: his.id })).result.status.message !== undefined)
    expect((await rpc(await forPerson(sam), 'asks', 'GetTask', { id: his.id })).result.status.state).toBe('TASK_STATE_WORKING')
    expect((await send(await forPerson(sam), 'asks', message({ note: 'I say so' }, { taskId: his.id }))).error).toMatchObject({ code: -32004 })
  })

  test('whoever reads what is asked and is not asked themselves sees that the run waits, and nothing to answer', async () => {
    const his = await forPerson(await addPerson(w.program, 'Otto', { finance: ['operator', 'shop-floor'] }))
    const { result: { task } } = await send(his, 'asks', message({ order: 'S-30' }), { returnImmediately: true })
    const now = async () => (await rpc(his, 'asks', 'GetTask', { id: task.id })).result.status
    await until('somebody is asked', async () => (await now()).message !== undefined)
    expect(await now()).toMatchObject({ state: 'TASK_STATE_WORKING', message: { parts: [{ text: 'It waits for the answer of a person here.' }] } })
    expect((await rpc(his, 'asks', 'ListTasks', { status: 'TASK_STATE_INPUT_REQUIRED' })).result.tasks).toEqual([])
  })

  test('why the work ended without a result is told to whoever may read the values, and to nobody else', async () => {
    const said = async (who: TestCaller, order: string): Promise<string> => {
      const token = await forPerson(who)
      const { id } = (await send(token, 'denies', message({ order }))).result.task
      const { result: { task } } = await send(token, 'denies', message({ note: 'It was worn.' }, { taskId: id }))
      expect(task.status.state).toBe('TASK_STATE_FAILED')
      return task.status.message.parts[0].text
    }
    expect(await said(lena, 'S-31')).toBe('The work ended without a result. The people who look after it here can see why.')
    expect(await said(olga, 'S-32')).toBe('No: It was worn.')
  })

  test('the same number of a message through another program is another message', async () => {
    const twin = await addClient('twin')
    await w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'tells', [shop, twin.body.id]))
    const one = message({ order: 'S-33', note: 'x' })
    const { result: { task } } = await send(await forPerson(sam), 'tells', one)
    const other = await send(await forPerson(sam, 'twin'), 'tells', one)
    expect([other.error, other.result?.task.status.state]).toEqual([undefined, 'TASK_STATE_COMPLETED'])
    expect(other.result.task.id).not.toBe(task.id)
    expect((await send(await forPerson(sam), 'tells', one)).result.task.id).toBe(task.id)
  })

  test('the same answer many times at once is one answer, and every one of them is told so', async () => {
    const hers = await forPerson(lena)
    const said = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from decisions where person_id = ${lena.id}`)[0].n
    const before = await said()
    for (const [address, order] of [['asks', 'S-8'], ['inner', 'S-9']] as const) {
      const { result: { task } } = await send(hers, address, message({ order }))
      expect([address, task.status.state]).toEqual([address, 'TASK_STATE_INPUT_REQUIRED'])
      const given = message({ note: 'She saw it.' }, { taskId: task.id })
      const answers = await Promise.all(Array.from({ length: 8 }, () => send(hers, address, given)))
      expect(answers.map(({ result, error }) => error?.message ?? result.task.status.state)).toEqual(Array(8).fill('TASK_STATE_COMPLETED'))
      // another message comes too late
      expect((await send(hers, address, message({ note: 'She saw it.' }, { taskId: task.id }))).error).toMatchObject({ code: -32004, message: 'This task is over, and takes no message any more. Send one without a taskId to begin another task.' })
    }
    expect(await said()).toBe(before + 2)
  })

  test('of two different answers at once one counts, and the other is told that somebody was faster', async () => {
    const hers = await forPerson(lena)
    for (let round = 0; round < 5; round++) {
      const { result: { task } } = await send(hers, 'asks', message({ order: `S-1${round}` }))
      const answers = await Promise.all(['Yes.', 'No.', 'Perhaps.'].map((note) => send(hers, 'asks', message({ note }, { taskId: task.id }))))
      expect(answers.filter(({ result }) => result?.task.status.state === 'TASK_STATE_COMPLETED')).toHaveLength(1)
      for (const { error } of answers) if (error) expect([error.code, error.message]).toEqual([-32004, expect.stringMatching(/^(Somebody was faster: |This task is over, |This task does not ask you )/)])
    }
  })

  test('a program for itself is asked nothing, so its list of what waits for it is empty', async () => {
    const program = as(await service.token())
    const { result: { task } } = await send(program, 'asks', message({ order: 'S-20' }), { returnImmediately: true })
    await until('somebody is asked', async () => (await rpc(program, 'asks', 'GetTask', { id: task.id })).result.status.message !== undefined)
    expect((await rpc(program, 'asks', 'ListTasks', { status: 'TASK_STATE_INPUT_REQUIRED' })).result).toMatchObject({ tasks: [], totalSize: 0, nextPageToken: '' })
    expect((await rpc(program, 'asks', 'ListTasks', { status: 'TASK_STATE_WORKING' })).result.tasks.map(({ id }: any) => id)).toContain(task.id)
  })

  test('whoever may read the values of cases gets the result too', async () => {
    const hers = await forPerson(olga)
    const { result: { task } } = await send(hers, 'asks', message({ order: 'S-7' }))
    const { result: { task: over } } = await send(hers, 'asks', message({ note: 'She saw it.' }, { taskId: task.id }))
    expect(over).toMatchObject({ id: task.id, status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ parts: [{ text: 'She saw it.' }, { data: { why: 'She saw it.' } }] }] })
  })

  test('what a message says about a person proves nothing', async () => {
    const claims = message({ order: 'S-6' }, { metadata: { user: lena.id, on_behalf_of: `${lena.id}@acme.test` } })
    const program = as(await service.token())
    const { result: { task } } = await send(program, 'asks', claims, { returnImmediately: true })
    await until('somebody is asked', async () => (await rpc(program, 'asks', 'GetTask', { id: task.id })).result.status.message !== undefined)
    expect((await rpc(program, 'asks', 'GetTask', { id: task.id })).result.status.state).toBe('TASK_STATE_WORKING')
    expect((await send(program, 'asks', message({ note: 'I am Lena.' }, { taskId: task.id }))).error).toMatchObject({ code: -32004 })
  })

  test('whoever does not work here any more asks for nothing, and neither does somebody who was never here', async () => {
    const gone = await addPerson(w.program, 'Gus', { finance: ['shop-floor'] })
    const his = await forPerson(gone)
    expect((await rpc(his, 'tells', 'ListTasks')).status).toBe(200)
    await w.program.runtime.store.asAdministrator((tx) => deactivatePerson(tx, gone.id, new Date()))
    const left = await rpc(his, 'tells', 'ListTasks')
    expect([left.status, left.error.message]).toEqual([403, 'The person of this token has never signed in here, or does not work here any more. They sign in to this Runtime in a browser once.'])
    expect((await rpc(as(await service.personToken('nobody')), 'tells', 'ListTasks')).status).toBe(403)
    // the person is known, and the program is not
    expect((await rpc(await forPerson(sam, 'stranger'), 'tells', 'ListTasks')).status).toBe(401)
  })

  test('somebody is known by their number in the directory of the company too, and only when the service speaks for it', async () => {
    const at = new Date()
    await w.program.runtime.store.asAdministrator((tx) => putPerson(tx, { id: 'eve', issuer: service.issuer, subject: 'eve-at-the-browser', email: null, name: 'Eve', directoryId: 'issuer/0e1e', at }))
    const known = await service.personToken('eve-at-the-api', 'shop', { tid: 'issuer', oid: '0E1E', scp: 'agents.ask' })
    // she is known, and has no role in this area: as on the pages, there is nothing here for her
    expect(await comesIn(known)).toEqual([403, 'The person of this token has no role in this area.'])
    const cards = async (who: TestCaller) => (await call(w.program, who, 'GET', '/a2a/finance/agents')).body.agents.length
    expect([await cards(as(known)), await cards(await forPerson(lena))]).toEqual([0, SERVED.length])
    await w.program.runtime.store.inArea('finance', (tx) => giveRole(tx, { personId: 'eve', role: 'shop-floor', by: 'test', at }))
    expect(await comesIn(known)).toBe(200)
    expect((await comesIn(await service.personToken('eve-at-the-api', 'shop', { tid: 'other', oid: '0E1E', scp: 'agents.ask' })) as unknown[])[0]).toBe(403)
  })
})

test('the same sign-in service at another address: its programs and its people are known by the numbers of before', async () => {
  const signIn = w.program.runtime.settings.signIn!
  const { issuer } = signIn
  const token = await service.personToken(sam.id, 'before')
  expect(((await comesIn(token)) as unknown[])[0]).toBe(401)
  // the program was added, and Sam was here last, while the service had its address of before
  signIn.issuer = 'https://login.before.example.com'
  expect((await addClient('before')).status).toBe(201)
  await w.program.runtime.store.asAdministrator((tx) => putPerson(tx, { id: 'sara', issuer: signIn.issuer, subject: 'sara', email: null, name: 'Sara', at: new Date() }))
  signIn.issuer = issuer
  const sara = await service.personToken('sara', 'shop')
  const ofSara = async () => (await call(w.program, as(sara), 'GET', '/a2a/finance/agents')).status
  try {
    expect([((await comesIn(token)) as unknown[])[0], await ofSara()]).toEqual([401, 403])
    // found by the address, people have other numbers now, and so have programs
    signIn.formerly = [{ issuer: 'https://login.before.example.com', people: 'address', until: new Date(Date.now() + 86_400_000) }]
    expect(((await comesIn(token)) as unknown[])[0]).toBe(401)
    signIn.formerly = [{ issuer: 'https://login.before.example.com', people: 'number' }]
    // it is known, and no administrator has let it ask this agent
    expect(await comesIn(token)).toEqual([403, 'This program may not ask this agent. An administrator of the area can allow it.'])
    expect(await ofSara()).toBe(200)
  } finally {
    signIn.formerly = null
  }
})

describe('the sign-in service', () => {
  test('a line ends with the token that opened it', async () => {
    // a minute is given to clocks that differ
    expect(await comesIn(await service.token({}, { lastsS: -50 }))).toBe(200)
    expect((await comesIn(await service.token({}, { lastsS: -70 })) as unknown[])[0]).toBe(401)
    const began = Date.now()
    const response = await fetch(w.at('waits') + '/message:stream', { method: 'POST', headers: { authorization: `Bearer ${await service.token({}, { lastsS: -57 })}`, 'a2a-version': '1.0', 'content-type': 'application/json' }, body: JSON.stringify({ message: message({ order: 'L-1' }) }) })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('"task"')
    expect(Date.now() - began).toBeLessThan(20_000)
  })

  test('is asked for its keys once, and another key counts as soon as it signs', async () => {
    const another = await w.start()
    const list = async (token: string) => (await call(another, as(token), 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} }, { 'a2a-version': '1.0' })).status
    expect(await list(await service.token())).toBe(200)
    service.asked.length = 0
    for (let one = 0; one < 5; one++) expect(await list(await service.token())).toBe(200)
    expect(service.asked).toEqual([])
    await service.changeKey()
    expect(await list(await service.token())).toBe(200)
    // it is away: whoever has a token that can be checked goes on
    service.isAway = true
    expect(await list(await service.token())).toBe(200)
  })

  test('that never answered lets nobody in who comes with a token, says so, and keys go on', async () => {
    service.isAway = true
    const another = await w.start()
    const { status, headers } = await call(another, as(await service.token()), 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} }, { 'a2a-version': '1.0' })
    expect([status, headers.get('retry-after')]).toEqual([503, '10'])
    const { status: seen, body: card } = await call(another, as('none'), 'GET', '/a2a/finance/tells/.well-known/agent-card.json')
    expect([seen, Object.keys(card.securitySchemes)]).toEqual([200, ['key']])
    const partner = await callerKey(another)
    await serve(another, ['tells'], [{ id: shop, headers: {} }, partner])
    expect((await call(another, partner, 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method: 'ListTasks', params: {} }, { 'a2a-version': '1.0' })).status).toBe(200)
  })
})

test('a Runtime whose settings do not name it takes no token and adds no program', async () => {
  service.isAway = false
  const other = await w.start({}, (text) => text.replace(/^ {2}programs: .*\n/m, ''))
  try {
    const { status, body } = await call(other, ada, 'POST', KEYS, { name: 'x', role: 'caller', client: { id: 'shop' }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect([status, body.error.fields[0].field]).toEqual([400, 'client'])
    expect((await call(other, as(await service.token()), 'GET', '/a2a/finance/tells/tasks', undefined, { 'a2a-version': '1.0' })).status).toBe(401)
    const { body: card } = await call(other, as('none'), 'GET', '/a2a/finance/tells/.well-known/agent-card.json')
    expect([Object.keys(card.securitySchemes), card.securityRequirements]).toEqual([['key'], [{ schemes: { key: { list: ['ask'] } } }]])
  } finally {
    await other.stop()
  }
})
