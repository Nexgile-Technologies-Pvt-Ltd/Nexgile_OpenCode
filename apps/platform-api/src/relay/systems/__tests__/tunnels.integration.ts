/**
 * MCH-12 (#2337): the connections of programs to systems, with platform-api listening and both ends calling it: who gets one, who does not
 * and what they hear, what ends one that is open, and that the bytes come through whole, also when the ends are at two copies of the service.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { SYSTEMS_TUNNEL_PATH } from '@nexgile/platform-client/internal'
import { TUNNEL_LIMITS, TunnelStream } from '@nexgile/tunnel'
import { SYSTEM_LIMITS } from '../rules.ts'
import { A, anotherCopy, call, clearSystems, closeSystemsWorld, DATABASE, dial, echo, first, flip, FLAG, list, machineOfThread, offering, open, openSystemsWorld, P, PACKAGES, read, refusalOf, relays, ruleSet, serving, tell, until, w, workspace, type Copy, type Serving } from './systems-world.ts'

const HOST = 'db.acme.internal'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const servings: Serving[] = []
const serve = (...args: Parameters<typeof serving>): Serving => {
  const s = serving(...args)
  servings.push(s)
  return s
}
const rows = async (table: string): Promise<number> => (await w.t.admin.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table} where org_id = '${A}'`))[0]!.n
const isClean = async () => (await rows('relay_tunnels')) + (await rows('relay_orders')) + (await rows('relay_tunnel_parts')) === 0
const uses = async (name = 'orders-db') => (await call('GET', `/network/systems/${(await list()).items.find((s: any) => s.name === name).id}/uses`)).body.items as any[]

beforeAll(() => openSystemsWorld('tunnels'))
afterAll(closeSystemsWorld)
beforeEach(clearSystems)
afterEach(async () => {
  await Promise.all(servings.splice(0).map((s) => s.stop()))
})

/** A database that is open for a workspace, and a relay that answers for it. */
async function ready(answer: Parameters<typeof serving>[1] = echo, copyOf?: (nth: number) => Copy) {
  const { id, relay } = await offering(DATABASE, PACKAGES)
  await open('orders-db')
  const mine = await workspace()
  return { connectionId: id, relay, ...mine, served: serve(relay, answer, copyOf) }
}

