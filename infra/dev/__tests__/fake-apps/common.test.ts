/**
 * What all made-up outside services share (BAS-3, #1982): the faults, the worlds, the time, the log and the page /_dev. The server runs
 * alone on 127.0.0.1. No test waits for a fixed time: what comes later is asked for with `settle` or `forward`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BadCommand, BadOrder, DEV_SLACK_APP, DEV_TELEGRAM_BOT, FAKE_APPS_PORT, FAULT_KINDS, FAULTS, GUIDE_FILE, GUIDE_MARKS, madeUpAddress, parseArgs, PEOPLE, SERVICE_NAMES, servicesGuide, startFakeApps, telegramUser, type FakeApps, type FaultKind } from '../../fake-apps.ts'
import { FaultQueue, idOf, Limits, partsOf, readFaultOrder, uuidOf } from '../../fake-apps/core.ts'
import { DEV_ENTRA } from '../../fake-apps/microsoft/entra.ts'
import { ask, bearer, startApp, until, type TestApp } from './help.ts'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const BOT = bearer(DEV_SLACK_APP.botToken)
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
  app.seen.length = 0
  app.answers = null
})

const mia = PEOPLE.find(p => p.key === 'mia')!
/** A call that does something: a message of the bot in #general. */
const post = (text = 'hello', at = apps.at('slack.com')) => ask(`${at}/api/chat.postMessage`, 'POST', { channel: 'general', text }, BOT)
const posted = (of: { state(service: 'slack'): any } = apps): string[] => of.state('slack').channels.find((c: any) => c.name === 'general').messages.map((m: any) => m.text)

describe('a fault of a call', () => {
  it('error_500, limit_429 and token_ended do no work, and answer in the shape of the vendor', async () => {
    apps.fault({ fault: 'error_500', service: 'slack' })
    expect(await post()).toMatchObject({ status: 500, body: { ok: false, error: 'fatal_error' } })
    apps.fault({ fault: 'limit_429', service: 'slack', retry_after: 7 })
    const limited = await post()
    expect(limited).toMatchObject({ status: 429, body: { ok: false, error: 'ratelimited' } })
    expect(limited.headers.get('retry-after')).toBe('7')
    expect(posted()).toEqual([])
    apps.fault({ fault: 'token_ended', service: 'slack' })
    expect((await post()).body).toMatchObject({ ok: false, error: 'token_expired' })
    // It stays ended: this is no refusal of one call only
    expect((await post()).body).toMatchObject({ ok: false, error: 'token_expired' })
    apps.reset()
    expect((await post()).body.ok).toBe(true)
  })

  it('lost_answer does the work and closes the connection', async () => {
    apps.fault({ fault: 'lost_answer' })
    await expect(post('lost')).rejects.toThrow()
    expect(posted()).toEqual(['lost'])
    expect(apps.log.filter(e => e.way === 'call').at(-1)).toMatchObject({ fault: 'lost_answer', worked: 1, status: 0 })
  })

  it('twice does the work two times and gives the first answer', async () => {
    apps.fault({ fault: 'twice' })
    const { body } = await post('double')
    const [first, second] = apps.state('slack').channels.find((c: any) => c.name === 'general').messages
    expect(posted()).toEqual(['double', 'double'])
    expect(body.ts).toBe(first.ts)
    expect(second.ts).not.toBe(first.ts)
  })

  it('slow does the work when the call arrives, and answers later', async () => {
    apps.fault({ fault: 'slow', ms: 60 })
    const start = performance.now()
    const answer = post('slow')
    await until(() => posted().length === 1, 'the message')
    expect((await answer).body.ok).toBe(true)
    expect(performance.now() - start).toBeGreaterThanOrEqual(55)
  })

  it('small_pages makes the page smaller than was asked for, and the next page goes on', async () => {
    const list = (cursor = '') => ask(`${apps.at('slack.com')}/api/users.list?limit=1000&cursor=${encodeURIComponent(cursor)}`, 'GET', undefined, BOT)
    const all = (await list()).body.members.length
    expect(all).toBe(9)
    apps.fault({ fault: 'small_pages', size: 4, times: 3 })
    const sizes: number[] = []
    let cursor = ''
    do {
      const { body } = await list(cursor)
      sizes.push(body.members.length)
      cursor = body.response_metadata.next_cursor
    } while (cursor !== '')
    expect(sizes).toEqual([4, 4, 1])
  })

  it('wrong_shape does the work and answers 200 with something else', async () => {
    for (const [as, type] of [['json', 'application/json'], ['text', 'text/html'], ['broken_json', 'application/json']] as const) {
      apps.fault({ fault: 'wrong_shape', as })
      const got = await post(as)
      expect(got.status).toBe(200)
      expect(got.headers.get('content-type')).toStartWith(type)
      expect(got.body?.ok).toBeUndefined()
    }
    expect(posted()).toEqual(['json', 'text', 'broken_json'])
  })
})

