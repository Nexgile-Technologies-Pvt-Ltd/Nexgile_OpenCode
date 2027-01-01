/** The rules of the client that are the same for every vendor: the reserve, the repeats, the keys, the stops, the prices. */
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withUniqueCallIds } from '../../agent-step/pi-messages.ts'
import type { ModelAnswer, ModelMessage, Stop } from '../../contracts/index.ts'
import { startVendors, type MadeUpUsage, type MadeUpVendors, type VendorPlan } from '../../testing/vendors.ts'
import { isSaveable } from '../../store/saveable.ts'
import { compare } from '../decimal.ts'
import { localSecrets, readModelSettings, statesInMemory } from '../index.ts'
import { connections, KEY_LINE, KINDS, madeUpEnv, makeClient, MARKER, modelAt, PRICES, REFUND_TOOL, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
let folder: string
beforeAll(async () => {
  vendors = await startVendors()
  folder = await mkdtemp(join(tmpdir(), 'models-'))
})
afterAll(async () => {
  await vendors.close()
  await rm(folder, { recursive: true, force: true })
})
beforeEach(() => vendors.reset())

type Answered = Extract<ModelAnswer, { kind: 'answer' }>
type Failed = Extract<ModelAnswer, { kind: 'failed' }>
const times = (count: number, plan: VendorPlan): VendorPlan[] => Array.from({ length: count }, () => plan)
const DOWN: VendorPlan = { kind: 'error', status: 503 }

const main = { connection: 'anthropic', model: 'made-up-main', prices: PRICES }
const reserve = { connection: 'chat', model: 'made-up-reserve', prices: { input: '1.00', output: '2.00' } }
const tested = { reserveTested: async () => true }

describe('the reserve model', () => {
  const settings = () => settingsOf(vendors, { main, reserve })

  test('answers when the vendor of the main model stays down', async () => {
    vendors.plan(...times(3, DOWN))
    const answer = (await makeClient(vendors, settings(), tested).client.call(request())) as Answered
    expect(answer.kind).toBe('answer')
    expect(answer.model.model).toBe('made-up-reserve')
    expect(answer.tries.map(one => `${one.model} ${one.failure}`)).toEqual([...Array<string>(3).fill('made-up-main server_error'), 'made-up-reserve null'])
    // At the price of the reserve: 600 × 1 + 400 × 1 + 25 × 2
    expect(answer.costUsd).toBe('0.00105')
  })

  test.each([
    ['429', { kind: 'error', status: 429 }],
    ['no connection', { kind: 'hang_up' }],
  ] as Array<[string, VendorPlan]>)('answers after %s', async (_name, plan) => {
    vendors.plan(...times(3, plan))
    const answer = await makeClient(vendors, settings(), tested).client.call(request())
    expect(answer.model?.model).toBe('made-up-reserve')
  })

  test('a vendor that fails is named with its number for this request, so that its people find it, and a key that comes back is none', async () => {
    const without = { reserveTested: async () => false }
    const failing = async (headers: Record<string, string>) => {
      vendors.plan(...times(3, { kind: 'error', status: 503, headers }))
      return ((await makeClient(vendors, settings(), without).client.call(request())) as Failed).message
    }
    expect(await failing({ 'x-request-id': 'req_9f8e7d6c5b4a' })).toEndWith(' Number of this request over there: req_9f8e7d6c5b4a.')
    expect(await failing({})).not.toContain('over there')
    const key = `sk-ant-${MARKER}-claude`
    expect(await failing({ 'x-request-id': key })).not.toContain(key)
  })

  test('is not taken when the release did not pass its tests with it, and the question names all that counts', async () => {
    vendors.plan(...times(3, { kind: 'error', status: 503, headers: { 'retry-after': '9' } }))
    const asked: unknown[] = []
    const { client } = makeClient(vendors, settings(), {
      reserveTested: async question => {
        asked.push(question)
        return false
      },
    })
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'server_error', retryAfterMs: 9_000, costUsd: '0' })
    expect(vendors.seen).toHaveLength(3)
    expect(asked).toEqual([{ areaId: 'finance', releaseDigest: 'sha256:made-up', role: 'main', connection: 'chat', model: 'made-up-reserve', values: { thinking: 'off' }, isInList: false }])
  })

  test.each([
    ['a bad answer', { kind: 'text', text: [''] }, 'answer'],
    ['a refused key', { kind: 'error', status: 401 }, 'not_allowed'],
    ['a model that is gone', { kind: 'error', status: 404, code: 'not_found_error', message: 'model: made-up-main' }, 'model_gone'],
    ['a request that the vendor does not take', { kind: 'error', status: 400 }, 'bad_request'],
    ['a stream that breaks', { kind: 'broken' }, 'broken_answer'],
    ['the filter', { kind: 'filtered' }, 'filtered'],
  ] as Array<[string, VendorPlan, string]>)('is never taken because of %s', async (_name, plan, expected) => {
    vendors.plan(plan)
    const answer = await makeClient(vendors, settings(), tested).client.call(request())
    expect<string>(answer.kind === 'failed' ? answer.code : answer.kind).toBe(expected)
    expect(answer.model?.model).toBe('made-up-main')
    expect(vendors.seen).toHaveLength(1)
  })

  test('both are down: the failure of the main model, with all six requests', async () => {
    vendors.plan(...times(6, DOWN))
    const answer = (await makeClient(vendors, settings(), tested).client.call(request())) as Failed
    expect(answer.code).toBe('server_error')
    expect(answer.model?.model).toBe('made-up-main')
    expect(answer.tries).toHaveLength(6)
  })

  test('a reserve without a price does not answer for a model with one', async () => {
    vendors.plan(...times(3, DOWN))
    const answer = await makeClient(vendors, settingsOf(vendors, { main, reserve: { connection: 'chat', model: 'made-up-reserve' } }), tested).client.call(request())
    expect(answer.kind).toBe('failed')
  })

  test('another role has no reserve', async () => {
    vendors.plan(...times(3, DOWN))
    const answer = await makeClient(vendors, settingsOf(vendors, { main, reserve, judge: main }), tested).client.call(request({ role: 'judge' }))
    expect(answer.kind).toBe('failed')
  })

  test('goes on with what the main model said, without its signatures', async () => {
    vendors.plan({ kind: 'tool', name: 'get-invoice', input: '{"invoiceId":"INV-1"}', id: 'toolu_1' }, ...times(3, DOWN), { kind: 'text', text: ['Booked.'] })
    const { client } = makeClient(vendors, settings(), tested)
    const first = (await client.call(request({ tools: [REFUND_TOOL] }))) as Answered
    const messages: ModelMessage[] = [{ role: 'user', text: 'Say hello.' }, first.message, { role: 'tool', callId: 'toolu_1', name: 'get-invoice', text: '80.00', isError: false }]
    const second = (await client.call(request({ tools: [REFUND_TOOL], messages }))) as Answered
    expect(second.message.text).toBe('Booked.')
    expect(second.model.model).toBe('made-up-reserve')
    const sent = JSON.stringify(vendors.seen.at(-1)!.body)
    expect(sent).toContain('INV-1')
    expect(sent).toContain('80.00')
  })
})

