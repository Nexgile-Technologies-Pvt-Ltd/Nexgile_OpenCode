/** Agents of other platforms are called back when a task of theirs changes (OPN-4). What an address may be and when a call is tried again is tested in packages/agent-runtime/src/programs. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { isSigned, Receiver } from '@nexgile/agent-runtime/programs/testing'
import { deactivatePerson, listCallBacks, setOfferCallers } from '@nexgile/agent-runtime/store'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { ASKED, type AskedWorld, askedWorld, callerKey, serve, tokenOf } from './asked-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'
import { TokenService } from './token-service.ts'

setDefaultTimeout(60_000)

let service: TokenService
let w: AskedWorld
let receiver: Receiver
/** A host that nobody has allowed. */
let stranger: Receiver
let ca: string
let ada: TestCaller
let lead: TestCaller
let partner: TestCaller
/** What the calls to the receiver are signed with, and its number in the list of the administrators. */
let secret: string
let host: string

const AREA = '/api/v1/areas/finance'
const OFFERS = ['tells', 'asks', 'waits', 'inner', 'says-much']
/** `tells`, with its note six times in the result. */
const MUCH = Object.fromEntries(Object.entries(ASKED).filter(([path]) => /\btells\b/.test(path))
  .map(([path, text]) => [path.replace('tells', 'says-much'), text.replaceAll('tells', 'says-much').replace('output: { told: "${input.note}"', `output: { ${[1, 2, 3, 4, 5, 6].map((n) => `told${n}: "\${input.note}"`).join(', ')}`)]))
const VERSION = { 'a2a-version': '1.0' }

beforeAll(async () => {
  const certificates = await testCertificates()
  ca = join(tmpdir(), `asked-${crypto.randomUUID()}.pem`)
  await writeFile(ca, certificates.ca)
  receiver = new Receiver(certificates.server)
  stranger = new Receiver(certificates.server)
  service = await TokenService.start()
  const withClasses = (text: string) => text.replace('  finance:\n', `  finance:\n    content: ${JSON.stringify({ classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }] }] })}\n`)
  w = await askedWorld((text) => `${withClasses(service.settings(text))}network: { insideHosts: [localhost], certificates: ["${ca}"] }\n`, { ...ASKED, ...MUCH }, ['a2a', 'files', 'programs', 'organization_rules'], certificates.server)
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  lead = await addPerson(w.program, 'Lena', { finance: ['finance-lead', 'operator'] })
  partner = await callerKey(w.program)
  await serve(w.program, OFFERS, [partner])
})
afterAll(async () => {
  await w?.drop()
  await Promise.all([receiver?.stop(), stranger?.stop(), service?.stop(), rm(ca, { force: true })])
})
beforeEach(() => {
  receiver.got.length = 0
  receiver.says = 200
})
afterEach(() => expect(stranger.got).toEqual([]))

const message = (data: unknown, more: object = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data }], ...more })
let orders = 0
const order = (more: object = {}) => ({ order: `C-${++orders}`, ...more })
const at = (path = 'back', where = receiver): string => where.address(path)
async function rpc(address: string, method: string, params: unknown, who = partner): Promise<{ result?: any; error?: any }> {
  const { body } = await call(w.program, who, 'POST', `/a2a/finance/${address}`, { jsonrpc: '2.0', id: 1, method, params }, VERSION)
  return { result: body.result, error: body.error }
}
const begin = (address: string, taskPushNotificationConfig: object, { who = partner, ...given }: { who?: TestCaller; note?: string } = {}) =>
  rpc(address, 'SendMessage', { message: message(order(given)), configuration: { returnImmediately: true, taskPushNotificationConfig } }, who)