describe('each fault happens exactly as often as it was ordered', () => {
  const calls = Object.entries(FAULTS).filter(([, f]) => f.meets === 'a call of the app').map(([kind]) => kind as FaultKind)
  const sends = Object.entries(FAULTS).filter(([, f]) => f.meets === 'a message to the app').map(([kind]) => kind as FaultKind)
  it('names every fault', () => expect([...calls, ...sends].sort()).toEqual([...FAULT_KINDS].sort()))

  for (const fault of calls)
    for (const times of [1, 3])
      it(`${fault}, ${times} of 5 calls`, async () => {
        const read = () => ask(`${apps.at('slack.com')}/api/users.list`, 'GET', undefined, BOT).catch(() => null)
        apps.fault({ fault, times, ...(fault === 'slow' ? { ms: 1 } : {}) })
        for (let i = 0; i < 5; i++) await read()
        expect(apps.log.map(e => e.fault)).toEqual(Array.from({ length: 5 }, (_, i) => (i < times ? fault : null)))
        expect(apps.waitingFaults()).toEqual([])
      })

  for (const fault of sends)
    for (const times of [1, 3])
      it(`${fault}, ${times} of 5 messages`, async () => {
        await apps.do('slack', 'app', { commands_url: `${app.url}/commands` })
        apps.fault({ fault, times })
        for (let i = 0; i < 5; i++) await apps.do('slack', 'command', { person: 'mia', command: '/agents', text: String(i) })
        expect(apps.log.filter(e => e.way === 'send').map(e => e.fault)).toEqual(Array.from({ length: 5 }, (_, i) => (i < times ? (fault === 'sent_twice' ? [fault, fault] : [fault]) : [null])).flat())
        expect(app.seen.length).toBe(fault === 'sent_twice' ? 5 + times : 5)
      })
})

