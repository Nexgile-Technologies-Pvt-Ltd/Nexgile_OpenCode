/**
 * CTL-13 (#2393): a request to a model under the rules of the organisation, from the agent's side to the provider's: the real key proxy, the real thread, and a
 * made-up provider that writes down everything that reaches it. What was hidden is in none of it, nor in a file or an event of the runner.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { type KeyGrant, type KeyProxy, type KeyProxyOutcome, startKeyProxy } from '../../key-proxy/proxy.ts'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../../rules/index.ts'
import { createMessageRules, MESSAGE_BOOK_FILE, type MessageRules } from '../index.ts'
import type { RuleHere } from '../protocol.ts'

const IBAN = 'DE89 3704 0044 0532 0130 00'
const MAIL = 'anna.berger@example.com'
const KEY = ['sk', 'ant', 'api03', 'q7Zk'.repeat(20)].join('-')
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a80${String(n).padStart(2, '0')}`
const PERSONAL: RuleHere = { id: id(1), name: 'Personal data', what: { kind: 'personal', kinds: ['iban', 'email', 'phone'] }, then: 'hide' }
const KEYS: RuleHere = { id: id(2), name: 'Keys', what: { kind: 'keys' }, then: 'hide' }
const HERON = (then: RuleHere['then']): RuleHere => ({ id: id(3), name: 'Project names', what: { kind: 'words', words: ['Blue Heron'] }, then })
const list = (rules: RuleHere[], over: Partial<MessageRulesHere> = {}): MessageRulesHere => ({ key: Bun.hash(JSON.stringify([rules, over.exceptions])).toString(36), rules, exceptions: [], contact: 'security@acme.test', excerpts: false, ...over })

let provider: ReturnType<typeof Bun.serve>
let host = ''
const seen: Array<{ body: string; bytes: Uint8Array; headers: Headers }> = []
beforeAll(() => {
  provider = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const bytes = new Uint8Array(await request.arrayBuffer())
      const isPacked = request.headers.get('content-encoding') === 'gzip'
      seen.push({ body: new TextDecoder().decode(isPacked ? Bun.gunzipSync(bytes) : bytes), bytes, headers: request.headers })
      return Response.json({ ok: true })
    },
  })
  host = `127.0.0.1:${provider.port}`
})
afterAll(() => provider.stop(true))

let dir: string
let rules: MessageRulesHere | typeof NOT_KNOWN_YET | null
let events: RunnerEventEntry[]
let logged: string[]
let outcomes: KeyProxyOutcome[]
let here: MessageRules
let proxy: KeyProxy
const people: Record<string, string> = { 'chat-1': id(50) }
const start = () => createMessageRules({
  configDir: dir, rulesOf: () => rules, sessionOf: (agent) => (agent === 'nobody' ? null : agent), isBusy: () => false, personOf: (chat) => people[chat] ?? null, emit: (more) => { events.push(...more) }, log: (fields) => { logged.push(JSON.stringify(fields)) },
})
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nx-messages-'))
  rules = list([PERSONAL, KEYS])
  events = []; logged = []; outcomes = []; seen.length = 0
  here = start()
  proxy = await startKeyProxy({ peerEnviron: false, onOutcome: (one) => outcomes.push(one), look: (request, signal) => here.look(request, signal) })
})
afterEach(async () => {
  await proxy.stop()
  here.stop()
  rmSync(dir, { recursive: true, force: true })
})

const send = (body: unknown, { chat = 'chat-1', grant: given, ...init }: RequestInit & { chat?: string; grant?: KeyGrant } = {}) => {
  const grant = given ?? proxy.grant({ sessionId: chat, targets: new Map([[host, { origin: `http://${host}`, paths: ['/v1'] }]]), loadKey: async () => 'real-key' })
  return fetch(`${grant.baseUrl}/${host}/v1/messages`, { method: 'POST', body: typeof body === 'string' || body instanceof Uint8Array ? body as string : JSON.stringify(body), ...init, headers: { 'x-api-key': grant.token, 'content-type': 'application/json', ...(init.headers as Record<string, string>) } })
}
const says = (...texts: string[]) => ({ model: 'm', messages: texts.map((content) => ({ role: 'user', content })) })
const words = (n = -1) => (JSON.parse(seen.at(n)!.body) as { messages: Array<{ content: string }> }).messages.map(({ content }) => content)
const result = (text: string) => ({ model: 'm', messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: text }] }] })
/** Everything that this runner wrote or told. */
const kept = () => [...readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8')), JSON.stringify(events), ...logged].join('\n')

describe('what a model gets', () => {
  test('is the text with signs for what is hidden, the same sign for the same value, in every place of a request; nothing else keeps the value', async () => {
    expect((await send({
      model: 'm', system: `You help ${MAIL}.`,
      messages: [
        { role: 'user', content: `Pay ${IBAN} for ${MAIL}, and use ${KEY}` },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `grep '${MAIL}' list.txt` } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: `to DE89370400440532013000 "${MAIL}"\n` }] },
      ],
    })).status).toBe(200)
    const { body, headers } = seen[0]!
    for (const value of [IBAN, 'DE89370400440532013000', MAIL, KEY]) expect(body).not.toContain(value)
    const sign = /You help (\[email 1 [a-z]+\])\./.exec(body)![1]!
    expect(body.split(sign)).toHaveLength(5)
    const accounts = body.match(/\[(?:account|iban|IBAN)[^\]]*\]/g)!
    expect([accounts.length, new Set(accounts).size]).toEqual([2, 1])
    expect([headers.get('x-api-key'), headers.get('content-length')]).toEqual(['real-key', String(Buffer.byteLength(body))])

    expect(events.map(({ type, sessionId, userId, data }) => ({ type, sessionId, userId, ...(data as object) }))).toEqual(expect.arrayContaining([
      { type: 'message_rule.hit', sessionId: 'chat-1', userId: people['chat-1'], ruleId: PERSONAL.id, ruleName: 'Personal data', kind: 'iban', count: 1, outcome: 'hidden', place: 'other' },
      expect.objectContaining({ ruleId: KEYS.id, kind: 'secret', count: 1, outcome: 'hidden' }),
    ]))
    here.stop()
    for (const value of [IBAN, 'DE89370400440532013000', MAIL, KEY, 'anna.berger']) expect(kept()).not.toContain(value)
  })

  test('leaves byte for byte as it came where nothing is found, and is not even read without rules', async () => {
    const odd = `{ "model":"m",\n "messages": [{"role":"user","content":"a \\u0062 c"}], "n": 1.0 }`
    await send(odd)
    const packed = Bun.gzipSync(new TextEncoder().encode(odd))
    await send(packed, { headers: { 'content-encoding': 'gzip' } })
    expect([seen[0]!.body, seen[1]!.bytes, seen[1]!.headers.get('content-encoding')]).toEqual([odd, new Uint8Array(packed), 'gzip'])
    rules = null
    await send(`not JSON, ${MAIL}`)
    expect(seen[2]!.body).toBe(`not JSON, ${MAIL}`)
    here.stop()
    rmSync(join(dir, MESSAGE_BOOK_FILE))
    here.forget('chat-1')
    expect((await send(says(MAIL))).status).toBe(200)
    // a workspace without rules has nothing of this
    expect(readdirSync(dir)).toEqual([])
    expect([events, outcomes.map((one) => one.result)]).toEqual([[], ['forwarded', 'forwarded', 'forwarded', 'forwarded']])
  })

  test('is looked at in a packed request too, which goes on unpacked', async () => {
    await send(Bun.gzipSync(new TextEncoder().encode(JSON.stringify(says(`to ${MAIL}`)))), { headers: { 'content-encoding': 'gzip' } })
    expect([words()[0], seen[0]!.headers.get('content-encoding')]).toEqual([expect.stringMatching(/^to \[email 1 [a-z]+\]$/), null])
  })

  test('nothing, where a request cannot be read or nobody could look, and the agent hears why', async () => {
    for (const [body, headers] of [[`{"messages":[{"content":"${MAIL}"`, {}], ['\u0000', {}], [new Uint8Array([1, 2, 3]), { 'content-encoding': 'gzip' }], [JSON.stringify(says(MAIL)), { 'content-encoding': 'compress' }]] as const) {
      const answer = await send(body as string, { headers })
      expect([answer.status, ((await answer.json()) as { error: { message: string } }).error.message]).toEqual([403, expect.stringContaining('cannot be read')])
    }
    rules = NOT_KNOWN_YET
    const grant = proxy.grant({ sessionId: 'chat-1', targets: new Map([[host, { origin: `http://${host}`, paths: ['/v1'] }]]), loadKey: async () => 'real-key' })
    expect(await (await send(says('hello'), { grant })).json()).toMatchObject({ error: { code: 'message_rules', message: expect.stringContaining('has not got the rules') } })
    // the chat says why from here, until a request goes again
    expect(grant.heldBack()).toContain('has not got the rules')
    rules = list([PERSONAL])
    expect([(await send(says('hello'), { grant })).status, grant.heldBack()]).toEqual([200, null])
    seen.length = outcomes.length = 0
    here.look = () => Promise.reject(new Error(MAIL))
    const failed = await (await send(says('hello'))).text()
    expect(failed).toContain('Nothing was sent')
    expect(failed).not.toContain(MAIL)
    expect([seen, new Set(outcomes.map((one) => one.result))]).toEqual([[], new Set(['message_rules'])])
    // rules that only write down stop nothing
    here = start()
    rules = list([{ ...PERSONAL, then: 'note' }])
    expect((await send('not JSON')).status).toBe(200)
  })

  test('a sentence for a result that a rule refuses, with its name and whom to ask, and a sign for a message', async () => {
    rules = list([HERON('refuse')])
    await send(result('minutes of Blue Heron, page 1'))
    expect(seen[0]!.body).toContain('[left out: the rule “Project names” of this organisation did not let this go to a model. Whom to ask: security@acme.test.]')
    expect(seen[0]!.body).not.toContain('page 1')
    await send(says('what is Blue Heron?'))
    expect(seen[1]!.body.toLowerCase()).not.toContain('blue heron')
    expect(events.map(({ data }) => [(data as { outcome: string }).outcome, (data as { place: string }).place])).toEqual([['refused', 'command']])
  })

  test('a file that travels whole becomes a sentence, and stays where the rules only write down', async () => {
    const body = { model: 'm', messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQK' } }, { type: 'text', text: 'read it' }] }] }
    await send(body)
    expect([seen[0]!.body.includes('JVBERi0xLjQK'), seen[0]!.body.includes('a file that travels whole'), seen[0]!.body.includes('read it')]).toEqual([false, true, true])
    rules = list([{ ...PERSONAL, then: 'note' }])
    await send(body)
    expect(seen[1]!.body).toBe(JSON.stringify(body))
  })

  test('no line of a file that a rule names, where a command printed it on its way through a folder', async () => {
    rules = list([{ id: id(5), name: 'Certificates', what: { kind: 'files', names: ['*.pem'] }, then: 'refuse' }])
    await send(result('src/a.ts:1:const a = 1\nkeys/a.pem:2:MIIC\n'))
    const [{ content }] = (JSON.parse(seen[0]!.body) as { messages: [{ content: [{ content: string }] }] }).messages[0].content
    expect(content).toBe('src/a.ts:1:const a = 1\nkeys/a.pem: [left out: the rule “Certificates” does not let this file go to a model]\n')
    // the words of a person are no list of files
    await send(says('keys/a.pem: what is in it?'))
    expect(words()).toEqual(['keys/a.pem: what is in it?'])
    expect(events.map(({ data }) => data)).toEqual([expect.objectContaining({ ruleName: 'Certificates', kind: 'file', outcome: 'hidden', place: 'command' })])
  })

  test('with no rules, and without words, a request goes on as it is', async () => {
    const ask = (method: string, body: Uint8Array | null) => here.look({ sessionId: 'chat-1', method, body: body as never, encoding: null }, new AbortController().signal)
    const bytes = new TextEncoder().encode(JSON.stringify(says('anna.berger@example.com')))
    expect(await ask('POST', bytes)).toMatchObject({ state: 'other' })
    expect([await ask('GET', bytes), await ask('POST', null), await ask('POST', new Uint8Array())]).toEqual([null, null, null])
    rules = null
    expect(await ask('POST', bytes)).toBeNull()
  })

  test('a pattern that takes too long leaves its text out, not the others', async () => {
    rules = list([{ id: id(4), name: 'Slow', what: { kind: 'pattern', pattern: '(?:-|(?:-*)*x)' }, then: 'hide' }])
    await send(says('-'.repeat(400_000) + 'a', 'short'))
    const [first, second] = words()
    expect(first).toStartWith('[left out: a text that could not be looked at')
    expect(second).toBe('short')
  }, 30_000)
})