/** The calls to one address of the receiver, as what stands in them. */
const heard = (path = 'back') => receiver.got.filter((one) => one.path === `/${path}`).map((got) => ({ ...got, task: (got.body as any).task }))
const states = (path = 'back') => heard(path).map(({ task }) => task.status.state)
const answer = async (run: string): Promise<void> => {
  let id: string | undefined
  await until('somebody is asked', async () => (id = (await call(w.program, lead, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.run === run)?.id) !== undefined)
  expect((await call(w.program, lead, 'POST', `${AREA}/questions/${id}/answer`, { answer: { note: 'It is broken.' } })).status).toBe(200)
}
const runsOf = async (): Promise<number> => ((await w.t.owner`select count(*)::int as n from runs`) as Array<{ n: number }>)[0]!.n
const violations = (error: any) => error.data.find((one: any) => one['@type'].endsWith('BadRequest'))?.fieldViolations

describe('an area that has allowed no host', () => {
  test('says so in its cards, calls nobody, and begins nothing for whoever wants to be called', async () => {
    const card = async () => (await call(w.program, partner, 'GET', '/a2a/finance/tells/.well-known/agent-card.json')).body
    expect((await card()).capabilities.pushNotifications).toBe(false)
    const before = await runsOf()
    expect((await begin('tells', { url: at() })).error).toMatchObject({ code: -32003, message: 'This agent calls no address back. Follow the task over an open line, or ask for it again.' })
    expect(await runsOf()).toBe(before)
    const { result: { task } } = await rpc('waits', 'SendMessage', { message: message(order()), configuration: { returnImmediately: true } })
    for (const [method, more] of [['CreateTaskPushNotificationConfig', { url: at() }], ['GetTaskPushNotificationConfig', { id: 'x' }], ['ListTaskPushNotificationConfigs', {}], ['DeleteTaskPushNotificationConfig', { id: 'x' }]] as const) {
      expect([method, (await rpc('waits', method, { taskId: task.id, ...more })).error?.code]).toEqual([method, -32003])
    }
    const { status, body } = await call(w.program, ada, 'POST', `${AREA}/webhooks/hosts`, { host: receiver.host, secret: null, reason: 'The carrier is called back.' })
    expect(status).toBe(201)
    secret = body.secret
    host = body.id
    expect((await card()).capabilities.pushNotifications).toBe(true)
  })
})

describe('the made-up platform, which holds everybody to the document', () => {
  test('is called back at its own address, in both ways, and finds nothing wrong', async () => {
    const { status, body: { id } } = await call(w.program, ada, 'POST', `${AREA}/webhooks/hosts`, { host: w.platformHost, secret: null, reason: 'The platform is called back.' })
    expect(status).toBe(201)
    const common = { card: w.cardAt('tells'), sign_in: { token: tokenOf(partner) } }
    const caller = () => w.apps.state('a2a').caller
    for (const binding of ['JSONRPC', 'HTTP+JSON']) {
      const { talk } = await w.other('caller_asks', { ...common, data: order({ note: 'Broken' }), binding, follow: 'call_back' })
      const calls = () => caller().call_backs.filter((one: any) => one.talk === talk)
      await until('the platform hears the end', () => calls().at(-1)?.state === 'TASK_STATE_COMPLETED')
      expect(calls().every(({ signed }: any) => signed)).toBe(true)
      expect(caller().talks.find((one: any) => one.id === talk).problems).toEqual([])
    }
    // with an address to call, the rules about these addresses are tried too
    const { rules } = await w.other('caller_checks', { ...common, finishes: { data: order({ note: 'Broken' }) } })
    expect(rules.filter(({ ok }: any) => ok !== true).map(({ rule, why }: any) => [rule, why])).toEqual([])
    expect(rules.filter(({ rule }: any) => rule === 'call_backs')).toHaveLength(2)
    expect((await call(w.program, ada, 'POST', `${AREA}/webhooks/${id}/remove`, { reason: 'It was a test.' })).status).toBeLessThan(300)
  })
})

describe('whoever wants to be called', () => {
  test('hears that somebody here is asked, and then of the end with the result, signed and with what they gave', async () => {
    const { result: { task } } = await begin('asks', { url: `${at()}?code=made-up-code`, token: 'made-up-token', authentication: { scheme: 'Bearer', credentials: 'made-up-credentials' } })
    await until('the first call is here', () => heard().length === 1)
    await answer(task.id)
    await until('the second call is here', () => heard().length === 2)
    const [waits, over] = heard() as [ReturnType<typeof heard>[number], ReturnType<typeof heard>[number]]
    expect(waits.task).toMatchObject({ id: task.id, contextId: task.contextId, status: { state: 'TASK_STATE_WORKING', message: { parts: [{ text: 'It waits for the answer of a person here.' }] } } })
    expect(over.task).toMatchObject({ id: task.id, contextId: task.contextId, status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ parts: [{ text: 'It is broken.' }, { data: { why: 'It is broken.' } }] }] })
    // the same as whoever asks for it gets
    expect(over.task).toEqual((await rpc('asks', 'GetTask', { id: task.id })).result)
    for (const got of [waits, over]) {
      expect(Object.keys(got.body)).toEqual(['task'])
      expect(isSigned(got, secret, new Date())).toBe('right')
      expect(got.query).toBe('?code=made-up-code')
      expect(['content-type', 'x-a2a-notification-token', 'authorization', 'user-agent'].map((name) => got.headers.get(name))).toEqual(['application/a2a+json', 'made-up-token', 'Bearer made-up-credentials', 'nexgile-agent-runtime'])
    }
    expect(waits.id).not.toBe(over.id)
  })

  test('hears only that something changed once the case has a class that may not leave (GRD-3): no question, no answer and no result', async () => {
    const { result: { task } } = await begin('asks', { url: at(), token: 'made-up-token' })
    await until('the first call is here', () => heard().length === 1)
    expect((await call(w.program, lead, 'POST', `${AREA}/runs/${task.id}/class`, { class: 'protected' })).status).toBe(200)
    await answer(task.id)
    await until('the second call is here', () => heard().length === 2)
    expect(heard()[1]!.body as unknown).toEqual({ statusUpdate: { taskId: task.id, contextId: task.contextId, status: { state: 'TASK_STATE_COMPLETED', timestamp: expect.any(String) } } })
  })

  test('hears of a task that is over at once, and one that was given nothing to be known by gets nothing of that kind', async () => {
    const { result: { task } } = await begin('tells', { url: at() }, { note: 'Broken' })
    await until('the call is here', () => heard().length === 1)
    const [one] = heard()
    expect(one!.task).toMatchObject({ id: task.id, status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ parts: [{ data: { told: 'Broken' } }] }] })
    expect([one!.headers.get('x-a2a-notification-token'), one!.headers.get('authorization')]).toEqual([null, null])
  })

  test('hears of what waits in a run that a step has started, and of no end but that of the task', async () => {
    const { result: { task } } = await begin('inner', { url: at() })
    await until('the first call is here', () => heard().length === 1)
    const inner = ((await w.t.owner`select id from runs where parent_run_id = ${task.id}`) as Array<{ id: string }>)[0]!.id
    await answer(inner)
    await until('the task is over', () => states().includes('TASK_STATE_COMPLETED'))
    expect(heard().map(({ task: { id } }) => id)).toEqual([task.id, task.id])
    expect(states()).toEqual(['TASK_STATE_WORKING', 'TASK_STATE_COMPLETED'])
  })

  test('hears that it was broken off', async () => {
    const { result: { task } } = await begin('waits', { url: at() })
    await rpc('waits', 'CancelTask', { id: task.id })
    await until('the call is here', () => heard().length === 1)
    expect(states()).toEqual(['TASK_STATE_CANCELED'])
  })

  test('gets a result of 200 KB with the call, and a longer one by asking for it: that call says only that the task is over', async () => {
    const note = 'ä'.repeat(100_000)
    const many = (await begin('tells', { url: at() }, { note })).result.task
    await until('the call is here', () => heard().length === 1)
    expect(heard()[0]!.task.artifacts[0].parts[0].data.told).toHaveLength(100_000)
    expect(heard()[0]!.task.id).toBe(many.id)
    const { result: { task: long } } = await begin('says-much', { url: at('long') }, { note })
    await until('the call is here', () => heard('long').length === 1)
    expect(heard('long')[0]!.body as unknown).toEqual({ statusUpdate: { taskId: long.id, contextId: long.contextId, status: { state: 'TASK_STATE_COMPLETED', timestamp: expect.any(String) } } })
    expect((await rpc('says-much', 'GetTask', { id: long.id })).result.artifacts[0].parts[0].data.told6).toBe(note)
  })

  test('may be a person, who hears that the task asks them', async () => {
    const { status, body } = await call(w.program, ada, 'POST', `${AREA}/access-keys`, { name: 'The shop', role: 'caller', client: { id: 'shop' }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect(status).toBe(201)
    await w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'asks', [partner.id, body.id]))
    const both = await addPerson(w.program, 'Olga', { finance: ['finance-lead', 'operator'] })
    const theirs = { id: 'token', headers: { authorization: `Bearer ${await service.personToken(both.id)}` } }
    const { result: { task } } = await begin('asks', { url: at() }, { who: theirs })
    await until('the call is here', () => heard().length === 1)
    expect(heard()[0]!.task.status).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED', message: { parts: [{}, { data: { title: 'Is it sure?' } }] } })
    expect((await rpc('asks', 'SendMessage', { message: message({ note: 'Yes.' }, { taskId: task.id }) }, theirs)).result.task.status.state).toBe('TASK_STATE_COMPLETED')
    await until('the end is here', () => heard().length === 2)
    // whoever has left hears nothing: what was theirs is nobody's any more
    const { result: { task: next } } = await begin('asks', { url: at('gone') }, { who: theirs })
    await until('the call is here', () => heard('gone').length === 1)
    await call(w.program, ada, 'DELETE', `${AREA}/people/${both.id}`)
    await answer(next.id)
    await until('nothing waits', async () => ((await w.t.owner`select 1 from webhook_calls where state = 'waits'`) as unknown[]).length === 0)
    await Bun.sleep(1_500)
    expect(heard('gone')).toHaveLength(1)
    // nor does whoever the sign-in service has taken out: the program is still allowed, and hears nothing in its own name
    const third = await addPerson(w.program, 'Omar', { finance: ['finance-lead', 'operator'] })
    const { result: { task: last } } = await begin('asks', { url: at('left-us') }, { who: { id: 'token', headers: { authorization: `Bearer ${await service.personToken(third.id)}` } } })
    await until('the call is here', () => heard('left-us').length === 1)
    await w.program.runtime.store.asAdministrator((tx) => deactivatePerson(tx, third.id, new Date()))
    await answer(last.id)
    await until('nothing waits', async () => ((await w.t.owner`select 1 from webhook_calls where task_run_id = ${last.id} and state = 'not_needed'`) as unknown[]).length === 1)
    expect(heard('left-us')).toHaveLength(1)
  })
})