describe('repeats', () => {
  test('a vendor that asks for a long wait is not waited for here', async () => {
    vendors.plan({ kind: 'error', status: 429, headers: { 'retry-after': '3600' } })
    const { client, clock } = makeClient(vendors, settingsOf(vendors, { main }))
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ code: 'rate_limited', retryAfterMs: 3_600_000 })
    expect(answer.tries).toHaveLength(1)
    expect(clock.waits).toEqual([])
  })

  test('Retry-After as a date', async () => {
    vendors.plan({ kind: 'error', status: 503, headers: { 'retry-after': 'Sun, 31 Jan 2027 09:30:05 GMT' } })
    const { client, clock } = makeClient(vendors, settingsOf(vendors, { main }))
    expect((await client.call(request())).kind).toBe('answer')
    expect(clock.waits).toEqual([5_000])
  })

  test('nothing answers at the address', async () => {
    const answer = (await makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'nobody' } }, { nobody: { kind: 'anthropic', address: 'http://127.0.0.1:1', key: { env: 'CLAUDE_KEY' } } })).client.call(request())) as Failed
    expect(answer.code).toBe('no_connection')
    expect(answer.tries).toHaveLength(3)
  })

  test.each(KINDS.filter(kind => !kind.startsWith('bedrock')))('%s: a vendor that says nothing', async kind => {
    vendors.plan({ kind: 'silent' })
    const slow = { ...connections(vendors)[kind], firstAnswerWithin: 1, nextPieceWithin: 1 }
    const started = Date.now()
    const answer = (await makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'slow', model: modelAt(kind, main.model) } }, { slow })).client.call(request())) as Failed
    expect(answer.code).toBe('server_error')
    expect(answer.message).toContain('Nothing came for 1 seconds')
    expect(answer.costUsd).toBe('0')
    // Each more would take as long as the first: with the 120 seconds of a real connection, minutes that the step does not have
    expect(answer.tries).toHaveLength(1)
    expect(Date.now() - started).toBeLessThan(4_500)
  })

  test('a vendor that says nothing: the reserve is asked after the first time', async () => {
    vendors.plan({ kind: 'silent' }, { kind: 'text', text: ['Hello.'] })
    const slow = { ...connections(vendors).anthropic, firstAnswerWithin: 1 }
    const answer = await makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'slow' }, reserve }, { slow }), tested).client.call(request())
    expect(answer).toMatchObject({ kind: 'answer', model: { model: 'made-up-reserve' } })
    expect(answer.tries.map(({ failure }) => failure)).toEqual(['server_error', null])
  })

  test('a vendor that begins an answer and then says nothing: it can cost something, so it is not repeated', async () => {
    vendors.plan({ kind: 'silent', afterHeaders: true })
    const slow = { ...connections(vendors).anthropic, firstAnswerWithin: 1 }
    const answer = (await makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'slow' } }, { slow })).client.call(request())) as Failed
    expect(answer.code).toBe('broken_answer')
    expect(answer.usage?.estimated).toBe(true)
    expect(answer.tries).toHaveLength(1)
  })

  test('overloaded, said inside the stream before any text', async () => {
    // Anthropic does this: status 200, and then an error in place of the answer
    vendors.plan({ kind: 'error_in_stream', code: 'overloaded_error', message: 'Overloaded' })
    const answer = (await makeClient(vendors, settingsOf(vendors, { main })).client.call(request())) as Failed
    expect(answer.code).toBe('broken_answer')
    expect(answer.message).toContain('Overloaded')
  })

  test('a cancel during the wait', async () => {
    vendors.plan({ kind: 'error', status: 503 })
    const stop = new AbortController()
    const { client, clock } = makeClient(vendors, settingsOf(vendors, { main }))
    clock.waitUntil = async (_time, signal) => {
      stop.abort(new Error('canceled'))
      signal?.throwIfAborted()
    }
    expect(await client.call(request(), stop.signal).catch((error: Error) => error.message)).toBe('canceled')
    expect(vendors.seen).toHaveLength(1)
  })

  test('canceled before it began: nothing is sent', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    expect(await client.call(request(), AbortSignal.abort(new Error('canceled'))).catch((error: Error) => error.message)).toBe('canceled')
    expect(vendors.seen).toHaveLength(0)
  })
})

