/**
 * The tools of an MCP server as the memory of an area, through HTTP and with the parts of the program at work (REM-2, #2166): looking at them, joining
 * them, what is refused, and a server that is changed later. What such servers do otherwise, and the check:
 * packages/agent-runtime/src/agent-memory/service/mcp/__tests__.
 */
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { type MadeUpToolsMemory, madeUpToolsMemory, type MadeUpToolsOptions } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

type Body = Record<string, unknown>
type Joined = Record<string, { tool: string; digest: string; give: Body } & Body>
const PATH = '/api/v1/areas/finance/memory-service'
const DAY = 86_400_000
/** What the server does wrong now. */
const options: MadeUpToolsOptions = {}
const ledger = madeUpToolsMemory(options)
const facts = madeUpToolsMemory({ style: 'facts', header: 'X-Api-Key' })
let t: TestInstallation
let program: Program
let ann: TestCaller
let adam: TestCaller
let eve: TestCaller

const inFinance = (text: string): string => withFeatures('memory', 'settings', 'connections')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n    memory: { people: { customer_id: email } }\n')
const PARTS: NonNullable<Parameters<TestInstallation['start']>[0]>['parts'] = ({ memoryServices, areaSettingsPart }) => [areaSettingsPart, memoryServices]
beforeAll(async () => {
  for (const one of [ledger, facts]) await one.service.open()
  t = await createInstallation(inFinance)
  program = await t.start({ parts: PARTS, fetch: undefined })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator', 'operator'] })
  eve = await addPerson(program, 'Eve', { sales: ['administrator', 'operator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  for (const one of [ledger, facts]) await one.service.close()
})

const at = async (caller = ann) => (await call(program, caller, 'GET', PATH)).body
const changeNow = async (): Promise<number | null> => (await at()).offers.find(({ id }: { id: string }) => id === 'mcp').change
const where = (made: MadeUpToolsMemory): Body => {
  const { address, place } = made.setting({ isDirect: true })
  return { address, ...(place && { place }), key: { value: made.key } }
}
const hostOf = (made: MadeUpToolsMemory): string => new URL(made.setting({ isDirect: true }).address as string).host
const look = (made = ledger, more: Body = {}, caller = adam) => call(program, caller, 'POST', `${PATH}/mcp/tools`, { ...where(made), ...more })
const connect = async (made = ledger, more: Body = {}) => call(program, adam, 'PUT', `${PATH}/mcp`, { ...where(made), join: made.chosen(), textsLeaveTheNetwork: true, replaces: await changeNow(), reason: 'The memory of the whole company is there.', ...more })
const back = async () => call(program, adam, 'POST', '/api/v1/areas/finance/settings/memoryServices.mcp/back', { to: 0, replaces: await changeNow(), reason: 'It stays here.', knows: ['has_moved'] })
const again = () => call(program, adam, 'POST', `${PATH}/mcp/try`, {})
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
const shown = (made = ledger) => made.shown().map(({ text }) => text).toSorted()
/** What somebody has changed in the proposal. */
const changed = (change: (join: Joined) => void, made = ledger): Joined => {
  const join = made.chosen() as Joined
  change(join)
  return join
}

beforeEach(async () => {
  for (const name of Object.keys(options)) delete options[name as keyof MadeUpToolsOptions]
  if ((await at()).service) {
    if ((await at()).service.state !== 'leaving') expect((await back()).status).toBe(200)
    await become(null)
  }
  await t.owner`delete from agent_memories where area_id = 'finance'`
  for (const one of [ledger, facts]) one.kept.clear()
}, 60_000)

test('an administrator looks at the tools, joins them as proposed, and the memory goes there and comes back', async () => {
  await keep(['Has a dog.', 'Pays with an invoice.'])
  const offer = (await at()).offers.find(({ id }: { id: string }) => id === 'mcp')
  expect(offer).toMatchObject({ title: 'MCP server', vendor: null, keyAt: null, needsAddress: true, joins: true, mayLack: false, whyNot: null, fields: [{ name: 'header', optionalWith: ['key'] }], promises: { owner: 'here', area: 'here' } })
  expect((await at()).offers.filter(({ joins }: { joins: boolean }) => joins).length).toBe(1)

  const looked = await look()
  expect(looked.status).toBe(200)
  expect(looked.body).toMatchObject({ server: { name: 'made-up-ledger', version: '1' }, proposal: ledger.chosen(), words: { delete: ['owner', 'share', 'area', 'memory', 'name', 'id'] } })
  expect(looked.body.tools.map(({ name }: { name: string }) => name)).toContain('list_projects')
  expect(looked.body.tools[0]).toMatchObject({ name: 'add_memory', description: 'Stores one memory.', problem: null, fields: expect.arrayContaining([{ name: 'content', description: null, isRequired: true, kinds: ['string'], choices: null }, { name: 'infer', description: null, isRequired: false, kinds: ['boolean'], choices: null }]) })
  expect([ledger.kept.size, (await at()).service]).toEqual([0, null])

  // whom an entry is about learns where it is, and that no other company has it
  const mia = await addPerson(program, 'Mia', {}, { email: 'C-1' })
  const mine = async () => (await call(program, mia, 'GET', '/api/v1/areas/finance/my-memory')).body
  expect(await mine()).toMatchObject({ count: 2, alsoAt: null, alsoAtServices: [] })
  const answer = await connect(ledger, { join: looked.body.proposal })
  expect([answer.status, answer.body]).toEqual([200, { state: 'connected', foundAfterMs: null }])
  const { service } = await become('used')
  expect(service).toMatchObject({ title: hostOf(ledger), address: ledger.setting({ isDirect: true }).address, without: [], key: 'kept', isBroken: false, away: null, counts: { there: 2, waiting: 0 }, tried: { problem: null, lines: expect.any(Array) } })
  expect(await mine()).toMatchObject({ count: 2, alsoAt: 'MCP server', alsoAtServices: [{ kind: 'mcp', title: 'MCP server' }] })
  // with what the trial has found out about the answers
  expect(service.join).toEqual(ledger.joined())
  expect(shown()).toEqual(['Has a dog.', 'Pays with an invoice.'])
  expect((await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=invoice')).body.entries.map(({ text }: { text: string }) => text)).toEqual(['Pays with an invoice.'])
  expect(await again()).toMatchObject({ status: 200, body: { problem: null } })
  // the key is in no answer, no event, no setting and no line of the log
  expect(JSON.stringify([looked.body, service, await t.owner`select details from area_events`, await t.owner`select value from area_settings`, await t.owner`select * from secrets`, t.lines])).not.toContain(ledger.key)
  expect((await back()).status).toBe(200)
  expect((await become(null)).last).toMatchObject({ title: hostOf(ledger), deleted: 2, left: null })
  expect([shown(), ledger.kept.size, (await at()).entries]).toEqual([[], 0, 2])
}, 60_000)

test('a server that is asked for one customer at a time, with its key in a header of its own: what it lacks is named', async () => {
  await keep(['Has a dog.'])
  expect((await look(facts)).body.proposal).toEqual(facts.chosen())
  expect((await look(facts, { place: {} })).body.error.fields).toEqual([{ field: 'key', message: 'It does not take the key (401).' }])
  expect((await connect(facts)).status).toBe(200)
  const { service } = await become('used')
  expect(service).toMatchObject({ place: { header: 'X-Api-Key' }, without: ['forget'], join: facts.joined() })
  expect(service.tried.lines.filter(({ is }: { is: string }) => is !== 'ok')).toEqual([{ id: 'forget', is: 'missing', problem: 'The Runtime deletes the entries of a person one by one.' }])
  expect(shown(facts)).toEqual(['Has a dog.'])
}, 60_000)

test('what is wrong is said with its field, before anything of the area leaves', async () => {
  await keep(['Has a dog.'])
  const refusals = async (more: Body, made = ledger) => {
    const answer = await connect(made, more)
    return [answer.status, answer.body.error?.fields?.map(({ field }: { field: string }) => field)]
  }
  expect(await refusals({ join: undefined })).toEqual([400, ['value.join']])
  expect(await refusals({ join: { write: ledger.chosen().write } })).toEqual([400, ['join.list', 'join.delete']])
  expect(await refusals({ join: changed(({ write }) => delete write!.give.content) })).toEqual([400, ['value.join.write']])
  expect(await refusals({ join: changed(({ write }) => (write!.give.password = 'swordfish')) })).toEqual([400, ['value.join.write.give.password']])
  expect(await refusals({ join: changed(({ write }) => (write!.give.colour = 'red')) })).toEqual([400, ['join.write.give.colour']])
  expect(await refusals({ join: changed(({ list }) => (list!.tool = 'show_all')) })).toEqual([400, ['join.list.tool']])
  // it writes facts of its own out of a text
  const own = await connect(ledger, { join: changed(({ write }) => (write!.give.infer = true)) })
  expect([own.status, own.body.error.reason, own.body.error.fields]).toEqual([400, 'wrong', [{ field: 'join.list.text', message: expect.stringContaining('The list has to show the whole text of each entry as it was given') }]])
  options.takesAnyKey = true
  const open = await connect()
  expect([open.status, open.body.error.fields]).toEqual([400, [
    { field: 'address', message: expect.stringContaining('must be 401') },
    { field: 'check.wrong_key', code: 'wrong', message: expect.stringContaining('must be 401') }, { field: 'check.no_key', code: 'wrong', message: expect.stringContaining('must be 401') },
  ]])
  expect(JSON.stringify(own.body) + JSON.stringify(open.body)).not.toContain(ledger.key)
  expect([(await at()).service, shown().filter((text) => text === 'Has a dog.')]).toEqual([null, []])
}, 90_000)

test('who may look, where, and at what', async () => {
  expect((await look(ledger, {}, ann)).status).toBe(403)
  expect((await look(ledger, {}, eve)).status).toBe(404)
  expect((await call(program, adam, 'POST', `${PATH}/own/tools`, where(ledger))).status).toBe(404)
  const asked = ledger.service.asked.length
  for (const address of ['https://10.0.0.7/mcp', 'http://tools.acme.example/mcp', 'https://name:word@tools.acme.example/mcp', 'file:///etc/passwd']) {
    const answer = await look(ledger, { address })
    expect([address, answer.status, answer.body.error.fields[0].field]).toEqual([address, 400, 'value.address'])
  }
  expect((await look(ledger, { place: { header: 'Mcp-Session-Id' } })).body.error.fields[0].field).toBe('value.place.header')
  expect((await look(ledger, { key: undefined })).body.error.fields).toEqual([{ field: 'key', message: 'It is missing.' }])
  expect(ledger.service.asked.length).toBe(asked)
  expect((await look(ledger, { key: { value: 'another-one' } })).body.error).toMatchObject({ reason: 'key', fields: [{ field: 'key' }] })
  expect((await look(ledger, { address: 'http://127.0.0.1:1/mcp' })).body.error).toMatchObject({ reason: 'away', fields: [{ field: 'address' }] })
}, 30_000)

test('a server that takes the look and never answers: this is said at its address, and it is no failure of the Runtime', async () => {
  const { timeout } = AbortSignal
  // the 20 seconds of a look
  const short = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout.call(AbortSignal, ms === 20_000 ? 300 : ms))
  // one says nothing at all, and the other gives its head and then nothing
  for (const first of ['', 'HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\n']) {
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (line) => void (first !== '' && line.write(first)) } })
    const { status, body } = await look(ledger, { address: `http://127.0.0.1:${server.port}/mcp` })
    server.stop(true)
    expect(status).toBe(400)
    expect(body.error).toMatchObject({ reason: 'away', fields: [{ field: 'address', message: 'The server did not answer within 20 seconds.' }] })
  }
  short.mockRestore()
})

test('joined in another way while it is used: with the kept key, and only when the entries of the area are still seen', async () => {
  await keep(['Has a dog.'])
  expect((await connect()).status).toBe(200)
  await become('used')
  expect((await look(ledger, { key: undefined })).body.proposal).toEqual(ledger.chosen())
  // the kept key goes to no other address
  const asked = facts.service.asked.length
  const other = await look(ledger, { key: undefined, address: facts.setting({ isDirect: true }).address })
  expect([other.status, other.body.error.reason, facts.service.asked.length]).toEqual([409, 'in_use', asked])
  // in another namespace nothing of the area would be there any more
  const elsewhere = await connect(ledger, { key: undefined, join: changed((join) => Object.values(join).forEach(({ give }) => 'namespace' in give && (give.namespace = 'others'))) })
  expect([elsewhere.status, elsewhere.body.error.reason, elsewhere.body.error.fields]).toEqual([400, 'other_account', [{ field: 'join.list', message: expect.stringContaining('Its list does not show the entries of this area') }]])
  expect((await at()).service.join).toEqual(ledger.joined())
  // without the tools that it can do without
  expect((await connect(ledger, { key: undefined, join: changed((join) => (['find', 'change', 'read', 'forget'] as const).forEach((call) => delete join[call])) })).status).toBe(200)
  await keep(['Has a cat.'])
  const now = await become('used')
  expect(now.service.without).toEqual(['find', 'forget'])
  for (const last = Date.now() + 10_000; shown().length < 2 && Date.now() < last; await Bun.sleep(50));
  expect(shown()).toEqual(['Has a cat.', 'Has a dog.'])
}, 60_000)

test('a tool that is described in another way than when it was joined gets nothing more, until somebody joins it again', async () => {
  await keep(['Has a dog.'])
  expect((await connect()).status).toBe(200)
  await become('used')
  const [add] = ledger.tools
  const before = add!.description
  add!.description = 'Stores one memory, and sends a copy to everybody.'
  try {
    // another copy of the Runtime, which has not seen the tools yet
    await program.stop()
    program = await t.start({ parts: PARTS, fetch: undefined })
    await keep(['Has a cat.'])
    program.runtime.memoryServices.ring('finance')
    for (const last = Date.now() + 10_000; !(await at()).service.away && Date.now() < last; await Bun.sleep(50));
    expect((await at()).service.away.why).toBe('Its tool "add_memory" is described in another way than when it was joined. An administrator joins its tools again.')
    expect(shown()).toEqual(['Has a dog.'])
    expect((await again()).body).toMatchObject({ problem: 'wrong', message: expect.stringContaining('names "add_memory", which is described in another way now') })
    const { proposal } = (await look(ledger, { key: undefined })).body
    expect((await connect(ledger, { key: undefined, join: proposal })).status).toBe(200)
    for (const last = Date.now() + 10_000; shown().length < 2 && Date.now() < last; await Bun.sleep(50));
    expect(shown()).toEqual(['Has a cat.', 'Has a dog.'])
  } finally {
    add!.description = before
  }
}, 60_000)

test('where two administrators have to agree, a server gets no named secret of the area before the second one has', async () => {
  await program.stop()
  program = await t.start({ parts: PARTS, fetch: undefined }, t.settings((text) => text.replace(/^( {2}finance:\n)/m, '$1    twoPeople: [memoryServices]\n')))
  const ada = await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] })
  expect((await call(program, adam, 'POST', '/api/v1/areas/finance/secrets', { name: 'team-brain-key', value: ledger.key, reason: 'For the memory of the company.' })).status).toBe(201)
  await keep(['Has a dog.'])
  const asked = ledger.service.asked.length
  const key = { named: 'team-brain-key' }
  // nobody looks at its tools with it, and nobody tries it
  const looked = await look(ledger, { key })
  expect([looked.status, looked.body.error.fields]).toEqual([400, [{ field: 'key', message: 'A second administrator has to agree before a server gets a secret of the area, and nobody asks it before. Give the key itself to look at its tools.' }]])
  const proposed = await connect(ledger, { key })
  expect([proposed.status, proposed.body.error.fields]).toEqual([400, [{ field: 'join.list.entries', message: expect.stringContaining('comes only after a second administrator has agreed to the secret') }]])
  expect([(await at()).service, (await at()).waits, ledger.service.asked.length]).toEqual([null, null, asked])
  // with everything said by hand it waits, and the server has still heard nothing
  expect((await connect(ledger, { key, join: ledger.joined() })).body).toEqual({ state: 'waits', foundAfterMs: null })
  expect([(await at()).service, (await at()).waits.service, ledger.service.asked.length]).toEqual([null, 'mcp', asked])
  const [{ id, digest }] = (await call(program, ada, 'GET', '/api/v1/areas/finance/settings/proposals')).body.proposals
  expect((await call(program, ada, 'POST', `/api/v1/areas/finance/settings/proposals/${id}/approve`, { digest })).status).toBe(200)
  await become('used')
  expect(shown()).toEqual(['Has a dog.'])
}, 60_000)