describe('an address', () => {
  test.each<[string, (given: { url: string }) => object, string]>([
    ['at a host that nobody has allowed', () => ({ url: at('back', stranger) }), 'url'],
    ['without TLS', ({ url }) => ({ url: url.replace('https:', 'http:') }), 'url'],
    ['with a name and a password', ({ url }) => ({ url: url.replace('https://', 'https://user:word@') }), 'url'],
    ['with a mark of a page', ({ url }) => ({ url: `${url}#one` }), 'url'],
    ['that is none', () => ({ url: 'nowhere' }), 'url'],
    ['with a token of two lines', ({ url }) => ({ url, token: 'one\r\nx-other: two' }), 'token'],
    ['with a token that is too long', ({ url }) => ({ url, token: 'x'.repeat(4_001) }), 'token'],
    ['with a scheme that is none', ({ url }) => ({ url, authentication: { scheme: 'Bearer x', credentials: 'y' } }), 'authentication.scheme'],
    ['with credentials that no header can have', ({ url }) => ({ url, authentication: { scheme: 'Bearer', credentials: 'ключ' } }), 'authentication.credentials'],
    ['with a number that stands in no path', ({ url }) => ({ url, id: 'a/b' }), 'id'],
  ])('%s is refused by the name of its field, and nothing begins', async (_, change, field) => {
    const before = await runsOf()
    const wrong = await begin('tells', change({ url: at() }))
    expect(wrong.error.code).toBe(-32602)
    expect(violations(wrong.error).map((one: any) => one.field)).toEqual([`configuration.taskPushNotificationConfig.${field}`])
    expect(await runsOf()).toBe(before)
    const { result: { task } } = await rpc('waits', 'SendMessage', { message: message(order()), configuration: { returnImmediately: true } })
    const later = await rpc('waits', 'CreateTaskPushNotificationConfig', { taskId: task.id, ...change({ url: at() }) })
    expect([later.error.code, violations(later.error).map((one: any) => one.field)]).toEqual([-32602, [field]])
  })

  test('is named, read, listed and taken away in both ways, by whoever has the task and nobody else, and never shows its credentials', async () => {
    const { result: { task } } = await rpc('asks', 'SendMessage', { message: message(order()), configuration: { returnImmediately: true } })
    const made = await rpc('asks', 'CreateTaskPushNotificationConfig', { taskId: task.id, id: 'mine', url: `${at('one')}?code=1`, token: 'made-up-token', authentication: { scheme: 'Basic', credentials: 'made-up-credentials' } })
    const mine = { id: 'mine', taskId: task.id, url: `${at('one')}?code=1`, authentication: { scheme: 'Basic' } }
    expect(made.result).toEqual(mine)
    const rest = async (method: string, path: string, body?: object, who = partner) => {
      const { status, body: said } = await call(w.program, who, method, `/a2a/finance/asks/tasks/${task.id}/pushNotificationConfigs${path}`, body, VERSION)
      return [status, said]
    }
    expect(await rest('GET', '/mine')).toEqual([200, mine])
    const [status, second] = await rest('POST', '', { url: at('two') })
    expect([status, second]).toEqual([200, { id: expect.any(String), taskId: task.id, url: at('two') }])
    // the same once more, because its answer got lost, is the same one: otherwise each change would be told twice
    expect(await rest('POST', '', { url: at('two') })).toEqual([200, second])
    // with another thing to be known by it is another one
    const [, known] = await rest('POST', '', { url: at('two'), token: 'made-up-token' })
    expect((known as any).id).not.toBe((second as any).id)
    expect(await rest('POST', '', { url: at('two'), token: 'made-up-token' })).toEqual([200, known])
    expect(await rest('DELETE', `/${(known as any).id}`)).toEqual([200, {}])
    // the task that stands in the address counts, whatever the body says
    const elsewhere = (await begin('waits', { url: at() })).result.task.id
    const [, said] = await rest('POST', '', { id: 'said', taskId: elsewhere, url: at('two') })
    expect(said).toEqual({ id: 'said', taskId: task.id, url: at('two') })
    expect(await rest('DELETE', '/said')).toEqual([200, {}])
    expect((await rpc('asks', 'ListTaskPushNotificationConfigs', { taskId: task.id })).result).toEqual({ configs: [mine, second], nextPageToken: '' })
    // there is one page, and no other
    for (const [field, value] of [['pageSize', -1], ['pageToken', 'next']] as const) {
      const wrong = await rpc('asks', 'ListTaskPushNotificationConfigs', { taskId: task.id, [field]: value })
      expect([wrong.error.code, violations(wrong.error).map((one: any) => one.field)]).toEqual([-32602, [field]])
    }
    const other = await callerKey(w.program)
    await w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'asks', [partner.id, other.id]))
    for (const [method, more] of [['CreateTaskPushNotificationConfig', { url: at('other') }], ['GetTaskPushNotificationConfig', { id: 'mine' }], ['ListTaskPushNotificationConfigs', {}], ['DeleteTaskPushNotificationConfig', { id: 'mine' }]] as const) {
      expect([method, (await rpc('asks', method, { taskId: task.id, ...more }, other)).error?.code]).toEqual([method, -32001])
    }
    // the same name again is the same one, with its new address
    expect((await rest('POST', '', { id: 'mine', url: at('three') }))[1]).toEqual({ id: 'mine', taskId: task.id, url: at('three') })
    expect(await rest('DELETE', `/${(second as any).id}`)).toEqual([200, {}])
    expect(await rest('DELETE', `/${(second as any).id}`)).toEqual([200, {}])
    expect((await rest('GET', `/${(second as any).id}`))[0]).toBe(404)
    // nobody has given one a name that cannot be saved
    expect([(await rest('GET', '/a%00b'))[0], await rest('DELETE', '/a%00b')]).toEqual([404, [200, {}]])
    receiver.got.length = 0
    await answer(task.id)
    await until('the call is here', () => states('three').includes('TASK_STATE_COMPLETED'))
    expect(new Set(receiver.got.map(({ path }) => path))).toEqual(new Set(['/three']))
  })

  test('is one of ten of a task at most, and all ten hear of its end', async () => {
    const { result: { task } } = await rpc('waits', 'SendMessage', { message: message(order()), configuration: { returnImmediately: true } })
    const all = await Promise.all(Array.from({ length: 14 }, (_, n) => rpc('waits', 'CreateTaskPushNotificationConfig', { taskId: task.id, id: `n${n}`, url: at(`n${n}`) })))
    expect(all.filter(({ result }) => result)).toHaveLength(10)
    expect(all.find(({ error }) => error)!.error.message).toBe('A task calls 10 addresses at most. Take one away first.')
    await rpc('waits', 'CancelTask', { id: task.id })
    // a call of the test before can still be on its way
    const those = () => receiver.got.map(({ path }) => path).filter((path) => /^\/n\d+$/.test(path))
    await until('all have heard', () => those().length === 10)
    expect(new Set(those()).size).toBe(10)
  })

  test('stands in the database without what it is known by, and an administrator sees what became of its calls', async () => {
    const [token, credentials, code] = ['made-up-and-long-token', 'made-up-and-long-credentials', 'made-up-and-long-code']
    const { result: { task } } = await begin('tells', { url: `${at('kept')}?code=${code}`, token, authentication: { scheme: 'Bearer', credentials } })
    await until('the call is here', () => heard('kept').length === 1)
    const rows = JSON.stringify(await w.t.owner`select to_jsonb(b) from a2a_call_backs b where run_id = ${task.id}`)
    expect(rows).toContain('/kept')
    for (const word of [token, credentials, code]) for (const written of [word, Buffer.from(word).toString('hex')]) expect(rows).not.toContain(written)
    let calls: any
    await until('it stands in the list', async () => {
      calls = (await call(w.program, ada, 'GET', `${AREA}/webhook-calls?webhook=${host}`)).body
      return JSON.stringify(calls).includes(task.id)
    })
    for (const word of [token, credentials, code, secret]) expect(JSON.stringify([calls, w.t.lines])).not.toContain(word)
  })
})

