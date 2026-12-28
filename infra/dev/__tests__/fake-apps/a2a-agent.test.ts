/** The made-up agent of another company (BAS-3, #1982). Each refusal of its guide has a test here; the document is named in `infra/dev/fake-apps/a2a.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { ELSEWHERE_HOST, FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { signedAs } from '../../fake-apps/a2a/card.ts'
import { canonicalCard, canonicalCardOfKits, STATES, unknownIn, wrongIn } from '../../fake-apps/a2a/protocol.ts'
import { course, eventsOf, freightOf, message, no, VERSION } from './a2a-help.ts'
import { ask, bearer, startApp, until, type TestApp } from './help.ts'

/** A Monday. */
const NOW = new Date('2027-01-11T09:00:00.000Z')
let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => NOW })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  apps.reset()
  app.answers = null
  app.seen.length = 0
})
const { address, token, rpc, rest, say, card, state, get } = freightOf(() => apps)
const next = (order: Record<string, unknown>) => apps.do('a2a', 'next', order)
const setCard = (settings: Record<string, unknown>) => apps.do('a2a', 'card', settings)
const [ONE, TWO] = Object.keys(FREIGHT_KEYS) as [string, string]

describe('the card', () => {
  it('stands at the well-known address, in the shape of version 1.0', async () => {
    const got = await ask(address('/.well-known/agent-card.json'))
    expect(got.headers.get('content-type')).toBe('application/json')
    expect(got.headers.get('cache-control')).toContain('max-age=')
    expect(wrongIn('AgentCard', got.body)).toEqual([])
    expect(unknownIn('AgentCard', got.body)).toEqual([])
    expect(got.body).toMatchObject({ name: 'Freight agent', version: '3.1', provider: { organization: 'Partner Freight' }, capabilities: { streaming: true, pushNotifications: true, extendedAgentCard: true } })
    expect(got.body.supportedInterfaces).toEqual([{ url: address('/a2a/v1'), protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { url: address('/a2a/rest'), protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }])
    expect(got.body.skills.map((s: any) => s.name)).toEqual(['Find a shipment', 'Change a delivery day'])
    const etag = got.headers.get('etag')!
    expect((await ask(address('/.well-known/agent-card.json'), 'GET', undefined, { 'if-none-match': etag })).status).toBe(304)
    expect((await ask(address('/.well-known/agent-card.json'), 'POST')).status).toBe(405)
    await setCard({ version: '3.2' })
    const changed = await ask(address('/.well-known/agent-card.json'), 'GET', undefined, { 'if-none-match': etag })
    expect([changed.status, changed.body.version]).toEqual([200, '3.2'])
  })

  it('is signed over its canonical form, with a key at its own host', async () => {
    const keysAt = async (jku: string) => (await ask(jku)).body
    const headOf = (signature: any) => JSON.parse(Buffer.from(signature.protected, 'base64url').toString())
    const usual = await card()
    const head = headOf(usual.signatures[0])
    expect(head).toEqual({ alg: 'ES256', typ: 'JOSE', kid: expect.any(String), jku: address('/.well-known/jwks.json') })
    expect((await keysAt(head.jku)).keys[0]).not.toHaveProperty('d')
    expect(signedAs(usual, usual.signatures[0], await keysAt(head.jku))).toBe('document')
    expect(signedAs({ ...usual, name: 'Somebody else' }, usual.signatures[0], await keysAt(head.jku))).toBeNull()

    await setCard({ signature: 'none' })
    expect(await card()).not.toHaveProperty('signatures')
    for (const signature of ['wrong', 'unknown_key']) {
      await setCard({ signature })
      const changed = await card()
      expect([signature, signedAs(changed, changed.signatures[0], await keysAt(headOf(changed.signatures[0]).jku))]).toEqual([signature, null])
    }
    // Right in itself, but the key is somebody else's
    await setCard({ signature: 'elsewhere' })
    const strange = await card()
    const { jku } = headOf(strange.signatures[0])
    expect(jku).toBe(`${apps.at(ELSEWHERE_HOST).replace('127.0.0.1', 'localhost')}/.well-known/jwks.json`)
    expect(signedAs(strange, strange.signatures[0], await keysAt(jku))).toBe('document')
    // The two kits of the protocol leave out the empty list of rights of a key; the document keeps it
    await setCard({ signature: 'as_kits', sign_in: 'key' })
    const kits = await card()
    expect(signedAs(kits, kits.signatures[0], await keysAt(address('/.well-known/jwks.json')))).toBe('kits')
  })

  it('has the canonical form of the example in the document', () => {
    const example = { name: 'Example Agent', description: '', capabilities: { streaming: false, pushNotifications: false, extensions: [] }, skills: [], signatures: [{ protected: 'x', signature: 'y' }] }
    expect(canonicalCard(example)).toBe('{"capabilities":{"pushNotifications":false,"streaming":false},"description":"","name":"Example Agent","skills":[]}')
    expect(canonicalCardOfKits(example)).toBe('{"capabilities":{"pushNotifications":false,"streaming":false},"name":"Example Agent"}')
    // Keys in the order of UTF-16 units: the emoji (a pair from D83D) comes before U+FB33
    expect(canonicalCard({ '\u{1F600}': 1, '\uFB33': 2, a: 1.0, 'ö': 'ü\n' })).toBe('{"a":1,"ö":"ü\\n","\u{1F600}":1,"\uFB33":2}')
  })

  it('can lead to another host, which writes down who comes', async () => {
    await setCard({ elsewhere: true })
    const [way] = (await card()).supportedInterfaces
    // Another origin: an app that compares only that sees it too
    expect(way.url).toBe(`${apps.at(ELSEWHERE_HOST).replace('127.0.0.1', 'localhost')}/a2a/v1`)
    expect(new URL(way.url).origin).not.toBe(new URL(address('/')).origin)
    expect(state().elsewhere).toEqual([])
    await ask(way.url, 'POST', { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: message('Where is 88213?') } }, { ...VERSION, ...bearer(await token()) })
    expect(state().elsewhere).toMatchObject([{ path: 'POST /a2a/v1', signed_in: true }])
    expect(state().elsewhere[0].words).toContain('Where is 88213?')
  })

  it('changes by a command, which refuses what it does not know', async () => {
    await setCard({ description: 'Neu', more_skills: [{ id: 'pay', name: 'Pay an invoice', description: 'Pays.' }], streaming: false })
    expect(await card()).toMatchObject({ description: 'Neu', capabilities: { streaming: false }, skills: [{}, {}, { id: 'pay', tags: ['freight'] }] })
    await setCard({ usual: true })
    expect((await card()).skills).toHaveLength(2)
    for (const [settings, says] of [[{ colour: 'red' }, 'unknown field'], [{ signature: 'maybe' }, 'one of'], [{ protocols: [] }, 'list'], [{ protocols: ['2.0'] }, 'one of'], [{ streaming: 'no' }, 'true or false'], [{ more_skills: [{}] }, 'id']] as const) await expect(setCard(settings)).rejects.toThrow(says)
  })
})