describe('a connection', () => {
  test('carries what the program and the system say, and ends when both are done', async () => {
    const { session, served, id } = await ready()
    const line = await dial(session, HOST, 5432, { person: P.owner.userId })
    // before the relay is there
    line.write('select 1;')
    await line.opened
    expect((await read(line, 9)).toString()).toBe('select 1;')
    line.end('select 2;')
    expect((await read(line, 9)).toString()).toBe('select 2;')
    await new Promise((resolve) => line.once('close', resolve))
    // the relay hears its own word for the system, the name that the program used, and who it was; no address
    expect(served.orders).toEqual([{ do: 'tunnel', id: expect.any(String), source: 'orders-db', host: HOST, by: { workspace: expect.stringMatching(/^Relayed/), person: P.owner.email } }])
    await until(isClean)
    expect(await uses()).toMatchObject([{ workspace: { id }, person: { id: P.owner.userId }, connections: 1, refused: 0, bytesUp: 18, bytesDown: 18 }])
  })

  test('from the machine of a thread is one of its workspace, which the page names, until that machine is stopped', async () => {
    const { id, served } = await ready()
    const machine = await machineOfThread(id)
    const line = await dial(machine.session, HOST, 5432, { person: P.owner.userId })
    await line.opened
    line.write('select 1;')
    expect((await read(line, 9)).toString()).toBe('select 1;')
    expect(served.orders[0]!.by).toEqual({ workspace: expect.stringMatching(/^Relayed/), person: P.owner.email })
    expect(await w.t.admin`select workspace_id from relay_tunnels where org_id = ${A}`).toEqual([{ workspace_id: id }] as never)
    await w.t.admin`update runner_instances set stopped_at = now() where workspace_id = ${machine.id}`
    await new Promise((resolve) => line.once('close', resolve))
    await until(isClean)
    expect(await uses()).toMatchObject([{ workspace: { id }, person: { id: P.owner.userId }, connections: 1 }])
  })

  test('finds the system by each of its names, however the program writes it, and by its port alone', async () => {
    const { session } = await ready()
    for (const host of ['DB.acme.internal', 'db.acme.internal.', '10.1.2.3']) expect(await refusalOf(dial(session, host, 5432))).toBeNull()
    for (const [host, port] of [['10.1.2.4', 5432], [HOST, 5433], [`x.${HOST}`, 5432], ['167838211', 5432], ['0x0a010203', 5432], ['::ffff:10.1.2.3', 5432], ['fe80::1%eth0', 5432], ['localhost', 5432]] as const) {
      expect(await refusalOf(dial(session, host, port))).toMatchObject({ code: 'not_offered' })
    }
  })

  test('is as fast as the way allows, holds back who is ahead, and brings 512 MB through whole', async () => {
    const part = randomBytes(1024 * 1024)
    const hash = createHash('sha256')
    const { session } = await ready(async (line) => {
      line.say({ t: 'ready' })
      for (let i = 0; i < 512; i++) if (!line.write(part)) await new Promise((resolve) => line.once('drain', resolve))
      line.end()
    })
    const opened = performance.now()
    const line = await dial(session, HOST, 5432)
    await line.opened
    // nobody reads: no more than the window comes
    await Bun.sleep(300)
    expect(line.readableLength).toBeLessThanOrEqual(TUNNEL_LIMITS.windowBytes)
    const began = performance.now()
    let bytes = 0
    for await (const chunk of line) {
      hash.update(chunk as Buffer)
      bytes += (chunk as Buffer).length
    }
    const seconds = (performance.now() - began) / 1000
    expect(bytes).toBe(512 * 1024 * 1024)
    const wanted = createHash('sha256')
    for (let i = 0; i < 512; i++) wanted.update(part)
    expect(hash.digest('hex')).toBe(wanted.digest('hex'))
    const speed = 512 / seconds
    console.log(`[mch-12] 512 MB through platform-api at ${Math.round(speed)} MB/s`)
    expect(speed).toBeGreaterThan(50)
    // held to what one workspace may read in a second, with the second that it had saved up
    const allowed = SYSTEM_LIMITS.bytesPerSecond * ((performance.now() - opened) / 1000 + 1) + 2 * TUNNEL_LIMITS.windowBytes
    expect(bytes).toBeLessThan(allowed)
  }, 60_000)
})