/** The variables that a connection of the kind reads. */
const OWN_KEYS: Record<(typeof KINDS)[number], string[]> = {
  chat: ['CHAT_KEY'],
  responses: ['CHAT_KEY'],
  anthropic: ['CLAUDE_KEY'],
  azure: ['AZURE_KEY'],
  // the vendor never sees the secret of the client, only the token (`azure.test.ts`)
  'azure-token': [],
  'azure-chat': ['AZURE_KEY'],
  'azure-claude': ['AZURE_KEY'],
  bedrock: ['BEDROCK_KEY'],
  'bedrock-keys': ['AWS_ID', 'AWS_SECRET'],
  vertex: ['GOOGLE_ACCOUNT'],
  'vertex-claude': ['GOOGLE_ACCOUNT'],
  'vertex-mistral': ['GOOGLE_ACCOUNT'],
  'vertex-llama': ['GOOGLE_ACCOUNT'],
}

describe('keys', () => {
  test('a key that is changed while runs are open: the next call has the new one', async () => {
    const file = join(folder, 'key')
    await writeFile(file, 'sk-first\n')
    const settings = settingsOf(vendors, { main: { ...main, connection: 'from-file' } }, { 'from-file': { ...connections(vendors).anthropic, key: { file } } })
    const { client } = makeClient(vendors, settings)
    await client.call(request())
    await writeFile(file, 'sk-second\r\n')
    await client.call(request())
    expect(vendors.seen.map(one => one.headers['x-api-key'])).toEqual(['sk-first', 'sk-second'])
  })

  test('the key changes while an answer is being written: that answer comes to its end', async () => {
    const file = join(folder, 'changing')
    await writeFile(file, 'sk-first')
    const settings = settingsOf(vendors, { main: { ...main, connection: 'from-file' } }, { 'from-file': { ...connections(vendors).chat, key: { file } } })
    vendors.plan({ kind: 'text', text: ['one ', 'two ', 'three'], pauseMs: 40 })
    const { client } = makeClient(vendors, settings)
    const call = client.call(request())
    await Bun.sleep(30)
    await writeFile(file, 'sk-second')
    expect(((await call) as Answered).message.text).toBe('one two three')
  })

  test.each([
    ['a variable that is not set', { env: 'NOBODY_SET_THIS' }, 'The variable NOBODY_SET_THIS is empty or not set.'],
    ['a file that is not there', { file: '/does/not/exist' }, 'The file /does/not/exist cannot be read.'],
  ])('%s', async (_name, key, said) => {
    const settings = settingsOf(vendors, { main: { ...main, connection: 'no-key' } }, { 'no-key': { ...connections(vendors).anthropic, key } })
    const { client, notices } = makeClient(vendors, settings)
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ code: 'not_set_up', tries: [], costUsd: '0' })
    expect(answer.message).toContain(said)
    expect(notices.map(one => one.code)).toEqual(['not_set_up'])
    expect(vendors.seen).toHaveLength(0)
  })

  test('the sign-in of a person in place of a key is refused', async () => {
    const { client, env } = makeClient(vendors, settingsOf(vendors, { main }))
    env.CLAUDE_KEY = 'sk-ant-oat01-made-up'
    const answer = (await client.call(request())) as Failed
    expect(answer.code).toBe('not_allowed')
    expect(answer.message).not.toContain('made-up-key')
    expect(vendors.seen).toHaveLength(0)
  })

  test('a server without a key gets none', async () => {
    const settings = settingsOf(vendors, { main: { ...main, connection: 'open' } }, { open: { ...connections(vendors).chat, key: 'none' } })
    expect((await makeClient(vendors, settings).client.call(request())).kind).toBe('answer')
    expect(vendors.seen[0]!.headers.authorization).toBeUndefined()
  })

  test('the key of a Google account: one token for many calls, and a new one after a change', async () => {
    const { client, env } = makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'vertex' } }))
    await client.call(request())
    await client.call(request())
    const tokens = () => vendors.seen.filter(one => one.path === '/token')
    expect(tokens()).toHaveLength(1)
    expect(tokens()[0]!.body.grant_type).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    env.GOOGLE_ACCOUNT = JSON.stringify({ ...(JSON.parse(env.GOOGLE_ACCOUNT!) as object), private_key_id: 'another' })
    await client.call(request())
    expect(tokens()).toHaveLength(2)
  })

  test('no output holds a key: every kind, with every failure, and what the process prints', async () => {
    const printed: string[] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(name => spyOn(console, name).mockImplementation((...values: unknown[]) => void printed.push(values.map(String).join(' '))))
    const outputs: unknown[] = []
    try {
      for (const kind of KINDS) {
        const { client, notices, env } = makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: kind, model: modelAt(kind, main.model) } }))
        // A message is cut after 500 letters, so each form of the kind's own keys is sent alone
        const own = OWN_KEYS[kind].map(name => env[name]!)
        const echoes = own.flatMap(value => [value, encodeURIComponent(value), JSON.stringify(JSON.stringify(value)), Buffer.from(value).toString('base64')])
        for (const echo of echoes) {
          vendors.plan({ kind: 'error', status: 401, message: `Another key: sk-of-somebody-else. Yours: ${echo}` })
          outputs.push(await client.call(request()))
        }
        const echo = own.join(' ')
        const plans: VendorPlan[] = [
          { kind: 'error', status: 401, message: echo },
          { kind: 'error', status: 403, message: echo },
          { kind: 'error', status: 400, message: echo },
          { kind: 'error', status: 400, body: `<html>${echo}</html>` },
          { kind: 'error', status: 404, message: `model not found ${echo}` },
          ...times(3, { kind: 'error', status: 500, message: echo }),
          { kind: 'error_in_stream', code: 'internalServerException', message: echo },
          { kind: 'broken' },
        ]
        vendors.plan(...plans)
        for (let call = 0; call < 8; call++) outputs.push(await client.call(request()))
        outputs.push(notices)
      }
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
    const all = JSON.stringify([outputs, printed])
    expect(all).toContain('sk-of-somebody-else')
    expect(all).not.toContain(MARKER)
    expect(all).not.toContain(KEY_LINE)
    for (const value of Object.values(madeUpEnv(vendors))) {
      // Any piece of the coded form would do to work the key out
      const coded = Buffer.from(value).toString('base64')
      for (let start = 0; start + 16 <= coded.length; start += 16) expect(all).not.toContain(coded.slice(start, start + 16))
    }
    expect(all).toContain('[secret]')
  }, 30_000)
})