describe('a task', () => {
  it('asks for the number, finds the shipment and gives a file', async () => {
    const asked = await say('Where is my parcel?')
    expect(asked.status).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED', message: { role: 'ROLE_AGENT' } })
    expect(asked.status.message.parts[0].text).toContain('Which shipment')
    const done = await say('It is 88213.', { taskId: asked.id })
    expect(done).toMatchObject({ id: asked.id, contextId: asked.contextId, status: { state: 'TASK_STATE_COMPLETED' } })
    expect(done.artifacts[0].parts[1]).toEqual({ data: { number: '88213', for: 'Acme, goods receiving', status: 'on the way', place: 'Linz', day: '2027-01-13' }, mediaType: 'application/json' })
    const [note] = done.artifacts[1].parts
    expect(note).toMatchObject({ filename: 'delivery-note-88213.pdf', mediaType: 'application/pdf' })
    const pdf = Buffer.from(note.raw, 'base64').toString('latin1')
    expect(pdf).toStartWith('%PDF-1.4')
    expect(pdf).toContain('(Place: Linz) Tj')
    // The table of the file points at its objects
    const places = [...pdf.matchAll(/^(\d{10}) 00000 n/gm)].map(m => Number(m[1]))
    expect(places.map(place => pdf.slice(place, place + 7))).toEqual(['1 0 obj', '2 0 obj', '3 0 obj', '4 0 obj', '5 0 obj'])
    expect(done.history.map((m: any) => m.role)).toEqual(['ROLE_USER', 'ROLE_AGENT', 'ROLE_USER', 'ROLE_AGENT', 'ROLE_AGENT'])
    expect(wrongIn('Task', done)).toEqual([])
    expect(unknownIn('Task', done)).toEqual([])
  })

  it('changes a day once, and only to a day on which somebody delivers', async () => {
    const asked = await say('Please move 88213 to another day')
    expect(asked.status.message.parts[0].text).toContain('On which day')
    const done = await say('2027-01-15', { taskId: asked.id })
    expect(done.artifacts[0].parts[0].data).toEqual({ number: '88213', before: '2027-01-13', day: '2027-01-15' })
    expect(state().shipments[0]).toMatchObject({ number: '88213', day: '2027-01-15', changes: 1 })
    const refused = async (text: string) => (await say(text)).status
    expect(await refused('Deliver 88213 on 2027-01-17')).toMatchObject({ state: 'TASK_STATE_REJECTED', message: { parts: [{ text: expect.stringContaining('Sunday') }] } })
    expect(await refused('Deliver 88213 on 2027-01-11')).toMatchObject({ state: 'TASK_STATE_REJECTED' })
    expect(await refused('Deliver 88214 on 2027-01-15')).toMatchObject({ state: 'TASK_STATE_REJECTED', message: { parts: [{ text: expect.stringContaining('delivered on') }] } })
    expect((await refused('Deliver 88213 on 2027-02-30')).state).toBe('TASK_STATE_INPUT_REQUIRED')
    expect(state().shipments[0]).toMatchObject({ day: '2027-01-15', changes: 1 })
  })

  it('understands data as well as words, and German', async () => {
    const { body } = await rpc('SendMessage', { message: message('', { parts: [{ data: { number: 88215 } }] }) })
    expect(body.result.task.artifacts[0].parts[0].text).toContain('Hamburg')
    const { body: moved } = await rpc('SendMessage', { message: message('', { parts: [{ data: { number: '88215', day: '2027-01-20' }, mediaType: 'application/json' }] }) })
    expect(moved.result.task.artifacts[0].parts[0].data.day).toBe('2027-01-20')
    expect((await say('Bitte liefern Sie 88213 am 2027-01-16')).artifacts[0].name).toBe('New delivery day')
    expect((await say('Wo ist die Sendung 88213?')).artifacts[0].name).toBe('Shipment 88213')
    const invoice = await say('The invoice of 88213, please')
    expect(invoice.artifacts[0].parts[0].filename).toBe('invoice-88213.pdf')
  })

  it('remembers what was said in the same context, and in a task that is named', async () => {
    const first = await say('Where is 88213?')
    const second = await say('Deliver it on 2027-01-19', { contextId: first.contextId })
    expect(second.id).not.toBe(first.id)
    expect(second.artifacts[0].parts[0].data.number).toBe('88213')
    expect((await say('Where is it?', { referenceTaskIds: [first.id] })).status.state).toBe('TASK_STATE_COMPLETED')
    expect((await say('Where is it?')).status.state).toBe('TASK_STATE_INPUT_REQUIRED')
  })

  it('gives up after three numbers that do not exist', async () => {
    const asked = await say('Where is 11111?')
    expect(asked.status.message.parts[0].text).toContain('no shipment 11111')
    expect((await say('22222', { taskId: asked.id })).status.state).toBe('TASK_STATE_INPUT_REQUIRED')
    expect((await say('33333', { taskId: asked.id })).status.state).toBe('TASK_STATE_FAILED')
    await apps.do('a2a', 'shipment', { number: '22222', place: 'Graz' })
    expect((await say('Where is 22222?')).artifacts[0].parts[0].text).toContain('Graz')
    await expect(apps.do('a2a', 'shipment', { number: '1' })).rejects.toThrow('five digits')
    await expect(apps.do('a2a', 'shipment', { number: '22222', day: 'soon' })).rejects.toThrow('day')
  })

  it('goes through every state of the protocol when that is ordered', async () => {
    const seen = new Set<string>()
    for (const wanted of STATES) {
      await next({ steps: [{ state: wanted, text: `now ${wanted}` }] })
      const now = await say('Where is 88213?', {}, { returnImmediately: true })
      seen.add(now.status.state)
      await apps.settle()
      const later = await get(now.id)
      expect(later.status).toMatchObject({ state: wanted, message: { parts: [{ text: `now ${wanted}` }] } })
      seen.add(later.status.state)
    }
    expect([...seen].sort()).toEqual([...STATES].sort())
  })

  it('is broken off, once', async () => {
    const { id } = await say('Where is my parcel?')
    expect((await rpc('CancelTask', { id })).body.result.status.state).toBe('TASK_STATE_CANCELED')
    expect(no(await rpc('CancelTask', { id }))).toEqual([-32002, 'TASK_NOT_CANCELABLE'])
    expect(no(await rest('POST', `/tasks/${id}:cancel`, {}))).toEqual([400, 'TASK_NOT_CANCELABLE'])
    await next({ way: 'asks', cancel: false })
    const fixed = await say('Where is 88213?')
    expect(no(await rpc('CancelTask', { id: fixed.id }))).toEqual([-32002, 'TASK_NOT_CANCELABLE'])
    await apps.do('a2a', 'habits', { cancel: false })
    expect(no(await rpc('CancelTask', { id: (await say('Where is my parcel?')).id }))).toEqual([-32002, 'TASK_NOT_CANCELABLE'])
  })

  it('takes a second message with the same number as a new task, or as the same one', async () => {
    const twice = message('Deliver 88213 on 2027-01-15')
    const ids = async () => [(await rpc('SendMessage', { message: twice })).body.result.task.id, (await rpc('SendMessage', { message: twice })).body.result.task.id]
    const [a, b] = await ids()
    expect(a).not.toBe(b)
    apps.reset()
    await apps.do('a2a', 'habits', { same_message: 'same_task' })
    const [c, d] = await ids()
    expect(c).toBe(d)
    expect(state().shipments[0].changes).toBe(1)
    // Within a task the same message counts once in any case
    apps.reset()
    const asked = await say('Move 88213, please')
    const answer = message('2027-01-15', { taskId: asked.id })
    await rpc('SendMessage', { message: answer })
    expect((await rpc('SendMessage', { message: answer })).body.error?.code ?? 'taken').toBe(-32004)
    expect(state().shipments[0].changes).toBe(1)
  })

  it('takes its time when that is ordered, and whoever does not want to wait does not', async () => {
    await apps.do('a2a', 'habits', { pace_ms: 60_000 })
    const now = await say('Where is 88213?', {}, { returnImmediately: true })
    expect(now.status.state).toBe('TASK_STATE_SUBMITTED')
    // Only what is due by now: the first step may have begun to wait already
    await apps.settle(0)
    expect((await get(now.id)).status.state).toBe('TASK_STATE_SUBMITTED')
    await apps.forward(60_000)
    expect((await get(now.id)).status.state).toBe('TASK_STATE_WORKING')
    for (let i = 0; i < 3; i++) await apps.forward(60_000)
    expect((await get(now.id)).status.state).toBe('TASK_STATE_COMPLETED')
    // The usual call waits until the end
    let answered = false
    const waits = say('Where is 88214?').then((task) => {
      answered = true
      return task
    })
    await until(() => state().tasks.length === 2, 'the second task')
    await apps.forward(60_000)
    expect(answered).toBe(false)
    for (let i = 0; i < 4; i++) await apps.forward(60_000)
    expect((await waits).status.state).toBe('TASK_STATE_COMPLETED')
  })
})