describe('the record', () => {
  test('has each thing once for a chat, however often the conversation goes to the model, also after a restart, and again in another chat', async () => {
    const talk = [`mail ${MAIL}`, 'and then?', `pay ${IBAN}, ${MAIL}`]
    for (let n = 1; n <= 3; n++) await send(says(...talk.slice(0, n)))
    expect(events.map(({ data }) => [(data as { kind: string }).kind, (data as { count: number }).count])).toEqual([['email', 1], ['iban', 1]])
    here.stop()
    here = start()
    await send(says(...talk, 'more'))
    expect(events).toHaveLength(2)
    await send(says(...talk), { chat: 'chat-2' })
    await send(says(...talk), { chat: 'nobody' })
    expect(events.map(({ sessionId, userId }) => [sessionId, userId])).toEqual([...[1, 2].map(() => ['chat-1', people['chat-1']]), ...[1, 2].map(() => ['chat-2', undefined]), ...[1, 2].map(() => [undefined, undefined])] as never)
    expect(new Set(events.map((one) => one.id)).size).toBe(6)
  })

  test('has the same id for the same thing when the runner was killed before it could remember', async () => {
    await send(says(MAIL))
    here.stop()
    const file = join(dir, MESSAGE_BOOK_FILE)
    const { secret } = JSON.parse(readFileSync(file, 'utf8')) as { secret: string }
    writeFileSync(file, JSON.stringify({ secret, chats: {} }))
    here = start()
    await send(says(MAIL))
    expect(events).toHaveLength(2)
    expect(events[1]!.id).toBe(events[0]!.id)
  })

  test('forgets a chat that is deleted, and starts anew with a file that nobody can read', async () => {
    await send(says(MAIL))
    here.stop()
    const file = join(dir, MESSAGE_BOOK_FILE)
    expect(readFileSync(file, 'utf8')).toContain('chat-1')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0)
    here = start()
    here.forget('chat-1')
    expect(readFileSync(file, 'utf8')).not.toContain('chat-1')
    here.stop()
    writeFileSync(file, '{"secret":')
    here = start()
    await send(says(MAIL))
    expect([logged.some((one) => one.includes('unreadable')), events.length]).toEqual([true, 2])
  })

  test('has some words around it only where the organisation wants them, and never the value', async () => {
    await send(says(`Please write to ${MAIL} today, the key is ${KEY}`))
    expect(events.every(({ data }) => !('excerpt' in (data as object)))).toBe(true)
    rules = list([PERSONAL, KEYS], { excerpts: true })
    await send(says(`Please write to ${MAIL} today, the key is ${KEY}`), { chat: 'chat-2' })
    const [first] = events.slice(2).map(({ data }) => (data as { excerpt: string }).excerpt)
    expect(first).toMatch(/Please write to \[email 1 [a-z]+\] today/)
    expect(JSON.stringify(events)).not.toContain(KEY.slice(0, 20))
    expect(JSON.stringify(events)).not.toContain(MAIL)
  })
})