describe('an order of a fault', () => {
  it('meets only what it names', async () => {
    apps.fault({ fault: 'error_500', service: 'telegram' })
    apps.fault({ fault: 'error_500', method: 'GET' })
    apps.fault({ fault: 'error_500', path: '/api/chat.update' })
    expect((await post()).status).toBe(200)
    expect(apps.waitingFaults().length).toBe(3)
    expect((await ask(`${apps.at('slack.com')}/api/users.list`, 'GET', undefined, BOT)).status).toBe(500)
    expect((await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/getMe`)).status).toBe(500)
    expect((await ask(`${apps.at('slack.com')}/api/chat.update`, 'POST', {}, BOT)).status).toBe(500)
    expect(apps.waitingFaults()).toEqual([])
  })

  it('can name what the call says, where a question and a change go the same way', async () => {
    const say = (text: string) => ask(`${apps.at('slack.com')}/api/chat.postMessage`, 'POST', { channel: 'C0GENERAL', text }, BOT)
    apps.fault({ fault: 'error_500', says: 'mutation' })
    expect((await say('a question')).status).toBe(200)
    expect((await say('a mutation')).status).toBe(500)
    expect((await say('a mutation')).status).toBe(200)
  })

  it('uses up the oldest first, and is taken back by DELETE', async () => {
    apps.fault({ fault: 'error_500' })
    apps.fault({ fault: 'limit_429' })
    expect([(await post()).status, (await post()).status, (await post()).status]).toEqual([500, 429, 200])
    apps.fault({ fault: 'error_500', times: 9 })
    expect((await ask(`${apps.url}/_dev/faults`, 'DELETE')).body).toEqual({ cleared: 1 })
    expect((await post()).status).toBe(200)
  })

  it('is refused with a sentence when it is wrong, and then nothing is ordered', async () => {
    const wrong: unknown[] = [null, [], 'text', {}, { fault: 'fire' }, { fault: 'slow', ms: -1 }, { fault: 'slow', ms: 1.5 }, { fault: 'error_500', times: 0 }, { fault: 'error_500', times: 100_001 }, { fault: 'error_500', time: 1 }, { fault: 'error_500', service: 'fax' }, { fault: 'error_500', ms: 5 }, { fault: 'error_500', says: '' }, { fault: 'error_500', says: 1 }, { fault: 'sent_twice', says: 'x' }, { fault: 'error_500', path: '' }, { fault: 'error_500', method: 'P OST' }, { fault: 'wrong_signature', method: 'POST' }, { fault: 'small_pages', size: 0 }, { fault: 'wrong_shape', as: 'xml' }, { fault: 'limit_429', retry_after: 'soon' }]
    for (const order of wrong) {
      expect(() => readFaultOrder(order, 1)).toThrow(BadOrder)
      const got = await ask(`${apps.url}/_dev/faults`, 'POST', order)
      expect(got.status).toBe(400)
      expect(typeof got.body.error).toBe('string')
    }
    expect((await ask(`${apps.url}/_dev/faults`, 'POST', '{"fault":')).status).toBe(400)
    expect(apps.waitingFaults()).toEqual([])
  })

  it('counts down in the queue without a call that does not match', () => {
    const queue = new FaultQueue()
    queue.order({ fault: 'wrong_signature', times: 2 })
    expect(queue.take('call', { service: 'slack', method: 'POST', path: 'x' })).toBeNull()
    expect(queue.take('send', { service: 'slack', method: 'POST', path: 'x' })).toMatchObject({ fault: 'wrong_signature', left: 1 })
    expect(queue.waiting()).toMatchObject([{ times: 2, left: 1 }])
  })
})

describe('worlds', () => {
  it('two tests at the same time do not see each other: messages, faults, log, addresses', async () => {
    const [one, two] = [apps.openWorld(), apps.openWorld()]
    const others = [startApp(), startApp()]
    try {
      for (const [i, world] of [one, two].entries()) {
        others[i]!.answers = seen => (seen.body.type === 'url_verification' ? new Response(seen.body.challenge) : new Response())
        await world.do('slack', 'app', { request_url: `${others[i]!.url}/events` })
      }
      others.forEach(o => (o.seen.length = 0))
      two.fault({ fault: 'error_500', times: 2 })
      await Promise.all([one.do('slack', 'say', { person: 'mia', text: 'only one' }), two.do('slack', 'say', { person: 'mia', text: 'only two' }), post('one answers', one.at('slack.com')), post('main')])
      expect(others.map(o => o.seen.map(s => s.body.event.text))).toEqual([['only one'], ['only two']])
      expect(posted(one)).toEqual(['one answers'])
      expect(posted(two)).toEqual([])
      expect(posted()).toEqual(['main'])
      expect((await post('two fails', two.at('slack.com'))).status).toBe(500)
      expect(one.waitingFaults()).toEqual([])
      expect(two.log.every(e => !e.what.includes('one'))).toBe(true)
    } finally {
      others.forEach(o => o.stop())
      one.close()
      two.close()
    }
  })

  it('are made, listed and taken away over HTTP, and their addresses stay in the world', async () => {
    const made = await ask(`${apps.url}/_dev/worlds`, 'POST')
    expect(made.status).toBe(201)
    const { url, id } = made.body
    expect(url).toBe(`${apps.url}/_worlds/${id}`)
    expect((await ask(`${apps.url}/_dev/worlds`)).body.worlds).toEqual([{ id, url }])
    const asked = await ask(`${url}/slack.com/api/files.getUploadURLExternal?length=3&filename=a.txt`, 'GET', undefined, BOT)
    expect(asked.body.upload_url).toStartWith(`${url}/files.slack.com/upload/`)
    expect((await ask(`${url}/sign-in.fabrikam.test/.well-known/oauth-authorization-server`)).body.issuer).toBe(`${url}/sign-in.fabrikam.test`)
    expect((await ask(`${url}/_dev/worlds`, 'POST')).status).toBe(404)
    expect((await ask(`${apps.url}/_dev/worlds/${id}`, 'DELETE')).status).toBe(200)
    expect((await ask(`${url}/slack.com/api/api.test`)).status).toBe(404)
    expect((await ask(`${apps.url}/_dev/worlds/${id}`, 'DELETE')).status).toBe(404)
    expect((await ask(`${apps.url}/_dev/worlds`, 'PUT')).status).toBe(405)
  })
})

describe('what the tests of a package ask a world for (docs/agents/tests.md)', () => {
  it('a start that nobody can hold makes no world', async () => {
    const wrong: unknown[] = [{ start: { slack: {} } }, { start: { nothing: {} } }, { start: { toString: {} } }, { start: [] }, { start: { todoist: { tasks: 'x' } } }, { other: 1 }, []]
    for (const body of wrong) expect((await ask(`${apps.url}/_dev/worlds`, 'POST', body)).status, JSON.stringify(body)).toBe(400)
    expect((await ask(`${apps.url}/_dev/worlds`)).body.worlds).toEqual([])
    expect(() => apps.openWorld({ nothing: {} })).toThrow('there is no service "nothing": there are sign_in, slack, ')
    for (const start of [{}, [], 'x', { did: {} }, { did: ['x'] }, { did: [{ to: 'mia' }] }, { did: [], more: 1 }]) expect(() => apps.openWorld({ slack: start })).toThrow('slack begins with { "did": [{ "command": "<one of its commands>", … }] }')
    expect(() => apps.openWorld({ microsoft: { did: [{ command: 'constructor' }] } })).toThrow('microsoft has no command "constructor": it has ')
    expect(() => apps.openWorld({ microsoft: { did: [{ command: 'mail', to: 'mia', colour: 'red' }] } })).toThrow('unknown field "colour"')
    expect((await ask(`${apps.url}/_dev/worlds`)).body.worlds).toEqual([])
  })

  it('what people did at a service before the test is there, in this world and in no other', async () => {
    const did = [{ command: 'site', site: 'Finance', app: 'write' }, { command: 'file', in: 'Finance/Contracts', path: 'In/Loan.txt', text: 'One', by: 'eddie' }, { command: 'file', in: 'Finance/Contracts', path: 'In/Loan.txt', text: 'Two', by: 'mia' }]
    const [one, other] = await Promise.all([{ start: { microsoft: { did } } }, {}].map(async (body) => (await ask(`${apps.url}/_dev/worlds`, 'POST', body)).body))
    const files = async ({ url }: { url: string }) => JSON.stringify((await ask(`${url}/_dev/state`)).body.microsoft.drives)
    expect(await files(one)).toContain('Loan.txt')
    expect(await files(other)).not.toContain('Loan.txt')
    for (const { id } of [one, other]) await ask(`${apps.url}/_dev/worlds/${id}`, 'DELETE')
  })

  it('the address of each service, and the access of a person where a service can give one', async () => {
    const { url, urls, id } = (await ask(`${apps.url}/_dev/worlds`, 'POST', {})).body
    // the settings of an agent name its card, which lies at a host. Every other connection reaches all hosts of a vendor below one address
    const { a2a, ...others } = urls
    expect([a2a, ...new Set(Object.values(others))]).toEqual([`${url}/freight.partner.test`, url])
    expect(Object.keys(urls)).toContain('todoist')
    const accounts = (body: unknown) => ask(`${url}/_dev/accounts`, 'POST', body)
    expect((await accounts({ system: 'todoist', account: 'mia' })).body).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String), expires_in: 3600 })
    for (const [body, says] of [[{ system: 'telegram', account: 'mia' }, 'gives no account here. These do: slack, microsoft, google, todoist'], [{ system: 'todoist', account: 'nobody' }, 'nobody'], [{ system: 'todoist' }, 'the body is'], [{ system: 'todoist', account: 'mia', more: 1 }, 'the body is']] as const) {
      const { status, body: { error } } = await accounts(body)
      expect([status, error]).toEqual([400, expect.stringContaining(says)])
    }
    // who is no guest has no account at the company
    expect(await accounts({ system: 'microsoft', account: 'otto' })).toMatchObject({ status: 400, body: { error: 'Otto Outside is no guest of Fabrikam, so there is no account to sign in with. The command guest makes one' } })
    await ask(`${url}/_dev/microsoft/guest`, 'POST', { person: 'otto' })
    for (const [account, address] of [['mia', 'member@acme.test'], ['otto', 'otto@northwind.test']]) {
      const { access_token: token, refresh_token: refresh } = (await accounts({ system: 'microsoft', account })).body
      const me = await fetch(`${url}/graph.microsoft.com/v1.0/me`, { headers: { authorization: `Bearer ${token}` } })
      expect([me.status, ((await me.json()) as { mail: string }).mail]).toEqual([200, address])
      // and the access is renewed as after a sign-in
      const { tenantId, connections } = DEV_ENTRA
      const again = await fetch(`${url}/login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: connections.clientId, client_secret: connections.clientSecret, scope: 'https://graph.microsoft.com/.default' }),
      })
      expect([again.status, ((await again.json()) as { scope: string }).scope]).toEqual([200, expect.stringContaining('https://graph.microsoft.com/Files.ReadWrite')])
    }
    expect((await ask(`${url}/_dev/accounts`)).status).toBe(405)
    await ask(`${apps.url}/_dev/worlds/${id}`, 'DELETE')
  })

  it('a fault for one address with a part that can be anything, and only for that one', async () => {
    const order = (body: unknown) => ask(`${apps.url}/_dev/faults`, 'POST', body)
    expect((await order({ fault: 'error_500', system: 'slack', method: 'POST', pattern: '/slack.com/api/{call}' })).status).toBe(201)
    const got = []
    for (const path of ['/slack.com/api', '/slack.com/api/a/b', '/slack.com/api/api.test', '/slack.com/api/api.test']) got.push((await ask(`${apps.url}${path}`, 'POST')).status)
    expect([got[0] === 500, got[1] === 500, got[2] === 500, got[3] === 500]).toEqual([false, false, true, false])
    for (const [body, says] of [[{ fault: 'error_500', pattern: 'slack.com' }, 'whole path'], [{ fault: 'error_500', pattern: '/a?b' }, 'whole path'], [{ fault: 'sent_twice', pattern: '/a' }, 'a call of the app only'], [{ fault: 'error_500', system: 'nothing' }, 'service is one of']] as const) {
      const { status, body: { error } } = await order(body)
      expect([status, error]).toEqual([400, expect.stringContaining(says)])
    }
  })

  it('does what waits, or only what falls into a time', async () => {
    const still = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      await ask(`${still.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/setWebhook`, 'POST', { url: `${app.url}/telegram` })
      let failures = 1
      app.answers = () => new Response(null, { status: failures-- > 0 ? 503 : 200 })
      await still.do('telegram', 'say', { person: 'mia', text: 'hi' })
      const settle = (body?: unknown) => ask(`${still.url}/_dev/settle`, 'POST', body)
      for (const wrong of [{ within_ms: -1 }, { within_ms: 1.5 }, { within_ms: '5' }, { ms: 5 }]) expect((await settle(wrong)).status).toBe(400)
      await settle({ within_ms: 999 })
      expect(app.seen).toHaveLength(1)
      await settle()
      expect(app.seen).toHaveLength(2)
    } finally {
      await still.stop()
    }
  })
})