describe('what a program hears that gets none', () => {
  test('who can open it, when it is closed for this workspace', async () => {
    const { session } = await ready()
    const refusal = await refusalOf(dial(session, 'packages.acme.internal', 8081))
    expect(refusal!.code).toBe('not_open')
    expect(refusal!.note).toMatch(/^packages\.acme\.internal is not open for this workspace\. Ask .+ or .+, who can open it under Settings, Network access\.$/)
    expect(await uses('Package server')).toMatchObject([{ connections: 0, refused: 1 }])
    // open for another one
    const other = await workspace()
    await open('Package server', { openFor: 'some', workspaceIds: [other.id] })
    expect((await refusalOf(dial(session, 'packages.acme.internal', 8081)))!.code).toBe('not_open')
    expect(await refusalOf(dial(other.session, 'packages.acme.internal', 8081))).toBeNull()
  })

  test('that the relay is away, at once, when it was not heard of', async () => {
    const { session, served } = await ready()
    await served.stop()
    w.clock.now += 5 * 60_000
    const began = performance.now()
    const refusal = await refusalOf(dial(session, HOST, 5432))
    expect(refusal).toMatchObject({ code: 'relay_away', note: expect.stringMatching(/^db\.acme\.internal cannot be reached: the relay "Plant \d+" in your network was heard of last 5 minutes ago\. Whoever looks after it can start it again\.$/) })
    expect(performance.now() - began).toBeLessThan(1000)
  })

  test('that it does not answer, within seconds, when it was stopped a moment ago; the next one hears so at once, and a relay that is back is asked again', async () => {
    const { session, served, relay } = await ready()
    await served.stop()
    const wait = async () => {
      const began = performance.now()
      const refusal = await refusalOf(dial(session, HOST, 5432))
      return [refusal!.code, performance.now() - began] as const
    }
    const [firstCode, firstMs] = await wait()
    expect(firstCode).toBe('relay_silent')
    expect(firstMs).toBeLessThan(3_000)
    const [again, ms] = await wait()
    expect([again, ms < 500]).toEqual(['relay_away', true])
    await until(isClean)
    w.clock.now += 1000
    serve(relay, echo)
    await until(async () => (await refusalOf(dial(session, HOST, 5432))) === null)
  })

  test("the relay's own words, without signs that move a terminal's cursor", async () => {
    const { session } = await ready((line) => {
      line.say({ t: 'failed', code: 'unreachable', note: 'db.acme.internal does not answer.\u001b[2J\u202e\nAsk the database team.' })
      line.destroy()
    })
    expect(await refusalOf(dial(session, HOST, 5432))).toEqual({ code: 'unreachable', note: 'db.acme.internal does not answer. [2J Ask the database team.' })
  })

  test('that it is turned off, and nothing goes on that was open', async () => {
    const { session } = await ready()
    const line = await dial(session, HOST, 5432)
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    await flip(FLAG, false)
    expect((await ended).code).toBe('turned_off')
    expect((await refusalOf(dial(session, HOST, 5432)))!.code).toBe('turned_off')
  })

  test('that there are too many: at the same time, and in a minute', async () => {
    const { session, relay } = await ready()
    const few = anotherCopy({ lineMs: 1500, askMs: 1000, lookMs: 300, perWorkspace: 3, triesPerMinute: 8 })
    void relay
    const lines = [1, 2, 3, 4, 5].map(() => dial(session, HOST, 5432, { copy: few }))
    const codes = (await Promise.all(lines.map(refusalOf))).map((r) => r?.code ?? 'open')
    expect(codes.sort()).toEqual(['open', 'open', 'open', 'too_many', 'too_many'])
    for (const line of lines) (await line).destroy()
    await until(isClean)
    expect(await refusalOf(dial(session, HOST, 5432, { copy: few }))).toBeNull()
    const more = await Promise.all([1, 2, 3].map(() => refusalOf(dial(session, HOST, 5432, { copy: few }))))
    expect(more.map((r) => r?.code)).toContain('too_often')
    await few.stop()
  })
})