describe('while it runs', () => {
  test('rules that change hold for the next request, also for what was looked at before', async () => {
    rules = list([KEYS])
    await send(says(`mail ${MAIL}`))
    rules = list([PERSONAL, KEYS])
    await send(says(`mail ${MAIL}`))
    rules = list([PERSONAL, KEYS], { exceptions: ['@example.com'] })
    await send(says(`mail ${MAIL}`))
    expect([words(0), words(1), words(2)]).toEqual([[`mail ${MAIL}`], [expect.stringMatching(/^mail \[email 1/)], [`mail ${MAIL}`]])
  })

  test('many chats at the same moment do not mix', async () => {
    await Promise.all(Array.from({ length: 40 }, (_, n) => send(says(`person${n}@example.com says ${n}`), { chat: `chat-${n}` })))
    expect(seen).toHaveLength(40)
    const all = seen.map((_, n) => words(n)[0]!)
    expect(all.every((text) => /^\[email \d+ [a-z]+\] says \d+$/.test(text))).toBe(true)
    expect(new Set(all.map((text) => text.split(' says ')[0])).size).toBe(40)
    expect(events).toHaveLength(40)
  })

  test('a long conversation is looked at once: what is new costs the time, not what was said before', async () => {
    const past = Array.from({ length: 400 }, (_, n) => `${n} ${'The invoice was paid on time and nobody asked about it. '.repeat(40)} ${n}@example.com`)
    await send(says(...past))
    await send(says(...past, `now ${MAIL}`))
    expect(outcomes.map((one) => one.result)).toEqual(['forwarded', 'forwarded'])
    expect(words()).toHaveLength(401)
    expect(seen[1]!.body).not.toContain('@example.com')
    expect(outcomes[1]!.lookedMs!).toBeLessThan(outcomes[0]!.lookedMs! / 3)
  }, 30_000)

  test('an agent that breaks off waits for nothing, and the next request is looked at', async () => {
    const stop = new AbortController()
    const long = send(says('The invoice was paid. '.repeat(60_000)), { signal: stop.signal })
    setTimeout(() => stop.abort(), 20)
    await expect(long).rejects.toThrow()
    await send(says(MAIL))
    expect(words()[0]).toMatch(/^\[email/)
  }, 30_000)
})