describe('messages to an app', () => {
  const listen = () => apps.do('telegram', 'say', { person: 'mia', text: 'hi' })
  beforeEach(async () => {
    await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/setWebhook`, 'POST', { url: `${app.url}/telegram`, secret_token: 'made-up' })
  })

  it('are sent again after a failure, when their time has come, and not after a success', async () => {
    // A clock that stands still, so that only `forward` moves the time
    const still = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      await ask(`${still.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/setWebhook`, 'POST', { url: `${app.url}/telegram` })
      let failures = 2
      app.answers = () => new Response(null, { status: failures-- > 0 ? 503 : 200 })
      await still.do('telegram', 'say', { person: 'mia', text: 'hi' })
      expect([await still.forward(999), await still.forward(1), await still.forward(4999), await still.forward(1), await still.forward(3600_000)]).toEqual([0, 1, 0, 1, 0])
      expect(still.log.filter(e => e.way === 'send')).toMatchObject([{ attempt: 1, status: 503 }, { attempt: 2, status: 503 }, { attempt: 3, status: 200 }])
      expect(new Set(app.seen.map(s => s.body.update_id)).size).toBe(1)
    } finally {
      await still.stop()
    }
  })

  it('settle does at once what waits, and reset forgets it', async () => {
    app.answers = () => new Response(null, { status: 500 })
    await listen()
    expect((await ask(`${apps.url}/_dev/settle`, 'POST')).body).toEqual({ done: 1, waiting: 1 })
    apps.reset()
    expect(await apps.settle()).toBe(0)
    expect(app.seen.length).toBe(2)
  })

  it('go to this machine only, whoever asks', async () => {
    for (const url of ['https://example.com/hook', 'http://192.168.0.1/x', 'http://127.0.0.1.example.com/', 'ftp://127.0.0.1/', 'http://localhost.evil.test/', '//127.0.0.1/', 42, '']) await expect(apps.do('slack', 'app', { request_url: url })).rejects.toThrow(BadCommand)
    const got = await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/setWebhook`, 'POST', { url: 'https://example.com/hook' })
    expect(got.status).toBe(400)
  })

  it('a redirect is not followed', async () => {
    app.answers = seen => (seen.path === '/telegram' ? new Response(null, { status: 302, headers: { location: `${app.url}/other` } }) : new Response())
    await listen()
    expect(app.seen.map(s => s.path)).toEqual(['/telegram'])
  })

  it('an app that is away gets the message when it is back', async () => {
    const away = startApp()
    await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/setWebhook`, 'POST', { url: `${away.url}/telegram` })
    away.stop()
    expect(await listen()).toMatchObject({ answer: { status: 0, problem: 'no_connection' } })
    expect(apps.log.at(-1)).toMatchObject({ way: 'send', status: 0 })
  })
})

describe('the time of the services', () => {
  it('goes on by a command, and a token that lasted an hour is refused then', async () => {
    const { sign_in: signIn } = (await ask(`${apps.url}/_dev`)).body.services
    const token = await ask(`${apps.at('sign-in.fabrikam.test')}/token`, 'POST', new URLSearchParams({ grant_type: 'client_credentials', client_id: signIn.sign_ins.with_secret.clientId, client_secret: signIn.sign_ins.with_secret.clientSecret, scope: 'records.read' }))
    const look = async () => (await ask(`${apps.at('sign-in.fabrikam.test')}/userinfo`, 'GET', undefined, bearer(token.body.access_token))).body.error
    expect(await look()).toBe('insufficient_scope')
    expect((await ask(`${apps.url}/_dev/clock`, 'POST', { forward_ms: 3600_000 })).status).toBe(200)
    expect(await look()).toBe('invalid_token')
    for (const body of [{}, { forward_ms: -1 }, { forward_ms: '5' }, { forward_ms: 1e15 }, { forward_ms: 5, more: 1 }]) expect((await ask(`${apps.url}/_dev/clock`, 'POST', body)).status).toBe(400)
  })
})

describe('limits', () => {
  it('fill up again with the time, and can be turned off', async () => {
    let time = 0
    const limits = new Limits(() => new Date(time))
    expect([limits.take('a', 2, 1), limits.take('a', 2, 1), limits.take('a', 2, 1), limits.take('b', 2, 1)]).toEqual([null, null, 1, null])
    time += 999
    expect(limits.take('a', 2, 1)).toBe(1)
    time += 1
    expect(limits.take('a', 2, 1)).toBeNull()
    const statuses = async () => (await Promise.all(Array.from({ length: 8 }, () => post()))).filter(got => got.status === 429).length
    expect(await statuses()).toBe(3)
    expect((await ask(`${apps.url}/_dev/limits`, 'POST', { on: false })).body).toEqual({ on: false })
    expect(await statuses()).toBe(0)
    expect((await ask(`${apps.url}/_dev/limits`, 'POST', { on: 'no' })).status).toBe(400)
  })
})

describe('the log', () => {
  it('holds each call and message in order, and no credential', async () => {
    await post('a secret text of a person')
    await ask(`${apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}/getMe?token=${DEV_TELEGRAM_BOT.token}`)
    await ask(`${apps.at('files.slack.com')}/files-pri/x?code=abc123&ticket=t99&ok=1`)
    const got = await ask(`${apps.url}/_dev/log`)
    expect(got.body.log.map((e: any) => `${e.what} ${e.signIn}`)).toEqual(['POST slack.com/api/chat.postMessage bearer', 'GET api.telegram.org/bot…/getMe?token=… none', 'GET files.slack.com/files-pri/x?code=…&ticket=…&ok=1 none'])
    for (const secret of [DEV_SLACK_APP.botToken, DEV_TELEGRAM_BOT.token, 'abc123', 't99', 'a secret text']) expect(got.text).not.toContain(secret)
  })
})

describe('the page /_dev', () => {
  const html = { accept: 'text/html,application/xhtml+xml' }
  it('lists every service with its made-up sign-ins, its commands and what it refuses, and every fault, for a program and for a person', async () => {
    const { body } = await ask(`${apps.url}/_dev`)
    const page = (await ask(`${apps.url}/_dev`, 'GET', undefined, html)).text
    const names = Object.keys(body.services)
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(name => (SERVICE_NAMES as readonly string[]).includes(name))).toBe(true)
    for (const [name, service] of Object.entries<any>(body.services)) {
      expect(service.guide.refusals.length, name).toBeGreaterThanOrEqual(5)
      for (const refusal of service.guide.refusals) expect(refusal.document, name).toMatch(/^https:\/\//)
      expect(service.guide.read, name).toMatch(/^2026-\d\d-\d\d$/)
      expect(service.guide.notPlayed.length, name).toBeGreaterThan(0)
      expect(Object.keys(service.sign_ins).length, name).toBeGreaterThan(0)
      expect(page).toContain(`id="${name}"`)
      for (const [host, url] of Object.entries<string>(service.hosts)) {
        expect(url).toBe(`${apps.url}/${host}`)
        expect(page).toContain(url)
      }
      for (const command of Object.keys(service.commands)) expect(page).toContain(`/_dev/${name}/${command}`)
    }
    expect(Object.keys(body.faults)).toEqual([...FAULT_KINDS])
    for (const fault of FAULT_KINDS) expect(page).toContain(`value="${fault}"`)
    expect(page).toContain(DEV_SLACK_APP.signingSecret)
  })

  it('shows what arrived and what was sent as text, never as a part of the page', async () => {
    await apps.do('slack', 'say', { person: 'mia', text: '<script>alert(1)</script> שלום' })
    await post('**bold** <img src=x onerror=alert(2)>')
    const page = (await ask(`${apps.url}/_dev`, 'GET', undefined, html)).text
    expect(page).not.toContain('<script>')
    expect(page).not.toContain('<img')
    expect(page).toContain('שלום')
    expect(page).toContain('Mia Member')
  })

  it('takes the forms of a browser, and none of a page of another site', async () => {
    const said = await ask(`${apps.url}/_dev/slack/say`, 'POST', new URLSearchParams({ person: 'mia', text: 'from a form' }), html)
    // Back to the page with a new look at it, so that a reload does not say it again
    expect(said.status).toBe(303)
    const page = (await ask(said.headers.get('location')!, 'GET', undefined, html)).text
    expect(page).toContain('from a form')
    expect(page).toContain('role="status">Done: ')
    expect((await ask(`${apps.url}/_dev/faults`, 'POST', new URLSearchParams({ fault: 'error_500', times: '2', service: '', path: '' }))).status).toBe(303)
    expect((await ask(`${apps.url}/_dev`, 'GET', undefined, html)).text).toContain('Still to come')
    expect(apps.waitingFaults()).toMatchObject([{ fault: 'error_500', left: 2 }])
    expect((await ask(`${apps.url}/_dev/slack/invite`, 'POST', new URLSearchParams({ json: '{"person":"mia","channel":"random"}' }))).status).toBe(303)
    expect((await ask(`${apps.url}/_dev?done=${encodeURIComponent('<script>')}`, 'GET', undefined, html)).text).not.toContain('<script>')
    const wrong = await ask(`${apps.url}/_dev/slack/invite`, 'POST', new URLSearchParams({ json: 'nothing' }))
    expect(wrong.status).toBe(400)
    expect(wrong.text).toContain('the input is a JSON object')
    expect((await ask(`${apps.url}/_dev/faults`, 'DELETE', undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await ask(`${apps.url}/_dev/worlds`, 'POST', undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(apps.waitingFaults().length).toBe(1)
  })

  it('says what is not there', async () => {
    expect((await ask(`${apps.url}/_dev/nothing`)).status).toBe(404)
    expect((await ask(`${apps.url}/_dev/slack/dance`, 'POST', {})).body.error).toContain('it has app, say, press')
    expect((await ask(`${apps.url}/_dev/slack/toString`, 'POST', {})).status).toBe(400)
    expect((await ask(`${apps.url}/_dev/fax/say`, 'POST', {})).status).toBe(400)
    expect((await ask(`${apps.url}/_dev/slack/say`)).status).toBe(405)
    expect((await ask(`${apps.url}/_dev/slack/say`, 'POST', { person: 'nobody', text: 'x' })).body.error).toContain('there is no person')
    expect((await ask(`${apps.url}/_dev/slack/say`, 'POST', { person: 'mia', txt: 'x' })).body.error).toContain('unknown field "txt"')
    expect((await ask(`${apps.url}/_dev/slack/say`, 'POST', '[]')).status).toBe(400)
    expect((await ask(`${apps.url}/example.com/x`)).body.error).toContain('nobody answers for the host "example.com"')
    expect((await ask(`${apps.url}/`)).status).toBe(404)
    expect((await ask(`${apps.url}/_dev/state?service=fax`)).status).toBe(404)
    expect(Object.keys((await ask(`${apps.url}/_dev/state`)).body)).toContain('slack')
    expect((await ask(`${apps.url}/_dev/state?service=telegram`)).body.webhook.url).toBe('')
    expect((await ask(`${apps.url}/healthz`)).body).toMatchObject({ ok: true, name: 'fake-apps', pid: process.pid })
  })
})

describe('the program', () => {
  it('goes away and comes back with everything that was there', async () => {
    await post('before')
    await apps.pause()
    await expect(post('while away')).rejects.toThrow()
    await apps.resume()
    await post('after')
    expect(posted()).toEqual(['before', 'after'])
  })

  it('reads its options, and listens on this machine only', () => {
    expect(parseArgs([], {})).toEqual({ port: FAKE_APPS_PORT, hostname: '127.0.0.1', json: false, writeGuide: false, ownNames: [] })
    expect(parseArgs(['--port', '0', '--json', '--host', '::1'], {})).toEqual({ port: 0, hostname: '::1', json: true, writeGuide: false, ownNames: [] })
    expect(parseArgs(['--own-names', 'slack,telegram'], {}).ownNames).toEqual(['slack', 'telegram'])
    expect(parseArgs([], { NEXGILE_DEV_APPS_PORT: '4254' }).port).toBe(4254)
    for (const wrong of [['--port', 'x'], ['--port', '70000'], ['--host', '0.0.0.0'], ['--fast'], ['--own-names'], ['--own-names', 'slack,nobody']]) expect(() => parseArgs(wrong, {})).toThrow()
  })

  const run = (env: Record<string, string>) => Bun.spawn([process.execPath, '--no-env-file', 'infra/dev/fake-apps.ts', '--port', '0', '--json'], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env }, stdout: 'pipe', stderr: 'pipe' })
  for (const where of ['staging', 'production'])
    it(`refuses to start with NEXGILE_ENV=${where}`, async () => {
      const child = run({ NEXGILE_ENV: where })
      expect(await child.exited).toBe(1)
      expect(await new Response(child.stderr).text()).toContain(`refusing to start with NEXGILE_ENV=${where}`)
      expect(await new Response(child.stdout).text()).toBe('')
    })

  it('starts alone, says where it is, and answers', async () => {
    const child = run({})
    try {
      const reader = child.stdout.getReader()
      let text = ''
      while (!text.includes('\n')) text += new TextDecoder().decode((await reader.read()).value)
      const { url, pid } = JSON.parse(text.split('\n')[0]!) as { url: string; pid: number }
      expect((await ask(`${url}/healthz`)).body).toMatchObject({ name: 'fake-apps', pid })
    } finally {
      child.kill('SIGTERM')
      // on Windows a signal ends a program at once, without a word
      expect(await child.exited).toBe(process.platform === 'win32' ? 143 : 0)
    }
  })
})

describe('the guide', () => {
  const guide = readFileSync(join(ROOT, GUIDE_FILE), 'utf8')
  it('says of each service what the program says: otherwise run `bun infra/dev/fake-apps.ts --write-guide`', () => {
    expect(guide.split(GUIDE_MARKS[0])[1]!.split(GUIDE_MARKS[1])[0]!.trim()).toBe(servicesGuide().trim())
  })
  it('names each fault as the program does', () => {
    for (const fault of FAULT_KINDS) expect(guide).toContain(`| \`${fault}\` |`)
  })
})

