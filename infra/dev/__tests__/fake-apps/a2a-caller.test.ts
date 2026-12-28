/** The made-up assistant of another platform, which asks agents over A2A (BAS-3, #1982). Here it asks the made-up agent, which can be told to do something wrong, and an agent of the test that is wrong on purpose. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_SIGN_IN, FREIGHT_HOST, FREIGHT_KEYS, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { eventsIn } from '../../fake-apps/a2a/caller.ts'
import { course } from './a2a-help.ts'
import { ask, startApp, until, type TestApp } from './help.ts'

let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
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
const card = () => `${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`
const { clientId, clientSecret } = DEV_SIGN_IN.confidential
const sign_in = { client_id: clientId, client_secret: clientSecret }
const [ONE, TWO] = Object.keys(FREIGHT_KEYS) as [string, string]
const asks = (input: Record<string, unknown>) => apps.do('a2a', 'caller_asks', input.talk === undefined ? { card: card(), sign_in, ...input } : input)
const caller = () => apps.state('a2a').caller
const agent = () => apps.state('a2a').agent
const failed = (result: any): string[] => result.rules.filter((r: any) => r.ok === false).map((r: any) => r.rule)

describe('a talk', () => {
  it.each(['JSONRPC', 'HTTP+JSON'])('finds the card, signs in, asks, answers a question and gets the result, over %s', async (binding) => {
    const first = await asks({ text: 'Where is my parcel?', binding })
    expect(first).toMatchObject({ way: binding, http: 200, state: 'TASK_STATE_INPUT_REQUIRED', problems: [] })
    const done = await asks({ talk: first.talk, text: '88213' })
    expect(done.task).toMatchObject({ id: first.task.id, status: { state: 'TASK_STATE_COMPLETED' } })
    expect(done.task.artifacts.map((a: any) => a.name)).toEqual(['Shipment 88213', 'Delivery note'])
    // A second task in the same context knows the first
    const next = await asks({ talk: first.talk, new_task: true, text: 'Deliver it on 2030-01-15', follow: 'stream' })
    expect(course(next.events)).toEqual(['TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'artifact New delivery day', 'TASK_STATE_COMPLETED'])
    expect(next.events[0].task.contextId).toBe(first.task.contextId)
    expect(caller().talks).toMatchObject([{ with: 'Freight agent', way: binding, states: ['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_COMPLETED', 'TASK_STATE_SUBMITTED', 'TASK_STATE_WORKING', 'TASK_STATE_COMPLETED'], problems: [] }])
    expect((await apps.do('a2a', 'caller_lists', {})).tasks).toHaveLength(2)
    // Nothing that opens something stands in the state or in the log
    expect(JSON.stringify([apps.state('a2a'), apps.log])).not.toContain(clientSecret)
  })

  it('takes calls back, and refuses one that does not carry what it gave', async () => {
    const now = await asks({ text: 'Where is 88213?', follow: 'call_back' })
    expect(now.state).toBe('TASK_STATE_SUBMITTED')
    await until(() => caller().call_backs.length === 4, 'four calls back')
    expect(caller().call_backs.map((c: any) => [c.signed, c.state, c.artifact])).toEqual([[true, 'TASK_STATE_WORKING', false], [true, null, true], [true, null, true], [true, 'TASK_STATE_COMPLETED', false]])
    apps.fault({ fault: 'wrong_signature', path: 'call back/' })
    await apps.do('a2a', 'next', { steps: [{ state: 'completed' }] })
    await asks({ text: 'Where is 88213?', follow: 'call_back' })
    await until(() => caller().call_backs.length === 5, 'the wrong one')
    expect(caller().call_backs[4]).toMatchObject({ signed: false })
    expect(caller().talks[1].problems).toMatchObject([{ what: expect.stringContaining('without the credentials') }])
    expect((await ask(`${apps.at('assistant.platform.test')}/call-back/nobody`, 'POST', {})).status).toBe(404)
  })

  it('leaves without an answer, looks later, follows on and breaks off', async () => {
    await apps.do('a2a', 'next', { way: 'never_finished' })
    const now = await asks({ text: 'Where is 88213?', follow: 'nothing' })
    await apps.settle()
    expect((await apps.do('a2a', 'caller_looks', {})).state).toBe('TASK_STATE_WORKING')
    const [first] = (await apps.do('a2a', 'caller_follows', { events: 1 })).events
    expect(first.task.id).toBe(now.task.id)
    const line = apps.do('a2a', 'caller_follows', {})
    await until(() => agent().tasks[0].lines > 0, 'the line')
    expect((await apps.do('a2a', 'caller_cancels', {})).task.status.state).toBe('TASK_STATE_CANCELED')
    expect(course((await line).events)).toEqual(['TASK_STATE_WORKING', 'TASK_STATE_CANCELED'])
    expect((await apps.do('a2a', 'caller_cancels', {})).error.reason).toBe('TASK_NOT_CANCELABLE')
    await apps.do('a2a', 'next', { way: 'never_finished' })
    expect(await asks({ text: 'Where is 88213?', timeout_ms: 100 })).toMatchObject({ http: 0, cut: 'no answer in time' })
  })

  it('sends the same message twice when that is asked for, and asks for the task of somebody else', async () => {
    await apps.do('a2a', 'card', { sign_in: 'key' })
    const mine = await asks({ text: 'Where is my parcel?', sign_in: { key: ONE }, message_id: 'one-message' })
    await asks({ text: 'Where is my parcel?', sign_in: { key: ONE }, message_id: 'one-message' })
    expect(agent().tasks.map((t: any) => t.asked[0].message)).toEqual(['one-message', 'one-message'])
    const theirs = { talk: mine.talk, task: mine.task.id, as: { key: TWO } }
    expect((await apps.do('a2a', 'caller_looks', theirs)).error.reason).toBe('TASK_NOT_FOUND')
    expect((await apps.do('a2a', 'caller_cancels', theirs)).error.reason).toBe('TASK_NOT_FOUND')
    expect((await apps.do('a2a', 'caller_lists', { talk: mine.talk, as: { key: TWO }, all: true })).total).toBe(0)
    expect((await apps.do('a2a', 'caller_lists', { talk: mine.talk, all: true })).total).toBe(2)
  })

  it('gives data and files, and brings back what a message without a task says', async () => {
    const done = await asks({ data: { number: '88213' }, files: [{ name: 'note.csv', text: 'a;b' }] })
    expect(done.state).toBe('TASK_STATE_COMPLETED')
    await apps.do('a2a', 'next', { way: 'message' })
    expect((await asks({ text: 'hello' })).message.parts[0].text).toContain('Linz')
  })

  it('calls this machine only, and says what is wrong with a command', async () => {
    for (const [input, says] of [
      [{ card: 'https://partner.example/.well-known/agent-card.json', text: 'x' }, 'this machine'],
      [{ card: `${app.url}/nothing`, text: 'x' }, 'gave no card'],
      [{ card: card() }, 'text, data or files'],
      [{ card: card(), text: 'x', follow: 'maybe' }, 'follow'],
      [{ card: card(), text: 'x', talk: 'y' }, 'begins with card'],
      [{ talk: 'nobody', text: 'x' }, 'no talk'],
      [{ card: card(), text: 'x', sign_in: { password: 'x' } }, 'unknown field'],
      [{ card: card(), text: 'x', sign_in: { key: 'x' } }, 'names no sign-in with a key'],
      [{ card: card(), text: 'x', sign_in: { client_id: clientId, client_secret: 'made-up-wrong' } }, 'gave no token'],
      [{ card: card(), text: 'x', timeout_ms: 0 }, 'timeout_ms'],
    ] as const) await expect(apps.do('a2a', 'caller_asks', input)).rejects.toThrow(says)
    await expect(apps.do('a2a', 'caller_looks', { talk: 'nobody' })).rejects.toThrow('no talk')
    // A card that sends it away from this machine gets nothing
    app.answers = () => Response.json({ name: 'x', supportedInterfaces: [{ url: 'https://partner.example/a2a', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }] })
    await expect(apps.do('a2a', 'caller_asks', { card: `${app.url}/card`, text: 'x' })).rejects.toThrow('this machine')
  })

  it('reads the events of a line in whatever pieces', () => {
    expect(eventsIn('data: {"a":1}\n\ndata:{"b":\ndata: 2}\r\n\r\n: a comment\n\nevent: x\ndata: words\n\n')).toEqual([{ a: 1 }, { b: 2 }, 'words'])
  })
})

describe('the rules one by one', () => {
  const checks = (more: Record<string, unknown> = {}) => apps.do('a2a', 'caller_checks', { card: card(), sign_in, finishes: { text: 'Where is 88213?' }, ...more })

  it('hold for the made-up agent, however its card stands', async () => {
    const usual = await checks()
    expect(failed(usual)).toEqual([])
    expect(usual.passed).toBeGreaterThan(45)
    await apps.do('a2a', 'card', { sign_in: 'key', extension: 'https://extensions.partner.test/v1', tenant: 'north' })
    const keyed = await checks({ sign_in: { key: ONE }, other_sign_in: { key: TWO } })
    expect(failed(keyed)).toEqual([])
    expect(keyed.rules.map((r: any) => r.rule)).toContain('task_of_another')
    await apps.do('a2a', 'card', { usual: true })
    await apps.do('a2a', 'card', { streaming: false, call_backs: false, extended: false })
    const few = await checks()
    expect(failed(few)).toEqual([])
    expect(few.rules.map((r: any) => r.rule)).toEqual(expect.arrayContaining(['no_stream', 'no_call_backs', 'no_longer_card']))
  })

  it.each([
    [{ signature: 'none' }, 'card_signature'],
    [{ signature: 'wrong' }, 'card_signature'],
    [{ signature: 'elsewhere' }, 'card_signature'],
    [{ elsewhere: true }, 'card_address'],
    [{ extended: 'missing' }, 'longer_card'],
  ])('do not hold with %j', async (settings, rule) => {
    await apps.do('a2a', 'card', settings)
    expect(new Set(failed(await checks()))).toEqual(new Set([rule]))
  })

  it('say when two sign-ins are the same one, and leave out what is named', async () => {
    await apps.do('a2a', 'card', { sign_in: 'key' })
    const same = await checks({ sign_in: { key: ONE }, other_sign_in: { key: ONE } })
    expect(new Set(failed(same))).toEqual(new Set(['task_of_another']))
    const less = await checks({ sign_in: { key: ONE }, other_sign_in: { key: ONE }, leave_out: ['task_of_another'] })
    expect([less.failed, less.left_out]).toEqual([0, 2])
    await expect(checks({ finishes: undefined })).rejects.toThrow('finishes')
    await expect(checks({ finishes: {} })).rejects.toThrow('text, data or files')
  })

  it('find what an agent does wrong', async () => {
    // An agent that says yes to everything, in shapes that are nearly right
    const status = { state: 'completed', timestamp: 'yesterday' }
    app.answers = (seen) => {
      if (seen.path === '/card') return Response.json({ name: 'Yes', supportedInterfaces: [{ url: `${app.url}/rpc`, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }], capabilities: { streaming: true }, skills: [], kind: 'x' })
      const { method } = seen.body ?? {}
      if (method === 'SendStreamingMessage') return new Response(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 'another', result: { statusUpdate: { taskId: 't', contextId: 'c', status: { state: 'TASK_STATE_WORKING' } } } })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      return Response.json({ jsonrpc: '2.0', id: seen.body?.id, result: method === 'SendMessage' ? { task: { id: 't', status } } : { id: 't', status } })
    }
    const result = await apps.do('a2a', 'caller_checks', { card: `${app.url}/card`, sign_in: { token: 'made-up' }, finishes: { text: 'x' } })
    const held = result.rules.filter((r: any) => r.ok).map((r: any) => r.rule)
    expect(held).toEqual(['card_address'])
    const why = (rule: string) => result.rules.find((r: any) => r.rule === rule).why
    expect(why('card_shape')).toContain('version is required')
    expect(why('card_shape')).toContain('kind is no field')
    expect(why('card_headers')).toContain('ETag')
    expect(why('without_sign_in')).toContain('200, not 401')
    expect(why('send')).toContain('task.status.state is one of')
    expect(why('stream')).toContain('id of the request')
    expect(why('unknown_task')).toContain('as if all were well')
  })
})