describe('stops', () => {
  const stopOf = (id: string): Stop => ({ stopId: 's1', covers: 'model', id, form: 'pause', allowsReserve: false, reason: 'It invents invoice numbers.', by: 'ada', at: '2027-01-31T09:00:00.000Z' })

  test('a stopped model is not called, and its reserve does not take its place', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main, reserve }), { ...tested, stop: question => (question.model === 'made-up-main' ? stopOf('made-up-main') : null) })
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ code: 'stopped', costUsd: '0', tries: [] })
    expect(answer.message).toContain('ada wrote: It invents invoice numbers.')
    expect(vendors.seen).toHaveLength(0)
  })

  test('a stop of the reserve', async () => {
    vendors.plan(...times(3, DOWN))
    const { client } = makeClient(vendors, settingsOf(vendors, { main, reserve }), { ...tested, stop: question => (question.model === 'made-up-reserve' ? stopOf('made-up-reserve') : null) })
    expect((await client.call(request())).kind).toBe('failed')
    expect(vendors.seen).toHaveLength(3)
  })

  test('a stop between two tries', async () => {
    vendors.plan(...times(3, DOWN))
    let asked = 0
    const { client } = makeClient(vendors, settingsOf(vendors, { main }), { stop: () => (++asked === 2 ? stopOf('made-up-main') : null) })
    const answer = (await client.call(request())) as Failed
    expect(answer.code).toBe('stopped')
    expect(answer.tries).toHaveLength(1)
  })

  test('nobody can say whether there is a stop: nothing is sent', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }), { stops: { covering: () => Promise.reject(new Error('the database is away')) } })
    expect(await client.call(request())).toMatchObject({ kind: 'failed', code: 'stopped' })
    expect(vendors.seen).toHaveLength(0)
  })
})