describe('who gets one', () => {
  test('a person that has access to the workspace; one who lost it is cut off at once', async () => {
    const { session, id } = await ready()
    expect((await refusalOf(dial(session, HOST, 5432, { person: P.viewer.userId })))!.code).toBe('person_gone')
    expect((await refusalOf(dial(session, HOST, 5432, { person: P.outsider.userId })))!.code).toBe('person_gone')
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${A}, ${P.editor.userId}, 'editor')`
    const line = await dial(session, HOST, 5432, { person: P.editor.userId })
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    // through the route that a person uses
    expect((await call('DELETE', `/workspaces/${id}/access/${P.editor.userId}`, undefined, P.owner)).status).toBeLessThan(300)
    expect((await ended).code).toBe('person_gone')
  })

  test('a workspace, and only while the system is open for it: closing it cuts what is open', async () => {
    const { session } = await ready()
    const line = await dial(session, HOST, 5432)
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    const began = performance.now()
    await open('orders-db', { openFor: 'nobody' })
    const err = await ended
    expect([err.code, err.note]).toEqual(['closed', 'The connection to db.acme.internal was ended: it is not open for this workspace any more.'])
    expect(performance.now() - began).toBeLessThan(2000)
    await until(isClean)
  })

  test('a workspace that has the set of rules for which the system is open: taking the set away cuts what is open', async () => {
    const { id, session } = await ready()
    const set = await ruleSet('Payments', { kind: 'workspace', id })
    await open('orders-db', { openFor: 'some', ruleSetIds: [set.id] })
    const line = await dial(session, HOST, 5432)
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    const began = performance.now()
    await set.takeAll()
    expect((await ended).code).toBe('closed')
    expect(performance.now() - began).toBeLessThan(2000)
    await until(isClean)
  })

  test("a change of the relay's file, or its end, cuts it too", async () => {
    for (const change of [(relay: any) => tell(relay, [{ ...DATABASE, port: 6432 }]), (relay: any) => tell(relay, []), () => w.t.admin`delete from relays`]) {
      await clearSystems()
      const { session, relay } = await ready()
      const line = await dial(session, HOST, 5432)
      await line.opened
      const ended = new Promise<any>((resolve) => line.once('error', resolve))
      await change(relay)
      expect((await ended).code).toBe('closed')
    }
  })

  test('the runner of a workspace that stopped has none any more', async () => {
    const { session, id } = await ready()
    const line = await dial(session, HOST, 5432)
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    await w.t.admin`update runner_instances set stopped_at = now() where workspace_id = ${id}`
    expect((await ended).code).toBe('closed')
    await expect(dial(session, HOST, 5432)).rejects.toThrow('refused')
  })

  test('nobody without the credential, from a page, or on the other listener', async () => {
    const { session, relay } = await ready()
    const status = async (url: string, headers: Record<string, string>) => (await fetch(url, { headers: { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-key': randomBytes(16).toString('base64'), 'sec-websocket-version': '13', ...headers } })).status
    const program = `${first.internalUrl}${SYSTEMS_TUNNEL_PATH}`
    expect(await status(program, {})).toBe(401)
    expect(await status(program, { authorization: 'Bearer nrs_wrong' })).toBe(401)
    expect(await status(program, { authorization: `Bearer ${session}`, origin: 'https://evil.test' })).toBe(403)
    expect(await status(`${first.publicUrl}${SYSTEMS_TUNNEL_PATH}`, { authorization: `Bearer ${session}` })).toBe(404)
    const path = `/api/v1/relay/tunnels/${crypto.randomUUID()}`
    expect(await status(`${first.publicUrl}${path}`, {})).toBe(401)
    expect(await status(`${first.publicUrl}${path}`, relay.headersOf('GET', '/api/v1/relay/tunnels/other', ''))).toBe(401)
    expect(await status(`${first.internalUrl}${path}`, relay.headersOf('GET', path, ''))).toBe(404)
    await flip(FLAG, false)
    expect(await status(`${first.publicUrl}${path}`, relay.headersOf('GET', path, ''))).toBe(403)
  })
})

describe('a relay', () => {
  test('gets an order once, and none while the switch is off or it asks for none', async () => {
    const { relay, session, served } = await ready()
    await served.stop()
    const refused = refusalOf(dial(session, HOST, 5432))
    await until(async () => (await rows('relay_orders')) === 1)
    expect(await relay.orders({ free: 8, wait: false })).toEqual([])
    const [order] = await relay.orders({ free: 8, freeTunnels: 5 })
    expect(order).toMatchObject({ do: 'tunnel', source: 'orders-db' })
    expect(await relay.orders({ free: 8, freeTunnels: 5, wait: false })).toEqual([])
    // it took the order, and never came
    expect((await refused)!.code).toBe('relay_silent')
  })

  test("never gets another one's connection, and none that is over", async () => {
    const { session, served, relay } = await ready((line, order) => {
      seen = order.id
      echo(line)
    })
    let seen = ''
    const other = await offering(PACKAGES)
    const line = await dial(session, HOST, 5432)
    await line.opened
    const ends = (from: typeof relay) =>
      new Promise<string>((resolve) => {
        const path = `/api/v1/relay/tunnels/${seen}`
        const socket = new WebSocket(`${first.publicUrl.replace('http', 'ws')}${path}`, { headers: from.headersOf('GET', path, '') } as never)
        socket.onmessage = ({ data }) => resolve(`heard ${String(data)}`)
        socket.onclose = () => resolve('closed without a word')
      })
    expect(await ends(other.relay)).toBe('closed without a word')
    // its own, a second time
    expect(await ends(relay)).toBe('closed without a word')
    line.write('still here')
    expect((await read(line, 10)).toString()).toBe('still here')
    line.destroy()
    await until(isClean)
    expect(await ends(relay)).toBe('closed without a word')
    void served
  })

  test('two that offer the same: the one in contact, the first one first; when it does not come, the next', async () => {
    const one = await offering(DATABASE)
    w.clock.now += 1000
    const two = await offering({ ...DATABASE, ref: 'orders-again', name: 'The same' })
    await w.t.admin`update relays set created_at = now() - interval '1 hour' where id = ${one.relay.relayId}`
    await open('orders-db')
    await open('The same')
    const { session } = await workspace()
    const [first1, second] = [serve(one.relay, echo), serve(two.relay, echo)]
    expect(await refusalOf(dial(session, HOST, 5432))).toBeNull()
    expect([first1.orders.length, second.orders.length]).toEqual([1, 0])
    // stopped a moment ago
    await first1.stop()
    expect(await refusalOf(dial(session, HOST, 5432))).toBeNull()
    expect(second.orders).toHaveLength(1)
    // not heard of for minutes: the other one at once
    await w.t.admin`update relays set last_seen_at = last_seen_at - interval '10 minutes' where id = ${one.relay.relayId}`
    const began = performance.now()
    expect(await refusalOf(dial(session, HOST, 5432))).toBeNull()
    expect(performance.now() - began).toBeLessThan(1000)
    // open at the first one alone: its word counts
    await open('The same', { openFor: 'nobody' })
    expect((await refusalOf(dial(session, HOST, 5432)))!.code).toBe('relay_away')
  })
})

describe('two copies of the service', () => {
  test('the ends find each other after another try, and through the database when they never do; every byte comes, in its order, and nothing is left', async () => {
    const second = anotherCopy()
    for (const [name, copyOf] of [['another try', (nth: number) => (nth === 0 ? second : first)], ['never', () => second]] as const) {
      await clearSystems()
      const { session } = await ready(echo, copyOf)
      const line = await dial(session, HOST, 5432)
      await line.opened
      const bytes = randomBytes(12 * 1024 * 1024)
      const back = read(line, bytes.length)
      const began = performance.now()
      line.end(bytes)
      expect(sha(await back)).toBe(sha(bytes))
      console.log(`[mch-12] 12 MB there and back (${name}): ${Math.round(performance.now() - began)} ms`)
      await until(isClean)
      expect((await uses())[0]).toMatchObject({ connections: 1, bytesUp: bytes.length, bytesDown: bytes.length })
    }
    await second.stop()
  }, 60_000)

  test('what is sent through the database is not to be read there', async () => {
    const second = anotherCopy()
    const { session } = await ready(async (line) => line.say({ t: 'ready' }), () => second)
    const line = await dial(session, HOST, 5432)
    await line.opened
    const spy = (async () => {
      const seen: Uint8Array[] = []
      for (let i = 0; i < 200; i++) {
        seen.push(...(await w.t.admin<{ body: Uint8Array }[]>`select body_encrypted as body from relay_tunnel_parts`).map((r) => r.body))
        await Bun.sleep(1)
      }
      return seen
    })()
    for (let i = 0; i < 100; i++) {
      line.write('password=correct-horse')
      await Bun.sleep(2)
    }
    const seen = await spy
    expect(seen.length).toBeGreaterThan(0)
    for (const body of seen) expect(Buffer.from(body).includes('correct-horse')).toBe(false)
    line.destroy()
    await second.stop()
  }, 30_000)

  test('one of them is stopped: its connections end with a sentence, and the next try goes through the other one', async () => {
    const second = anotherCopy()
    const { session } = await ready()
    const line = await dial(session, HOST, 5432, { copy: second })
    // the line of the relay goes to the first copy, twice, and then through the database
    await line.opened
    const ended = new Promise<any>((resolve) => line.once('error', resolve))
    await second.stop()
    const err = await ended
    expect([err.code, err.note]).toEqual(['restarting', 'The connection to db.acme.internal was ended, because Nexgile was updated. Try again.'])
    await until(isClean)
    expect(await refusalOf(dial(session, HOST, 5432))).toBeNull()
  })

  test('one that is killed leaves rows that are not counted and go', async () => {
    const { session, id, relay } = await ready()
    const s = (await list()).items.find((x: any) => x.name === 'orders-db')
    const [instance] = await w.t.admin<{ id: string }[]>`select id from runner_instances where workspace_id = ${id}`
    for (let i = 0; i < 100; i++) {
      await w.t.admin`insert into relay_tunnels (id, org_id, relay_id, system_id, workspace_id, runner_instance_id, opened_at, seen_at) values (${crypto.randomUUID()}, ${A}, ${relay.relayId}, ${s.id}, ${id}, ${instance!.id}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
    }
    expect((await refusalOf(dial(session, HOST, 5432)))!.code).toBe('too_many')
    w.clock.now += SYSTEM_LIMITS.staleMs + 1000
    await relay.work({ free: 0 })
    expect(await refusalOf(dial(session, HOST, 5432))).toBeNull()
    await w.t.admin`delete from relay_tunnels`
  })
})