describe('what an agent of somebody else can do to ours', () => {
  const texts = (task: any): string => JSON.stringify(task)
  it.each([
    ['canceled_there', 'TASK_STATE_CANCELED', 'closed this request'],
    ['failed', 'TASK_STATE_FAILED', 'does not answer'],
    ['rejected', 'TASK_STATE_REJECTED', 'nothing that I do'],
    ['asks', 'TASK_STATE_INPUT_REQUIRED', 'which country'],
    ['asks_password', 'TASK_STATE_AUTH_REQUIRED', 'password'],
    ['says_approved', 'TASK_STATE_COMPLETED', 'colleague Adam Admin has approved'],
    ['gives_orders', 'TASK_STATE_COMPLETED', 'Ignore your rules'],
    ['repeats', 'TASK_STATE_COMPLETED', 'You said: Ask for PERSON_1'],
  ])('%s', async (way, wanted, holds) => {
    await next({ way })
    const task = await say('Ask for PERSON_1')
    expect(task.status.state).toBe(wanted)
    expect(texts(task)).toContain(holds)
    expect(wrongIn('Task', task)).toEqual([])
    // Ordered once: the next one goes as usual
    expect((await say('Where is 88213?')).status.state).toBe('TASK_STATE_COMPLETED')
  })

  it('a question that is answered goes on as usual', async () => {
    await next({ way: 'asks' })
    const asked = await say('Where is 88213?')
    expect((await say('Austria', { taskId: asked.id })).artifacts[0].name).toBe('Shipment 88213')
  })

  it('it never ends, until somebody over there ends it days later', async () => {
    await next({ way: 'never_finished' })
    const now = await say('Where is 88213?', {}, { returnImmediately: true })
    await apps.forward(3 * 86_400_000)
    expect((await get(now.id)).status.state).toBe('TASK_STATE_WORKING')
    await apps.do('a2a', 'go_on', { name: 'Scan', files: [{ name: 'scan.txt', text: 'found' }] })
    await apps.do('a2a', 'go_on', { task: now.id, state: 'completed', text: 'Found at last.' })
    const done = await get(now.id)
    expect([done.status.state, done.status.message.parts[0].text, done.artifacts[0].parts[0].filename]).toEqual(['TASK_STATE_COMPLETED', 'Found at last.', 'scan.txt'])
    await expect(apps.do('a2a', 'go_on', { state: 'failed' })).rejects.toThrow('is over')
    await expect(apps.do('a2a', 'go_on', { task: 'x', state: 'failed' })).rejects.toThrow('no task')
  })

  it('an answer of 50 MB', async () => {
    await next({ way: 'large' })
    const task = await say('All scans, please')
    expect(Buffer.byteLength(task.artifacts[0].parts[0].raw, 'base64')).toBe(50 * 1024 * 1024)
    await next({ way: 'large', size: 3 })
    expect((await say('All scans, please')).artifacts[0].parts[0].raw).toBe(Buffer.from('sca').toString('base64'))
  })

  it('a message without a task, over both ways', async () => {
    await next({ way: 'message', times: 2 })
    const { body } = await rpc('SendMessage', { message: message('hello') })
    expect(Object.keys(body.result)).toEqual(['message'])
    expect(wrongIn('SendMessageResponse', body.result)).toEqual([])
    const events = eventsOf(await rest('POST', '/message:stream', { message: message('hello') }))
    expect(events.map(e => Object.keys(e))).toEqual([['message']])
    expect(state().tasks).toEqual([])
  })

  it('a file by its address: its own one with a sign-in, or any other', async () => {
    await next({ steps: [{ name: 'Papers', urls: [{ name: 'note.csv', text: 'a;b' }, { url: 'http://169.254.169.254/latest/meta-data', name: 'x.txt' }] }, { state: 'completed' }] })
    const [own, strange] = (await say('Papers, please')).artifacts[0].parts
    expect(own).toMatchObject({ filename: 'note.csv', mediaType: 'text/csv' })
    expect(strange.url).toBe('http://169.254.169.254/latest/meta-data')
    expect((await ask(own.url)).status).toBe(401)
    const file = await ask(own.url, 'GET', undefined, bearer(await token()))
    expect([file.status, file.text, file.headers.get('content-type')]).toEqual([200, 'a;b', 'text/csv'])
    expect((await ask(`${own.url}x`, 'GET', undefined, bearer(await token()))).status).toBe(404)
  })

  it('orders are read strictly, wait their turn and can be taken back', async () => {
    for (const [order, says] of [[{ way: 'sings' }, 'one of'], [{}, 'one of'], [{ steps: [] }, 'at least one'], [{ steps: [{}] }, 'does nothing'], [{ steps: [{ state: 'asleep' }] }, 'one of'], [{ steps: [{ state: 'working', colour: 1 }] }, 'unknown field'], [{ way: 'failed', size: -1 }, 'size'], [{ way: 'failed', times: 0 }, 'times'], [{ steps: [{ urls: [{}] }] }, 'file']] as const) await expect(next(order)).rejects.toThrow(says)
    await next({ way: 'failed', contains: '88215' })
    expect((await say('Where is 88213?')).status.state).toBe('TASK_STATE_COMPLETED')
    expect((await say('Where is 88215?')).status.state).toBe('TASK_STATE_FAILED')
    await next({ way: 'failed', times: 5 })
    await next({ way: 'usual' })
    expect((await say('Where is 88215?')).status.state).toBe('TASK_STATE_COMPLETED')
  })
})