describe('prices', () => {
  test('without a price: the highest cost is unknown, and a call has no cost instead of 0', async () => {
    const { client, notices } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'chat', model: 'nobody-knows-this' } }))
    expect(await client.highestCost(request())).toEqual({ kind: 'price_unknown', model: { connection: 'chat', model: 'nobody-knows-this', version: null } })
    expect(((await client.call(request())) as Answered).costUsd).toBeNull()
    // each agent has a limit for its money, so what works for it stands still: the operators hear of it once
    await client.highestCost(request())
    expect(notices).toEqual([{ areaId: request().areaId, code: 'no_price', about: { connection: 'chat', model: 'nobody-knows-this' }, message: expect.stringContaining('name no price for the model "nobody-knows-this" of the connection "chat"') }])
  })

  test('the highest cost asks nobody, and counts the reserve when it may answer', async () => {
    const dear = { ...reserve, prices: { input: '100', output: '200' } }
    const plain = await makeClient(vendors, settingsOf(vendors, { main, reserve: dear })).client.highestCost(request())
    const withReserve = await makeClient(vendors, settingsOf(vendors, { main, reserve: dear }), tested).client.highestCost(request())
    if (plain.kind !== 'cost' || withReserve.kind !== 'cost') throw new Error('a price is missing')
    expect(compare(withReserve.usd, plain.usd)).toBeGreaterThan(0)
    expect(vendors.seen).toHaveLength(0)
  })

  test('a long conversation: what the vendor counted already is not counted by its length again', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    const long = 'A long rule about refunds. '.repeat(2_000)
    const messages: ModelMessage[] = [{ role: 'user', text: long }]
    const before = await client.highestCost(request({ messages }))
    vendors.plan({ kind: 'text', usage: { input: 12_000, output: 20, cacheRead: 0 } })
    const answer = (await client.call(request({ messages }))) as Answered
    const next: ModelMessage[] = [...messages, answer.message, { role: 'user', text: 'And now?' }]
    const after = await client.highestCost(request({ messages: next }))
    if (before.kind !== 'cost' || after.kind !== 'cost') throw new Error('a price is missing')
    // 54,000 bytes at 3.75 before; 12,020 counted tokens and a few bytes after
    expect(Number(before.usd)).toBeGreaterThan(0.2)
    expect(Number(after.usd)).toBeLessThan(0.07)
    // Another beginning was never counted
    const changed = await client.highestCost(request({ messages: next, instructions: 'Something else.' }))
    expect(changed.kind === 'cost' && Number(changed.usd)).toBeGreaterThan(0.2)
  })

  test('a role that nobody set up', async () => {
    const { client, notices } = makeClient(vendors, settingsOf(vendors, { main }))
    for (const wrong of [request({ role: 'judge' }), request({ areaId: 'constructor' }), request({ role: '__proto__' })]) {
      expect(await client.highestCost(wrong)).toEqual({ kind: 'cost', usd: '0' })
      expect(await client.call(wrong)).toMatchObject({ kind: 'failed', code: 'not_set_up', tries: [] })
    }
    expect(notices).toHaveLength(3)
  })

  test('new settings hold for the next call', async () => {
    let settings = settingsOf(vendors, { main })
    const { client } = makeClient(vendors, () => settings)
    await client.call(request())
    settings = settingsOf(vendors, { main: { ...main, model: 'made-up-next' } })
    await client.call(request())
    expect(vendors.seen.map(one => one.body.model)).toEqual(['made-up-main', 'made-up-next'])
  })
})

describe('a connection that an administrator has saved on a page', () => {
  test('goes nowhere else when its server says so: neither the key nor the texts leave, for every kind', async () => {
    const elsewhere = await startVendors()
    try {
      for (const kind of KINDS) {
        for (const status of [301, 302, 307, 308]) {
          vendors.reset()
          elsewhere.reset()
          vendors.plan(...times(3, { kind: 'error', status, headers: { location: `${elsewhere.address}/v1/chat/completions` }, body: '' }))
          const asked: string[] = []
          const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } }), { staysAtItsAddress: (area, connection) => asked.push(`${area}/${connection}`) > 0 })
          const answer = (await client.call(request())) as Failed
          expect([kind, status, elsewhere.seen.length, answer.kind, answer.tries.length]).toEqual([kind, status, 0, 'failed', 1])
          expect([kind, answer.code, answer.message]).toEqual([kind, 'not_set_up', expect.stringContaining(`The server of the connection "${kind}" leads to another address, and the Runtime does not follow it there`)])
          // what AWS's own client sends never follows anybody
          expect(asked).toEqual(kind.startsWith('bedrock') ? [] : [`finance/${kind}`])
        }
      }
    } finally {
      await elsewhere.close()
    }
  })

  test('was taken away while a run was open: the run hears which, and goes on with its other models', async () => {
    const { connections: all, ...others } = settingsOf(vendors, { main: { ...main, next: [{ connection: 'chat', model: 'second', prices: PRICES, when: ['away'] }, { connection: 'responses', model: 'third', prices: PRICES, when: ['away'] }] }, reserve, more: { connection: 'responses', model: 'x' } })
    const without = (...names: string[]) => ({ ...others, connections: Object.fromEntries(Object.entries(all).filter(([name]) => !names.includes(name))) })
    const ready = { ...tested, states: statesInMemory(() => true) }
    const { client, notices } = makeClient(vendors, without('anthropic'), ready)
    const answer = (await client.call(request())) as Failed
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_set_up', tries: [], costUsd: '0' })
    expect(answer.message).toBe('The model of the role "main" has the connection "anthropic", which somebody has taken away since this run began. A new run works with the model that the area has now.')
    expect(notices).toEqual([expect.objectContaining({ code: 'not_set_up', message: answer.message })])

    vendors.plan(...times(3, DOWN))
    const next = (await makeClient(vendors, without('chat'), ready).client.call(request())) as Answered
    expect([next.kind, next.model.model]).toEqual(['answer', 'third'])
    // and one with the name of something that every object has
    const odd = { ...others, connections: all, areas: { finance: { main: { ...others.areas.finance!.main!, connection: 'constructor' } } } }
    expect(await makeClient(vendors, odd).client.call(request())).toMatchObject({ kind: 'failed', code: 'not_set_up' })
  })
})