describe('a receiver', () => {
  test('that cannot take a call gets it again, and the end after it', async () => {
    receiver.says = () => (receiver.got.length === 1 ? 503 : 200)
    const { result: { task } } = await begin('asks', { url: at('slow') })
    await until('the first try is here', () => heard('slow').length === 1)
    await answer(task.id)
    await until('all have come', () => states('slow').includes('TASK_STATE_COMPLETED') && heard('slow').length >= 3, 30_000)
    const [first, again, last] = heard('slow')
    expect(first!.id).toBe(again!.id)
    // one that comes late says nothing old
    expect([again!, last!].map(({ task: { status } }) => status.state)).toEqual(['TASK_STATE_COMPLETED', 'TASK_STATE_COMPLETED'])
    expect(last!.id).not.toBe(first!.id)
  })

  test('that says it is gone is not called again for this task, and the others at its host are', async () => {
    receiver.says = ({ path }) => (path === '/left' ? 410 : 200)
    const { result: { task } } = await begin('asks', { id: 'left', url: at('left') })
    await rpc('asks', 'CreateTaskPushNotificationConfig', { taskId: task.id, id: 'stays', url: at('stays') })
    await until('it has said so', async () => (await w.program.runtime.store.inArea('finance', (tx) => listCallBacks(tx, [task.id]))).find(({ id }) => id === 'left')!.isOff)
    await answer(task.id)
    await until('the other one hears', () => states('stays').includes('TASK_STATE_COMPLETED'))
    expect(heard('left')).toHaveLength(1)
    receiver.says = 200
    await begin('tells', { url: at('left') })
    await until('another task is told there', () => heard('left').length === 2)
  })

  const nothingMore = async (path: string, change: () => Promise<unknown>) => {
    const who = await callerKey(w.program)
    await w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'asks', [partner.id, who.id]))
    const { result: { task } } = await begin('asks', { url: at(path) }, { who })
    await until('the first call is here', () => heard(path).length === 1)
    ended = who.id
    await change()
    await answer(task.id)
    await until('nothing waits', async () => ((await w.t.owner`select 1 from webhook_calls where task_run_id = ${task.id} and state = 'not_needed'`) as unknown[]).length === 1)
    expect(heard(path)).toHaveLength(1)
  }
  let ended = ''
  test('hears nothing more when the key of its caller was taken back', () => nothingMore('key', async () => expect((await call(w.program, ada, 'DELETE', `${AREA}/access-keys/${ended}`)).status).toBe(204)))
  test('nor when the time of that key is over', () => nothingMore('time', () => w.t.owner`update access_keys set ends_at = created_at + interval '1 second' where id = ${ended}`))
  test('nor when its caller may not ask this agent any more', () => nothingMore('list', () => w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'asks', [partner.id]))))
  test('nor when the agent is switched off', async () => {
    await nothingMore('off', () => serve(w.program, ['asks'], [partner], { isOn: false }))
    await serve(w.program, ['asks'], [partner])
  })
})

test('when the host is not allowed any more, nobody there is called, and no new address is taken', async () => {
  const { result: { task } } = await begin('asks', { url: at('last') })
  await until('the first call is here', () => heard('last').length === 1)
  expect((await call(w.program, ada, 'POST', `${AREA}/webhooks/${host}/remove`, { reason: 'For a test' })).status).toBeLessThan(300)
  await answer(task.id)
  await until('it is over', async () => (await rpc('asks', 'GetTask', { id: task.id })).result.status.state === 'TASK_STATE_COMPLETED')
  await Bun.sleep(1_500)
  expect(heard('last')).toHaveLength(1)
  expect((await begin('tells', { url: at() })).error.code).toBe(-32003)
})