describe('small parts', () => {
  it('ids are the same after each start and differ from person to person', () => {
    expect(idOf('U0', 'mia')).toBe(idOf('U0', 'mia'))
    expect(idOf('U0', 'mia')).toMatch(/^U0[A-Z2-9]{9}$/)
    expect(uuidOf(mia.email)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(new Set(PEOPLE.map(telegramUser)).size).toBe(PEOPLE.length)
    expect(PEOPLE.every(p => p.email.endsWith('.test'))).toBe(true)
  })
  it('a path is held against a pattern, and decoded once', () => {
    expect(partsOf('/v1/users/a%2Fb/x', '/v1/users/{user}/x')).toEqual({ user: 'a/b' })
    expect(partsOf('/v1/users/a/b/x', '/v1/users/{user}/x')).toBeNull()
    expect(partsOf('/f/a/b.txt', '/f/{+path}')).toEqual({ path: 'a/b.txt' })
    expect(partsOf('/f/%E0%A4%A', '/f/{x}')).toEqual({ x: '%E0%A4%A' })
  })
  it('a real address becomes the made-up one', () => expect(madeUpAddress('http://127.0.0.1:4154', 'https://slack.com/api/x?a=1')).toBe('http://127.0.0.1:4154/slack.com/api/x?a=1'))
})