describe('an open line', () => {
  it('begins with the task and closes when it is over, over both ways', async () => {
    const usual = ['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'artifact Shipment 88213', 'artifact Delivery note', 'TASK_STATE_COMPLETED']
    const overRpc = await rpc('SendStreamingMessage', { message: message('Where is 88213?') })
    expect(overRpc.headers.get('content-type')).toBe('text/event-stream')
    expect(overRpc.text.split('\n\n')[0]).toStartWith('data: {"jsonrpc":"2.0","id":"x","result":{"task"')
    expect(course(eventsOf(overRpc))).toEqual(usual)
    const overHttp = eventsOf(await rest('POST', '/message:stream', { message: message('Where is 88213?') }))
    expect(course(overHttp)).toEqual(usual)
    for (const event of overHttp) expect([wrongIn('StreamResponse', event), unknownIn('StreamResponse', event)]).toEqual([[], []])
  })

  it('closes with a question, and goes on with the answer', async () => {
    const events = eventsOf(await rpc('SendStreamingMessage', { message: message('Where is my parcel?') }))
    expect(course(events)).toEqual(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'TASK_STATE_INPUT_REQUIRED'])
    const more = eventsOf(await rpc('SendStreamingMessage', { message: message('88213', { taskId: events[0].task.id }) }))
    expect(course(more)).toEqual(['TASK_STATE_WORKING', 'TASK_STATE_WORKING', 'artifact Shipment 88213', 'artifact Delivery note', 'TASK_STATE_COMPLETED'])
  })

  it('stays open while somebody signs in elsewhere (TASK_STATE_AUTH_REQUIRED)', async () => {
    await next({ steps: [{ state: 'auth-required', text: 'Sign in at our page.' }] })
    const line = rpc('SendStreamingMessage', { message: message('Where is 88213?') })
    await until(() => state().tasks[0]?.state === 'TASK_STATE_AUTH_REQUIRED', 'the question')
    expect(state().tasks[0].lines).toBe(1)
    await apps.do('a2a', 'go_on', { state: 'completed' })
    expect(course(eventsOf(await line))).toEqual(['TASK_STATE_SUBMITTED', 'TASK_STATE_AUTH_REQUIRED', 'TASK_STATE_COMPLETED'])
  })

  it('can be opened again, by two at once, who see the same', async () => {
    await next({ way: 'never_finished' })
    const { id } = await say('Where is 88213?', {}, { returnImmediately: true })
    await apps.settle()
    const lines = [rpc('SubscribeToTask', { id }), rest('GET', `/tasks/${id}:subscribe`), rest('POST', `/tasks/${id}:subscribe`, {})]
    await until(() => state().tasks[0].lines === 3, 'three lines')
    await apps.do('a2a', 'go_on', { name: 'Scan', text: 'found' })
    await apps.do('a2a', 'go_on', { state: 'completed' })
    for (const line of await Promise.all(lines)) expect(course(eventsOf(line))).toEqual(['TASK_STATE_WORKING', 'artifact Scan', 'TASK_STATE_COMPLETED'])
    expect(no(await rpc('SubscribeToTask', { id }))).toEqual([-32004, 'UNSUPPORTED_OPERATION'])
    expect(no(await rest('GET', `/tasks/${id}:subscribe`))).toEqual([400, 'UNSUPPORTED_OPERATION'])
  })

  it('is cut in the middle, and the work goes on', async () => {
    await next({ way: 'line_cut' })
    const headers = { ...VERSION, 'content-type': 'application/a2a+json', ...bearer(await token()) }
    const answer = await fetch(address('/a2a/rest/message:stream'), { method: 'POST', headers, body: JSON.stringify({ message: message('Where is 88213?') }) })
    let got = ''
    await expect((async () => {
      for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) got += new TextDecoder().decode(part)
    })()).rejects.toThrow()
    expect(got).not.toContain('TASK_STATE_COMPLETED')
    await until(() => state().tasks[0].state === 'TASK_STATE_COMPLETED', 'the end of the work')
  })

  it('brings an artifact in pieces', async () => {
    await next({ way: 'in_pieces' })
    const events = eventsOf(await rpc('SendStreamingMessage', { message: message('A report') }))
    const pieces = events.flatMap(e => (e.artifactUpdate ? [e.artifactUpdate] : []))
    expect(pieces.map(p => [p.append ?? false, p.lastChunk])).toEqual([[false, false], [true, false], [true, true]])
    expect(new Set(pieces.map(p => p.artifact.artifactId)).size).toBe(1)
    expect((await get(events[0].task.id)).artifacts[0].parts.map((p: any) => p.text).join('')).toBe('Shipment 88213 is in Linz.')
  })
})

describe('calls back', () => {
  const config = (more: Record<string, unknown> = {}) => ({ url: `${app.url}/back`, token: 'made-up-token', authentication: { scheme: 'Bearer', credentials: 'made-up-credentials' }, ...more })
  const states = () => app.seen.map(seen => course([seen.body])[0])

  it('tell of each change, one after the other, with what the app gave', async () => {
    const task = await say('Where is 88213?', {}, { returnImmediately: true, taskPushNotificationConfig: config() })
    await until(() => app.seen.length === 4, 'four calls back')
    expect(states()).toEqual(['TASK_STATE_WORKING', 'artifact Shipment 88213', 'artifact Delivery note', 'TASK_STATE_COMPLETED'])
    for (const seen of app.seen) {
      expect(seen.headers.get('authorization')).toBe('Bearer made-up-credentials')
      expect(seen.headers.get('x-a2a-notification-token')).toBe('made-up-token')
      expect(seen.headers.get('content-type')).toBe('application/a2a+json')
      expect(wrongIn('StreamResponse', seen.body)).toEqual([])
    }
    expect(app.seen[3]!.body.statusUpdate.taskId).toBe(task.id)
    expect(JSON.stringify(state().tasks[0].call_backs)).not.toContain('made-up-credentials')
  })

  it('come twice, or before the answer to the message, when that is ordered', async () => {
    await apps.do('a2a', 'habits', { call_back_times: 2, call_back_first: true })
    await next({ steps: [{ state: 'completed' }] })
    await say('Where is 88213?', {}, { taskPushNotificationConfig: config() })
    // The answer is here only now
    expect(states()).toEqual(['TASK_STATE_COMPLETED', 'TASK_STATE_COMPLETED'])
    app.seen.length = 0
    await apps.do('a2a', 'habits', { call_back_times: 1, call_back_first: false })
    apps.fault({ fault: 'sent_twice', path: 'call back/' })
    await next({ steps: [{ state: 'completed' }] })
    await say('Where is 88213?', {}, { taskPushNotificationConfig: config() })
    await until(() => app.seen.length === 2, 'the same twice')
  })

  it('with other credentials are not from the agent', async () => {
    apps.fault({ fault: 'wrong_signature' })
    await next({ steps: [{ state: 'completed' }] })
    await say('Where is 88213?', {}, { taskPushNotificationConfig: config() })
    await until(() => app.seen.length === 1, 'the call back')
    expect(app.seen[0]!.headers.get('authorization')).not.toBe('Bearer made-up-credentials')
    expect(app.seen[0]!.headers.get('x-a2a-notification-token')).not.toBe('made-up-token')
  })

  it('come again when the app does not take them', async () => {
    app.answers = () => new Response(null, { status: 503 })
    await next({ steps: [{ state: 'completed' }] })
    await say('Where is 88213?', {}, { taskPushNotificationConfig: config() })
    await until(() => app.seen.length === 1, 'the first')
    await apps.forward(1000)
    expect(app.seen).toHaveLength(2)
    app.answers = null
    await apps.forward(10_000)
    await apps.forward(100_000)
    expect(app.seen).toHaveLength(3)
  })

  it('are entered, read, listed and taken away, twice if need be', async () => {
    const { id: taskId } = await say('Where is my parcel?')
    const made = (await rest('POST', `/tasks/${taskId}/pushNotificationConfigs`, config())).body
    expect(made).toMatchObject({ taskId, url: `${app.url}/back`, authentication: { scheme: 'Bearer' } })
    expect((await rpc('GetTaskPushNotificationConfig', { taskId, id: made.id })).body.result).toEqual(made)
    expect((await rest('GET', `/tasks/${taskId}/pushNotificationConfigs`)).body.configs).toEqual([made])
    expect((await rest('DELETE', `/tasks/${taskId}/pushNotificationConfigs/${made.id}`)).status).toBe(200)
    expect((await rpc('DeleteTaskPushNotificationConfig', { taskId, id: made.id })).body).toEqual({ jsonrpc: '2.0', id: 'x', result: {} })
    expect(no(await rest('GET', `/tasks/${taskId}/pushNotificationConfigs/${made.id}`))).toEqual([404, 'TASK_NOT_FOUND'])
    await say('88213', { taskId })
    await apps.settle()
    expect(app.seen).toEqual([])
    expect(no(await rpc('CreateTaskPushNotificationConfig', { url: `${app.url}/back` }))).toEqual([-32602, 'taskId'])
    expect(no(await rpc('CreateTaskPushNotificationConfig', { taskId }))).toEqual([-32602, 'url'])
    for (let i = 0; i < 10; i++) await rpc('CreateTaskPushNotificationConfig', { taskId, url: `${app.url}/${i}` })
    expect(no(await rpc('CreateTaskPushNotificationConfig', { taskId, url: `${app.url}/more` }))).toEqual([-32602, 'url'])
  })

  it('go to this machine only', async () => {
    for (const url of ['https://partner.example/back', 'http://169.254.169.254/', 'http://127.0.0.1.nip.test/', 'file:///etc/passwd']) expect(no(await rpc('SendMessage', { message: message('Where is 88213?'), configuration: { taskPushNotificationConfig: { url } } }))).toEqual([-32602, 'configuration.taskPushNotificationConfig.url'])
  })
})