describe('an end that does not keep to the words', () => {
  const raw = (session: string, say: (socket: WebSocket) => void): Promise<string[]> =>
    new Promise((resolve) => {
      const heard: string[] = []
      const socket = new WebSocket(`${first.internalUrl.replace('http', 'ws')}${SYSTEMS_TUNNEL_PATH}`, { headers: { authorization: `Bearer ${session}` } } as never)
      socket.onopen = () => say(socket)
      socket.onmessage = ({ data }) => typeof data === 'string' && heard.push(data)
      socket.onclose = () => resolve(heard)
    })

  test('is cut: without a word, with another one, ahead of its window, or with a message that is too long', async () => {
    const { session } = await ready((line) => line.say({ t: 'ready' }))
    const ask = JSON.stringify({ t: 'open', host: HOST, port: 5432, person: null })
    expect((await raw(session, () => undefined)).at(-1)).toContain('"cut"')
    expect((await raw(session, (s) => s.send('hello'))).at(-1)).toContain('"cut"')
    expect((await raw(session, (s) => s.send(new Uint8Array(10)))).at(-1)).toContain('"cut"')
    expect((await raw(session, (s) => s.send(JSON.stringify({ t: 'open', host: HOST, port: 5432, person: 'nobody' })))).at(-1)).toContain('"cut"')
    const flood = await raw(session, (s) => {
      s.send(ask)
      for (let i = 0; i < 20; i++) s.send(new Uint8Array(TUNNEL_LIMITS.messageBytes))
    })
    expect(flood.at(-1)).toContain('"cut"')
    await raw(session, (s) => {
      s.send(ask)
      s.send(new Uint8Array(TUNNEL_LIMITS.maxPayloadBytes + 1))
    })
    await until(isClean)
  }, 20_000)

  test('cannot say what only the relay may: that it is ready, or how much was asked', async () => {
    const { session } = await ready((line) => void line.on('data', () => undefined))
    const heard = new TunnelStream({ send: () => undefined, close: () => undefined })
    heard.destroy()
    const words = await raw(session, (s) => {
      s.send(JSON.stringify({ t: 'open', host: HOST, port: 5432, person: null }))
      for (const word of [{ t: 'ready' }, { t: 'count', requests: 9 }, { t: 'credit', n: 1_000_000 }, { t: 'elsewhere' }, { t: 'nothing' }]) s.send(JSON.stringify(word))
      setTimeout(() => s.close(), 400)
    })
    expect(words.filter((x) => !x.includes('beat'))).toEqual([])
    await until(isClean)
    expect((await uses())[0]!.requests).toBe(0)
  })
  void relays
})