describe('odd answers', () => {
  test('arguments that are no JSON say so, and look like none', async () => {
    vendors.plan({ kind: 'tool', name: 'get-invoice', input: '{"invoiceId": INV' })
    const answer = (await makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: 'chat' } })).client.call(request({ tools: [REFUND_TOOL] }))) as Answered
    expect(answer.message.toolCalls[0]!.input).toEqual({})
    expect(answer.message.toolCalls[0]!.inputProblem).toBeString()
  })

  test('a call whose input is a list, nothing, or deeper than anything looks, is one that is no JSON', async () => {
    const nested = (levels: number): string => `{"invoiceId":${'['.repeat(levels - 1)}"WILD"${']'.repeat(levels - 1)}}`
    for (const kind of KINDS) {
      const { client } = makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: kind, model: modelAt(kind, main.model) } }))
      for (const [input, isRight] of [['[1]', false], ['null', false], ['"R-7"', false], ['7', false], [nested(20_000), false], [nested(201), false], [nested(200), true], ['{"invoiceId":"R-7"}', true]] as const) {
        vendors.plan({ kind: 'said', text: [], calls: [{ name: 'get-invoice', input }], ended: 'tools' })
        const answer = (await client.call(request({ tools: [REFUND_TOOL] }))) as Answered
        const [call] = answer.message.toolCalls
        // Google writes no input for a tool that needs none
        if (kind === 'vertex' && input === 'null') expect(call!.input).toEqual({})
        else if (isRight) expect([kind, call!.inputProblem, JSON.stringify(call!.input)]).toEqual([kind, undefined, input])
        else expect([kind, input.slice(0, 20), call!.input, typeof call!.inputProblem]).toEqual([kind, input.slice(0, 20), {}, 'string'])
        // what goes back to the vendor with the next request, and stands in a saved step, is as harmless
        expect(JSON.stringify(answer.message.vendor).includes('WILD')).toBe(isRight && input.includes('WILD'))
      }
    }
  })

  test('a server that leaves out the id or the name of a call, or writes something else there', async () => {
    for (const kind of KINDS) {
      const { client } = makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: kind, model: modelAt(kind, main.model) } }))
      for (const odd of [undefined, null, 7, true, {}, []]) {
        vendors.plan({ kind: 'said', text: ['I look.'], calls: [{ id: odd as never, name: odd as never, input: '{"invoiceId":"R-7"}' }], ended: 'tools' })
        const { message } = (await client.call(request({ tools: [REFUND_TOOL] }))) as Answered
        expect([kind, odd, typeof message.text, message.toolCalls.map(({ callId, name }) => [typeof callId, typeof name])]).toEqual([kind, odd, 'string', message.toolCalls.map(() => ['string', 'string'])])
        // the agent step gives it an id and says that there is no such tool, and the vendor takes both
        const toolCalls = withUniqueCallIds(message.toolCalls, new Set())
        const results = toolCalls.map(({ callId, name }): ModelMessage => ({ role: 'tool', callId, name, text: 'There is no such tool.', isError: true }))
        expect([kind, odd, ((await client.call(request({ tools: [REFUND_TOOL], messages: [...request().messages, { ...message, toolCalls }, ...results] }))) as Answered).kind]).toEqual([kind, odd, 'answer'])
      }
    }
    expect(vendors.refused).toEqual([])
  })

  test('counts that no vendor can have counted are none: the most that is possible is booked, and never more', async () => {
    for (const kind of KINDS) {
      const { client } = makeClient(vendors, settingsOf(vendors, { main: { ...main, connection: kind, model: modelAt(kind, main.model) } }))
      const most = await client.highestCost(request())
      if (most.kind !== 'cost') throw new Error('there is a price')
      // less than nothing and a number in a text can come through as a count that is possible, from what the vendor says beside it
      const odd: Array<Partial<MadeUpUsage>> = [{ input: -5 }, { input: -5_000 }, { input: '600' as never }, { output: '25' as never }]
      for (const usage of [...odd, { input: 1e15 }, { output: 1e15 }, { output: -5 }, { input: 0.5 }, { output: 12.25 }, { cacheRead: 1e12 }, { input: Number.NaN, output: Number.NaN }]) {
        vendors.plan({ kind: 'said', text: ['Hello.'], calls: [], ended: 'stop', usage })
        const answer = (await client.call(request())) as Answered
        expect([kind, usage, answer.kind, answer.usage.estimated || odd.includes(usage)]).toEqual([kind, usage, 'answer', true])
        expect([kind, usage, compare(answer.costUsd!, most.usd) <= 0, compare(answer.costUsd!, '0') > 0]).toEqual([kind, usage, true, true])
        for (const count of [answer.usage.input, answer.usage.output, answer.usage.cacheRead, answer.usage.cacheWrite]) expect(Number.isSafeInteger(count) && count >= 0).toBe(true)
      }
      vendors.plan({ kind: 'said', text: ['Hello.'], calls: [], ended: 'stop', usage: { input: 90_000_000, output: 7 } })
      expect(((await client.call(request())) as Answered).usage).toMatchObject({ input: 90_000_000, output: 7, estimated: false })
    }
  })

  test('an answer that breaks off in a piece that is no JSON: its words stand in no message, and nothing is printed', async () => {
    const program = `
      const { startVendors } = await import(${JSON.stringify(join(import.meta.dir, '../../testing/vendors.ts'))})
      const { KINDS, makeClient, modelAt, PRICES, request, settingsOf } = await import(${JSON.stringify(join(import.meta.dir, 'setup.ts'))})
      const vendors = await startVendors()
      const answers = []
      for (const kind of KINDS) {
        const { client, notices } = makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } }))
        for (const spoil of [(piece) => piece.replace('"Ada ', '"Ada \\n'), (piece) => piece.replace('Lovelace"', 'Lovelace" x')]) {
          vendors.plan({ kind: 'said', text: ['Ada Lovelace'], calls: [], ended: 'stop', spoil: (pieces) => pieces.map((piece) => (typeof piece === 'string' ? spoil(piece) : piece)) })
          answers.push({ kind, answer: await client.call(request()), notices })
        }
      }
      await vendors.close()
      await Bun.write(process.argv.at(-1), JSON.stringify(answers))`
    const out = join(folder, 'answers.json')
    // the debugging of the libraries does not come on by a variable either: it would print each request
    const run = Bun.spawn([process.execPath, '-e', program, out], { env: { ...process.env, OPENAI_LOG: 'debug', ANTHROPIC_LOG: 'debug' }, stdout: 'pipe', stderr: 'pipe' })
    expect([await new Response(run.stdout).text(), await new Response(run.stderr).text(), await run.exited]).toEqual(['', '', 0])
    const answers = (await Bun.file(out).json()) as Array<{ kind: string; answer: ModelAnswer }>
    expect(answers).toHaveLength(KINDS.length * 2)
    for (const { kind, answer } of answers) {
      // the pieces of Bedrock are bytes and not text, so nothing is spoiled there
      if (kind.startsWith('bedrock')) expect(answer.kind).toBe('answer')
      else expect([kind, answer]).toEqual([kind, expect.objectContaining({ kind: 'failed', code: 'broken_answer', message: expect.not.stringMatching(/Ada|Lovelace/) })])
    }
  }, 30_000)

  test('words of a vendor that the database does not take, or that are cut in the middle of a character', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main }))
    for (const words of ['a\0b', '\u0001\u0002', '😀'.repeat(400), `x${'😀'.repeat(400)}`]) {
      vendors.plan({ kind: 'error', status: 400, body: words })
      const answer = (await client.call(request())) as Failed
      expect([words, answer.code, isSaveable(answer.message), /[\u0000-\u001f]/.test(answer.message)]).toEqual([words, 'bad_request', true, false])
      expect(answer.message.length).toBeLessThan(700)
    }
  })

  test('a text that is too long', async () => {
    vendors.plan({ kind: 'error', status: 400, code: 'invalid_request_error', message: 'prompt is too long: 213462 tokens > 200000 maximum' })
    expect(await makeClient(vendors, settingsOf(vendors, { main })).client.call(request())).toMatchObject({ code: 'too_long', costUsd: '0' })
  })

  test('a wrong address is not a model that is gone', async () => {
    vendors.plan({ kind: 'error', status: 404, body: '<html><h1>404 Not Found</h1></html>' })
    expect(await makeClient(vendors, settingsOf(vendors, { main })).client.call(request())).toMatchObject({ code: 'bad_request' })
  })

  test('the operator hears of the same trouble once an hour, and of another one at once', async () => {
    const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
    const fails = async (status: number, message: string) => {
      vendors.plan({ kind: 'error', status, message, ...(status === 404 && { code: 'not_found_error' }) })
      await client.call(request())
    }
    await fails(401, 'request 1')
    await fails(401, 'request 2')
    expect(notices.map(notice => notice.code)).toEqual(['not_allowed'])
    await fails(404, 'model: made-up-main')
    expect(notices.map(notice => notice.code)).toEqual(['not_allowed', 'model_gone'])
    await clock.waitUntil(new Date(clock.now().getTime() + 61 * 60_000))
    await fails(401, 'request 3')
    expect(notices.map(notice => notice.code)).toEqual(['not_allowed', 'model_gone', 'not_allowed'])
  })

  describe('a model that is away', () => {
    const minutes = (clock: { now(): Date; waitUntil(time: Date): Promise<void> }, count: number) => clock.waitUntil(new Date(clock.now().getTime() + count * 60_000))
    const down = { kind: 'error', status: 503, message: 'request 1' } as const

    test('is told after five minutes, with since when, and then once an hour', async () => {
      const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
      const fails = async () => {
        vendors.plan(...times(3, down))
        expect(await client.call(request())).toMatchObject({ code: 'server_error' })
      }
      await fails()
      await minutes(clock, 4)
      await fails()
      expect(notices).toEqual([])
      await minutes(clock, 1)
      await fails()
      expect(notices).toEqual([{
        areaId: 'finance', code: 'away', about: { connection: 'anthropic', model: 'made-up-main' },
        message: expect.stringMatching(/^The model "made-up-main" of the connection "anthropic" has not answered since 2027-01-31 09:30 UTC\. What waits for it goes on by itself when it answers again\. The vendor of .* has a problem\. The answer was: 503 .*request 1/),
      }])
      await minutes(clock, 58)
      await fails()
      expect(notices).toHaveLength(1)
      await minutes(clock, 2)
      await fails()
      expect(notices).toHaveLength(2)
      expect(notices[1]!.message).toContain('since 2027-01-31 09:30 UTC')
    })

    test.each<[string, VendorPlan]>([
      ['an answer', { kind: 'text', text: ['Hello.'] }],
      ['a refusal, which shows that somebody is there', { kind: 'error', status: 400, message: 'no' }],
    ])('%s ends it: the next time counts from its own beginning, and is told again', async (_what, back) => {
      const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
      const fails = async (after = 0) => {
        await minutes(clock, after)
        vendors.plan(...times(3, down))
        await client.call(request())
      }
      await fails()
      await fails(6)
      expect(notices).toHaveLength(1)
      vendors.plan(back)
      await client.call(request())
      await fails(1)
      await fails(4)
      expect(notices).toHaveLength(1)
      await fails(2)
      expect(notices).toHaveLength(2)
      expect(notices[1]!.message).toContain('since 2027-01-31 09:37 UTC')
    })

    test('is told also while the reserve does all the work, and each area hears of it', async () => {
      const both = settingsOf(vendors, { main, reserve })
      const { client, notices, clock } = makeClient(vendors, { ...both, areas: { ...both.areas, sales: both.areas.finance! } }, tested)
      const works = async (areaId: string) => {
        vendors.plan(...times(3, down), { kind: 'text', text: ['Hello.'] })
        expect(await client.call(request({ areaId }))).toMatchObject({ kind: 'answer', model: { model: 'made-up-reserve' } })
      }
      await works('finance')
      await minutes(clock, 6)
      await works('finance')
      await works('sales')
      expect(notices.map(({ areaId, code, about }) => [areaId, code, about])).toEqual(['finance', 'sales'].map((area) => [area, 'away', { connection: 'anthropic', model: 'made-up-main' }]))
    })

    test('a program that began in the meantime hears of the beginning from the step that waits, unless somebody else had an answer since', async () => {
      const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
      const awaySince = new Date(clock.now().getTime() - 90 * 60_000)
      const asksAgain = async () => {
        vendors.plan(...times(3, down))
        expect(await client.call(request({ awaySince }))).toMatchObject({ code: 'server_error' })
        // No vendor sees it
        expect(JSON.stringify(vendors.seen.at(-1)!.body)).not.toContain('2027')
      }
      await asksAgain()
      expect(notices.map(({ message }) => message)).toEqual([expect.stringContaining('has not answered since 2027-01-31 08:00 UTC')])
      vendors.plan({ kind: 'text', text: ['Hello.'] })
      await client.call(request())
      await asksAgain()
      expect(notices).toHaveLength(1)
      await minutes(clock, 5)
      await asksAgain()
      expect(notices).toHaveLength(2)
      expect(notices[1]!.message).toContain('has not answered since 2027-01-31 09:30 UTC')
    })

    test('a vendor that asks for a long wait has not answered either', async () => {
      const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
      for (let count = 0; count < 2; count++) {
        vendors.plan({ kind: 'error', status: 429, headers: { 'retry-after': '3600' } })
        await client.call(request())
        await minutes(clock, 6)
      }
      expect(notices.map(({ code }) => code)).toEqual(['away'])
    })

    test('an answer that breaks off is one: nothing is told', async () => {
      const { client, notices, clock } = makeClient(vendors, settingsOf(vendors, { main }))
      for (let count = 0; count < 4; count++) {
        vendors.plan({ kind: 'broken' })
        expect(await client.call(request())).toMatchObject({ code: 'broken_answer' })
        await minutes(clock, 6)
      }
      expect(notices).toEqual([])
    })
  })

  test('a notice that cannot be stored does not change the answer, and is told again', async () => {
    let told = 0
    const { client } = makeClient(vendors, settingsOf(vendors, { main }), {
      tell: async () => {
        told++
        throw new Error('the database is away')
      },
    })
    vendors.plan({ kind: 'error', status: 401 }, { kind: 'error', status: 401 })
    expect(await client.call(request())).toMatchObject({ code: 'not_allowed' })
    expect(await client.call(request())).toMatchObject({ code: 'not_allowed' })
    expect(told).toBe(2)
  })
})

test('localSecrets reads again each time and never says a value', async () => {
  const env: Record<string, string> = { KEY: ' one ' }
  const secrets = localSecrets(env)
  expect(await secrets.read({ env: 'KEY' })).toBe('one')
  env.KEY = 'two'
  expect(await secrets.read({ env: 'KEY' })).toBe('two')
  const empty = join(folder, 'empty')
  await writeFile(empty, '\n')
  await expect(secrets.read({ file: empty })).rejects.toThrow('is empty')
})

test('settings with a mistake are never used', () => {
  expect(readModelSettings({ connections: {}, areas: { finance: { main } } }).ok).toBe(false)
})