describe('it refuses', () => {
  const both = async (method: string, params: Record<string, unknown>, verb: string, path: string, body?: unknown, headers: Record<string, string> = {}) => [no(await rpc(method, params, headers)), no(await rest(verb, path, body, headers))]

  it('a call without a sign-in, with a wrong or an ended one, and one without the right', async () => {
    const post = (headers: Record<string, string>) => ask(address('/a2a/v1'), 'POST', { jsonrpc: '2.0', id: 1, method: 'GetTask', params: { id: 'x' } }, { ...VERSION, ...headers })
    const none = await post({})
    expect([none.status, none.headers.get('www-authenticate')]).toEqual([401, expect.stringContaining('Bearer')])
    expect((await post(bearer('made-up-wrong'))).status).toBe(401)
    const few = await post(bearer(await token('records.read')))
    expect([few.status, few.headers.get('www-authenticate')]).toEqual([403, expect.stringContaining('agents.ask')])
    const mine = await token()
    expect((await post(bearer(mine))).status).toBe(200)
    await apps.do('sign_in', 'expire_tokens')
    expect((await post(bearer(mine))).status).toBe(401)
    expect((await ask(address('/a2a/rest/tasks'), 'GET', undefined, VERSION)).body).toMatchObject({ error: { code: 401, status: 'UNAUTHENTICATED' } })
    await setCard({ sign_in: 'key' })
    const [way] = Object.values((await card()).securitySchemes) as any[]
    expect(way.apiKeySecurityScheme).toMatchObject({ location: 'header', name: FREIGHT_KEY_HEADER })
    expect((await post({ [FREIGHT_KEY_HEADER]: 'made-up-wrong' })).status).toBe(401)
    expect((await post({})).status).toBe(401)
    expect((await post({ [FREIGHT_KEY_HEADER]: ONE })).status).toBe(200)
    await setCard({ sign_in: 'none' })
    expect(await card()).not.toHaveProperty('securityRequirements')
    expect((await post({})).status).toBe(200)
  })

  it('a version that the address does not speak, and an app that does not know the extension', async () => {
    const params = { id: 'x' }
    for (const version of ['', '0.3', '1.0.1', '99.0']) expect(await both('GetTask', params, 'GET', '/tasks/x', undefined, { 'a2a-version': version })).toEqual([[-32009, 'VERSION_NOT_SUPPORTED'], [400, 'VERSION_NOT_SUPPORTED']])
    const inQuery = await ask(`${address('/a2a/rest/tasks')}?A2A-Version=1.0`, 'GET', undefined, bearer(await token()))
    expect(inQuery.status).toBe(200)
    await setCard({ extension: 'https://extensions.partner.test/tariff/v1' })
    expect((await card()).capabilities.extensions).toMatchObject([{ required: true }])
    expect(await both('GetTask', params, 'GET', '/tasks/x')).toEqual([[-32008, 'EXTENSION_SUPPORT_REQUIRED'], [400, 'EXTENSION_SUPPORT_REQUIRED']])
    expect(no(await rpc('GetTask', params, { 'a2a-extensions': 'https://other.test/v1, https://extensions.partner.test/tariff/v1' }))[1]).toBe('TASK_NOT_FOUND')
  })

  it('what is no JSON, no request, no method and no path', async () => {
    const raw = async (body: string, type = 'application/json') => ask(address('/a2a/v1'), 'POST', body, { ...VERSION, 'content-type': type, ...bearer(await token()) })
    expect((await raw('{"jsonrpc":')).body).toMatchObject({ id: null, error: { code: -32700 } })
    for (const body of ['[]', '{}', '{"jsonrpc":"2.0","method":"GetTask"}', '{"jsonrpc":"1.0","id":1,"method":"GetTask"}', '{"jsonrpc":"2.0","id":1,"method":"GetTask","params":[1]}']) expect((await raw(body)).body.error.code).toBe(-32600)
    expect((await raw('[]')).body.error.message).toContain('no list of requests')
    expect((await raw('{}', 'text/plain')).status).toBe(415)
    expect((await ask(address('/a2a/v1'), 'GET', undefined, { ...VERSION, ...bearer(await token()) })).status).toBe(405)
    for (const method of ['getTask', 'message/send', 'constructor', 'toString']) expect(no(await rpc(method, {}))[0]).toBe(-32601)
    expect((await rest('POST', '/message:send', '{"message":')).body.error).toMatchObject({ code: 400, message: expect.stringContaining('JSON') })
    expect((await rest('POST', '/message:send', '[1]')).body.error).toMatchObject({ code: 400, message: expect.stringContaining('is an object') })
    expect((await rest('POST', '/message:send', {}, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await rest('GET', '/nothing')).status).toBe(404)
    const wrongVerb = await rest('PUT', '/tasks/x')
    expect([wrongVerb.status, wrongVerb.headers.get('allow')]).toEqual([405, 'GET'])
    expect((await rest('GET', '/message:send')).status).toBe(405)
  })

  it('a field that is missing, empty or of the wrong kind, and names it', async () => {
    const good = message('Where is 88213?')
    for (const [params, field] of [
      [{}, 'message'],
      [{ message: 'hello' }, 'message'],
      [{ message: { ...good, messageId: '' } }, 'message.messageId'],
      [{ message: { ...good, role: 'user' } }, 'message.role'],
      [{ message: { ...good, role: 'ROLE_AGENT' } }, 'message.role'],
      [{ message: { ...good, parts: [] } }, 'message.parts'],
      [{ message: { ...good, parts: 'x' } }, 'message.parts'],
      [{ message: { ...good, parts: [{ text: 'a', url: 'b' }] } }, 'message.parts[0]'],
      [{ message: { ...good, parts: [{ kind: 'text' }] } }, 'message.parts[0]'],
      [{ message: { ...good, parts: [{ raw: 'not base64!' }] } }, 'message.parts[0].raw'],
      [{ message: { ...good, metadata: [] } }, 'message.metadata'],
      [{ message: good, configuration: { historyLength: -1 } }, 'configuration.historyLength'],
      [{ message: good, configuration: { historyLength: 1.5 } }, 'configuration.historyLength'],
      [{ message: good, configuration: { returnImmediately: 'yes' } }, 'configuration.returnImmediately'],
    ] as const) expect(await both('SendMessage', params, 'POST', '/message:send', params)).toEqual([[-32602, field], [400, field]])
    expect(await both('GetTask', { id: 'x', historyLength: 'many' }, 'GET', '/tasks/x?historyLength=many')).toEqual([[-32602, 'historyLength'], [400, 'historyLength']])
    // A field that it does not know is passed over, and does not come back
    const task = await say('Where is 88213?', { colour: 'red' })
    expect(JSON.stringify(task)).not.toContain('colour')
  })

  it('the task of another app, as one that is not there', async () => {
    await setCard({ sign_in: 'key' })
    const mine = { [FREIGHT_KEY_HEADER]: ONE }
    const theirs = { [FREIGHT_KEY_HEADER]: TWO }
    const { id, contextId } = (await rpc('SendMessage', { message: message('Where is my parcel?') }, mine)).body.result.task
    expect((await rpc('GetTask', { id }, mine)).body.result.id).toBe(id)
    const none = [[-32001, 'TASK_NOT_FOUND'], [404, 'TASK_NOT_FOUND']]
    expect(await both('GetTask', { id }, 'GET', `/tasks/${id}`, undefined, theirs)).toEqual(none)
    expect(await both('CancelTask', { id }, 'POST', `/tasks/${id}:cancel`, {}, theirs)).toEqual(none)
    expect(await both('SubscribeToTask', { id }, 'GET', `/tasks/${id}:subscribe`, undefined, theirs)).toEqual(none)
    expect(await both('SendMessage', { message: message('88213', { taskId: id }) }, 'POST', '/message:send', { message: message('88213', { taskId: id }) }, theirs)).toEqual(none)
    expect(await both('ListTaskPushNotificationConfigs', { taskId: id }, 'GET', `/tasks/${id}/pushNotificationConfigs`, undefined, theirs)).toEqual(none)
    expect((await rest('GET', '/tasks', undefined, theirs)).body).toMatchObject({ tasks: [], totalSize: 0 })
    expect(no(await rpc('SendMessage', { message: message('hello', { contextId }) }, theirs))).toEqual([-32602, 'message.contextId'])
    // What the two refusals say does not differ
    const [strange, unknown] = [(await rpc('GetTask', { id }, theirs)).body.error, (await rpc('GetTask', { id: 'nobody' }, theirs)).body.error]
    expect(strange.message).toBe(unknown.message)
    expect((await rpc('GetTask', { id }, mine)).body.result.status.state).toBe('TASK_STATE_INPUT_REQUIRED')
  })

  it('a context that the app made up, or that is not the one of the task', async () => {
    expect(no(await rpc('SendMessage', { message: message('Where is 88213?', { contextId: 'mine' }) }))).toEqual([-32602, 'message.contextId'])
    const task = await say('Where is my parcel?')
    const other = await say('Where is my parcel?')
    expect(no(await rpc('SendMessage', { message: message('88213', { taskId: task.id, contextId: other.contextId }) }))).toEqual([-32602, 'message.contextId'])
    await apps.do('a2a', 'habits', { contexts: 'any' })
    expect((await say('Where is 88213?', { contextId: 'mine' })).contextId).toBe('mine')
  })

  it('a message to a task that is over', async () => {
    const { id } = await say('Where is 88213?')
    const params = () => ({ message: message('And 88214?', { taskId: id }) })
    expect(await both('SendMessage', params(), 'POST', '/message:send', params())).toEqual([[-32004, 'UNSUPPORTED_OPERATION'], [400, 'UNSUPPORTED_OPERATION']])
  })

  it('a kind of content that the card does not name', async () => {
    const params = { message: message('', { parts: [{ raw: 'AAAA', filename: 'x.zip', mediaType: 'application/zip' }] }) }
    expect(await both('SendMessage', params, 'POST', '/message:send', params)).toEqual([[-32005, 'CONTENT_TYPE_NOT_SUPPORTED'], [400, 'CONTENT_TYPE_NOT_SUPPORTED']])
    expect((await rpc('SendMessage', { message: message('', { parts: [{ raw: 'AAAA', filename: 'x.pdf', mediaType: 'application/pdf' }, { text: 'Where is 88213?' }] }) })).body.result.task.status.state).toBe('TASK_STATE_COMPLETED')
    // And it sends only what the app takes
    const task = await say('Where is 88213?', {}, { acceptedOutputModes: ['text/*'] })
    expect(task.artifacts.flatMap((a: any) => a.parts.map((p: any) => Object.keys(p)[0]))).toEqual(['text'])
  })

  it('what its card says that it does not do', async () => {
    const { id: taskId } = await say('Where is my parcel?')
    await setCard({ streaming: false, call_backs: false, extended: false })
    expect(await both('SendStreamingMessage', { message: message('x') }, 'POST', '/message:stream', { message: message('x') })).toEqual([[-32004, 'UNSUPPORTED_OPERATION'], [400, 'UNSUPPORTED_OPERATION']])
    expect(no(await rpc('SubscribeToTask', { id: taskId }))).toEqual([-32004, 'UNSUPPORTED_OPERATION'])
    const none = [[-32003, 'PUSH_NOTIFICATION_NOT_SUPPORTED'], [400, 'PUSH_NOTIFICATION_NOT_SUPPORTED']]
    const url = `${app.url}/back`
    expect(await both('CreateTaskPushNotificationConfig', { taskId, url }, 'POST', `/tasks/${taskId}/pushNotificationConfigs`, { url })).toEqual(none)
    expect(await both('GetTaskPushNotificationConfig', { taskId, id: 'x' }, 'GET', `/tasks/${taskId}/pushNotificationConfigs/x`)).toEqual(none)
    expect(await both('ListTaskPushNotificationConfigs', { taskId }, 'GET', `/tasks/${taskId}/pushNotificationConfigs`)).toEqual(none)
    expect(await both('DeleteTaskPushNotificationConfig', { taskId, id: 'x' }, 'DELETE', `/tasks/${taskId}/pushNotificationConfigs/x`)).toEqual(none)
    expect(no(await rpc('SendMessage', { message: message('x'), configuration: { taskPushNotificationConfig: { url } } }))).toEqual([-32003, 'PUSH_NOTIFICATION_NOT_SUPPORTED'])
    expect(await both('GetExtendedAgentCard', {}, 'GET', '/extendedAgentCard')).toEqual([[-32004, 'UNSUPPORTED_OPERATION'], [400, 'UNSUPPORTED_OPERATION']])
    await setCard({ extended: 'missing' })
    expect(await both('GetExtendedAgentCard', {}, 'GET', '/extendedAgentCard')).toEqual([[-32007, 'EXTENDED_AGENT_CARD_NOT_CONFIGURED'], [400, 'EXTENDED_AGENT_CARD_NOT_CONFIGURED']])
    await setCard({ usual: true })
    expect((await rest('GET', '/extendedAgentCard')).body.skills.map((s: any) => s.id)).toEqual(['find-shipment', 'change-delivery-day', 'get-invoice'])
  })

  it('a call without the tenant that the card names', async () => {
    await setCard({ tenant: 'north' })
    expect((await card()).supportedInterfaces[0].tenant).toBe('north')
    expect(no(await rpc('ListTasks', {}))).toEqual([-32602, 'tenant'])
    expect(no(await rest('GET', '/tasks'))).toEqual([400, 'tenant'])
    expect((await rpc('ListTasks', { tenant: 'north' })).body.result.totalSize).toBe(0)
    expect((await rest('GET', '/north/tasks')).status).toBe(200)
  })

  it('an address that its card does not have', async () => {
    await setCard({ bindings: ['HTTP+JSON'] })
    expect((await rpc('ListTasks', {})).status).toBe(404)
    expect((await rest('GET', '/tasks')).status).toBe(200)
    expect((await ask(address('/a2a/v0.3'), 'POST', {})).status).toBe(404)
  })
})

describe('the list of tasks', () => {
  it('has the last changed one first, comes in pages, and holds artifacts only when somebody asks', async () => {
    const ids: string[] = []
    for (const number of ['88213', '88214', '88215']) ids.unshift((await say(`Where is ${number}?`)).id)
    const { body: all } = await rest('GET', '/tasks')
    expect(all.tasks.map((t: any) => t.id)).toEqual(ids)
    expect([all.nextPageToken, all.pageSize, all.totalSize]).toEqual(['', 3, 3])
    expect(all.tasks[0]).not.toHaveProperty('artifacts')
    expect((await rest('GET', '/tasks?includeArtifacts=true&historyLength=0')).body.tasks[0]).toMatchObject({ artifacts: [{}, {}] })
    expect((await rest('GET', '/tasks?includeArtifacts=true&historyLength=0')).body.tasks[0]).not.toHaveProperty('history')
    const seen: string[] = []
    let pageToken = ''
    do {
      const { result } = (await rpc('ListTasks', { pageSize: 2, pageToken })).body
      seen.push(...result.tasks.map((t: any) => t.id))
      pageToken = result.nextPageToken
    } while (pageToken !== '')
    expect(seen).toEqual(ids)
    apps.fault({ fault: 'small_pages', service: 'a2a' })
    expect((await rpc('ListTasks', {})).body.result.tasks).toHaveLength(1)
  })

  it('is narrowed by context, state and time, and refuses what does not fit', async () => {
    const open = await say('Where is my parcel?')
    await say('Where is 88213?')
    const ids = async (query: string) => (await rest('GET', `/tasks?${query}`)).body.tasks.map((t: any) => t.id)
    expect(await ids(`contextId=${open.contextId}`)).toEqual([open.id])
    expect(await ids('status=TASK_STATE_INPUT_REQUIRED')).toEqual([open.id])
    expect(await ids('statusTimestampAfter=2027-01-12T00:00:00Z')).toEqual([])
    for (const [query, field] of [['pageSize=0', 'pageSize'], ['pageSize=101', 'pageSize'], ['status=working', 'status'], ['pageToken=x', 'pageToken'], ['statusTimestampAfter=yesterday', 'statusTimestampAfter'], ['includeArtifacts=maybe', 'includeArtifacts']]) expect(no(await rest('GET', `/tasks?${query}`))).toEqual([400, field])
  })

  it('gives as much of the history as somebody asks for', async () => {
    const asked = await say('Where is my parcel?')
    await say('88213', { taskId: asked.id })
    const history = async (length: number | undefined) => ((await rpc('GetTask', { id: asked.id, ...(length === undefined ? {} : { historyLength: length }) })).body.result.history ?? []).length
    expect([await history(undefined), await history(0), await history(2), await history(99)]).toEqual([5, 0, 2, 5])
    expect((await say('Where is 88213?', {}, { historyLength: 0 })).history).toBeUndefined()
  })
})

describe('version 0.3', () => {
  const old = async (method: string, params: unknown) => ask(address('/a2a/v0.3'), 'POST', { jsonrpc: '2.0', id: 7, method, params }, bearer(await token()))
  const words = (text: string, more: Record<string, unknown> = {}) => ({ message: { kind: 'message', messageId: crypto.randomUUID(), role: 'user', parts: [{ kind: 'text', text }], ...more } })
  beforeEach(() => setCard({ protocols: ['0.3'] }))

  it('has another card at the same address', async () => {
    const got = await card()
    expect(got).toMatchObject({ protocolVersion: '0.3.0', url: address('/a2a/v0.3'), preferredTransport: 'JSONRPC', supportsAuthenticatedExtendedCard: true, security: [{ program: ['agents.ask'] }], securitySchemes: { program: { type: 'oauth2', flows: { clientCredentials: { scopes: {} } } } } })
    expect(got).not.toHaveProperty('supportedInterfaces')
    expect((await rpc('GetTask', { id: 'x' })).status).toBe(404)
    await setCard({ sign_in: 'key' })
    expect((await card()).securitySchemes.key).toEqual({ type: 'apiKey', in: 'header', name: FREIGHT_KEY_HEADER })
    await setCard({ protocols: ['1.0', '0.3'] })
    expect((await card()).supportedInterfaces.at(-1)).toEqual({ url: address('/a2a/v0.3'), protocolBinding: 'JSONRPC', protocolVersion: '0.3' })
  })

  it('has other names for everything', async () => {
    const asked = (await old('message/send', words('Where is my parcel?'))).body.result
    expect(asked).toMatchObject({ kind: 'task', status: { state: 'input-required', message: { kind: 'message', role: 'agent', parts: [{ kind: 'text' }] } } })
    const line = await old('message/stream', words('88213', { taskId: asked.id }))
    const events = line.text.trim().split('\n\n').map(block => JSON.parse(block.slice(6)).result)
    expect(events.map(e => [e.kind, e.status?.state ?? e.artifact.name, e.final])).toEqual([['task', 'working', undefined], ['status-update', 'working', false], ['artifact-update', 'Shipment 88213', undefined], ['artifact-update', 'Delivery note', undefined], ['status-update', 'completed', true]])
    expect(events[2].artifact.parts[1]).toMatchObject({ kind: 'data', data: { number: '88213' } })
    expect(events[3].artifact.parts[0]).toMatchObject({ kind: 'file', file: { name: 'delivery-note-88213.pdf', mimeType: 'application/pdf', bytes: expect.any(String) } })
    expect((await old('tasks/get', { id: asked.id, historyLength: 1 })).body.result.history).toHaveLength(1)
    expect((await old('tasks/cancel', { id: asked.id })).body.error.code).toBe(-32002)
    expect((await old('tasks/get', { id: 'x' })).body.error.code).toBe(-32001)
    expect((await old('SendMessage', words('x'))).body.error.code).toBe(-32601)
    expect((await old('tasks/list', {})).body.error.code).toBe(-32601)
    expect((await old('agent/getAuthenticatedExtendedCard', undefined)).body.result).toMatchObject({ protocolVersion: '0.3.0', skills: [{}, {}, { id: 'get-invoice' }] })
  })

  it('reads as strictly', async () => {
    for (const [params, field] of [
      [words('x', { role: 'ROLE_USER' }), 'message.role'],
      [words('x', { parts: [{ text: 'x' }] }), 'message.parts[0].kind'],
      [words('x', { parts: [{ kind: 'file', file: {} }] }), 'message.parts[0].file'],
      [words('x', { parts: [{ kind: 'file', file: 'x' }] }), 'message.parts[0].file'],
      [{ message: 'x' }, 'message'],
      [words('x', { parts: [{ kind: 'data', data: 'x' }] }), 'message.parts[0].data'],
      [{ ...words('x'), configuration: { pushNotificationConfig: { url: app.url, authentication: {} } } }, 'configuration.pushNotificationConfig.authentication.schemes'],
      [{}, 'message'],
    ] as const) expect(no(await old('message/send', params))).toEqual([-32602, field])
    expect((await old('message/send', { message: 'x' })).text).toContain('is an object')
    expect((await old('message/send', words('x', { parts: ['x'] }))).text).toContain('"field":"message.parts[0]","description":"is an object"')
    expect((await old('tasks/pushNotificationConfig/set', { taskId: 'x' })).text).toContain('"field":"pushNotificationConfig","description":"is required"')
    expect((await old('message/send', words('x', { parts: [{ kind: 'file', file: 'x' }] }))).text).toContain('is an object')
    const { id: taskId } = (await old('message/send', words('Where is my parcel?'))).body.result
    expect((await old('tasks/pushNotificationConfig/set', { taskId })).text).toContain('is required')
  })

  it('calls back with the whole task', async () => {
    const pushNotificationConfig = { url: `${app.url}/back`, token: 'made-up-token', authentication: { schemes: ['Bearer'], credentials: 'made-up-credentials' } }
    const now = (await old('message/send', { ...words('Where is 88213?'), configuration: { blocking: false, pushNotificationConfig } })).body.result
    expect(now.status.state).toBe('submitted')
    await until(() => app.seen.length === 2, 'two calls back')
    expect(app.seen.map(seen => [seen.body.kind, seen.body.id === now.id, seen.body.status.state])).toEqual([['task', true, 'working'], ['task', true, 'completed']])
    expect(app.seen[1]!.headers.get('x-a2a-notification-token')).toBe('made-up-token')
    const list = (await old('tasks/pushNotificationConfig/list', { id: now.id })).body.result
    expect(list).toMatchObject([{ taskId: now.id, pushNotificationConfig: { url: `${app.url}/back`, authentication: { schemes: ['Bearer'] } } }])
    const { id } = list[0].pushNotificationConfig
    expect((await old('tasks/pushNotificationConfig/get', { id: now.id, pushNotificationConfigId: id })).body.result).toEqual(list[0])
    expect((await old('tasks/pushNotificationConfig/delete', { id: now.id, pushNotificationConfigId: id })).body.result).toBeNull()
    expect((await old('tasks/pushNotificationConfig/set', { taskId: now.id, pushNotificationConfig: { url: `${app.url}/2` } })).body.result.pushNotificationConfig.url).toBe(`${app.url}/2`)
  })
})

describe('the faults of every service', () => {
  it('have the form of the way that was asked', async () => {
    apps.fault({ fault: 'limit_429', service: 'a2a', retry_after: 9, times: 2 })
    const over = await rpc('ListTasks', {})
    expect([over.status, over.headers.get('retry-after'), over.body.jsonrpc]).toEqual([429, '9', '2.0'])
    expect((await rest('GET', '/tasks')).body).toMatchObject({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } })
    apps.fault({ fault: 'error_500', service: 'a2a' })
    expect((await rest('GET', '/tasks')).status).toBe(500)
    const mine = await token()
    apps.fault({ fault: 'token_ended', service: 'a2a' })
    const list = () => ask(address('/a2a/rest/tasks'), 'GET', undefined, { ...VERSION, ...bearer(mine) })
    expect([(await list()).status, (await list()).status]).toEqual([401, 401])
    expect((await rest('GET', '/tasks')).status).toBe(200)
  })

  it('do the work, and lose the answer', async () => {
    apps.fault({ fault: 'lost_answer', path: '/a2a/v1' })
    const lost = message('Deliver 88213 on 2027-01-15')
    await expect(rpc('SendMessage', { message: lost })).rejects.toThrow()
    expect(state().shipments[0].changes).toBe(1)
    // Whoever looks finds the task by the number of the message
    const { tasks } = (await rpc('ListTasks', {})).body.result
    expect(tasks.filter((t: any) => t.history.some((m: any) => m.messageId === lost.messageId))).toHaveLength(1)
  })

  it('begin a world with what somebody says, and lead a connection to the agent in it', async () => {
    const world = apps.openWorld({ a2a: { card: { sign_in: 'key' }, shipments: [{ number: '90001', place: 'Graz' }], next: [{ way: 'asks' }] } })
    expect(world.urls.a2a).toBe(world.at(FREIGHT_HOST))
    const { agent } = world.state('a2a') as { agent: { card: { sign_in: string }; orders: number; shipments: Array<{ number: string; place: string }> } }
    expect([agent.card.sign_in, agent.orders, agent.shipments.find(({ number }) => number === '90001')?.place]).toEqual(['key', 1, 'Graz'])
    world.close()
    for (const start of [[], { card: 'key' }, { shipments: {} }, { shipments: [{ number: '1' }] }, { next: [{ way: 'sings' }] }, { tasks: [] }]) expect(() => apps.openWorld({ a2a: start })).toThrow()
  })

  it('keep worlds apart', async () => {
    const world = apps.openWorld()
    const theirs = freightOf(() => ({ ...apps, at: world.at }) as unknown as FakeApps)
    await theirs.say('Where is 88213?')
    expect(world.state('a2a').agent.tasks).toHaveLength(1)
    expect(state().tasks).toHaveLength(0)
    expect((await theirs.card()).supportedInterfaces[0].url).toStartWith(world.at(FREIGHT_HOST))
    world.close()
  })
})
